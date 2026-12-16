import { NextResponse } from "next/server";
import { apiHandler, fail } from "@/server/api-utils";
import { toCsv } from "@/lib/csv";
import { toExcelBuffer } from "@/lib/excel";
import {
  buildFinanceExportRows,
  EXPORT_COLUMNS,
  exportFinanceRows,
  parseFinanceFilters,
} from "@/server/services/admin-finance";

export const runtime = "nodejs";

/**
 * GET /api/v1/admin/finance/export — Phase D5 admin money export.
 *
 * This endpoint deliberately requires `wallet:manage`, not `wallet:view`.
 * The export spans the platform-wide ledger, invoices, fees, and payments;
 * `view` would let an agent download money records they may not read.
 */
export const GET = apiHandler(async (req) => {
  const url = new URL(req.url);
  const formatRaw = (url.searchParams.get("format") ?? "csv").toLowerCase();
  if (formatRaw !== "csv" && formatRaw !== "xlsx") {
    return fail(`Unsupported export format "${formatRaw}". Use format=csv or format=xlsx`, 400) as unknown as NextResponse;
  }
  const format = formatRaw as "csv" | "xlsx";

  const { filters } = parseFinanceFilters(url.searchParams);
  const { rows: rawRows, truncated } = await exportFinanceRows(filters);
  const rows = buildFinanceExportRows(filters.view, rawRows);
  const columns = EXPORT_COLUMNS[filters.view];
  const filename = `${filters.view}-export-${Date.now()}.${format}`;

  // A capped download must say so. An admin who exports a 40,000-row ledger
  // and receives 5,000 rows with no signal would act on a partial picture.
  const truncatedHeaders: Record<string, string> = truncated ? { "X-Export-Truncated": "true" } : {};

  if (format === "xlsx") {
    const buffer = await toExcelBuffer(rows, columns);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        ...truncatedHeaders,
      },
    });
  }

  const csv = toCsv(rows, columns);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      ...truncatedHeaders,
    },
  });
}, { resource: "wallet", action: "manage" });
