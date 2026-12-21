"use client";

import DataTable, { type Column } from "@/components/data-table";
import { AGENT_360_EMPTY_STATES, type Agent360Filters } from "@/domain/agent-360";
import Agent360ListPanel from "./agent-360-list-panel";
import { deliveryCountLabel, formatTimestamp, rowText } from "./agent-360-view";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Webhook } from "lucide-react";

type Row = Record<string, unknown> & { id: string };

function statusClass(status: string): BadgeVariant {
  if (status === "error") return "danger";
  if (status === "duplicate") return "warning";
  if (status === "ignored") return "info";
  return "success";
}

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
    key: "source",
    header: "Source / event type",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        <strong>{rowText(row, "source") || "unknown"}</strong>
        <span className="text-muted u-display-block">
          {rowText(row, "event_type") || "Untyped event"}
        </span>
      </span>
    ),
  },
  {
    key: "provider_event_id",
    header: "Provider event ID",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs">
        {rowText(row, "provider_event_id") || "—"}
      </span>
    ),
  },
  {
    key: "status",
    header: "Delivery status",
    render: (row) => {
      const status = rowText(row, "status");
      return <Badge variant={statusClass(status)}>{status || "unknown"}</Badge>;
    },
  },
  {
    key: "delivery_count",
    header: "Delivery count",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs">
        {deliveryCountLabel(row.delivery_count)}
      </span>
    ),
  },
  {
    key: "delivery_ip",
    header: "Provider delivery IP",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
        {rowText(row, "delivery_ip") || "unknown"}
        <span className="text-muted u-display-block">
          IP Trusted = {row.ip_trusted === true ? "true" : "false"}
          {rowText(row, "ip_source") ? ` · ${rowText(row, "ip_source")}` : ""}
        </span>
      </span>
    ),
  },
  {
    key: "response_code",
    header: "Response",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs">
        {rowText(row, "response_code") || "—"}
      </span>
    ),
  },
  {
    key: "related",
    header: "Related",
    render: (row) => (
      <span className="u-font-size-var-text-xs">
        {rowText(row, "related_type") || "—"}
        <span className="text-muted u-display-block">
          {rowText(row, "related_id") || "—"}
        </span>
      </span>
    ),
  },
  {
    key: "payload_hash",
    header: "Payload hash",
    render: (row) => (
      <span className="text-mono-sm u-font-size-var-text-xs u-max-width-240px u-display-block text-ellipsis">
        {rowText(row, "payload_hash") || "—"}
      </span>
    ),
  },
];

export default function Agent360WebhooksPanel({
  agentId,
  filters,
}: {
  agentId: string;
  filters: Agent360Filters;
}) {
  return (
    <Agent360ListPanel
      agentId={agentId}
      tab="webhooks"
      filters={filters}
      title="Webhooks"
      description="Agent-attributed provider deliveries. The Provider delivery IP is the provider's server address, not the customer's IP. Duplicate deliveries stay visible; payloads are never shown as raw blobs."
      emptyMessage={AGENT_360_EMPTY_STATES.webhooks}
    >
      {({ rows, pagination, setPage }) => (
        <DataTable
          columns={columns}
          data={rows as Row[]}
          emptyIcon={<Webhook size={22} aria-hidden />}
          emptyMessage={AGENT_360_EMPTY_STATES.webhooks}
          page={pagination.page}
          totalPages={pagination.totalPages}
          total={pagination.total}
          onPageChange={setPage}
        />
      )}
    </Agent360ListPanel>
  );
}
