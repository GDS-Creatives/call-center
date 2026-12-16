"use client";

/**
 * Admin > Reconciliation - Phase D7 (read-only UI).
 *
 * The API owns every money rule and verdict. This screen presents that judgement
 * without recalculating it: actual charges are shown as money out, expected
 * charges sit beside them, every issue is readable, and each wallet shows its
 * ledger sum next to the balance displayed elsewhere in the console.
 */

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { formatCents } from "@/lib/format";

const PAGE_SIZE = 50;

const EMPTY_SUMMARY: ReconciliationSummary = {
  reconciled: 0,
  not_charged: 0,
  short: 0,
  unknown: 0,
  mismatch: 0,
  total: 0,
};

type CallStatus = "reconciled" | "not_charged" | "short" | "unknown" | "mismatch";

/**
 * Which set of money rules settled the call. The history spans three eras,
 * and a call is never judged by the wrong rules.
 */
type CallRegime = "subscription_era" | "qualified_era" | "c7";

const REGIME_LABEL: Record<CallRegime, string> = {
  subscription_era: "Plan covered the call (before Oct 15)",
  qualified_era: "Qualified-call price (Oct 15 → C7)",
  c7: "Buffer-crossing reveal (C7)",
};

interface ReconciliationIssue {
  code: string;
  message: string;
}

interface MarketplaceSnapshot {
  qualified?: boolean;
  revenue_cents?: number | null;
  cost_cents?: number | null;
  margin_cents?: number | null;
  reason?: string | null;
}

interface ApiCallRow {
  call_id: string;
  call_code: string | null;
  agency_id: string;
  agency_name: string | null;
  agency_code: string | null;
  agent_id: string | null;
  agent_code: string | null;
  agent_name: string | null;
  campaign_id: string;
  campaign_name: string | null;
  campaign_price_cents: number | null;
  state: string;
  started_at: string | null;
  connected_at: string | null;
  ended_at: string | null;
  connected_seconds: number | null;
  marketplace: MarketplaceSnapshot | null;
  had_subscription: boolean;
  invoice_id: string | null;
  invoice_total_cents: string | null;
  invoice_status: string | null;
  agency_charge_cents: string;
  agency_charge_rows: string;
  agent_charge_cents: string;
  agent_charge_rows: string;
  agent_balance_before: string | null;
  /**
   * The agent's pot balance at the FINALIZE instant — the number the judge
   * decided the verdict on. It is reconstructed from the ledger rows that
   * existed when the invoice was written.
   */
  agent_balance_at_finalize: string | null;
  /** The agent's pot balance when the call ended (a looser, legacy figure). */
  agent_balance_at_call: string | null;
  agent_rows_after_call: string;
  payout_cents: string;
  payout_rows: string;
  expected_agency_charge_cents: number | null;
  agency_charge_cents_abs: number;
  expected_agent_charge_cents: number | null;
  agent_charge_cents_abs: number;
  bid_cents: number | null;
  regime: CallRegime;
  reveal_state: string | null;
  parent_commission_cents_abs: number;
  status: CallStatus;
  issues: ReconciliationIssue[];
}

interface ApiPotRow {
  agency_id: string;
  agency_name: string | null;
  agent_id: string | null;
  agent_code: string | null;
  agent_name: string | null;
  ledger_sum_cents: number;
  displayed_balance_cents: number;
  mismatched_rows: number;
  rows: number;
  ok: boolean;
}

interface ReconciliationSummary {
  reconciled: number;
  not_charged: number;
  short: number;
  unknown: number;
  mismatch: number;
  total: number;
}

interface ReconciliationData {
  calls: ApiCallRow[];
  pots: ApiPotRow[];
  summary: ReconciliationSummary;
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface CallRow extends ApiCallRow {
  id: string;
}

interface PotRow extends ApiPotRow {
  id: string;
}

interface AgentOption {
  id: string;
  display_code: string | null;
  user_name: string | null;
  user_email: string | null;
}

interface AgencyOption {
  id: string;
  name: string | null;
  slug: string | null;
  display_code: string | null;
}

interface ReconciliationResponse {
  message?: string;
  data?: ReconciliationData;
  meta?: { pagination?: Partial<Pagination> };
}

/** Balances and payouts can move in either direction; zero gets an explicit +. */
function signedCents(cents: number): string {
  return cents < 0
    ? `−${formatCents(Math.abs(cents))}`
    : `+${formatCents(Math.abs(cents))}`;
}

/** The API supplies charge magnitudes. A charge is always presented as money out. */
function chargeCents(cents: number): string {
  return `−${formatCents(Math.abs(cents))}`;
}

function cents(value: string | number | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatDate(value: string | null): string {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString();
}

function statusLabel(status: CallStatus): string {
  if (status === "not_charged") return "Not charged";
  if (status === "short") return "Short";
  if (status === "unknown") return "Unverified";
  if (status === "mismatch") return "Mismatch";
  return "Reconciled";
}

function statusBadgeClass(status: CallStatus): string {
  if (status === "reconciled") return "cc-badge cc-badge--green";
  if (status === "short") return "cc-badge cc-badge--amber";
  if (status === "unknown") return "cc-badge cc-badge--amber";
  if (status === "mismatch") return "cc-badge cc-badge--red";
  return "cc-badge";
}

function invoiceBadgeClass(status: string | null): string {
  if (status === "paid" || status === "void") return "cc-badge cc-badge--green";
  if (status === "failed") return "cc-badge cc-badge--red";
  if (status === "open" || status === "overdue") return "cc-badge cc-badge--amber";
  return "cc-badge";
}

function agentOptionName(agent: AgentOption): string {
  return agent.user_name?.trim() || agent.user_email?.trim() || agent.display_code || agent.id.slice(0, 8);
}

function agencyOptionName(agency: AgencyOption): string {
  return agency.name?.trim() || agency.slug?.trim() || agency.display_code || agency.id.slice(0, 8);
}

/**
 * Show every API issue, then add the real qualification reason when present.
 * The fallback only covers an empty issue array; it never replaces an API reason.
 */
function callNotes(row: ApiCallRow): string[] {
  const notes = row.issues.map((issue) => issue.message);
  const qualificationReason = row.marketplace?.reason?.trim();
  if (qualificationReason && !notes.includes(qualificationReason)) {
    notes.push(`Qualification: ${qualificationReason}`);
  }
  // A parent-agency commission is a different movement against a different
  // wallet — it is surfaced, never compared with the call agency's invoice.
  if ((row.parent_commission_cents_abs ?? 0) > 0) {
    notes.push(
      `A parent-agency commission of ${chargeCents(row.parent_commission_cents_abs)} was paid — it is a different wallet, not this invoice.`,
    );
  }

  if (row.issues.length === 0 && row.status === "not_charged") {
    if (row.invoice_status === "failed") {
      notes.push("The agency invoice failed because the account was unfunded, so no agency charge was allowed.");
    }
    if (row.had_subscription) {
      notes.push("The agent's subscription covered this call, so no agent charge was due.");
    }
    if (row.agent_id && cents(row.agent_balance_at_finalize) === 0) {
      notes.push(`The agent's wallet held ${signedCents(0)} at the finalize transaction, so there was nothing to charge.`);
    }
  }

  if (notes.length === 0) {
    if (row.status === "reconciled") return ["All expected charges and payout rows match the money rules."];
    if (row.status === "short") return ["The agent's wallet covered only part of the call value."];
    if (row.status === "unknown") {
      return [
        "The agent's balance at the finalize transaction cannot be reconstructed from the ledger, " +
          "so this call is unverified — it is not counted as reconciled.",
      ];
    }
    if (row.status === "mismatch") return ["The ledger numbers disagree with the money rules."];
    return ["Nothing moved for this call."];
  }
  return notes;
}

function SummaryMetric({
  label,
  value,
  foot,
  loading,
  danger = false,
}: {
  label: string;
  value: number;
  foot: string;
  loading: boolean;
  danger?: boolean;
}) {
  return (
    <article className="cc-metric">
      <span className="cc-metric__label">{label}</span>
      {loading ? (
        <span className="skeleton skeleton-text u-display-block" aria-hidden="true" />
      ) : (
        <span className={`cc-metric__value${danger ? " u-color-var-danger" : ""}`}>{value}</span>
      )}
      <span className="cc-metric__foot">{loading ? "Checking this page…" : foot}</span>
    </article>
  );
}

function AdminReconciliationInner() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const agencyId = searchParams.get("agency_id") ?? "";
  const agentId = searchParams.get("agent_id") ?? "";
  const rawPage = Number(searchParams.get("page") ?? "1");
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;

  const [result, setResult] = useState<ReconciliationData | null>(null);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    limit: PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [agencies, setAgencies] = useState<AgencyOption[]>([]);
  const [directoriesLoading, setDirectoriesLoading] = useState(true);
  const [directoryError, setDirectoryError] = useState<string | null>(null);

  const setQuery = useCallback((updates: { agency_id?: string; agent_id?: string; page?: number }) => {
    const params = new URLSearchParams(searchParams.toString());
    if (updates.agency_id !== undefined) {
      if (updates.agency_id) params.set("agency_id", updates.agency_id);
      else params.delete("agency_id");
    }
    if (updates.agent_id !== undefined) {
      if (updates.agent_id) params.set("agent_id", updates.agent_id);
      else params.delete("agent_id");
    }
    if (updates.page !== undefined) {
      if (updates.page > 1) params.set("page", String(updates.page));
      else params.delete("page");
    }
    const query = params.toString();
    router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [pathname, router, searchParams]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadReconciliation() {
      setLoading(true);
      setError(null);
      setResult(null);
      const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
      if (agencyId) params.set("agency_id", agencyId);
      if (agentId) params.set("agent_id", agentId);

      try {
        const res = await fetch(`/api/v1/admin/reconciliation?${params.toString()}`, {
          signal: controller.signal,
        });
        const body = await res.json().catch(() => null) as ReconciliationResponse | null;
        if (!res.ok) {
          throw new Error(body?.message ?? "The reconciliation data could not be loaded.");
        }
        const data = body?.data;
        if (!data || !Array.isArray(data.calls) || !Array.isArray(data.pots) || !data.summary) {
          throw new Error("The reconciliation response was incomplete.");
        }
        if (controller.signal.aborted) return;
        setResult(data);
        const nextPagination = body?.meta?.pagination;
        setPagination({
          page: nextPagination?.page ?? page,
          limit: nextPagination?.limit ?? PAGE_SIZE,
          total: nextPagination?.total ?? data.calls.length,
          totalPages: Math.max(1, nextPagination?.totalPages ?? 1),
        });
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setResult(null);
        setError(loadError instanceof Error ? loadError.message : "Network error loading reconciliation.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadReconciliation();
    return () => controller.abort();
  }, [agencyId, agentId, page, reloadToken]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadDirectories() {
      setDirectoriesLoading(true);
      setDirectoryError(null);
      try {
        const [agentRes, agencyRes] = await Promise.all([
          fetch("/api/v1/agents?limit=100", { signal: controller.signal }).catch(() => null),
          fetch("/api/v1/agencies", { signal: controller.signal }).catch(() => null),
        ]);
        if (controller.signal.aborted) return;

        let failed = false;
        if (agentRes?.ok) {
          const body = await agentRes.json() as { data?: AgentOption[] } | AgentOption[];
          const rows = Array.isArray(body) ? body : (body.data ?? []);
          setAgents(rows.filter((row) => row?.id));
        } else {
          failed = true;
        }

        if (agencyRes?.ok) {
          const body = await agencyRes.json() as { data?: AgencyOption[] } | AgencyOption[];
          const rows = Array.isArray(body) ? body : (body.data ?? []);
          setAgencies(rows.filter((row) => row?.id));
        } else {
          failed = true;
        }
        setDirectoryError(failed ? "Some account or agent options could not be loaded. Refresh to retry." : null);
      } catch {
        if (!controller.signal.aborted) {
          setDirectoryError("The account and agent options could not be loaded. Refresh to retry.");
        }
      } finally {
        if (!controller.signal.aborted) setDirectoriesLoading(false);
      }
    }

    void loadDirectories();
    return () => controller.abort();
  }, [reloadToken]);

  const sortedAgents = useMemo(
    () => [...agents].sort((a, b) => agentOptionName(a).localeCompare(agentOptionName(b))),
    [agents],
  );
  const sortedAgencies = useMemo(
    () => [...agencies].sort((a, b) => agencyOptionName(a).localeCompare(agencyOptionName(b))),
    [agencies],
  );

  const calls = useMemo<CallRow[]>(() => {
    const rows = (result?.calls ?? []).map((row) => ({ ...row, id: row.call_id }));
    if ((result?.summary.mismatch ?? 0) > 0) {
      // Modern Array.sort is stable: mismatches move first without disturbing
      // the API's chronological order within the two groups.
      rows.sort((a, b) => Number(b.status === "mismatch") - Number(a.status === "mismatch"));
    }
    return rows;
  }, [result]);

  const pots = useMemo<PotRow[]>(() => {
    return (result?.pots ?? [])
      .map((row) => ({
        ...row,
        id: row.agent_id ? `agent:${row.agent_id}` : `agency:${row.agency_id}`,
      }))
      .sort((a, b) => Number(a.ok) - Number(b.ok));
  }, [result]);

  const summary = result?.summary ?? EMPTY_SUMMARY;
  const totalPages = Math.max(1, pagination.totalPages);
  const hasFilters = Boolean(agencyId || agentId);
  const walletIssueCount = pots.filter((pot) => !pot.ok).length;

  // A stale shared link can point beyond the last page after filters or data
  // change. Bring it back to a real page instead of stranding the admin there.
  useEffect(() => {
    if (!loading && result && page > totalPages) setQuery({ page: totalPages });
  }, [loading, page, result, setQuery, totalPages]);

  const callColumns = useMemo<Column<CallRow>[]>(() => [
    {
      key: "call",
      header: "Call / date",
      render: (row) => (
        <span className="u-font-size-var-text-xs u-white-space-nowrap">
          <Link href={`/dashboard/calls/${row.call_id}`} className="clickable text-mono-sm u-font-weight-600">
            {row.call_code ?? row.call_id.slice(0, 8)}
          </Link>
          <span className="text-muted u-display-block u-margin-top-2px">
            {formatDate(row.ended_at ?? row.started_at)}
          </span>
          <span className="text-muted u-display-block u-margin-top-2px">
            {row.connected_seconds ?? 0}s connected · {row.state}
          </span>
        </span>
      ),
    },
    {
      key: "verdict",
      header: "Verdict / why",
      render: (row) => (
        <div className="u-max-width-320px">
          <span className={statusBadgeClass(row.status)}>{statusLabel(row.status)}</span>
          <span className="text-muted u-display-block u-margin-top-2px">
            Rules applied: {REGIME_LABEL[row.regime] ?? row.regime}
          </span>
          <div className="stack u-gap-6px u-margin-top-6px">
            {callNotes(row).map((note, index) => (
              <span
                key={`${index}-${note}`}
                className={`u-font-size-var-text-xs u-line-height-1-5 ${row.status === "mismatch" ? "u-color-var-danger" : "text-muted"}`}
              >
                {note}
              </span>
            ))}
          </div>
        </div>
      ),
    },
    {
      key: "account",
      header: "Account",
      render: (row) => (
        <span className="u-font-size-var-text-xs">
          <strong>{row.agency_name ?? "Unknown account"}</strong>
          <span className="text-muted u-display-block u-margin-top-2px">
            {row.agency_code ?? row.agency_id.slice(0, 8)}
          </span>
        </span>
      ),
    },
    {
      key: "agent",
      header: "Agent",
      render: (row) => row.agent_id ? (
        <span className="u-font-size-var-text-xs">
          <strong>{row.agent_name || "Unnamed agent"}</strong>
          <span className="text-muted u-display-block u-margin-top-2px">
            {row.agent_code ?? row.agent_id.slice(0, 8)}
          </span>
        </span>
      ) : <span className="text-muted u-font-size-var-text-xs">Unassigned</span>,
    },
    {
      key: "campaign",
      header: "Campaign",
      render: (row) => (
        <span className="u-font-size-var-text-xs">
          <strong>{row.campaign_name ?? "Unknown campaign"}</strong>
          <span className="text-muted u-display-block u-margin-top-2px">
            {row.marketplace?.qualified === true
              ? "Qualified"
              : row.marketplace?.qualified === false
                ? "Not qualified"
                : "Qualification unavailable"}
          </span>
        </span>
      ),
    },
    {
      key: "invoice",
      header: "Invoice",
      render: (row) => {
        if (!row.invoice_id) return <span className="cc-badge">No invoice</span>;
        const total = cents(row.invoice_total_cents);
        return (
          <span className="u-font-size-var-text-xs u-white-space-nowrap">
            <strong className="text-mono-sm u-display-block">
              {total === null ? "Total unavailable" : signedCents(total)}
            </strong>
            <span className={`${invoiceBadgeClass(row.invoice_status)} u-margin-top-6px`}>
              {row.invoice_status ?? "unknown"}
            </span>
          </span>
        );
      },
    },
    {
      key: "agency_charge",
      header: "Agency charge",
      render: (row) => (
        <span className="u-font-size-var-text-xs u-white-space-nowrap">
          <strong className="text-mono-sm">{chargeCents(row.agency_charge_cents_abs)}</strong>
          <span className="text-muted u-display-block u-margin-top-2px">
            {row.expected_agency_charge_cents === null
              ? "Expected: not determinable"
              : `Expected ${chargeCents(row.expected_agency_charge_cents)}`}
          </span>
        </span>
      ),
    },
    {
      key: "agent_charge",
      header: "Agent charge",
      render: (row) => (
        <span className="u-font-size-var-text-xs u-white-space-nowrap">
          <strong className="text-mono-sm">{chargeCents(row.agent_charge_cents_abs)}</strong>
          <span className="text-muted u-display-block u-margin-top-2px">
            {row.expected_agent_charge_cents === null
              ? "Expected: not determinable"
              : `Expected ${chargeCents(row.expected_agent_charge_cents)}`}
          </span>
        </span>
      ),
    },
    {
      key: "balance_before",
      header: "Agent balance before",
      render: (row) => {
        if (!row.agent_id) return <span className="text-muted u-font-size-var-text-xs">No agent</span>;
        const beforeCharge = cents(row.agent_balance_before);
        // The judge decides on the balance at the FINALIZE instant (the
        // invoice's own transaction), so that is the number this column
        // shows. The "balance when the call ended" figure is a different,
        // looser number — it is never silently substituted for it, because
        // that would show an admin a number the verdict was NOT based on.
        const atFinalize = cents(row.agent_balance_at_finalize);
        const balance = beforeCharge ?? atFinalize;
        if (balance === null) {
          return (
            <span className="text-muted u-font-size-var-text-xs">
              Unavailable — the balance at finalize cannot be reconstructed
            </span>
          );
        }
        return (
          <span className="u-font-size-var-text-xs u-white-space-nowrap">
            <strong className="text-mono-sm">{signedCents(balance)}</strong>
            <span className="text-muted u-display-block u-margin-top-2px">
              {beforeCharge !== null ? "Immediately before charge" : "At finalize"}
            </span>
          </span>
        );
      },
    },
    {
      key: "payout",
      header: "Payout",
      render: (row) => (
        <span className="u-font-size-var-text-xs u-white-space-nowrap">
          <strong className="text-mono-sm">{signedCents(cents(row.payout_cents) ?? 0)}</strong>
          <span className="text-muted u-display-block u-margin-top-2px">
            {row.payout_rows} ledger row(s)
          </span>
        </span>
      ),
    },
  ], []);

  const potColumns = useMemo<Column<PotRow>[]>(() => [
    {
      key: "account",
      header: "Account",
      render: (row) => (
        <span className="u-font-size-var-text-xs">
          <strong>{row.agency_name ?? "Unknown account"}</strong>
          <span className="text-muted u-display-block u-margin-top-2px">{row.agency_id.slice(0, 8)}</span>
        </span>
      ),
    },
    {
      key: "pot",
      header: "Agent / pot",
      render: (row) => row.agent_id ? (
        <span className="u-font-size-var-text-xs">
          <strong>{row.agent_name || "Unnamed agent"}</strong>
          <span className="text-muted u-display-block u-margin-top-2px">
            {row.agent_code ?? row.agent_id.slice(0, 8)}
          </span>
        </span>
      ) : <span className="cc-badge">Agency pot</span>,
    },
    {
      key: "ledger_sum",
      header: "Ledger sum",
      render: (row) => (
        <strong className={`text-mono-sm u-font-size-var-text-xs u-white-space-nowrap ${row.ok ? "" : "u-color-var-danger"}`}>
          {signedCents(row.ledger_sum_cents)}
        </strong>
      ),
    },
    {
      key: "displayed_balance",
      header: "Displayed balance",
      render: (row) => (
        <strong className={`text-mono-sm u-font-size-var-text-xs u-white-space-nowrap ${row.ok ? "" : "u-color-var-danger"}`}>
          {signedCents(row.displayed_balance_cents)}
        </strong>
      ),
    },
    {
      key: "rows",
      header: "Rows",
      render: (row) => <span className="text-mono-sm u-font-size-var-text-xs">{row.rows}</span>,
    },
    {
      key: "status",
      header: "Status / difference",
      render: (row) => (
        <div className="u-max-width-280px">
          <span className={row.ok ? "cc-badge cc-badge--green" : "cc-badge cc-badge--red"}>
            {row.ok ? "Adds up" : "Does not add up"}
          </span>
          <span className={`u-display-block u-font-size-var-text-xs u-margin-top-6px ${row.ok ? "text-muted" : "u-color-var-danger"}`}>
            Displayed minus ledger: {signedCents(row.displayed_balance_cents - row.ledger_sum_cents)}
          </span>
          {!row.ok && row.mismatched_rows > 0 ? (
            <span className="u-color-var-danger u-display-block u-font-size-var-text-xs u-margin-top-2px">
              {row.mismatched_rows} row(s) have a corrupted running balance.
            </span>
          ) : null}
        </div>
      ),
    },
  ], []);

  const liveMessage = loading
    ? "Loading reconciliation…"
    : error
      ? `Reconciliation failed: ${error}`
      : `Loaded ${calls.length} calls on page ${page} of ${totalPages}. ${summary.mismatch} mismatches on this page. ${pots.length} wallets checked.`;

  return (
    <div className="dashboard-page cc-page cc-reconciliation">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i /> ADMIN / FINANCE</p>
          <h1 className="u-margin-8px-0-0">Reconciliation</h1>
          <p className="text-muted u-font-size-var-text-xs u-margin-6px-0-0 u-max-width-620px">
            Who was supposed to pay, who actually paid, and whether every wallet still equals its ledger.
          </p>
        </div>
        <Link href="/dashboard/admin/payments" className="btn btn-secondary">Back to Payments</Link>
      </div>

      <section className="filter-bar" aria-label="Reconciliation filters">
        <div className="form-group u-flex-1 u-min-width-220px u-max-width-280px">
          <label className="form-label" htmlFor="reconciliation-account">Account</label>
          <select
            id="reconciliation-account"
            className="input"
            value={agencyId}
            onChange={(event) => setQuery({ agency_id: event.target.value, page: 1 })}
          >
            <option value="">All accounts</option>
            {agencyId && !agencies.some((agency) => agency.id === agencyId) ? (
              <option value={agencyId}>Selected account</option>
            ) : null}
            {sortedAgencies.map((agency) => (
              <option key={agency.id} value={agency.id}>
                {agencyOptionName(agency)}{agency.display_code ? ` (${agency.display_code})` : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="form-group u-flex-1 u-min-width-220px u-max-width-280px">
          <label className="form-label" htmlFor="reconciliation-agent">Agent</label>
          <select
            id="reconciliation-agent"
            className="input"
            value={agentId}
            onChange={(event) => setQuery({ agent_id: event.target.value, page: 1 })}
          >
            <option value="">All agents</option>
            {agentId && !agents.some((agent) => agent.id === agentId) ? (
              <option value={agentId}>Selected agent</option>
            ) : null}
            {sortedAgents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agentOptionName(agent)}{agent.display_code ? ` (${agent.display_code})` : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap">
          {hasFilters ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setQuery({ agency_id: "", agent_id: "", page: 1 })}
            >
              Clear filters
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={loading}
            onClick={() => setReloadToken((token) => token + 1)}
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>

        <span className="filter-bar__meta">
          {loading
            ? directoriesLoading ? "Loading filters and ledger…" : "Loading ledger…"
            : `Page ${page} of ${totalPages} · ${pagination.total} filtered calls`}
        </span>
      </section>

      {directoryError ? (
        <p className="u-color-var-danger u-font-size-var-text-xs u-margin-0" role="status">{directoryError}</p>
      ) : null}

      <p className="text-muted u-font-size-var-text-xs u-margin-0" role="status" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </p>

      {error ? (
        <section className="empty-state card" role="alert" aria-labelledby="reconciliation-error-title">
          <p><strong id="reconciliation-error-title">Reconciliation could not be loaded</strong></p>
          <p>{error}</p>
          <button
            type="button"
            className="btn btn-primary btn-sm u-margin-top-var-space-4"
            onClick={() => setReloadToken((token) => token + 1)}
          >
            Retry
          </button>
        </section>
      ) : (
        <>
          <section className="cc-metrics cc-metrics--5" aria-label="Call verdicts on this page" aria-busy={loading}>
            <SummaryMetric label="Calls on this page" value={summary.total} loading={loading} foot={`${pagination.total} across all filtered pages`} />
            <SummaryMetric label="Reconciled" value={summary.reconciled} loading={loading} foot="Expected movements match" />
            <SummaryMetric label="Not charged" value={summary.not_charged} loading={loading} foot="Explained by call or funding rules" />
            <SummaryMetric label="Short" value={summary.short} loading={loading} foot="The wallet covered only part" />
            <SummaryMetric
              label="Mismatch"
              value={summary.mismatch}
              loading={loading}
              danger={summary.mismatch > 0}
              foot={summary.mismatch > 0 ? "Review these rows first" : "Every call reconciles on this page"}
            />
          </section>

          {!loading && summary.unknown > 0 ? (
            <section className="cc-reconciliation__alert" role="status" aria-labelledby="reconciliation-unknown-title">
              <strong id="reconciliation-unknown-title" className="u-display-block u-font-500-16px-var-serif">
                {summary.unknown} call{summary.unknown === 1 ? "" : "s"} could not be verified
              </strong>
              <p className="u-margin-6px-0-0 u-font-size-var-text-xs u-line-height-1-5">
                The ledger cannot prove what the agent&apos;s wallet held at the finalize transaction, so these calls are
                counted as unverified — never as reconciled.
              </p>
            </section>
          ) : null}

          {!loading && summary.mismatch > 0 ? (
            <section className="cc-reconciliation__alert" role="alert" aria-labelledby="reconciliation-mismatch-title">
              <strong id="reconciliation-mismatch-title" className="u-display-block u-font-500-16px-var-serif">
                {summary.mismatch} call mismatch{summary.mismatch === 1 ? "" : "es"} on this page
              </strong>
              <p className="u-margin-6px-0-0 u-font-size-var-text-xs u-line-height-1-5">
                Mismatch rows are pinned to the top of the Calls table. Read every issue before treating these ledger numbers as correct.
              </p>
            </section>
          ) : null}

          <section className="card card--spacious u-padding-18px" aria-labelledby="wallets-title">
            <div className="u-display-flex u-align-items-center u-justify-content-space-between u-gap-var-space-3 u-flex-wrap-wrap">
              <div>
                <h2 id="wallets-title" className="settings-card-title u-font-size-var-text-sm">Wallets: does the money add up?</h2>
                <p className="settings-card-sub">
                  Ledger sum beside the displayed balance for every pot. All pots are checked on every load; call filters and pagination do not narrow this table.
                </p>
              </div>
              <span className={walletIssueCount > 0 ? "cc-badge cc-badge--red" : "cc-badge cc-badge--green"}>
                {walletIssueCount > 0 ? `${walletIssueCount} need review` : `${pots.length} checked`}
              </span>
            </div>

            {!loading && pots.length === 0 ? (
              <div className="empty-state">
                <p><strong>No wallet entries yet</strong></p>
                <p>Wallet pots will appear here as soon as the ledger has rows to check.</p>
              </div>
            ) : (
              <div className="u-overflow-x-auto u-margin-top-var-space-3" role="region" aria-labelledby="wallets-title">
                <DataTable
                  columns={potColumns}
                  data={pots}
                  loading={loading}
                  emptyMessage="No wallet pots to reconcile."
                  page={1}
                  totalPages={1}
                  total={pots.length}
                  onPageChange={() => {}}
                  sortBy=""
                  order="desc"
                  onSort={() => {}}
                  skeletonRows={5}
                />
              </div>
            )}
          </section>

          <section className="card card--spacious u-padding-18px" aria-labelledby="calls-title">
            <div className="u-display-flex u-align-items-center u-justify-content-space-between u-gap-var-space-3 u-flex-wrap-wrap">
              <div>
                <h2 id="calls-title" className="settings-card-title u-font-size-var-text-sm">Calls: who paid what</h2>
                <p className="settings-card-sub">
                  Actual charges sit next to the expected charges. When this page contains a mismatch, those rows come first; every available issue is printed under the verdict.
                </p>
              </div>
              <span className="text-mono-sm text-muted">{pagination.total} filtered calls</span>
            </div>

            {!loading && calls.length === 0 ? (
              <div className="empty-state">
                <p><strong>{hasFilters ? "No calls match these filters" : "No calls to reconcile"}</strong></p>
                <p>{hasFilters ? "Clear the account and agent filters to see the full ledger." : "Calls will appear here after they enter the ledger reconciliation view."}</p>
                {hasFilters ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm u-margin-top-var-space-4"
                    onClick={() => setQuery({ agency_id: "", agent_id: "", page: 1 })}
                  >
                    Clear filters
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="u-overflow-x-auto u-margin-top-var-space-3" role="region" aria-labelledby="calls-title">
                <DataTable
                  columns={callColumns}
                  data={calls}
                  loading={loading}
                  emptyMessage={hasFilters ? "No calls match these filters." : "No calls to reconcile."}
                  page={Math.min(page, totalPages)}
                  totalPages={totalPages}
                  total={pagination.total}
                  onPageChange={(nextPage) => setQuery({ page: nextPage })}
                  sortBy=""
                  order="desc"
                  onSort={() => {}}
                  skeletonRows={6}
                />
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function ReconciliationSkeleton() {
  return (
    <div className="dashboard-page cc-page" aria-busy="true" aria-label="Loading reconciliation">
      <div className="stack u-gap-var-space-3">
        <div className="skeleton skeleton-text u-height-30px u-width-200px" />
        {Array.from({ length: 7 }).map((_, index) => (
          <div key={index} className="skeleton skeleton-text" />
        ))}
      </div>
    </div>
  );
}

export default function AdminReconciliationPage() {
  return (
    <Suspense fallback={<ReconciliationSkeleton />}>
      <AdminReconciliationInner />
    </Suspense>
  );
}
