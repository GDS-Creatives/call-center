"use client";

import { useEffect, useState } from "react";
import type { RiskSignalResult } from "@/domain/access-risk";
import type { IdentityVerificationRead } from "@/domain/identity-verification";
import {
  AGENT_360_RISK_DISCLAIMER,
  AGENT_360_RISK_LABELS,
  AGENT_360_RISK_TRIGGERED_NOTE,
  EMPTY_AGENT360_FILTERS,
  identityBadgeClass,
  identityCopyFor,
  riskSignalBadgeClass,
  riskSignalDetail,
  riskSignalStateLabel,
} from "@/domain/agent-360";
import Agent360ExportButtons from "./agent-360-export-buttons";
import AgentProfilePanel from "./agent-profile-panel";
import { formatMoney, formatTimestamp } from "./agent-360-view";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { AlertTriangle } from "lucide-react";

interface OverviewSubject {
  id: string;
  display_code: string | null;
  name: string;
  email: string;
  agency_name: string | null;
  agency_code: string | null;
  approval_status: string;
  availability: string;
}

interface OverviewData {
  tab: "overview";
  subject: OverviewSubject;
  identity: IdentityVerificationRead;
  balance_cents: number;
  call_count: number;
  last_access: {
    id: string;
    created_at: string;
    event: string;
    method: string | null;
    path: string | null;
    ip: string;
    ip_trusted: boolean;
  } | null;
  risk: RiskSignalResult[];
}

function approvalVariant(status: string): BadgeVariant {
  if (status === "approved") return "success";
  if (status === "rejected") return "danger";
  if (status === "suspended") return "warning";
  return "neutral";
}

/**
 * Overview — the subject summary, identity summary, balance, call count, last
 * access, the five read-time risk signals (review leads, never a verdict),
 * and the existing editable profile sections (save contract unchanged).
 */
export default function Agent360Overview({ agentId }: { agentId: string }) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(
          `/api/v1/admin/agents/${encodeURIComponent(agentId)}/360?tab=overview`,
          { signal: controller.signal, cache: "no-store" },
        );
        const body = (await response.json().catch(() => null)) as {
          message?: string;
          data?: OverviewData;
        } | null;
        if (!response.ok) {
          throw new Error(body?.message ?? "The Agent 360 overview could not be loaded.");
        }
        if (controller.signal.aborted) return;
        setData(body?.data ?? null);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error ? loadError.message : "Network error loading the overview.",
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [agentId]);

  const identityCopy = data ? identityCopyFor(data.identity) : null;

  return (
    <>
      <section className="card" aria-label="Agent overview">
        <SectionHeader
          as="h3"
          title="Agent overview"
          description="Identity, profile and a read-time answer to “is this account behaving unusually?”"
          actions={<Agent360ExportButtons agentId={agentId} tab="overview" filters={EMPTY_AGENT360_FILTERS} />}
        />

        {error ? (
          <div role="alert">
            <EmptyState
              compact
              icon={<AlertTriangle size={22} aria-hidden />}
              title="The overview could not be loaded"
              message={error}
            />
          </div>
        ) : loading && !data ? (
          <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-margin-top-var-space-3" aria-busy="true">
            <div className="skeleton skeleton-text" />
            <div className="skeleton skeleton-text" />
            <div className="skeleton skeleton-text" />
          </div>
        ) : data ? (
          <>
            <dl className="data-list u-margin-top-var-space-3">
              <dt>Agent code</dt>
              <dd className="text-mono-sm">{data.subject.display_code || "—"}</dd>
              <dt>Name</dt>
              <dd>{data.subject.name || "—"}</dd>
              <dt>Email</dt>
              <dd className="text-mono-sm">{data.subject.email || "—"}</dd>
              <dt>Agency</dt>
              <dd>
                {data.subject.agency_name || data.subject.agency_code || "No agency"}
                {data.subject.agency_code && data.subject.agency_name ? (
                  <span className="text-muted u-margin-left-6px text-mono-sm">
                    {data.subject.agency_code}
                  </span>
                ) : null}
              </dd>
              <dt>Approval</dt>
              <dd>
                <Badge variant={approvalVariant(data.subject.approval_status)}>
                  {data.subject.approval_status || "unknown"}
                </Badge>
              </dd>
              <dt>Availability</dt>
              <dd>
                <Badge variant={data.subject.availability === "available" ? "success" : "neutral"}>
                  {data.subject.availability || "offline"}
                </Badge>
              </dd>
            </dl>

            <div className="u-display-flex u-gap-var-space-3 u-flex-wrap-wrap u-margin-top-var-space-4">
              <div className="u-min-width-160px">
                <p className="text-muted u-font-size-var-text-xs u-margin-0">Current wallet balance</p>
                <p className="text-mono-sm u-font-size-var-text-base u-margin-var-space-2-0-0">
                  <strong>{formatMoney(data.balance_cents)}</strong>
                </p>
              </div>
              <div className="u-min-width-160px">
                <p className="text-muted u-font-size-var-text-xs u-margin-0">Calls</p>
                <p className="text-mono-sm u-font-size-var-text-base u-margin-var-space-2-0-0">
                  <strong>{data.call_count}</strong>
                </p>
              </div>
              <div className="u-min-width-160px">
                <p className="text-muted u-font-size-var-text-xs u-margin-0">Last access event</p>
                {data.last_access ? (
                  <p className="u-font-size-var-text-xs u-margin-var-space-2-0-0">
                    <strong>{data.last_access.event}</strong>
                    <span className="text-muted u-display-block">
                      {formatTimestamp(data.last_access.created_at)} · {data.last_access.ip}
                      {data.last_access.ip_trusted ? " · trusted" : " · not trusted"}
                    </span>
                  </p>
                ) : (
                  <p className="text-muted u-font-size-var-text-xs u-margin-var-space-2-0-0">
                    No access evidence recorded.
                  </p>
                )}
              </div>
            </div>

            <div className="u-margin-top-var-space-5">
              <h3 className="settings-card-title u-font-size-var-text-xs">Identity verification</h3>
              {identityCopy ? (
                <p className="u-margin-var-space-2-0-0">
                  <span className={identityBadgeClass(identityCopy.badge)}>{identityCopy.title}</span>
                  {identityCopy.detail ? (
                    <span className="text-muted u-display-block u-font-size-var-text-xs">
                      {identityCopy.detail}
                    </span>
                  ) : null}
                  {data.identity.decided_at ? (
                    <span className="text-muted u-display-block u-font-size-var-text-xs">
                      Decided at {formatTimestamp(data.identity.decided_at)}
                    </span>
                  ) : null}
                </p>
              ) : null}
            </div>

            <div className="u-margin-top-var-space-5">
              <h3 className="settings-card-title u-font-size-var-text-xs">Risk signals</h3>
              <p className="text-muted u-font-size-var-text-xs u-margin-0-0-var-space-2">
                {AGENT_360_RISK_DISCLAIMER} Derived at read time from the evidence snapshot; nothing is stored.
              </p>
              <div className="u-display-flex u-flex-direction-column u-gap-var-space-2">
                {data.risk.map((result) => (
                  <div key={result.signal} className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap u-align-items-center">
                    <strong className="u-font-size-var-text-xs u-min-width-200px">
                      {AGENT_360_RISK_LABELS[result.signal] ?? result.signal}
                    </strong>
                    <span className={riskSignalBadgeClass(result.state)}>
                      {riskSignalStateLabel(result.state)}
                    </span>
                    {result.count !== null ? (
                      <span className="text-mono-sm u-font-size-var-text-xs">
                        count {result.count}
                      </span>
                    ) : null}
                    <span className="text-muted u-font-size-var-text-xs">
                      {riskSignalDetail(result)}
                    </span>
                    {result.state === "triggered" ? (
                      <span className="text-muted u-font-size-var-text-xs">
                        · {AGENT_360_RISK_TRIGGERED_NOTE}
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : null}
      </section>

      <AgentProfilePanel embedded />
    </>
  );
}
