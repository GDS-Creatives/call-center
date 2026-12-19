"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { showToast } from "@/lib/use-toast";

interface ComplianceQueueRow {
  id: string;
  agent_id: string | null;
  agency_id: string | null;
  status: string;
  ip: string | null;
  created_at: string | null;
  decided_at: string | null;
  agent_name: string | null;
  agent_email: string | null;
  agent_code: string | null;
  agency_name: string | null;
  signals: string[];
}

const SIGNAL_LABELS: Record<string, string> = {
  shared_ip: "Shared IP",
  shared_device: "Shared device",
  declined_then_retried: "Declined then retried",
};

function signalLabel(signal: string): string {
  return SIGNAL_LABELS[signal] ?? signal;
}

function statusClass(status: string): string {
  if (status === "review") return "badge badge-info";
  return "badge badge-warning";
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

export default function ComplianceDashboard() {
  const [rows, setRows] = useState<ComplianceQueueRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [overrideStatus, setOverrideStatus] = useState<Record<string, "approved" | "declined">>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch("/api/v1/admin/compliance", { cache: "no-store" });
      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: ComplianceQueueRow[];
      } | null;
      if (!response.ok || !body?.success) {
        throw new Error(body?.message || "The Compliance queue could not be loaded.");
      }
      setRows(Array.isArray(body.data) ? body.data : []);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "The Compliance queue could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function decide(row: ComplianceQueueRow, action: "approve" | "override") {
    if (busyId) return;
    const reason = (reasons[row.id] ?? "").trim();
    if (action === "override" && !reason) {
      showToast("A reason is required to override a verification decision.", "warning");
      return;
    }
    setBusyId(row.id);
    try {
      const response = await fetch("/api/v1/admin/compliance/decisions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: row.id,
          action,
          ...(action === "override" ? { status: overrideStatus[row.id] ?? "approved" } : {}),
          ...(reason ? { reason } : {}),
        }),
      });
      const body = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!response.ok) {
        showToast(body?.message || "The decision could not be saved.", "error");
        return;
      }
      showToast(body?.message || "Decision saved", "success");
      setReasons((current) => ({ ...current, [row.id]: "" }));
      await refresh();
    } catch {
      showToast("Network error saving the decision.", "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="dashboard-page cc-page">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i /> ADMIN / COMPLIANCE</p>
          <h1 className="u-margin-8px-0-0">Compliance queue</h1>
          <p className="text-muted u-font-size-var-text-xs u-margin-6px-0-0 u-max-width-680px">
            Identity verifications waiting for a decision. Approve a verification or override it with a reason — every decision is written to the audit log. Fraud signals are review leads, not proof.
          </p>
        </div>
        <Link href="/dashboard/admin" className="btn btn-secondary">Back to Admin</Link>
      </div>

      <section className="card card--spacious u-padding-18px" aria-labelledby="compliance-queue-heading">
        <div className="u-display-flex u-align-items-center u-justify-content-space-between u-gap-var-space-3 u-flex-wrap-wrap">
          <div>
            <h2 id="compliance-queue-heading" className="settings-card-title u-font-size-var-text-sm">Pending &amp; review verifications</h2>
            <p className="settings-card-sub">Didit holds the documents; the platform stores the verdict only.</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refresh()} disabled={loading}>
            {loading ? "Loading…" : "Refresh"}
          </button>
        </div>

        {loadError ? (
          <div className="empty-state u-margin-top-var-space-3" role="alert">
            <p><strong>The Compliance queue could not be loaded</strong></p>
            <p>{loadError}</p>
          </div>
        ) : loading && rows.length === 0 ? (
          <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-margin-top-var-space-3" aria-busy="true">
            <div className="skeleton skeleton-text" />
            <div className="skeleton skeleton-text" />
            <div className="skeleton skeleton-text" />
          </div>
        ) : rows.length === 0 ? (
          <div className="empty-state u-margin-top-var-space-3">
            <p>No identity verifications are waiting for review.</p>
          </div>
        ) : (
          <div className="u-overflow-x-auto u-margin-top-var-space-3">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Agency</th>
                  <th>Status</th>
                  <th>Started</th>
                  <th>IP</th>
                  <th>Signals</th>
                  <th>Decision</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const reasonId = `identity-reason-${row.id}`;
                  const statusId = `identity-status-${row.id}`;
                  const busy = busyId === row.id;
                  return (
                    <tr key={row.id}>
                      <td>
                        <span className="u-font-size-var-text-xs">
                          <strong>{row.agent_name || row.agent_code || row.agent_id || "Unattributed"}</strong>
                          <span className="text-muted u-display-block">{row.agent_email || "No email on file"}</span>
                        </span>
                      </td>
                      <td className="u-font-size-var-text-xs">{row.agency_name || "No agency"}</td>
                      <td>
                        <span className={statusClass(row.status)}>{row.status}</span>
                      </td>
                      <td>
                        <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">{formatDate(row.created_at)}</span>
                      </td>
                      <td>
                        <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">{row.ip || "unknown"}</span>
                      </td>
                      <td>
                        {row.signals.length === 0 ? (
                          <span className="text-muted u-font-size-var-text-xs">None</span>
                        ) : (
                          <span className="u-display-flex u-gap-var-space-1 u-flex-wrap-wrap">
                            {row.signals.map((signal) => (
                              <span key={signal} className="badge badge-danger" title="Review signal — not proof">
                                {signalLabel(signal)}
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-min-width-220px">
                          <label className="settings-label u-margin-0" htmlFor={reasonId}>
                            Reason <span className="text-muted">(required to override)</span>
                          </label>
                          <input
                            id={reasonId}
                            className="input u-min-height-36px"
                            type="text"
                            maxLength={500}
                            value={reasons[row.id] ?? ""}
                            onChange={(event) =>
                              setReasons((current) => ({ ...current, [row.id]: event.target.value }))
                            }
                            placeholder="Why this decision is being made"
                            disabled={busy}
                          />
                          <label className="settings-label u-margin-0" htmlFor={statusId}>
                            Override to
                          </label>
                          <select
                            id={statusId}
                            className="input u-min-height-36px"
                            value={overrideStatus[row.id] ?? "approved"}
                            onChange={(event) =>
                              setOverrideStatus((current) => ({
                                ...current,
                                [row.id]: event.target.value as "approved" | "declined",
                              }))
                            }
                            disabled={busy}
                          >
                            <option value="approved">Approved</option>
                            <option value="declined">Declined</option>
                          </select>
                          <span className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap">
                            <button
                              type="button"
                              className="btn btn-primary btn-sm u-min-height-36px"
                              onClick={() => void decide(row, "approve")}
                              disabled={busy}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm u-min-height-36px"
                              onClick={() => void decide(row, "override")}
                              disabled={busy}
                            >
                              Override
                            </button>
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
