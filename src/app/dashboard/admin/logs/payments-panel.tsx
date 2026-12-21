"use client";

import type { Column } from "@/components/data-table";
import { formatCents } from "@/lib/format";
import type { LogFilters } from "@/domain/logs";
import LogTablePanel, { type LogTableRow } from "./log-table-panel";
import { Badge, type BadgeVariant } from "@/components/ui/badge";

function text(row: LogTableRow, key: string): string {
  const value = row[key];
  return value === null || value === undefined ? "" : String(value);
}

function dateLabel(value: unknown): string {
  if (!value) return "—";
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString();
}

function statusVariant(status: string): BadgeVariant {
  if (status === "completed") return "success";
  if (status === "pending") return "warning";
  if (status === "failed" || status === "refunded") return "danger";
  return "info";
}

const columns: Column<LogTableRow>[] = [
  {
    key: "created_at",
    header: "Checkout Time",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        {dateLabel(row.created_at)}
      </span>
    ),
  },
  {
    key: "actor",
    header: "Agent / Account",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        <strong>{text(row, "agent_name") || text(row, "agent_code") || "Agency checkout"}</strong>
        <span className="text-muted u-display-block">
          {text(row, "agency_name") || text(row, "agency_code") || "No account"}
        </span>
      </span>
    ),
  },
  {
    key: "amount_cents",
    header: "Amount",
    render: (row) => (
      <span className="u-font-size-var-text-xs u-white-space-nowrap">
        <strong>{formatCents(Number(row.amount_cents ?? 0))}</strong>
        <span className="text-muted u-display-block">{text(row, "currency") || "usd"}</span>
      </span>
    ),
  },
  {
    key: "status",
    header: "Status",
    render: (row) => {
      const status = text(row, "status");
      return <Badge variant={statusVariant(status)}>{status || "unknown"}</Badge>;
    },
  },
  {
    key: "ip_address",
    header: "Checkout IP",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        {text(row, "ip_address") || "unknown"}
        {row.ip_trusted === true ? <span className="text-muted"> · trusted</span> : null}
      </span>
    ),
  },
  {
    key: "stripe_session_id",
    header: "Stripe Session",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs">
        {text(row, "stripe_session_id") || "—"}
      </span>
    ),
  },
];

export default function PaymentsPanel({ filters }: { filters: LogFilters }) {
  return (
    <LogTablePanel
      tab="payments"
      filters={filters}
      columns={columns}
      title="Checkout payment evidence"
      description="Payments from the canonical finance query. The IP below is the customer address captured at checkout."
      emptyMessage="No checkout payments match these filters."
    />
  );
}
