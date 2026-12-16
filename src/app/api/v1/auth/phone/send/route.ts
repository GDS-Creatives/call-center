import { apiHandler, fail, ok } from "@/server/api-utils";
import { sendPhoneOtpSchema } from "@/server/validate/phone-otp";
import { issuePhoneOtp, PhoneOtpError } from "@/server/services/phone-otp";
import { SmsSendError } from "@/domain/providers/sms";

export const runtime = "nodejs";

export const POST = apiHandler(async (req, context) => {
  const parsed = sendPhoneOtpSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return fail(parsed.error.issues[0]?.message ?? "Enter a valid mobile number.", 400);
  }

  try {
    const result = await issuePhoneOtp(context.user!.id, parsed.data.phone, "signup");
    return ok({
      sent: true,
      expiresAt: result.expiresAt,
      sendsRemaining: result.sendsRemaining,
      retryAfterSeconds: result.retryAfterSeconds,
    });
  } catch (error) {
    if (error instanceof PhoneOtpError) {
      return fail(error.userMessage, error.status, error.retryAfterSeconds
        ? [`Retry after ${error.retryAfterSeconds} seconds`]
        : undefined);
    }
    if (error instanceof SmsSendError) {
      const status = error.code === "TELNYX_RECIPIENT_OPTED_OUT"
        ? 400
        : error.code === "TELNYX_RATE_LIMITED"
          ? 429
          : error.code === "TELNYX_NOT_CONFIGURED"
            ? 503
            : 502;
      return fail(error.userMessage, status, error.retryAfterSeconds
        ? [`Retry after ${error.retryAfterSeconds} seconds`]
        : undefined);
    }
    throw error;
  }
});
