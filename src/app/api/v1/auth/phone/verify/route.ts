import { apiHandler, fail, ok } from "@/server/api-utils";
import { verifyPhoneOtpSchema } from "@/server/validate/phone-otp";
import { verifyPhoneOtp } from "@/server/services/phone-otp";

export const runtime = "nodejs";

export const POST = apiHandler(async (req, context) => {
  const parsed = verifyPhoneOtpSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return fail(parsed.error.issues[0]?.message ?? "Enter the six-digit code.", 400);
  }

  const result = await verifyPhoneOtp(context.user!.id, parsed.data.code);
  if (!result.verified) {
    return fail(
      result.message ?? "That code is not correct",
      400,
      [`Attempts remaining: ${result.attemptsRemaining}`],
    );
  }
  return ok({ verified: true });
});
