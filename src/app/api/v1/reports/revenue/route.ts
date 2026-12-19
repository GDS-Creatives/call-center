import { apiHandler } from "@/server/api-utils";
import {
  getLegacySeries,
  parseReportFilters,
  resolveReportScope,
} from "@/server/services/reports";
import { okNoStore } from "../_http";

export const runtime = "nodejs";

/**
 * GET /api/v1/reports/revenue — daily PAID-invoice revenue from the canonical
 * reports service (admin-finance's paid-only definition; payouts for a
 * publisher's own scope).
 */
export const GET = apiHandler(async (req, context) => {
  const url = new URL(req.url);
  const filters = parseReportFilters(url.searchParams);
  const scope = await resolveReportScope(context);
  const rows = await getLegacySeries({ metric: "revenue", scope, filters });
  return okNoStore(rows);
});
