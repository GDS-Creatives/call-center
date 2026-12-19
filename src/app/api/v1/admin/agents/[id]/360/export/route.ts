import { NextResponse } from "next/server";
import { apiHandler, fail } from "@/server/api-utils";
import { toCsv } from "@/lib/csv";
import { toExcelBuffer } from "@/lib/excel";
import { exportAgent360 } from "@/server/services/agent-360";

export const runtime = "nodejs";

/**
 * GET /api/v1/admin/agents/[id]/360/export?tab=<tab>&format=csv|xlsx
 *
 * Same `agents:manage` guard (platform-admin only, no head elevation), same
 * server-resolved subject and same filters/ordering as the list route. Uses
 * E3's 5,000-row cap (`ADMIN_LOG_EXPORT_LIMIT`), the `X-Export-Truncated`
 * header, `Cache-Control: no-store`, the canonical CSV formula neutraliser and
 * the canonical XLSX writer (strings are written as strings, never formulas).
 */
export const GET = apiHandler(async (req, { params }) => {
  const { id } = await params;
  const url = new URL(req.url);
  const formatRaw = (url.searchParams.get("format") ?? "csv").toLowerCase();
  if (formatRaw !== "csv" && formatRaw !== "xlsx") {
    return fail(
      `Unsupported export format "${formatRaw}". Use format=csv or format=xlsx`,
      400,
    ) as unknown as NextResponse;
  }
  const format = formatRaw as "csv" | "xlsx";

  const searchParams = new URLSearchParams(url.searchParams);
  searchParams.delete("format");

  const result = await exportAgent360(id, searchParams);
  const filename = `agent-360-${result.tab}-${Date.now()}.${format}`;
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
}, { resource: "agents", action: "manage" });
