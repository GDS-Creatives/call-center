"use client";

import DataTable, { type Column } from "@/components/data-table";
import { AGENT_360_EMPTY_STATES, type Agent360Filters } from "@/domain/agent-360";
import Agent360ListPanel from "./agent-360-list-panel";
import { formatMoney, formatTimestamp, rowText } from "./agent-360-view";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { PhoneCall } from "lucide-react";

type Row = Record<string, unknown> & { id: string };

function stateClass(state: string): BadgeVariant {
  if (state === "ended" || state === "connected") return "success";
  if (state === "failed" || state === "disputed") return "danger";
  if (state === "missed" || state === "cancelled") return "warning";
  return "info";
}

const columns: Column<Row>[] = [
  {
    key: "started_at",
    header: "Started",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        {formatTimestamp(row.started_at)}
      </span>
    ),
  },
  {
    key: "display_code",
    header: "Call",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        <strong>{rowText(row, "display_code") || rowText(row, "id").slice(0, 12) || "—"}</strong>
        <span className="text-muted u-display-block">
          {rowText(row, "connected_at") ? `Conn ${formatTimestamp(row.connected_at)}` : "Not connected"}
          {rowText(row, "ended_at") ? ` · End ${formatTimestamp(row.ended_at)}` : ""}
        </span>
      </span>
    ),
  },
  {
    key: "state",
    header: "State",
    render: (row) => {
      const state = rowText(row, "state");
      return <Badge variant={stateClass(state)}>{state || "unknown"}</Badge>;
    },
  },
  {
    key: "provider",
    header: "Provider",
    render: (row) => (
      <span className="u-font-size-var-text-xs">{rowText(row, "provider") || "—"}</span>
    ),
  },
  {
    key: "campaign_name",
    header: "Campaign / Publisher",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        <strong>{rowText(row, "campaign_name") || "No campaign"}</strong>
        <span className="text-muted u-display-block">
          {rowText(row, "publisher_name") || "No publisher"}
        </span>
      </span>
    ),
  },
  {
    key: "account_name",
    header: "Agency",
    render: (row) => (
      <span className="u-font-size-var-text-xs">{rowText(row, "account_name") || "No account"}</span>
    ),
  },
  {
    key: "connected_seconds",
    header: "Connected",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs">
        {rowText(row, "connected_seconds") || "0"} sec
      </span>
    ),
  },
  {
    key: "buffer_crossed",
    header: "Buffer",
    render: (row) => (
      <Badge variant={row.buffer_crossed === true ? "success" : "neutral"}>
        {row.buffer_crossed === true ? "Crossed" : "Not crossed"}
      </Badge>
    ),
  },
  {
    key: "disposition_outcome",
    header: "Disposition",
    render: (row) => (
      <span className="u-font-size-var-text-xs">{rowText(row, "disposition_outcome") || "—"}</span>
    ),
  },
  {
    key: "annual_premium_cents",
    header: "Annual premium",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        {row.annual_premium_cents === null || row.annual_premium_cents === undefined
          ? "—"
          : formatMoney(row.annual_premium_cents)}
      </span>
    ),
  },
];

export default function Agent360CallsPanel({
  agentId,
  filters,
}: {
  agentId: string;
  filters: Agent360Filters;
}) {
  return (
    <Agent360ListPanel
      agentId={agentId}
      tab="calls"
      filters={filters}
      title="Calls"
      description="Calls from the canonical Calls Hub query, scoped to this agent. Caller identifiers are never included."
      emptyMessage={AGENT_360_EMPTY_STATES.calls}
    >
      {({ rows, pagination, page, setPage }) => (
        <DataTable
          columns={columns}
          data={rows as Row[]}
          emptyIcon={<PhoneCall size={22} aria-hidden />}
          emptyMessage={AGENT_360_EMPTY_STATES.calls}
          page={pagination.page}
          totalPages={pagination.totalPages}
          total={pagination.total}
          onPageChange={setPage}
        />
      )}
    </Agent360ListPanel>
  );
}
