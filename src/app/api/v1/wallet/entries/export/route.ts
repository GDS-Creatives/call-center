import { NextResponse } from "next/server";
import { apiHandler, fail } from "@/server/api-utils";
import { agents } from "@/server/repositories";
import { query } from "@/server/db";
import { toCsv } from "@/lib/csv";
import { toExcelBuffer } from "@/lib/excel";
import { formatCents } from "@/lib/format";

export const runtime = "nodejs";

interface WalletExportRow {
  created_at: string;
  type: string;
  amount_cents: number | string;
  running_balance: number | string | null;
  call_id: string | null;
  provider_reference: string | null;
  ip_address: string | null;
  ip_source: string | null;
  ip_trusted: boolean | null;
}

interface ExportRecord extends Record<string, unknown> {
  date: string;
  type: string;
  amount: string;
  balance_after: string;
  call_id: string;
  reference: string;
  ip_address: string;
  ip_source: string;
  ip_trusted: string;
}

const EXPORT_COLUMNS: { key: keyof ExportRecord; label: string }[] = [
  { key: "date", label: "Date" },
  { key: "type", label: "Type" },
  { key: "amount", label: "Amount" },
  { key: "balance_after", label: "Balance after" },
  { key: "call_id", label: "Call ID" },
  { key: "reference", label: "Reference" },
  { key: "ip_address", label: "IP address" },
  { key: "ip_source", label: "IP source" },
  { key: "ip_trusted", label: "IP trusted" },
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/v1/wallet/entries/export?format=csv|xlsx
 *
 * Self-scoped wallet transaction export. A plain agent always exports their
 * own pot; admins/heads may pass `agent_id=<uuid>`. Each row carries the IP
 * attribution where the ledger provides one: Stripe top-ups use the checkout
 * IP on `app.payments`, manual credits/debits use the admin audit IP on
 * `app.audit_logs` (same transaction), and server-side charges have no IP.
 */
export const GET = apiHandler(async (req, context) => {
  const url = new URL(req.url);
  const format = (url.searchParams.get("format") ?? "csv").toLowerCase();
  if (format !== "csv" && format !== "xlsx") {
    return fail(`Unsupported export format "${format}". Use format=csv or format=xlsx`, 400);
  }

  let agentId: string | null = null;
  if (context.user?.role === "admin" || context.isHead) {
    const requested = url.searchParams.get("agent_id")?.trim() ?? "";
    if (requested) {
      if (!UUID_RE.test(requested)) return fail("Invalid agent_id", 400);
      agentId = requested;
    }
  }
  if (!agentId && context.membership?.id) {
    const me = await agents.findByMembershipId(context.membership.id).catch(() => null);
    agentId = me?.id ?? null;
  }
  if (!agentId) return fail("Agent profile not found", 403);

  const rows = await query<WalletExportRow>(
    `SELECT we.created_at,
            we.type::text AS type,
            we.amount_cents,
            we.running_balance,
            we.call_id::text AS call_id,
            we.provider_reference,
            COALESCE(p.ip_address::text, al.ip_address) AS ip_address,
            COALESCE(p.ip_source, al.metadata->>'ip_source') AS ip_source,
            COALESCE(p.ip_trusted, (al.metadata->>'ip_trusted')::boolean) AS ip_trusted
       FROM app.wallet_entries we
       LEFT JOIN app.audit_logs al
              ON al.target_id = we.id::text AND al.action = 'wallet_adjustment'
       LEFT JOIN app.payments p
              ON p.agent_id = we.agent_id
             AND p.stripe_payment_intent_id = we.provider_reference
             AND we.type = 'top_up'
      WHERE we.agent_id = $1
      ORDER BY we.created_at DESC, we.id DESC
      LIMIT 5001`,
    [agentId],
  );
  const truncated = rows.length > 5000;
  const records: ExportRecord[] = rows.slice(0, 5000).map((row) => {
    const amount = Number(row.amount_cents ?? 0);
    const balance = row.running_balance == null ? null : Number(row.running_balance);
    return {
      date: row.created_at ? new Date(row.created_at).toISOString() : "",
      type: row.type ?? "",
      amount: formatCents(amount),
      balance_after: balance == null ? "" : formatCents(balance),
      call_id: row.call_id ?? "",
      reference: row.provider_reference ?? "",
      ip_address: row.ip_address ?? "",
      ip_source: row.ip_source ?? "",
      ip_trusted: row.ip_trusted == null ? "" : row.ip_trusted ? "yes" : "no",
    };
  });

  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    "Content-Disposition": `attachment; filename="wallet-transactions-${Date.now()}.${format}"`,
    ...(truncated ? { "X-Export-Truncated": "true" } : {}),
  };
  if (format === "xlsx") {
    const buffer = await toExcelBuffer(records, EXPORT_COLUMNS);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        ...headers,
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    });
  }
  return new NextResponse(toCsv(records, EXPORT_COLUMNS), {
    headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" },
  });
}, { resource: "wallet", action: "view" });
