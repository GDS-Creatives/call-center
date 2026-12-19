import { NextResponse } from "next/server";
import {
  DIDIT_SESSION_STATUS_WEBHOOK_TYPE,
  canApplyIdentityVerificationEvent,
  identityVerificationEnabled,
  mapDiditStatusToIdentityStatus,
  redactDiditDecision,
} from "@/domain/identity-verification";
import { verifyDiditWebhookSignature } from "@/domain/providers/didit";
import {
  applyVerificationDecision,
  findVerificationBySessionId,
} from "@/server/repositories/identity-verifications";
import { getIdentityVerificationRuntime } from "@/server/services/identity-verification-settings";
import { recordWebhookDelivery } from "@/server/services/webhook-log";

export const runtime = "nodejs";

/**
 * G1 — the Didit identity-verification webhook.
 *
 * ORDER OF OPERATIONS (the E2 evidence rules):
 *   1. OFF (env flag off OR settings toggle off) → 404, nothing written.
 *   2. Signature FIRST — X-Signature-V2 (canonical JSON) or X-Signature
 *      (raw bytes), plus the X-Timestamp 300-second replay guard. During a
 *      signing-secret rotation the `-Previous` headers are accepted when a
 *      previous secret is configured.
 *   3. An UNVERIFIED delivery is recorded as an ERROR delivery with NO event
 *      id (so it never touches `app.webhook_event_keys`) and never changes
 *      identity state.
 *   4. Only a verified `status.updated` (session-status) delivery dispatches
 *      a verdict: it writes the approved / declined / review / expired verdict
 *      (a REDACTED decision only — never a document or raw PII) when the row
 *      is newer than the stored one. Any other verified Didit event family
 *      (user.status.updated, business.status.updated, data.updated, …) is
 *      recorded as ignored evidence (`actedOn: false`) and never changes
 *      identity state. Every verified delivery leaves an `app.webhook_events`
 *      row — including a declined one, because that is the fraud signal.
 */

function parseForRedaction(rawBody: string): unknown {
  try {
    return JSON.parse(rawBody);
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  // OFF → today's behaviour: the route does not exist and nothing is written.
  if (!identityVerificationEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let runtime;
  try {
    runtime = await getIdentityVerificationRuntime();
  } catch (error) {
    console.warn("[didit-webhook] settings read failed:", String(error).slice(0, 160));
    return NextResponse.json({ error: "Temporarily unavailable" }, { status: 503 });
  }
  if (!runtime.enabled) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // The raw body is read ONCE: it is both the hash input and the signature input.
  let rawBody: string | null = null;
  let bodyReadFailed = false;
  try {
    rawBody = await request.text();
  } catch {
    bodyReadFailed = true;
  }

  const secret = runtime.webhookSecret;
  if (!secret) {
    console.warn("[didit-webhook] webhook secret is not configured — delivery refused");
    await recordWebhookDelivery({
      request,
      source: "didit",
      errored: true,
      actedOn: false,
      verified: false,
      eventType: null,
      providerEventId: null,
      responseCode: 503,
      rawBody: null,
      payload: null,
      headers: request.headers,
    }).catch(() => undefined);
    return NextResponse.json({ error: "Webhook not configured" }, { status: 503 });
  }

  if (bodyReadFailed || rawBody === null) {
    await recordWebhookDelivery({
      request,
      source: "didit",
      errored: true,
      actedOn: false,
      verified: false,
      eventType: null,
      providerEventId: null,
      responseCode: 401,
      rawBody: null,
      payload: null,
      headers: request.headers,
    }).catch(() => undefined);
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const check = verifyDiditWebhookSignature({
    rawBody,
    headers: request.headers,
    secret,
    previousSecret: runtime.webhookSecretPrevious ?? null,
  });
  if (!check.ok) {
    const status = check.reason === "stale_timestamp" ? 400 : 401;
    // The body is UNVERIFIED: it may never claim an event id and it never
    // touches identity state. The allowlisted fragment + payload hash still
    // prove exactly what was sent.
    await recordWebhookDelivery({
      request,
      source: "didit",
      errored: true,
      actedOn: false,
      verified: false,
      eventType: null,
      providerEventId: null,
      responseCode: status,
      rawBody,
      payload: parseForRedaction(rawBody),
      headers: request.headers,
    }).catch(() => undefined);
    return NextResponse.json(
      { error: check.reason === "stale_timestamp" ? "Stale timestamp" : "Invalid signature" },
      { status },
    );
  }

  const parsed = parseForRedaction(rawBody);
  const event =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  if (!event) {
    await recordWebhookDelivery({
      request,
      source: "didit",
      errored: true,
      actedOn: false,
      verified: true,
      eventType: null,
      providerEventId: null,
      responseCode: 400,
      rawBody,
      payload: null,
      headers: request.headers,
    }).catch(() => undefined);
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const sessionId = typeof event.session_id === "string" ? event.session_id.trim() : "";
  const webhookType = typeof event.webhook_type === "string" ? event.webhook_type : null;
  const providerEventId = typeof event.event_id === "string" ? event.event_id : null;
  // Dispatch on webhook_type: ONLY the session-status family carries a
  // verification verdict. Any other verified Didit event family is recorded
  // as ignored evidence and never touches identity state.
  const isSessionStatusEvent = webhookType === DIDIT_SESSION_STATUS_WEBHOOK_TYPE;
  const mappedStatus = isSessionStatusEvent ? mapDiditStatusToIdentityStatus(event.status) : null;
  // The REDACTED verdict summary only — never the raw Didit decision.
  const decision = redactDiditDecision(event);
  const eventCreatedAt = typeof decision?.created_at === "number" ? decision.created_at : null;

  let target: {
    id: string;
    agent_id: string | null;
    agency_id: string | null;
    status: string;
  } | null = null;
  let actedOn = false;

  try {
    if (isSessionStatusEvent && sessionId) {
      const existing = await findVerificationBySessionId(sessionId);
      if (existing) {
        target = existing;
        if (
          mappedStatus &&
          canApplyIdentityVerificationEvent({
            currentStatus: existing.status,
            storedEventCreatedAt: existing.decision_created_at ?? null,
            adminOverride: existing.admin_override === true,
            nextStatus: mappedStatus,
            nextEventCreatedAt: eventCreatedAt,
          })
        ) {
          const updated = await applyVerificationDecision({
            sessionId,
            status: mappedStatus,
            decision,
            eventCreatedAt,
          });
          if (updated) {
            target = updated;
            actedOn = true;
          }
        }
      }
    }
  } catch (error) {
    console.warn("[didit-webhook] verdict write failed:", String(error).slice(0, 160));
    await recordWebhookDelivery({
      request,
      source: "didit",
      errored: true,
      actedOn,
      verified: true,
      eventType: webhookType,
      providerEventId,
      responseCode: 500,
      rawBody,
      payload: event,
      headers: request.headers,
      relatedType: target?.id ? "identity_verification" : null,
      relatedId: target?.id ?? null,
      agentId: target?.agent_id ?? null,
      agencyId: target?.agency_id ?? null,
    }).catch(() => undefined);
    return NextResponse.json({ error: "Verdict could not be recorded" }, { status: 500 });
  }

  // Every verified delivery leaves evidence — including a declined verdict
  // (that is the fraud signal) and one for an unknown session. The agent /
  // agency identity comes from the matched verification row.
  await recordWebhookDelivery({
    request,
    source: "didit",
    errored: false,
    actedOn,
    verified: true,
    eventType: webhookType,
    providerEventId,
    responseCode: 200,
    rawBody,
    payload: event,
    headers: request.headers,
    relatedType: target?.id ? "identity_verification" : null,
    relatedId: target?.id ?? null,
    agentId: target?.agent_id ?? null,
    agencyId: target?.agency_id ?? null,
  }).catch(() => undefined);

  return NextResponse.json({ received: true });
}
