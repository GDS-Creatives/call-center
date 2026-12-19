import { apiHandler } from "@/server/api-utils";
import {
  getSummaryReport,
  parseReportFilters,
  resolveReportScope,
} from "@/server/services/reports";
import { okNoStore } from "../_http";

export const runtime = "nodejs";

/**
 * GET /api/v1/reports/summary — the legacy 5-field summary read by the admin
 * overview and agent home. It now delegates to the canonical reports service
 * so its numbers share ONE definition with the report host, and its scope is
 * the reports scope (an ordinary agent sees their own calls/revenue only —
 * never the agency's).
 */
export const GET = apiHandler(async (req, context) => {
  const url = new URL(req.url);
  const filters = parseReportFilters(url.searchParams);
  const scope = await resolveReportScope(context);
  const summary = await getSummaryReport({ scope, filters });
  return okNoStore(summary);
});
