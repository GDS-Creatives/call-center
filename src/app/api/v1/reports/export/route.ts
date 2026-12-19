import { apiHandler } from "@/server/api-utils";
import { buildReportExportResponse } from "../_http";

export const runtime = "nodejs";

/**
 * GET /api/v1/reports/export?tab=...&format=csv|xlsx&...
 *
 * Every tab exports through the SAME service call its table uses
 * (`getReportExport` → `getReport`), with the SAME filters, so the download
 * cannot disagree with the screen. 5,000-row cap + `X-Export-Truncated`,
 * formula-safe CSV (`toCsv`) and XLSX (`toExcelBuffer`), `Cache-Control:
 * no-store`.
 */
export const GET = apiHandler(async (req, context) => {
  return buildReportExportResponse(req, context);
});
