import { apiHandler, ok } from "@/server/api-utils";
import { phoneVerificationStatus } from "@/server/services/phone-otp";

export const runtime = "nodejs";

export const GET = apiHandler(async (_req, context) => {
  const status = await phoneVerificationStatus(context.user!.id);
  return ok(status);
});
