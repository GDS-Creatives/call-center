import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DIDIT_API_BASE,
  DIDIT_SESSION_PATH,
  DiditError,
  createDiditProvider,
  diditCanonicalJson,
  verifyDiditWebhookSignature,
} from "./didit";

const ORIGINAL_ENV = { ...process.env };
const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 201): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  delete process.env.DIDIT_API_KEY;
  delete process.env.DIDIT_WORKFLOW_ID;
  delete process.env.DIDIT_WEBHOOK_SECRET;
  delete process.env.DIDIT_WEBHOOK_SECRET_PREVIOUS;
});

afterEach(() => {
  vi.unstubAllGlobals();
  process.env = { ...ORIGINAL_ENV };
});

describe("Didit provider adapter", () => {
  it("does not touch the network on import and does not throw for a missing config", async () => {
    vi.resetModules();
    fetchMock.mockClear();
    const imported = await import("./didit");
    expect(fetchMock).not.toHaveBeenCalled();
    const provider = imported.createDiditProvider(null);
    expect(provider.configured()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("configured() is true only when both the API key and the workflow id are present", () => {
    expect(createDiditProvider(null).configured()).toBe(false);
    expect(createDiditProvider({ apiKey: "", workflowId: "wf" }).configured()).toBe(false);
    expect(createDiditProvider({ apiKey: "key", workflowId: "" }).configured()).toBe(false);
    expect(createDiditProvider({ apiKey: "key", workflowId: "wf" }).configured()).toBe(true);
  });

  it("fails closed without a network call when unconfigured", async () => {
    const provider = createDiditProvider(null);
    await expect(provider.createSession({ vendorData: "user-1" })).rejects.toMatchObject({
      name: "DiditError",
      code: "DIDIT_NOT_CONFIGURED",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the exact server-side session request and returns only the redirect data", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        session_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        url: "https://verify.didit.me/session/abc",
        status: "Not Started",
        expires_at: "2026-12-20T10:00:00.000Z",
        session_token: "secret-session-token",
        workflow_id: "wf-123",
      }),
    );

    const provider = createDiditProvider({ apiKey: "didit-secret-key", workflowId: "wf-123" });
    const result = await provider.createSession({
      vendorData: "user-1",
      callback: "https://app.example.com/dashboard/identity",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${DIDIT_API_BASE}${DIDIT_SESSION_PATH}`);
    expect(url).toBe("https://verification.didit.me/v3/session/");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("didit-secret-key");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({
      workflow_id: "wf-123",
      vendor_data: "user-1",
      callback: "https://app.example.com/dashboard/identity",
    });

    // The API key and the session token never reach the caller / browser.
    expect(result).toEqual({
      sessionId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      url: "https://verify.didit.me/session/abc",
      status: "Not Started",
      expiresAt: "2026-12-20T10:00:00.000Z",
    });
    expect(JSON.stringify(result)).not.toContain("didit-secret-key");
    expect(JSON.stringify(result)).not.toContain("secret-session-token");
  });

  it("is env-driven: createDiditProvider() reads DIDIT_API_KEY + DIDIT_WORKFLOW_ID", () => {
    process.env.DIDIT_API_KEY = "env-key";
    process.env.DIDIT_WORKFLOW_ID = "env-wf";
    const provider = createDiditProvider();
    expect(provider.configured()).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps a provider rejection to a safe error without the response body or the API key", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ detail: "vendor_data victim@example.com blocked" }, 400),
    );
    const provider = createDiditProvider({ apiKey: "didit-secret-key", workflowId: "wf-123" });
    await expect(provider.createSession({ vendorData: "user-1" })).rejects.toMatchObject({
      code: "DIDIT_PROVIDER_ERROR",
      status: 400,
    });
    const error = (await provider.createSession({ vendorData: "user-1" }).catch((e) => e)) as DiditError;
    expect(error.message).not.toContain("victim@example.com");
    expect(error.message).not.toContain("didit-secret-key");
  });

  it("maps a network failure to DIDIT_NETWORK_ERROR", async () => {
    fetchMock.mockRejectedValue(new Error("socket hang up"));
    const provider = createDiditProvider({ apiKey: "key", workflowId: "wf" });
    await expect(provider.createSession({ vendorData: "user-1" })).rejects.toMatchObject({
      code: "DIDIT_NETWORK_ERROR",
    });
  });

  it("rejects a response without an id or an http(s) redirect url", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ session_id: "s-1" }));
    const provider = createDiditProvider({ apiKey: "key", workflowId: "wf" });
    await expect(provider.createSession({ vendorData: "user-1" })).rejects.toMatchObject({
      code: "DIDIT_INVALID_RESPONSE",
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({ session_id: "s-1", url: "javascript:alert(1)" }));
    await expect(provider.createSession({ vendorData: "user-1" })).rejects.toMatchObject({
      code: "DIDIT_INVALID_RESPONSE",
    });
  });
});

describe("Didit webhook signature verification", () => {
  const secret = "whsec_didit_test";
  const body = JSON.stringify({ status: "Approved", session_id: "s-1", event_id: "e-1" });
  const now = 1_800_000_000;

  function signRaw(raw: string): string {
    return crypto.createHmac("sha256", secret).update(raw, "utf8").digest("hex");
  }

  function signV2(raw: string): string {
    return crypto
      .createHmac("sha256", secret)
      .update(diditCanonicalJson(JSON.parse(raw)), "utf8")
      .digest("hex");
  }

  it("verifies X-Signature over the exact raw bytes", () => {
    const headers = new Headers({
      "x-signature": signRaw(body),
      "x-timestamp": String(now),
    });
    expect(verifyDiditWebhookSignature({ rawBody: body, headers, secret, nowSeconds: now })).toEqual({ ok: true });
  });

  it("rejects a tampered body and a wrong secret", () => {
    const headers = new Headers({ "x-signature": signRaw(body), "x-timestamp": String(now) });
    expect(
      verifyDiditWebhookSignature({ rawBody: body + " ", headers, secret, nowSeconds: now }),
    ).toEqual({ ok: false, reason: "bad_signature" });
    expect(
      verifyDiditWebhookSignature({ rawBody: body, headers, secret: "other-secret", nowSeconds: now }),
    ).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("verifies X-Signature-V2 over the sorted canonical JSON, even when key order differs", () => {
    const reordered = JSON.stringify({ session_id: "s-1", event_id: "e-1", status: "Approved" });
    const headers = new Headers({
      "x-signature-v2": signV2(reordered),
      "x-timestamp": String(now),
    });
    expect(diditCanonicalJson(JSON.parse(body))).toBe(diditCanonicalJson(JSON.parse(reordered)));
    expect(verifyDiditWebhookSignature({ rawBody: reordered, headers, secret, nowSeconds: now })).toEqual({ ok: true });
  });

  it("prefers X-Signature-V2 when present (a bad V2 fails even with a valid raw signature)", () => {
    const headers = new Headers({
      "x-signature-v2": "0".repeat(64),
      "x-signature": signRaw(body),
      "x-timestamp": String(now),
    });
    expect(verifyDiditWebhookSignature({ rawBody: body, headers, secret, nowSeconds: now })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects a missing signature header", () => {
    const headers = new Headers({ "x-timestamp": String(now) });
    expect(verifyDiditWebhookSignature({ rawBody: body, headers, secret, nowSeconds: now })).toEqual({
      ok: false,
      reason: "missing_signature",
    });
  });

  it("enforces the 300-second timestamp window (missing or stale)", () => {
    const headers = new Headers({ "x-signature": signRaw(body), "x-timestamp": String(now - 301) });
    expect(verifyDiditWebhookSignature({ rawBody: body, headers, secret, nowSeconds: now })).toEqual({
      ok: false,
      reason: "stale_timestamp",
    });

    const boundary = new Headers({ "x-signature": signRaw(body), "x-timestamp": String(now - 300) });
    expect(verifyDiditWebhookSignature({ rawBody: body, headers: boundary, secret, nowSeconds: now })).toEqual({ ok: true });

    const missing = new Headers({ "x-signature": signRaw(body) });
    expect(verifyDiditWebhookSignature({ rawBody: body, headers: missing, secret, nowSeconds: now })).toEqual({
      ok: false,
      reason: "stale_timestamp",
    });
  });

  it("fails closed when the secret is missing", () => {
    const headers = new Headers({ "x-signature": signRaw(body), "x-timestamp": String(now) });
    expect(verifyDiditWebhookSignature({ rawBody: body, headers, secret: "", nowSeconds: now })).toEqual({
      ok: false,
      reason: "not_configured",
    });
  });

  it("accepts X-Signature-V2-Previous / X-Signature-Previous verified against the previous secret during rotation", () => {
    const previous = "whsec_didit_previous";
    const signWith = (key: string, v2: boolean) =>
      crypto
        .createHmac("sha256", key)
        .update(v2 ? diditCanonicalJson(JSON.parse(body)) : body, "utf8")
        .digest("hex");

    // The primary header is signed with a different secret (rotation in
    // flight); the previous header matches the previous secret.
    const v2Headers = new Headers({
      "x-signature-v2": "0".repeat(64),
      "x-signature-v2-previous": signWith(previous, true),
      "x-timestamp": String(now),
    });
    expect(
      verifyDiditWebhookSignature({
        rawBody: body,
        headers: v2Headers,
        secret,
        previousSecret: previous,
        nowSeconds: now,
      }),
    ).toEqual({ ok: true });

    const rawHeaders = new Headers({
      "x-signature-previous": signWith(previous, false),
      "x-timestamp": String(now),
    });
    expect(
      verifyDiditWebhookSignature({
        rawBody: body,
        headers: rawHeaders,
        secret,
        previousSecret: previous,
        nowSeconds: now,
      }),
    ).toEqual({ ok: true });

    // A valid current signature still wins.
    const primaryHeaders = new Headers({
      "x-signature-v2": signWith(secret, true),
      "x-timestamp": String(now),
    });
    expect(
      verifyDiditWebhookSignature({
        rawBody: body,
        headers: primaryHeaders,
        secret,
        previousSecret: previous,
        nowSeconds: now,
      }),
    ).toEqual({ ok: true });
  });

  it("ignores the -Previous headers when no previous secret is configured or the signature is wrong", () => {
    const previous = "whsec_didit_previous";
    const v2Prev = crypto
      .createHmac("sha256", previous)
      .update(diditCanonicalJson(JSON.parse(body)), "utf8")
      .digest("hex");
    const headers = new Headers({
      "x-signature-v2-previous": v2Prev,
      "x-timestamp": String(now),
    });
    expect(verifyDiditWebhookSignature({ rawBody: body, headers, secret, nowSeconds: now })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(
      verifyDiditWebhookSignature({
        rawBody: body,
        headers,
        secret,
        previousSecret: "some-other-secret",
        nowSeconds: now,
      }),
    ).toEqual({ ok: false, reason: "bad_signature" });
    // The replay guard still applies to rotation deliveries.
    const stale = new Headers({
      "x-signature-v2-previous": v2Prev,
      "x-timestamp": String(now - 301),
    });
    expect(
      verifyDiditWebhookSignature({
        rawBody: body,
        headers: stale,
        secret,
        previousSecret: previous,
        nowSeconds: now,
      }),
    ).toEqual({ ok: false, reason: "stale_timestamp" });
  });
});
