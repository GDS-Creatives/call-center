import { createHash } from "node:crypto";
import { queryOne } from "@/server/db";
import type { PaymentRow } from "@/server/repositories/payments";

/**
 * G3 — Meta Pixel Conversions API (server-side).
 *
 * The browser pixel sends the user-facing PageView/Lead/CompleteRegistration/
 * Purchase events (same event_id), and this service sends the matching
 * server-side copy through the Conversions API so an ad blocker cannot drop a
 * conversion. Everything is gated by META_PIXEL_ENABLED and is fire-and-forget:
 * a Meta outage, timeout or bad token must NEVER fail a signup, lead or
 * payment — the business action commits first, then the analytics call runs
 * with a short timeout and bounded retry.
 *
 * PII rules: raw email/phone never leave the server or enter logs. The CAPI
 * payload carries SHA-256 hashes only (lower-cased trimmed email; digits-only
 * phone), and the access token lives only in the server environment.
 */

export type MetaEventName = "Lead" | "CompleteRegistration" | "Purchase";

export interface MetaCapiInput {
  eventName: MetaEventName;
  eventId: string;
  email?: string | null;
  phone?: string | null;
  clientIp?: string | null;
  userAgent?: string | null;
  fbc?: string | null;
  fbp?: string | null;
  sourceUrl?: string | null;
  valueCents?: number | null;
  currency?: string | null;
  testEventCode?: string | null;
}

export interface MetaCapiResult {
  sent: boolean;
  skipped?: string;
  error?: string;
}

function envFlag(name: string): boolean {
  const raw = (process.env[name] ?? "").trim().toLowerCase();
  return raw === "true" || raw === "1";
}

export function metaPixelId(): string {
  return (process.env.META_PIXEL_ID ?? process.env.NEXT_PUBLIC_META_PIXEL_ID ?? "").trim();
}

export function metaCapiToken(): string {
  return (process.env.META_CAPI_TOKEN ?? "").trim();
}

export function metaGraphVersion(): string {
  const value = (process.env.META_GRAPH_API_VERSION ?? "").trim();
  return /^v\d+\.\d+$/.test(value) ? value : "v21.0";
}

/** True only when enabled AND both the Pixel id and CAPI token are present. */
export function metaCapiEnabled(): boolean {
  return envFlag("META_PIXEL_ENABLED") && Boolean(metaPixelId()) && Boolean(metaCapiToken());
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function hashMetaEmail(email: string): string {
  return sha256Hex(email.trim().toLowerCase());
}

export function hashMetaPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits ? sha256Hex(digits) : "";
}

function buildEventPayload(input: MetaCapiInput, pixelId: string): Record<string, unknown> {
  const userData: Record<string, unknown> = {};
  if (input.email && input.email.trim()) userData.em = [hashMetaEmail(input.email)];
  if (input.phone) {
    const hashedPhone = hashMetaPhone(input.phone);
    if (hashedPhone) userData.ph = [hashedPhone];
  }
  if (input.clientIp && input.clientIp !== "unknown") {
    userData.client_ip_address = input.clientIp;
  }
  if (input.userAgent) userData.client_user_agent = input.userAgent;
  if (input.fbc) userData.fbc = input.fbc;
  if (input.fbp) userData.fbp = input.fbp;

  const event: Record<string, unknown> = {
    event_name: input.eventName,
    event_time: Math.floor(Date.now() / 1000),
    event_id: input.eventId,
    action_source: "website",
    user_data: userData,
  };
  if (input.sourceUrl) event.event_source_url = input.sourceUrl;
  if (input.eventName === "Purchase") {
    event.custom_data = {
      currency: (input.currency ?? "USD").toUpperCase(),
      value: Number(((input.valueCents ?? 0) / 100).toFixed(2)),
    };
  }
  // pixelId is included in the URL; keeping this helper's signature explicit
  // avoids accidental token/pixel drift when reading config.
  void pixelId;
  return event;
}

/**
 * Send one hashed CAPI event. Never throws; returns a small result for tests
 * and diagnostics. No PII or token is written to logs.
 */
export async function sendMetaCapiEvent(input: MetaCapiInput): Promise<MetaCapiResult> {
  if (!metaCapiEnabled()) return { sent: false, skipped: "disabled" };
  const pixelId = metaPixelId();
  const token = metaCapiToken();
  if (!/^\d+$/.test(pixelId)) return { sent: false, skipped: "invalid_pixel_id" };

  const url = `https://graph.facebook.com/${metaGraphVersion()}/${pixelId}/events?access_token=${encodeURIComponent(token)}`;
  const body: Record<string, unknown> = {
    data: [buildEventPayload(input, pixelId)],
  };
  const testCode = input.testEventCode ?? (process.env.META_TEST_EVENT_CODE ?? "").trim();
  if (testCode) body.test_event_code = testCode;
  const serialized = JSON.stringify(body);

  let lastError = "unknown_error";
  // One immediate bounded retry for a transient network/5xx failure.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: serialized,
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) return { sent: true };
      lastError = `http_${response.status}`;
      if (response.status < 500 && response.status !== 429) break;
    } catch (error) {
      lastError = String((error as { name?: string } | null)?.name ?? error).slice(0, 120);
    }
  }
  console.warn(`[meta-capi] ${input.eventName} event was not sent (${lastError})`);
  return { sent: false, error: lastError };
}

function requestMeta(req: Request): { clientIp: string | null; userAgent: string | null; fbc: string | null; fbp: string | null; sourceUrl: string | null } {
  const cookie = req.headers.get("cookie") ?? "";
  const pickCookie = (name: string): string | null => {
    for (const part of cookie.split(";")) {
      const i = part.indexOf("=");
      if (i < 0) continue;
      if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
    }
    return null;
  };
  return {
    clientIp: null,
    userAgent: req.headers.get("user-agent"),
    fbc: pickCookie("_fbc"),
    fbp: pickCookie("_fbp"),
    sourceUrl: req.headers.get("referer"),
  };
}

export interface SignupMetaInput {
  agentId: string;
  email?: string | null;
  phone?: string | null;
  clientIp?: string | null;
  userAgent?: string | null;
  fbc?: string | null;
  fbp?: string | null;
  sourceUrl?: string | null;
}

/** CompleteRegistration — event id is shared with the browser pixel. */
export async function trackCompleteRegistration(input: SignupMetaInput): Promise<MetaCapiResult> {
  return sendMetaCapiEvent({
    eventName: "CompleteRegistration",
    eventId: `complete_registration:${input.agentId}`,
    email: input.email,
    phone: input.phone,
    clientIp: input.clientIp,
    userAgent: input.userAgent,
    fbc: input.fbc,
    fbp: input.fbp,
    sourceUrl: input.sourceUrl,
  });
}

export interface LeadMetaInput {
  leadId: string;
  email?: string | null;
  phone?: string | null;
  clientIp?: string | null;
  userAgent?: string | null;
  fbc?: string | null;
  fbp?: string | null;
  sourceUrl?: string | null;
}

/** Lead — event id is shared with the browser pixel. */
export async function trackLeadEvent(input: LeadMetaInput): Promise<MetaCapiResult> {
  return sendMetaCapiEvent({
    eventName: "Lead",
    eventId: `lead:${input.leadId}`,
    email: input.email,
    phone: input.phone,
    clientIp: input.clientIp,
    userAgent: input.userAgent,
    fbc: input.fbc,
    fbp: input.fbp,
    sourceUrl: input.sourceUrl,
  });
}

/**
 * Purchase — a successful wallet top-up / plan payment. Resolves the agent's
 * email server-side and sends the same event id the browser pixel sends on the
 * payment-success return (`purchase:<stripe_session_id>`). Agency-only top-ups
 * without an agent are skipped because Meta needs a customer identifier.
 */
export async function trackPurchaseForPayment(payment: PaymentRow): Promise<MetaCapiResult> {
  if (!metaCapiEnabled()) return { sent: false, skipped: "disabled" };
  if (!payment.agent_id) return { sent: false, skipped: "no_agent" };
  let email: string | null = null;
  try {
    const row = await queryOne<{ email: string | null }>(
      `SELECT COALESCE(u.email, u2.email) AS email
         FROM app.agents a
         LEFT JOIN app.memberships m ON m.id = a.membership_id
         LEFT JOIN "user" u ON u.id = m.user_id
         LEFT JOIN "user" u2 ON u2.id = a.user_id
        WHERE a.id = $1`,
      [payment.agent_id],
    );
    email = row?.email ?? null;
  } catch {
    return { sent: false, skipped: "email_lookup_failed" };
  }
  if (!email) return { sent: false, skipped: "no_email" };
  return sendMetaCapiEvent({
    eventName: "Purchase",
    eventId: `purchase:${payment.stripe_session_id}`,
    email,
    valueCents: payment.amount_cents + (payment.fee_cents ?? 0),
    currency: payment.currency ?? "USD",
  });
}

export { requestMeta };
