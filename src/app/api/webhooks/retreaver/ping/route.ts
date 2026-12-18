import { NextResponse } from "next/server";
import { evaluatePing } from "@/server/services/ping-evaluator";
import { isValidRetreaverToken } from "@/server/services/retreaver";
import { recordWebhookDelivery } from "@/server/services/webhook-log";

export const runtime = "nodejs";

/**
 * Retreaver Ping-Post entry point. The publisher sends a ping before
 * forwarding the call; we respond accept/reject within the ping window.
 * Tolerant parameter parsing covers the common Retreaver field variants.
 *
 * Every ping leaves a delivery row — the authorised ones AND the rejected
 * ones. An unauthorised ping is exactly the fraud signal the log centre is
 * for.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  // The shared token check — the same one the webhook service uses.
  if (!isValidRetreaverToken(url.searchParams.get("token"))) {
    await recordWebhookDelivery({
      request,
      source: "retreaver",
      errored: true,
      actedOn: false,
      // The token was not accepted, so nothing the caller sent may be
      // treated as verified.
      verified: false,
      eventType: "ping",
      responseCode: 401,
      payload: queryFields(url),
    }).catch(() => undefined);
    return NextResponse.json({ status: "rejected", reason: "unauthorized" }, { status: 401 });
  }

  const caller =
    url.searchParams.get("caller_phone_number") ??
    url.searchParams.get("phone_number") ??
    url.searchParams.get("caller_number") ?? null;
  const did =
    url.searchParams.get("inbound_number") ??
    url.searchParams.get("target_number") ??
    url.searchParams.get("did") ?? "";

  const result = await evaluatePingGuarded(request, url, { did, caller });

  const response =
    result.decision === "reject"
      ? NextResponse.json(
          {
            status: "rejected",
            reason: result.reason,
            state: result.state ?? undefined,
            campaign_id: result.campaignId ?? undefined,
          },
          { status: 200 },
        )
      : NextResponse.json(
          {
            status: "accepted",
            state: result.state ?? undefined,
            campaign_id: result.campaignId,
            agent_id: result.agentId,
          },
          { status: 200 },
        );

  await recordWebhookDelivery({
    request,
    source: "retreaver",
    // A rejected PING is not an error: the ping protocol answers 200 with a
    // rejection, and the publisher acts on the body. Only an unauthorised
    // ping is an error.
    errored: false,
    actedOn: true,
    verified: true,
    eventType: "ping",
    responseCode: response.status,
    payload: queryFields(url),
    relatedType: result.campaignId ? "campaign" : null,
    relatedId: result.campaignId ?? null,
    agentId: result.decision === "accept" ? result.agentId : null,
    // A REJECTED ping still knows its campaign's agency once the campaign
    // was resolved — and the evidence row is tenant-scoped, so a rejection
    // without its agency id would be invisible to an agency-scoped reader.
    agencyId: result.agencyId ?? null,
  }).catch(() => undefined);

  return response;
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  let body: Record<string, unknown> = {};
  let rawBody: string | null = null;
  try {
    // Read the bytes once, then parse them: the raw bytes are the hash's
    // input and the parsed object is the allowlisted fragment's input.
    rawBody = await request.text();
    const parsed = JSON.parse(rawBody);
    // A JSON body that is not an OBJECT (`null`, an array, a bare string) is
    // treated as an empty body. This is a DELIBERATE, DOCUMENTED change to
    // the provider-facing behaviour: before the evidence writer existed,
    // `body = await request.json()` assigned `null` to `body` and the next
    // line (`body.token`) threw, so a `null` body produced an unhandled 500.
    // A malformed body now produces the same controlled 401 as a missing
    // token — the publisher is told it is unauthorized instead of being
    // answered with a server error.
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    // fall back to query params only
  }

  const token =
    url.searchParams.get("token") ??
    (typeof body.token === "string" ? body.token : null);
  if (!isValidRetreaverToken(token)) {
    await recordWebhookDelivery({
      request,
      source: "retreaver",
      errored: true,
      actedOn: false,
      verified: false,
      eventType: "ping",
      responseCode: 401,
      rawBody,
      payload: { ...queryFields(url), ...body },
    }).catch(() => undefined);
    return NextResponse.json({ status: "rejected", reason: "unauthorized" }, { status: 401 });
  }

  const pick = (...keys: string[]): string | null => {
    for (const key of keys) {
      const q = url.searchParams.get(key);
      if (q) return q;
      const b = body[key];
      if (typeof b === "string" && b) return b;
    }
    return null;
  };

  const caller = pick("caller_phone_number", "phone_number", "caller_number");
  const did = pick("inbound_number", "target_number", "did") ?? "";

  const result = await evaluatePingGuarded(request, url, { did, caller }, rawBody, body);

  const response =
    result.decision === "reject"
      ? NextResponse.json(
          {
            status: "rejected",
            reason: result.reason,
            state: result.state ?? undefined,
            campaign_id: result.campaignId ?? undefined,
          },
          { status: 200 },
        )
      : NextResponse.json(
          {
            status: "accepted",
            state: result.state ?? undefined,
            campaign_id: result.campaignId,
            agent_id: result.agentId,
          },
          { status: 200 },
        );

  await recordWebhookDelivery({
    request,
    source: "retreaver",
    errored: false,
    actedOn: true,
    verified: true,
    eventType: "ping",
    responseCode: response.status,
    rawBody,
    payload: { ...queryFields(url), ...body },
    relatedType: result.campaignId ? "campaign" : null,
    relatedId: result.campaignId ?? null,
    agentId: result.decision === "accept" ? result.agentId : null,
    // A REJECTED ping still knows its campaign's agency once the campaign
    // was resolved — and the evidence row is tenant-scoped, so a rejection
    // without its agency id would be invisible to an agency-scoped reader.
    agencyId: result.agencyId ?? null,
  }).catch(() => undefined);

  return response;
}

/**
 * Evaluate the ping, and make sure a FAILURE still leaves a row.
 *
 * `evaluatePing` reads the database. If it throws, the ping must still be
 * recorded as an error delivery — a delivery with no evidence at all is the
 * one hole this feature exists to close. The original error is rethrown, so
 * the provider's response is unchanged.
 */
async function evaluatePingGuarded(
  request: Request,
  url: URL,
  args: { did: string; caller: string | null },
  rawBody: string | null = null,
  body: Record<string, unknown> = {},
) {
  try {
    return await evaluatePing(args);
  } catch (error) {
    await recordWebhookDelivery({
      request,
      source: "retreaver",
      errored: true,
      actedOn: false,
      verified: true,
      eventType: "ping",
      responseCode: 500,
      rawBody,
      payload: { ...queryFields(url), ...body },
    }).catch(() => undefined);
    throw error;
  }
}

/**
 * The query parameters, with the shared secret removed.
 *
 * The token is dropped here as well as by the redaction allowlist: the
 * secret is never read twice.
 */
function queryFields(url: URL): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const [key, value] of url.searchParams) {
    if (key === "token") continue;
    fields[key] = value;
  }
  return fields;
}
