import crypto from "node:crypto";
import { diditEnvConfig } from "@/domain/identity-verification";

/**
 * G1 — the Didit identity-verification provider adapter.
 *
 * Follows the `src/domain/providers/` convention: a typed interface, an
 * env-driven factory and a `configured()` guard. It performs NO network I/O
 * on import and NO network I/O until `createSession` is called.
 *
 * THE API KEY NEVER LEAVES THE SERVER. It is sent only as the `x-api-key`
 * header to Didit, is never embedded in an error message, and is never part
 * of any value returned to a caller or a browser.
 *
 * API contract (verified against Didit's documentation, 2026-12-19):
 *   POST https://verification.didit.me/v3/session/
 *   headers: x-api-key, Content-Type: application/json
 *   body:    { workflow_id, vendor_data, callback? }
 *   → 201 { session_id, url, status, expires_at, ... }
 *
 * Webhook contract: HMAC-SHA256 with the destination signing secret.
 *   X-Signature-V2  — over the sorted canonical JSON of the body (preferred)
 *   X-Signature     — over the exact raw request bytes
 *   X-Timestamp     — unix seconds; reject when abs(now - ts) > 300
 */

export const DIDIT_API_BASE = "https://verification.didit.me";
export const DIDIT_SESSION_PATH = "/v3/session/";
export const DIDIT_TIMEOUT_MS = 15_000;
export const DIDIT_WEBHOOK_TOLERANCE_SECONDS = 300;

export interface DiditConfig {
  apiKey: string;
  workflowId: string;
  callbackUrl?: string;
}

export interface DiditCreateSessionInput {
  /** Our stable internal identity for the person — the signed-in user id. */
  vendorData: string;
  /** Where Didit redirects the browser when the hosted flow finishes. */
  callback?: string;
}

/** The minimal value the platform needs back — deliberately no API key, no token. */
export interface DiditCreatedSession {
  sessionId: string;
  url: string;
  status: string | null;
  expiresAt: string | null;
}

export type DiditErrorCode =
  | "DIDIT_NOT_CONFIGURED"
  | "DIDIT_NETWORK_ERROR"
  | "DIDIT_PROVIDER_ERROR"
  | "DIDIT_INVALID_RESPONSE";

/** A server-safe Didit failure. Never carries the API key or a raw provider body. */
export class DiditError extends Error {
  readonly code: DiditErrorCode;
  readonly status: number;

  constructor(code: DiditErrorCode, status: number, message: string) {
    super(message);
    this.name = "DiditError";
    this.code = code;
    this.status = status;
  }
}

export interface DiditProvider {
  /** True only when both the API key and the workflow id are present. */
  configured(): boolean;
  createSession(input: DiditCreateSessionInput): Promise<DiditCreatedSession>;
}

/** The env-driven Didit config, or null when the env is incomplete. */
export function diditConfigFromEnv(): DiditConfig | null {
  const env = diditEnvConfig();
  if (!env.apiKey || !env.workflowId) return null;
  return { apiKey: env.apiKey, workflowId: env.workflowId };
}

/**
 * Create the Didit provider. With no argument the factory reads the env via
 * the one central module. Passing `null` yields an explicitly unconfigured
 * provider whose `createSession` fails closed. Creating the provider never
 * touches the network and never throws for a missing configuration.
 */
export function createDiditProvider(config?: DiditConfig | null): DiditProvider {
  const resolved = config === undefined ? diditConfigFromEnv() : config;
  const apiKey = resolved?.apiKey?.trim() ?? "";
  const workflowId = resolved?.workflowId?.trim() ?? "";
  const callbackUrl = resolved?.callbackUrl?.trim() || undefined;

  return {
    configured(): boolean {
      return Boolean(apiKey && workflowId);
    },

    async createSession(input: DiditCreateSessionInput): Promise<DiditCreatedSession> {
      if (!apiKey || !workflowId) {
        throw new DiditError(
          "DIDIT_NOT_CONFIGURED",
          503,
          "Didit identity verification is not configured",
        );
      }

      const callback = input.callback?.trim() || callbackUrl;
      const body: Record<string, unknown> = {
        workflow_id: workflowId,
        vendor_data: input.vendorData,
      };
      if (callback) body.callback = callback;

      let response: Response;
      try {
        response = await fetch(`${DIDIT_API_BASE}${DIDIT_SESSION_PATH}`, {
          method: "POST",
          headers: {
            "x-api-key": apiKey,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(DIDIT_TIMEOUT_MS),
        });
      } catch (error) {
        throw new DiditError(
          "DIDIT_NETWORK_ERROR",
          408,
          `Didit session request failed: ${String(error).slice(0, 120)}`,
        );
      }

      let json: unknown = null;
      try {
        json = await response.json();
      } catch {
        /* non-JSON error body */
      }

      if (!response.ok) {
        // Deliberately no provider body in the message: it can echo the
        // submitted vendor_data or account details.
        throw new DiditError(
          "DIDIT_PROVIDER_ERROR",
          response.status >= 500 ? 502 : response.status,
          `Didit session request was rejected (HTTP ${response.status})`,
        );
      }

      const payload =
        json && typeof json === "object" && !Array.isArray(json)
          ? (json as Record<string, unknown>)
          : {};
      const sessionId = typeof payload.session_id === "string" ? payload.session_id.trim() : "";
      const url = typeof payload.url === "string" ? payload.url.trim() : "";
      if (!sessionId || !url) {
        throw new DiditError(
          "DIDIT_INVALID_RESPONSE",
          502,
          "Didit returned a session without an id or redirect url",
        );
      }
      // Only the redirect url is ever handed back — never a token or a key.
      if (!/^https?:\/\//i.test(url)) {
        throw new DiditError(
          "DIDIT_INVALID_RESPONSE",
          502,
          "Didit returned a non-HTTP redirect url",
        );
      }

      return {
        sessionId,
        url,
        status: typeof payload.status === "string" ? payload.status : null,
        expiresAt: typeof payload.expires_at === "string" ? payload.expires_at : null,
      };
    },
  };
}

/**
 * Didit's X-Signature-V2 canonical JSON: object keys sorted, array order
 * preserved, scalars as JSON.stringify produces them.
 */
export function diditCanonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => diditCanonicalJson(entry)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${diditCanonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export type DiditSignatureFailure =
  | "not_configured"
  | "missing_signature"
  | "stale_timestamp"
  | "bad_signature";

export type DiditSignatureResult =
  | { ok: true }
  | { ok: false; reason: DiditSignatureFailure };

/** Constant-time comparison against a hex- or base64-encoded HMAC digest. */
function digestMatches(headerValue: string, expected: Buffer): boolean {
  const given = headerValue.trim();
  if (!given) return false;
  let candidate: Buffer | null = null;
  if (given.length === expected.toString("hex").length && /^[0-9a-f]+$/i.test(given)) {
    candidate = Buffer.from(given, "hex");
  } else if (given.length === expected.toString("base64").length) {
    candidate = Buffer.from(given, "base64");
  }
  if (!candidate || candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

/**
 * Verify a Didit webhook delivery.
 *
 * X-Signature-V2 (canonical JSON) is preferred when present; otherwise
 * X-Signature over the exact raw bytes is checked. X-Timestamp must be within
 * 300 seconds of `nowSeconds` — the replay guard. The signature header is
 * read BEFORE any payload field is trusted.
 */
export function verifyDiditWebhookSignature(input: {
  rawBody: string;
  headers: Headers;
  secret: string;
  nowSeconds?: number;
}): DiditSignatureResult {
  const secret = input.secret.trim();
  if (!secret) return { ok: false, reason: "not_configured" };

  const signatureV2 = input.headers.get("x-signature-v2");
  const signatureRaw = input.headers.get("x-signature");
  if (!signatureV2 && !signatureRaw) {
    return { ok: false, reason: "missing_signature" };
  }

  const timestampHeader = input.headers.get("x-timestamp");
  const timestamp = timestampHeader === null ? NaN : Number(timestampHeader);
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (
    !Number.isFinite(timestamp) ||
    !Number.isInteger(timestamp) ||
    Math.abs(now - timestamp) > DIDIT_WEBHOOK_TOLERANCE_SECONDS
  ) {
    return { ok: false, reason: "stale_timestamp" };
  }

  if (signatureV2) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.rawBody);
    } catch {
      return { ok: false, reason: "bad_signature" };
    }
    const canonical = diditCanonicalJson(parsed);
    const expected = crypto.createHmac("sha256", secret).update(canonical, "utf8").digest();
    return digestMatches(signatureV2, expected)
      ? { ok: true }
      : { ok: false, reason: "bad_signature" };
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(Buffer.from(input.rawBody, "utf8"))
    .digest();
  return digestMatches(signatureRaw as string, expected)
    ? { ok: true }
    : { ok: false, reason: "bad_signature" };
}
