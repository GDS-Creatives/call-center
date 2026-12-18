import { publicApiHandler, ok } from "@/server/api-utils";
import { handleRetreaverWebhook, isValidRetreaverToken } from "@/server/services/retreaver";
import { recordWebhookDelivery, safeEventType } from "@/server/services/webhook-log";
import type { NextResponse } from "next/server";

export const POST = publicApiHandler(async (req) => {
  // The body is read from a CLONE: the service below reads the original
  // request itself, and a Request body can only be consumed once.
  const rawBody = await req.clone().text().catch(() => "");

  // The provider's call uuid, read from the same places the service reads
  // it. It is the delivery's identity — the Retreaver event id.
  const url = new URL(req.url);
  const bodyFields = parseFields(rawBody);
  const providerEventId =
    url.searchParams.get("uuid") ??
    (typeof bodyFields.uuid === "string" && bodyFields.uuid ? bodyFields.uuid : null);

  // The token check comes from the SERVICE, so there is exactly one
  // comparison of the shared secret in the codebase. It decides whether the
  // delivery was authenticated — and an unauthenticated body may never claim
  // a provider event id.
  const authenticated = isValidRetreaverToken(url.searchParams.get("token"));

  // The event type is the CALLER'S CLAIM until the token is accepted. An
  // unverified body must not be able to write whatever it likes into the
  // evidence row, so an unauthenticated delivery carries a fixed type and
  // a verified one carries the claim only if it is a safe token.
  const claimedEventType = safeEventType(
    typeof bodyFields.status === "string" ? bodyFields.status : null,
  );
  const eventType = authenticated ? (claimedEventType ?? "webhook") : "webhook";

  let actedOn = false;
  let response: NextResponse;
  let agencyId: string | null = null;
  let campaignId: string | null = null;
  let agentId: string | null = null;

  try {
    const result = await handleRetreaverWebhook(req);
    actedOn = result.stored;
    agencyId = result.agencyId;
    campaignId = result.campaignId;
    agentId = result.agentId;
    // The provider-facing body is EXACTLY what it was before the evidence
    // writer existed — `{ stored: boolean }`. The resolved ids are for the
    // evidence row only; they are never sent to Retreaver.
    response = ok({ stored: result.stored });
  } catch (error) {
    // The service throws on a bad token and on a missing uuid. The route's
    // existing behaviour is preserved exactly: the error propagates and the
    // shared API wrapper turns it into the response it always did (500 for a
    // plain Error).
    await recordWebhookDelivery({
      request: req,
      source: "retreaver",
      errored: true,
      actedOn: false,
      // The body was authenticated iff the token was accepted, so a failure
      // AFTER a valid token may still claim its event id — that is the
      // delivery we could not process, and the evidence must name it.
      verified: authenticated,
      eventType,
      providerEventId: authenticated ? providerEventId : null,
      responseCode: 500,
      rawBody,
      payload: bodyFields,
      headers: req.headers,
    }).catch(() => undefined);
    throw error;
  }

  await recordWebhookDelivery({
    request: req,
    source: "retreaver",
    errored: false,
    actedOn,
    verified: authenticated,
    eventType,
    providerEventId: authenticated ? providerEventId : null,
    responseCode: response.status,
    rawBody,
    payload: bodyFields,
    headers: req.headers,
    relatedType: campaignId ? "campaign" : null,
    relatedId: campaignId,
    agentId,
    agencyId,
  }).catch(() => undefined);

  return response;
});

/** Parse a raw body into a flat field bag. Never throws. */
function parseFields(rawBody: string): Record<string, unknown> {
  if (!rawBody) return {};
  try {
    const parsed = JSON.parse(rawBody);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
