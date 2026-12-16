import { fail, ok, publicApiHandler } from "@/server/api-utils";
import { verifyTelnyxWebhook } from "@/domain/providers/telnyx-messaging";
import { applyTelnyxMessagingEvent } from "@/server/services/phone-otp";
import {
  telnyxMessagingEnvelopeSchema,
  telnyxMessagingEventSchema,
} from "@/server/validate/phone-otp";

export const runtime = "nodejs";

const TELNYX_LIFECYCLE_EVENTS = new Set(["message.sent", "message.finalized"]);

export const POST = publicApiHandler(async (req) => {
  const publicKey = process.env.TELNYX_PUBLIC_KEY?.trim();
  if (!publicKey) {
    return fail("Telnyx webhook verification is not configured", 503);
  }

  // Verification must use the exact bytes received. Never parse or
  // re-serialize the body before checking the Ed25519 signature.
  const rawBody = await req.text();
  if (!verifyTelnyxWebhook(rawBody, req.headers, publicKey)) {
    return fail("Invalid webhook signature", 401);
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return fail("Invalid webhook payload", 400);
  }

  const envelope = telnyxMessagingEnvelopeSchema.safeParse(json);
  if (!envelope.success) {
    return fail("Invalid webhook payload", 400);
  }
  const eventType = envelope.data.data.event_type;
  if (!TELNYX_LIFECYCLE_EVENTS.has(eventType)) {
    // Verified but unknown events are acknowledged so Telnyx does not retry
    // forever. They are intentionally not applied to verification state.
    return ok({ acknowledged: true });
  }

  const event = telnyxMessagingEventSchema.safeParse(json);
  if (!event.success) {
    return fail("Invalid webhook payload", 400);
  }
  const recipient = event.data.data.payload.to[0];
  const errorCode = event.data.data.payload.errors?.[0]?.code;

  await applyTelnyxMessagingEvent({
    eventId: event.data.data.id,
    eventType,
    providerMessageId: event.data.data.payload.id,
    status: recipient.status,
    attempt: event.data.meta?.attempt ?? 1,
    errorCode,
    destination: recipient.phone_number,
  });
  return ok({ acknowledged: true });
});
