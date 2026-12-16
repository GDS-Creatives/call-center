import { apiHandler, fail } from "@/server/api-utils";
import { listRecentAdjustments, type AdjustmentAuditRow } from "@/server/services/admin-credits";
import { NextResponse } from "next/server";
import { toCsv } from "@/lib/csv";
import { toExcelBuffer } from "@/lib/excel";
import { formatCents } from "@/lib/format";

export const runtime = "nodejs";

/**
 * Admin › Payments › Credits — CSV / XLSX export of the adjustments trail.
 *
 * The Phase D5 gate is "every tab has filters + export". This route exports
 * EXACTLY what the Credits tab shows: the same trail, the same
 * `agency_id` / `agent_id` filters, the same rows. It reads the D3 service
 * (`listRecentAdjustments`) and writes nothing — the ledger and the audit
 * trail are untouched by an export.
 *
 * Platform admins only (`wallet:manage`), exactly like the trail route it
 * mirrors.
 */

/** `listRecentAdjustments` clamps its own limit to 200 rows per page. */
const PAGE_SIZE = 200;

/**
 * The cap on an exported trail. A trail is a human-scale artefact; a cap
 * keeps one request from pulling an unbounded audit table into memory. The
 * response says when the cap was hit (see `X-Export-Truncated`) so nobody
 * mistakes a capped file for the whole trail.
 */
const EXPORT_ROW_CAP = 5000;

/** A hard stop on the paging loop, independent of the row cap. */
const MAX_PAGES = 100;

/** A uuid, in the canonical 8-4-4-4-12 form. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Read a uuid filter.
 *
 * The filters are compared against a uuid column, so a value that is not a
 * uuid is a CLIENT mistake — it must be a 400 with the offending parameter
 * named, not a database error (a 500) from the cast. The export route
 * applies the SAME rule as the trail route it mirrors, so a filter that the
 * tab refuses is also refused by the file download.
 */
function readUuidFilter(
  url: URL,
  name: "agency_id" | "agent_id",
): { ok: true; value: string | undefined } | { ok: false; message: string } {
  const raw = url.searchParams.get(name);
  if (raw === null || raw.trim() === "") return { ok: true, value: undefined };
  const value = raw.trim();
  if (!UUID_PATTERN.test(value)) {
    return {
      ok: false,
      message: `The \`${name}\` filter must be a uuid — "${value}" is not one.`,
    };
  }
  return { ok: true, value };
}

interface CreditsExportRow extends Record<string, unknown> {
  created_at: string;
  agency_name: string;
  agent_name: string;
  amount: string;
  amount_cents: number | null;
  entry_type: string;
  reason: string;
  balance_after: string;
  balance_after_cents: number | null;
  actor_name: string;
  ip_address: string;
  ip_source: string;
  ip_trusted: string;
  user_agent: string;
  wallet_entry_id: string;
  source: string;
  audit_id: string;
}

const COLUMNS: { key: keyof CreditsExportRow; label: string }[] = [
  { key: "created_at", label: "Date" },
  { key: "agency_name", label: "Agency" },
  { key: "agent_name", label: "Agent" },
  { key: "amount", label: "Amount" },
  { key: "amount_cents", label: "Amount (cents)" },
  { key: "entry_type", label: "Entry Type" },
  { key: "reason", label: "Reason" },
  { key: "balance_after", label: "Balance After" },
  { key: "balance_after_cents", label: "Balance After (cents)" },
  { key: "actor_name", label: "Admin" },
  { key: "ip_address", label: "IP Address" },
  { key: "ip_source", label: "IP Source" },
  { key: "ip_trusted", label: "IP Trusted" },
  { key: "user_agent", label: "User Agent" },
  { key: "wallet_entry_id", label: "Ledger Entry ID" },
  { key: "source", label: "Source" },
  { key: "audit_id", label: "Audit ID" },
];

function toExportRow(row: AdjustmentAuditRow): CreditsExportRow {
  return {
    created_at: row.created_at,
    agency_name: row.agency_name ?? row.agency_code ?? row.agency_id ?? "",
    agent_name: row.agent_name ?? row.agent_code ?? row.agent_id ?? "",
    // The sign carries credit vs debit — a debit is negative. The formatted
    // amount keeps that sign; an admin must never read a debit as a credit.
    amount: row.amount_cents == null ? "" : formatCents(row.amount_cents),
    amount_cents: row.amount_cents,
    entry_type: row.entry_type ?? "",
    reason: row.reason ?? "",
    balance_after: row.balance_after == null ? "" : formatCents(row.balance_after),
    balance_after_cents: row.balance_after,
    actor_name: row.actor_name ?? row.actor_user_id ?? "",
    ip_address: row.ip_address ?? "",
    ip_source: row.ip_source ?? "",
    ip_trusted:
      row.ip_trusted == null ? "" : row.ip_trusted ? "yes" : "no",
    user_agent: row.user_agent ?? "",
    wallet_entry_id: row.wallet_entry_id ?? "",
    source: row.source ?? "",
    audit_id: row.id,
  };
}

export const GET = apiHandler(async (req) => {
  const url = new URL(req.url);
  const formatRaw = (url.searchParams.get("format") ?? "csv").toLowerCase();
  if (formatRaw !== "csv" && formatRaw !== "xlsx") {
    return fail(
      `Unsupported export format "${formatRaw}". Use format=csv or format=xlsx`,
      400,
    ) as unknown as NextResponse;
  }
  const format = formatRaw as "csv" | "xlsx";

  const agency = readUuidFilter(url, "agency_id");
  if (!agency.ok) return fail(agency.message, 400);
  const agent = readUuidFilter(url, "agent_id");
  if (!agent.ok) return fail(agent.message, 400);
  const agencyId = agency.value;
  const agentId = agent.value;

  // Page through the SAME trail the Credits tab renders. The D3 service caps
  // a page at 200 rows, so the export walks it — one code path, one set of
  // filters, no second query that could drift from the tab.
  const collected: AdjustmentAuditRow[] = [];
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const batch = await listRecentAdjustments({ page, limit: PAGE_SIZE, agencyId, agentId });
    total = batch.total;
    collected.push(...batch.rows);
    if (collected.length >= total) break;
    if (batch.rows.length < PAGE_SIZE) break;
  }

  const truncated = collected.length > EXPORT_ROW_CAP || total > collected.length;
  const rows = collected.slice(0, EXPORT_ROW_CAP).map(toExportRow);
  const stamp = Date.now();

  if (format === "xlsx") {
    const buffer = await toExcelBuffer(rows, COLUMNS);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="credits-export-${stamp}.xlsx"`,
        "Cache-Control": "no-store",
        ...(truncated ? { "X-Export-Truncated": "true" } : {}),
      },
    });
  }

  const csv = toCsv(rows, COLUMNS);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="credits-export-${stamp}.csv"`,
      "Cache-Control": "no-store",
      ...(truncated ? { "X-Export-Truncated": "true" } : {}),
    },
  });
}, { resource: "wallet", action: "manage" });
