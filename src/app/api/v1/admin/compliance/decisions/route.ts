import { z } from "zod";
import { apiHandler, ok } from "@/server/api-utils";
import { clientIpDetails } from "@/server/rate-limit";
import { validate } from "@/server/validate";
import { decideIdentityVerification } from "@/server/services/identity-compliance";

const decideSchema = z.object({
  id: z.string().uuid(),
  action: z.enum(["approve", "override"]),
  status: z.enum(["approved", "declined"]).optional(),
  reason: z.string().max(500).optional().nullable(),
});

/**
 * POST /api/v1/admin/compliance/decisions — approve or override a queued
 * verification. An override requires a reason; both write an
 * `app.audit_logs` row in the same transaction as the verdict change.
 */
export const POST = apiHandler(async (req, context) => {
  const body = validate(decideSchema, await req.json());
  const ip = clientIpDetails(req);

  const result = await decideIdentityVerification({
    id: body.id,
    action: body.action,
    status: body.status,
    reason: body.reason ?? null,
    actorUserId: context.user?.id ?? null,
    ip: ip.ip === "unknown" ? null : ip.ip,
    userAgent: req.headers.get("user-agent"),
  });
  return ok(
    result,
    result.action === "override"
      ? "Identity verification overridden and audited"
      : "Identity verification approved and audited",
  );
}, { resource: "agents", action: "manage" });
