"use client";

import type { Column } from "@/components/data-table";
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

function stateVariant(state: string): BadgeVariant {
  if (state === "ended" || state === "connected") return "success";
  if (state === "failed" || state === "disputed") return "danger";
  if (state === "missed" || state === "cancelled") return "warning";
  return "info";
}

const columns: Column<LogTableRow>[] = [
  {
    key: "started_at",
    header: "Started",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        {dateLabel(row.started_at)}
      </span>
    ),
  },
  {
    key: "display_code",
    header: "Call",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        <strong>{text(row, "display_code") || text(row, "id").slice(0, 12) || "—"}</strong>
        <span className="text-muted u-display-block">{text(row, "campaign_name") || "No campaign"}</span>
      </span>
    ),
  },
  {
    key: "actor",
    header: "Agent / Account",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        <strong>{text(row, "agent_name") || "Unassigned"}</strong>
        <span className="text-muted u-display-block">
          {text(row, "account_name") || "No account"}
        </span>
      </span>
    ),
  },
  {
    key: "state",
    header: "State",
    render: (row) => {
      const state = text(row, "state");
      return <Badge variant={stateVariant(state)}>{state || "unknown"}</Badge>;
    },
  },
  {
    key: "connected_seconds",
    header: "Connected",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs">
        {text(row, "connected_seconds") || "0"} sec
      </span>
    ),
  },
  {
    key: "provider",
    header: "Provider",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        {text(row, "provider") || "—"}
        <span className="text-muted u-display-block">{text(row, "publisher_name") || "No publisher"}</span>
      </span>
    ),
  },
];

export default function CallsPanel({ filters }: { filters: LogFilters }) {
  return (
    <LogTablePanel
      tab="calls"
      filters={filters}
      columns={columns}
      title="Call evidence"
      description="Calls from the canonical Calls Hub query. Calls do not store an IP address, so the shared IP filter is unavailable on this tab."
      emptyMessage="No calls match these filters."
    />
  );
}
