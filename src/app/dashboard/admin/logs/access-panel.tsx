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

const columns: Column<LogTableRow>[] = [
  {
    key: "created_at",
    header: "Time",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        {dateLabel(row.created_at)}
      </span>
    ),
  },
  {
    key: "event",
    header: "Event",
    render: (row) => <Badge variant="info">{text(row, "event")}</Badge>,
  },
  {
    key: "actor",
    header: "Agent / Account",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        <strong>{text(row, "agent_name") || text(row, "user_email") || text(row, "agent_code") || "Unattributed"}</strong>
        {text(row, "user_email") ? (
          <span className="text-muted u-display-block">{text(row, "user_email")}</span>
        ) : null}
        <span className="text-muted u-display-block">
          {text(row, "agency_name") || text(row, "agency_code") || "No account"}
          {text(row, "user_role") ? ` · ${text(row, "user_role")}` : ""}
        </span>
      </span>
    ),
  },
  {
    key: "path",
    header: "Request",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        <strong>{text(row, "method") || "—"}</strong>
        <span className="text-mono-sm u-display-block u-max-width-320px u-text-truncate">
          {text(row, "path") || "—"}
        </span>
      </span>
    ),
  },
  {
    key: "ip",
    header: "Access IP",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        {text(row, "ip") || "unknown"}
        {row.ip_trusted === true ? <span className="text-muted"> · trusted</span> : null}
      </span>
    ),
  },
  {
    key: "status",
    header: "Result",
    render: (row) => {
      const status = Number(row.status ?? 0);
      const variant: BadgeVariant = status >= 500
        ? "danger"
        : status >= 400
          ? "warning"
          : "success";
      return (
        <Badge variant={variant}>
          {status || "—"} · {text(row, "duration_ms") || "0"} ms
        </Badge>
      );
    },
  },
];

export default function AccessPanel({ filters }: { filters: LogFilters }) {
  return (
    <LogTablePanel
      tab="access"
      filters={filters}
      columns={columns}
      title="Access evidence"
      description="Request, authentication and session events with the resolved access IP."
      emptyMessage="No access evidence matches these filters."
    />
  );
}
