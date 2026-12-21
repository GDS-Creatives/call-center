"use client";

import DataTable, { type Column } from "@/components/data-table";
import { AGENT_360_EMPTY_STATES, type Agent360Filters } from "@/domain/agent-360";
import Agent360ListPanel from "./agent-360-list-panel";
import { formatMoney, formatTimestamp, rowText } from "./agent-360-view";
import { Badge } from "@/components/ui/badge";
import { Wallet } from "lucide-react";

type Row = Record<string, unknown> & { id: string };

const columns: Column<Row>[] = [
  {
    key: "created_at",
    header: "Date",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        {formatTimestamp(row.created_at)}
      </span>
    ),
  },
  {
    key: "type",
    header: "Type",
    render: (row) => <Badge variant="info">{rowText(row, "type") || "unknown"}</Badge>,
  },
  {
    key: "amount_cents",
    header: "Amount",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        <strong>{formatMoney(row.amount_cents)}</strong>
      </span>
    ),
  },
  {
    key: "currency",
    header: "Currency",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs">
        {rowText(row, "currency") || "usd"}
      </span>
    ),
  },
  {
    key: "running_balance",
    header: "Balance after",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        {formatMoney(row.running_balance)}
      </span>
    ),
  },
  {
    key: "call_id",
    header: "Call",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs">
        {rowText(row, "call_id") || "—"}
      </span>
    ),
  },
  {
    key: "provider_reference",
    header: "Provider reference",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs">
        {rowText(row, "provider_reference") || "—"}
      </span>
    ),
  },
  {
    key: "idempotency_key",
    header: "Idempotency key",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs">
        {rowText(row, "idempotency_key") || "—"}
      </span>
    ),
  },
  {
    key: "id",
    header: "Ledger entry",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs">
        {rowText(row, "id") || "—"}
      </span>
    ),
  },
];

export default function Agent360PaymentsPanel({
  agentId,
  filters,
}: {
  agentId: string;
  filters: Agent360Filters;
}) {
  return (
    <Agent360ListPanel
      agentId={agentId}
      tab="payments"
      filters={filters}
      title="Payments"
      description="This agent's wallet ledger — charges, credits, top-ups, fees and adjustments from the canonical finance query."
      emptyMessage={AGENT_360_EMPTY_STATES.payments}
    >
      {({ rows, pagination, data, setPage }) => (
        <>
          <p className="text-muted u-font-size-var-text-xs u-margin-0-0-var-space-2">
            Current balance:{" "}
            <strong className="text-mono-sm">{formatMoney(data.balance_cents)}</strong>
          </p>
          <DataTable
            columns={columns}
            data={rows as Row[]}
            emptyIcon={<Wallet size={22} aria-hidden />}
            emptyMessage={AGENT_360_EMPTY_STATES.payments}
            page={pagination.page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            onPageChange={setPage}
          />
        </>
      )}
    </Agent360ListPanel>
  );
}
