import { NextResponse } from "next/server";
import { fail, ok } from "@/server/api-utils";
import { toCsv } from "@/lib/csv";
import { toExcelBuffer } from "@/lib/excel";
import {
  getReportExport,
  parseReportSearch,
  resolveReportScope,
  type ReportAuthContext,
} from "@/server/services/reports";
import type { ReportTab } from "@/domain/reports";

/** Report data is per-viewer and must never be stored by a shared cache. */
export function okNoStore<T>(data: T, message = "Success"): NextResponse {
  const response = ok(data, message);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/**
 * The ONE export implementation.
 *
 * Every tab's export (and the legacy `/reports/export/calls` path) calls this:
 * it resolves the caller's scope, calls `getReportExport` — which calls the
 * SAME `getReport()` the tab's table uses — and serialises those exact rows
 * and columns. The spreadsheet-formula neutraliser (`toCsv`), the 5,000-row
 * cap + `X-Export-Truncated` signal, XLSX via `toExcelBuffer`, and
 * `Cache-Control: no-store` all live here so no tab can forget one.
 */
export async function buildReportExportResponse(
  req: Request,
  context: ReportAuthContext,
  forcedTab?: ReportTab,
): Promise<NextResponse> {
  const url = new URL(req.url);
  const formatRaw = (url.searchParams.get("format") ?? "csv").toLowerCase();
  if (formatRaw !== "csv" && formatRaw !== "xlsx") {
    return fail(
      `Unsupported export format "${formatRaw}". Use format=csv or format=xlsx`,
      400,
    ) as unknown as NextResponse;
  }
  const format = formatRaw as "csv" | "xlsx";

  const parsed = parseReportSearch(url.searchParams);
  const tab = forcedTab ?? parsed.tab;
  const scope = await resolveReportScope(context);
  const file = await getReportExport({ tab, filters: parsed.filters, scope });

  const filename = `${file.filenameStem}-${Date.now()}.${format}`;
  const truncatedHeaders: Record<string, string> = file.truncated
    ? { "X-Export-Truncated": "true" }
    : {};

  if (format === "xlsx") {
    const buffer = await toExcelBuffer(file.rows, file.columns);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        ...truncatedHeaders,
      },
    });
  }

  const csv = toCsv(file.rows, file.columns);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      ...truncatedHeaders,
    },
  });
}
