import { apiHandler, paginated } from "@/server/api-utils";
import { listAdminLogs, parseAdminLogFilters } from "@/server/services/admin-logs";

/**
 * GET /api/v1/admin/logs — Phase E3 platform log centre.
 *
 * The `logs:manage` permission is intentionally matrix-only. Agency heads
 * are agents with an elevation flag, and they receive no elevation here.
 */
export const GET = apiHandler(async (req) => {
  const url = new URL(req.url);
  const { filters } = parseAdminLogFilters(url.searchParams);
  const result = await listAdminLogs(filters);
  return paginated(result.rows, result.pagination);
}, { resource: "logs", action: "manage" });
