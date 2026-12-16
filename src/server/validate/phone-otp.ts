import { z } from "zod";

export const sendPhoneOtpSchema = z.object({
  phone: z.string().trim().min(1, "Enter a mobile number.").max(32, "Enter a valid mobile number."),
});

export const verifyPhoneOtpSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "Enter the six-digit code."),
});

/**
 * Validated envelope for a Telnyx messaging webhook. Known lifecycle events
 * are parsed more strictly by the route; unknown event types are still valid
 * envelopes and must be acknowledged.
 */
export const telnyxMessagingEventSchema = z.object({
  data: z.object({
    id: z.string().min(1),
    event_type: z.string().min(1),
    payload: z.object({
      id: z.string().min(1),
      to: z.array(z.object({
        phone_number: z.string().optional(),
        status: z.string().min(1),
      })).min(1),
      errors: z.array(z.object({
        code: z.string().optional(),
        title: z.string().optional(),
        detail: z.string().optional(),
      })).optional(),
    }).passthrough(),
  }).passthrough(),
  meta: z.object({
    attempt: z.union([z.literal(1), z.literal(2)]).optional(),
  }).passthrough().optional(),
}).passthrough();

export const telnyxMessagingEnvelopeSchema = z.object({
  data: z.object({
    id: z.string().min(1),
    event_type: z.string().min(1),
  }).passthrough(),
  meta: z.object({
    attempt: z.union([z.literal(1), z.literal(2)]).optional(),
  }).passthrough().optional(),
}).passthrough();

export type TelnyxMessagingEventPayload = z.infer<typeof telnyxMessagingEventSchema>;
export type TelnyxMessagingEnvelope = z.infer<typeof telnyxMessagingEnvelopeSchema>;
