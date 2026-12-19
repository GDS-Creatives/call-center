import { apiHandler, ok } from "@/server/api-utils";
import { listIdentityComplianceQueue } from "@/server/services/identity-compliance";

/**
 * GET /api/v1/admin/compliance — the G1 Compliance queue.
 *
 * Matrix-only (`agents:manage`): agency heads are agents with an elevation
 * flag and receive NO elevation here, exactly like the log centre.
 */
export const GET = apiHandler(async () => {
  const rows = await listIdentityComplianceQueue();
  return ok(rows);
}, { resource: "agents", action: "manage" });
