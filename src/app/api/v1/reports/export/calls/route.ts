import { apiHandler } from "@/server/api-utils";
import { buildReportExportResponse } from "../../_http";

export const runtime = "nodejs";

/**
 * GET /api/v1/reports/export/calls — the pre-F1 endpoint, kept working but
 * FIXED. Its four defects were: an admin's `agency_id = NULL` filter produced
 * an empty file, the range was hard-coded to 30 days, revenue summed every
 * invoice status instead of paid-only, and there was no row cap or
 * `X-Export-Truncated` signal.
 *
 * It now delegates to the canonical export: the Calls tab's own service call
 * (`getReportExport` → `getReport`) under the caller's scope, honouring the
 * selected range and filters, capped at 5,000 rows with the truncation
 * header, formula-safe CSV, XLSX via `toExcelBuffer`, and `Cache-Control:
 * no-store`.
 */
export const GET = apiHandler(async (req, context) => {
  return buildReportExportResponse(req, context, "calls");
});
