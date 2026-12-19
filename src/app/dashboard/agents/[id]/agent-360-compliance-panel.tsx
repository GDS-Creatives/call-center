"use client";

import { useEffect, useState } from "react";
import {
  AGENT_360_EMPTY_STATES,
  AGENT_360_PAGE_SIZE,
  EMPTY_AGENT360_FILTERS,
  feeConsentReasonCopy,
  identityBadgeClass,
  identityCopyFor,
} from "@/domain/agent-360";
import Agent360ExportButtons from "./agent-360-export-buttons";
import {
  formatTimestamp,
  newestOfTotalLabel,
  rowText,
  shouldShowNoConsentEvidence,
} from "./agent-360-view";

interface CompliancePagination {
  page?: number;
  limit?: number;
  total?: number;
  totalPages?: number;
}

interface ComplianceData {
  identity?: { state?: string; reason?: string; decided_at?: string | null } | null;
  fee_consent?: {
    current?: {
      mayCharge?: boolean;
      consented?: boolean;
      reason?: string;
      policy_version?: string;
      policy?: {
        active?: boolean;
        version?: string;
        url?: string;
        published_version?: string | null;
        reason?: string | null;
      };
      event?: Record<string, unknown> | null;
    };
    history?: Array<Record<string, unknown>>;
    pagination?: CompliancePagination;
  };
  caller_reveals?: Array<Record<string, unknown>>;
  caller_reveals_pagination?: CompliancePagination;
}

const COMPLIANCE_LIMIT = AGENT_360_PAGE_SIZE;

/**
 * Compliance — READ-ONLY. Three evidence groups:
 *   1. identity verification (G1's one typed verdict read — never recomputed);
 *   2. fee-consent evidence (canonical current resolver + append-only history);
 *   3. caller-reveal evidence (agent-scoped audit join; never a caller number).
 *
 * Both evidence streams page together and show their honest totals
 * ("Newest N of M") from the canonical pagination.
 */
export default function Agent360CompliancePanel({ agentId }: { agentId: string }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ComplianceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
  }, [agentId]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(
          `/api/v1/admin/agents/${encodeURIComponent(agentId)}/360?tab=compliance&page=${page}&limit=${COMPLIANCE_LIMIT}`,
          { signal: controller.signal, cache: "no-store" },
        );
        const body = (await response.json().catch(() => null)) as {
          message?: string;
          data?: ComplianceData;
        } | null;
        if (!response.ok) {
          throw new Error(body?.message ?? "The compliance evidence could not be loaded.");
        }
        if (controller.signal.aborted) return;
        setData(body?.data ?? null);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error ? loadError.message : "Network error loading compliance.",
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [agentId, page]);

  const identityRead = data?.identity?.state
    ? {
        state: data.identity.state as Parameters<typeof identityCopyFor>[0]["state"],
        reason: (data.identity.reason ?? "unknown_status") as Parameters<typeof identityCopyFor>[0]["reason"],
        decided_at: data.identity.decided_at ?? null,
      }
    : null;
  const identityCopy = identityRead ? identityCopyFor(identityRead) : null;

  const current = data?.fee_consent?.current;
  const history = data?.fee_consent?.history ?? [];
  const historyPagination = data?.fee_consent?.pagination ?? null;
  const reveals = data?.caller_reveals ?? [];
  const revealsPagination = data?.caller_reveals_pagination ?? null;
  const currentVersion = current?.policy_version ?? current?.policy?.version ?? "";
  // "No fee-consent evidence recorded" is only true for an active policy with
  // no event AND no history rows — never when older-version history exists or
  // while the policy is inactive (that reason carries its own copy).
  const noConsentEvidence = shouldShowNoConsentEvidence(current, history.length);
  const historyTotal = Math.max(0, Math.trunc(Number(historyPagination?.total ?? history.length) || 0));
  const revealsTotal = Math.max(0, Math.trunc(Number(revealsPagination?.total ?? reveals.length) || 0));
  const historyTotalPages = Math.max(1, Math.trunc(Number(historyPagination?.totalPages ?? 1) || 1));
  const revealsTotalPages = Math.max(1, Math.trunc(Number(revealsPagination?.totalPages ?? 1) || 1));
  const totalPages = Math.max(historyTotalPages, revealsTotalPages);

  return (
    <section className="card card--spacious u-padding-18px" aria-labelledby="agent-360-compliance-title">
      <div className="u-display-flex u-align-items-center u-justify-content-space-between u-gap-var-space-3 u-flex-wrap-wrap">
        <div>
          <h2 id="agent-360-compliance-title" className="settings-card-title u-font-size-var-text-sm">
            Compliance evidence
          </h2>
          <p className="settings-card-sub">
            Read-only identity, fee-consent and caller-reveal evidence. Exports are capped at 5,000 total rows.
          </p>
        </div>
        <Agent360ExportButtons agentId={agentId} tab="compliance" filters={EMPTY_AGENT360_FILTERS} />
      </div>

      {error ? (
        <div className="empty-state" role="alert">
          <p><strong>Compliance evidence could not be loaded</strong></p>
          <p>{error}</p>
        </div>
      ) : loading && !data ? (
        <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-margin-top-var-space-3" aria-busy="true">
          <div className="skeleton skeleton-text" />
          <div className="skeleton skeleton-text" />
          <div className="skeleton skeleton-text" />
        </div>
      ) : (
        <>
          <div className="u-margin-top-var-space-4">
            <h3 className="settings-card-title u-font-size-var-text-xs">Identity verification</h3>
            {identityRead && identityCopy ? (
              <p className="u-margin-var-space-2-0-0">
                <span className={identityBadgeClass(identityCopy.badge)}>{identityCopy.title}</span>
                {identityCopy.detail ? (
                  <span className="text-muted u-display-block u-font-size-var-text-xs">
                    {identityCopy.detail}
                  </span>
                ) : null}
                {identityRead.decided_at ? (
                  <span className="text-muted u-display-block u-font-size-var-text-xs">
                    Decided at {formatTimestamp(identityRead.decided_at)}
                  </span>
                ) : null}
              </p>
            ) : (
              <p className="text-muted u-font-size-var-text-xs">Identity verification is not configured.</p>
            )}
          </div>

          <div className="u-margin-top-var-space-5">
            <div className="u-display-flex u-align-items-center u-justify-content-space-between u-gap-var-space-2 u-flex-wrap-wrap">
              <h3 className="settings-card-title u-font-size-var-text-xs">Fee-consent evidence</h3>
              {historyTotal > 0 ? (
                <span className="text-muted u-font-size-var-text-xs">
                  {newestOfTotalLabel(historyPagination, history.length)}
                </span>
              ) : null}
            </div>
            {current ? (
              <p className="u-font-size-var-text-xs u-margin-var-space-2-0-0">
                <span className={current.mayCharge === true ? "badge badge-success" : "badge"}>
                  {current.mayCharge === true ? "Auto-charge consent active" : "Auto-charge consent not active"}
                </span>{" "}
                <span className="text-muted">
                  {feeConsentReasonCopy(current.reason ?? "no_event")}
                </span>
                <span className="text-muted u-display-block">
                  Policy version {currentVersion || "unknown"}
                  {current.policy?.active === true ? " · policy active" : " · policy not active"}
                </span>
              </p>
            ) : null}
            {noConsentEvidence ? (
              <p className="text-muted u-font-size-var-text-xs">{AGENT_360_EMPTY_STATES.feeConsent}</p>
            ) : null}

            {history.length === 0 ? (
              noConsentEvidence || current?.reason === "policy_not_active" ? null : (
                <div className="empty-state">
                  <p>{AGENT_360_EMPTY_STATES.feeConsent}</p>
                </div>
              )
            ) : (
              <div className="u-overflow-x-auto u-margin-top-var-space-2">
                <table className="data-table" aria-label="Fee-consent history">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Event</th>
                      <th>Policy version</th>
                      <th>Policy URL</th>
                      <th>IP</th>
                      <th>IP source</th>
                      <th>IP trusted</th>
                      <th>User agent</th>
                      <th>Device fingerprint</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((row) => {
                      const consented = row.consented === true;
                      const older = currentVersion !== "" && rowText(row, "policy_version") !== currentVersion;
                      return (
                        <tr key={String(row.id)}>
                          <td>
                            <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
                              {formatTimestamp(row.created_at)}
                            </span>
                          </td>
                          <td>
                            <span className={consented ? "badge badge-success" : "badge badge-warning"}>
                              {consented ? "Grant" : "Revoke"}
                            </span>
                          </td>
                          <td>
                            <span className="text-mono-sm u-font-size-var-text-xs">
                              {rowText(row, "policy_version") || "—"}
                            </span>
                            {older ? <span className="badge u-margin-left-6px">History</span> : null}
                          </td>
                          <td>
                            <span className="u-font-size-var-text-xs u-max-width-240px u-display-block text-ellipsis">
                              {rowText(row, "policy_url") || "—"}
                            </span>
                          </td>
                          <td>
                            <span className="text-mono-sm u-font-size-var-text-xs">
                              {rowText(row, "ip") || "unknown"}
                            </span>
                          </td>
                          <td>
                            <span className="text-mono-sm u-font-size-var-text-xs">
                              {rowText(row, "ip_source") || "—"}
                            </span>
                          </td>
                          <td>
                            <span className="text-mono-sm u-font-size-var-text-xs">
                              IP Trusted = {row.ip_trusted === true ? "true" : "false"}
                            </span>
                          </td>
                          <td>
                            <span className="u-font-size-var-text-xs u-max-width-240px u-display-block text-ellipsis">
                              {rowText(row, "user_agent") || "—"}
                            </span>
                          </td>
                          <td>
                            <span className="text-mono-sm u-font-size-var-text-xs u-max-width-200px u-display-block text-ellipsis">
                              {rowText(row, "device_fingerprint") || "—"}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="u-margin-top-var-space-5">
            <div className="u-display-flex u-align-items-center u-justify-content-space-between u-gap-var-space-2 u-flex-wrap-wrap">
              <h3 className="settings-card-title u-font-size-var-text-xs">Caller-reveal evidence</h3>
              {revealsTotal > 0 ? (
                <span className="text-muted u-font-size-var-text-xs">
                  {newestOfTotalLabel(revealsPagination, reveals.length)}
                </span>
              ) : null}
            </div>
            {reveals.length === 0 ? (
              <div className="empty-state">
                <p>{AGENT_360_EMPTY_STATES.callerReveals}</p>
              </div>
            ) : (
              <div className="u-overflow-x-auto u-margin-top-var-space-2">
                <table className="data-table" aria-label="Caller-reveal evidence">
                  <thead>
                    <tr>
                      <th>Reveal time</th>
                      <th>Call</th>
                      <th>Campaign</th>
                      <th>Viewer role</th>
                      <th>Viewer</th>
                      <th>Audit IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reveals.map((row) => (
                      <tr key={String(row.id)}>
                        <td>
                          <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
                            {formatTimestamp(row.created_at)}
                          </span>
                        </td>
                        <td>
                          <span className="text-mono-sm u-font-size-var-text-xs">
                            {rowText(row, "call_code") || rowText(row, "call_id") || "—"}
                          </span>
                        </td>
                        <td>
                          <span className="u-font-size-var-text-xs">
                            {rowText(row, "campaign_name") || rowText(row, "campaign_id") || "—"}
                          </span>
                        </td>
                        <td>
                          <span className="badge badge-info">{rowText(row, "viewer_role") || "unknown"}</span>
                        </td>
                        <td>
                          <span className="u-font-size-var-text-xs">
                            {rowText(row, "viewer_identity") || "Unresolved viewer"}
                          </span>
                        </td>
                        <td>
                          <span className="text-mono-sm u-font-size-var-text-xs">
                            {rowText(row, "ip_address") || "unknown"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {totalPages > 1 ? (
            <div className="pagination">
              <button
                type="button"
                className="pagination-item"
                aria-label="Previous page"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                &lsaquo;
              </button>
              <button
                type="button"
                className="pagination-item active"
                aria-current="page"
              >
                {page} / {totalPages}
              </button>
              <button
                type="button"
                className="pagination-item"
                aria-label="Next page"
                disabled={page >= totalPages}
                onClick={() => setPage(page + 1)}
              >
                &rsaquo;
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
