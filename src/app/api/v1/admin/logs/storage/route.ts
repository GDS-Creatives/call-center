import { apiHandler, ok } from "@/server/api-utils";
import { getLogStorageStatus } from "@/server/services/log-maintenance";

export const runtime = "nodejs";

/**
 * GET /api/v1/admin/logs/storage — Phase E5 read-only log storage status for
 * the admin log centre's storage panel.
 *
 * Returns the log-table sizes (access_logs, webhook_events, total), the
 * configured budget and the used percentage, the retention window, and an
 * explicit `budget_configured: false` state when no budget is configured
 * (there is no denominator without one, so there is no percentage and no
 * alert). Read-only: the alert is written by the daily worker, never by a
 * browser request.
 *
 * The `logs:manage` permission is matrix-only, the same guard the list and
 * export routes use — platform admin only; agency heads are never elevated.
 */
export const GET = apiHandler(async () => {
  const status = await getLogStorageStatus();
  const response = ok(status);
  response.headers.set("Cache-Control", "no-store");
  return response;
}, { resource: "logs", action: "manage" });
