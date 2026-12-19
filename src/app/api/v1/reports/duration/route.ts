import { apiHandler } from "@/server/api-utils";
import {
  getLegacySeries,
  parseReportFilters,
  resolveReportScope,
} from "@/server/services/reports";
import { okNoStore } from "../_http";

export const runtime = "nodejs";

/** GET /api/v1/reports/duration — daily average connected duration from the canonical reports service. */
export const GET = apiHandler(async (req, context) => {
  const url = new URL(req.url);
  const filters = parseReportFilters(url.searchParams);
  const scope = await resolveReportScope(context);
  const rows = await getLegacySeries({ metric: "duration", scope, filters });
  return okNoStore(rows);
});
