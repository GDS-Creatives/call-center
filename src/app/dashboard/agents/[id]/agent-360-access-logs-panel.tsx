"use client";

import { AGENT_360_EMPTY_STATES, type Agent360Filters } from "@/domain/agent-360";
import Agent360ListPanel from "./agent-360-list-panel";
import { formatTimestamp, groupAccessSessions, rowText } from "./agent-360-view";

function statusClass(status: unknown): string {
  const value = Number(status ?? 0);
  if (value >= 500) return "badge badge-danger";
  if (value >= 400) return "badge badge-warning";
  return "badge badge-success";
}

/**
 * Access Logs — the read-only evidence timeline. Rows are grouped by
 * `session_id` so one browser session reads as one connected timeline. An
 * unresolved address is shown as `unknown` with "IP Trusted = false"; the
 * fingerprint is shown only as the stored HMAC identifier.
 */
export default function Agent360AccessLogsPanel({
  agentId,
  filters,
}: {
  agentId: string;
  filters: Agent360Filters;
}) {
  return (
    <Agent360ListPanel
      agentId={agentId}
      tab="access-logs"
      filters={filters}
      title="Access Logs"
      description="Access evidence for this agent, with the actor resolved from the recorded membership and user. No request body, cookie, authorization header or submitted email is shown."
      emptyMessage={AGENT_360_EMPTY_STATES["access-logs"]}
    >
      {({ rows, pagination, setPage }) => {
        if (rows.length === 0) {
          return <div className="empty-state"><p>{AGENT_360_EMPTY_STATES["access-logs"]}</p></div>;
        }
        const groups = groupAccessSessions(rows);
        return (
          <>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Event</th>
                  <th>Request</th>
                  <th>Status</th>
                  <th>Access IP</th>
                  <th>IP source</th>
                  <th>User agent</th>
                  <th>Device fingerprint</th>
                  <th>Request ID</th>
                </tr>
              </thead>
              {groups.map((group) => (
                <tbody key={group.session_id ?? "unrecorded-session"}>
                  <tr>
                    <td colSpan={9} className="text-muted u-font-size-var-text-xs">
                      <strong>Session</strong>{" "}
                      <span className="text-mono-sm">{group.session_id ?? "unknown"}</span>
                    </td>
                  </tr>
                  {group.rows.map((row) => {
                    const ip = rowText(row, "ip") || "unknown";
                    const trusted = row.ip_trusted === true;
                    return (
                      <tr key={String(row.id)}>
                        <td>
                          <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
                            {formatTimestamp(row.created_at)}
                          </span>
                        </td>
                        <td>
                          <span className="badge badge-info">{rowText(row, "event") || "unknown"}</span>
                        </td>
                        <td>
                          <span className="u-font-size-var-text-xs">
                            <strong>{rowText(row, "method") || "—"}</strong>
                            <span className="text-mono-sm u-display-block u-max-width-320px text-ellipsis">
                              {rowText(row, "path") || "—"}
                            </span>
                          </span>
                        </td>
                        <td>
                          <span className={statusClass(row.status)}>
                            {row.status === null || row.status === undefined ? "—" : String(row.status)}
                            {" · "}
                            {rowText(row, "duration_ms") || "0"} ms
                          </span>
                        </td>
                        <td>
                          <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
                            {ip}
                            <span className="text-muted u-display-block">
                              IP Trusted = {trusted ? "true" : "false"}
                            </span>
                          </span>
                        </td>
                        <td>
                          <span className="text-mono-sm u-font-size-var-text-xs">
                            {rowText(row, "ip_source") || "unknown"}
                          </span>
                        </td>
                        <td>
                          <span className="u-font-size-var-text-xs u-max-width-240px u-display-block text-ellipsis">
                            {rowText(row, "user_agent") || "—"}
                          </span>
                        </td>
                        <td>
                          <span className="text-mono-sm u-font-size-var-text-xs u-max-width-240px u-display-block text-ellipsis">
                            {rowText(row, "device_fingerprint") || "—"}
                          </span>
                        </td>
                        <td>
                          <span className="text-mono-sm u-font-size-var-text-xs">
                            {rowText(row, "request_id") || "—"}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
            {pagination.totalPages > 1 ? (
              <div className="pagination">
                <button
                  type="button"
                  className="pagination-item"
                  aria-label="Previous page"
                  disabled={pagination.page <= 1}
                  onClick={() => setPage(pagination.page - 1)}
                >
                  &lsaquo;
                </button>
                <button
                  type="button"
                  className="pagination-item active"
                  aria-current="page"
                >
                  {pagination.page} / {pagination.totalPages}
                </button>
                <button
                  type="button"
                  className="pagination-item"
                  aria-label="Next page"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() => setPage(pagination.page + 1)}
                >
                  &rsaquo;
                </button>
              </div>
            ) : null}
          </>
        );
      }}
    </Agent360ListPanel>
  );
}
