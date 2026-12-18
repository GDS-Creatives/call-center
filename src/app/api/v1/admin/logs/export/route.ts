import { NextResponse } from "next/server";
import { apiHandler, fail } from "@/server/api-utils";
import { toCsv } from "@/lib/csv";
import { toExcelBuffer } from "@/lib/excel";
import { exportAdminLogs, parseAdminLogFilters } from "@/server/services/admin-logs";

export const runtime = "nodejs";

export const GET = apiHandler(async (req) => {
  const url = new URL(req.url);
  const formatRaw = (url.searchParams.get("format") ?? "csv").toLowerCase();
  if (formatRaw !== "csv" && formatRaw !== "xlsx") {
    return fail(`Unsupported export format "${formatRaw}". Use format=csv or format=xlsx`, 400) as unknown as NextResponse;
  }
  const format = formatRaw as "csv" | "xlsx";

  const { filters } = parseAdminLogFilters(url.searchParams);
  const result = await exportAdminLogs(filters);
  const filename = `${filters.tab}-logs-export-${Date.now()}.${format}`;
  const truncatedHeaders: Record<string, string> = result.truncated
    ? { "X-Export-Truncated": "true" }
    : {};

  if (format === "xlsx") {
    const buffer = await toExcelBuffer(result.rows, result.columns);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        ...truncatedHeaders,
      },
    });
  }

  const csv = toCsv(result.rows, result.columns);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      ...truncatedHeaders,
    },
  });
}, { resource: "logs", action: "manage" });
