import { apiHandler } from "@/server/api-utils";
import { getReport, parseReportSearch, resolveReportScope } from "@/server/services/reports";
import { okNoStore } from "../_http";

export const runtime = "nodejs";

/**
 * GET /api/v1/reports/report?tab=overview|calls|revenue|agents|publishers&...
 *
 * The five-tab host's single list endpoint. It returns the same
 * `{ columns, rows, summary, truncated }` the export serialises, scoped by
 * `resolveReportScope` (admin = every agency, head = own agency, agent = own
 * calls, publisher = own calls and payouts). The scope guard is the service's
 * own — publisher access is a scoped read, never a management permission.
 */
export const GET = apiHandler(async (req, context) => {
  const url = new URL(req.url);
  const { tab, filters } = parseReportSearch(url.searchParams);
  const scope = await resolveReportScope(context);
  const report = await getReport({ tab, filters, scope });
  return okNoStore(report);
});
