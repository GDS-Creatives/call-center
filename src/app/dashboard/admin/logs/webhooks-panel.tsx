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

function statusVariant(status: string): BadgeVariant {
  if (status === "error") return "danger";
  if (status === "duplicate") return "warning";
  if (status === "ignored") return "info";
  return "success";
}

const columns: Column<LogTableRow>[] = [
  {
    key: "created_at",
    header: "Delivery Time",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        {dateLabel(row.created_at)}
      </span>
    ),
  },
  {
    key: "source",
    header: "Provider / Event",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        <strong>{text(row, "source") || "unknown"}</strong>
        <span className="text-muted u-display-block">{text(row, "event_type") || "Untyped event"}</span>
      </span>
    ),
  },
  {
    key: "status",
    header: "Delivery Status",
    render: (row) => {
      const status = text(row, "status");
      return (
        <Badge variant={statusVariant(status)}>
          {status || "unknown"}
          {status === "duplicate" ? ` · #${text(row, "delivery_count") || "2"}` : null}
        </Badge>
      );
    },
  },
  {
    key: "actor",
    header: "Agent / Account",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        <strong>{text(row, "agent_name") || text(row, "agent_code") || "Unattributed"}</strong>
        <span className="text-muted u-display-block">
          {text(row, "agency_name") || text(row, "agency_code") || "No account"}
        </span>
      </span>
    ),
  },
  {
    key: "request_ip",
    header: "Delivery IP",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        {text(row, "request_ip") || "unknown"}
        {row.ip_trusted === true ? <span className="text-muted"> · trusted</span> : null}
      </span>
    ),
  },
  {
    key: "response_code",
    header: "Response",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        <strong>{text(row, "response_code") || "—"}</strong>
        <span className="text-muted u-display-block">
          {text(row, "provider_event_id") || "No verified event id"}
        </span>
      </span>
    ),
  },
];

export default function WebhooksPanel({ filters }: { filters: LogFilters }) {
  return (
    <LogTablePanel
      tab="webhooks"
      filters={filters}
      columns={columns}
      title="Webhook delivery evidence"
      description="Every provider delivery, including errors and duplicates. The IP below is the delivery IP, not the customer checkout IP."
      emptyMessage="No webhook deliveries match these filters."
    />
  );
}
