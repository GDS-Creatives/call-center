"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { formatCents } from "@/lib/format";
import { showToast } from "@/lib/use-toast";
import { loadAgencyOptions, loadAgentOptions } from "./directory-options";
import type { AgencyOption, AgentOption } from "./directory-options";

const PAGE_SIZE = 25;

interface PaymentRow {
  id: string;
  agency_id: string;
  agent_id: string | null;
  plan_id: string | null;
  stripe_session_id: string;
  stripe_payment_intent_id: string | null;
  amount_cents: number;
  fee_cents: number;
  currency: string;
  livemode: boolean;
  status: string;
  created_at: string;
  completed_at: string | null;
  agent_code?: string | null;
  agent_name?: string | null;
  agency_name?: string | null;
  agency_code?: string | null;
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaymentsFilters {
  agency_id: string;
  agent_id: string;
  q: string;
  from: string;
  to: string;
  status: string;
  mode: "live" | "test" | "all";
}

const EMPTY_FILTERS: PaymentsFilters = {
  agency_id: "",
  agent_id: "",
  q: "",
  from: "",
  to: "",
  status: "",
  mode: "live",
};

function appendFilters(params: URLSearchParams, filters: PaymentsFilters) {
  if (filters.agency_id) params.set("agency_id", filters.agency_id);
  if (filters.agent_id) params.set("agent_id", filters.agent_id);
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.status) params.set("status", filters.status);
}

export function buildPaymentsListUrl(filters: PaymentsFilters, page: number): string {
  const params = new URLSearchParams({
    view: "payments",
    page: String(page),
    limit: String(PAGE_SIZE),
    mode: filters.mode,
  });
  appendFilters(params, filters);
  return `/api/v1/admin/finance?${params.toString()}`;
}

export function buildPaymentsExportUrl(
  filters: PaymentsFilters,
  format: "csv" | "xlsx",
): string {
  const params = new URLSearchParams({ view: "payments", format });
  appendFilters(params, filters);
  params.set("mode", filters.mode);
  return `/api/v1/admin/finance/export?${params.toString()}`;
}

function statusBadgeClass(status: string): string {
  if (status === "completed") return "badge badge-success";
  if (status === "pending") return "badge badge-warning";
  if (status === "failed" || status === "refunded" || status === "disputed") {
    return "badge badge-danger";
  }
  return "badge badge-info";
}

function agentLabel(agent: AgentOption): string {
  return agent.user_name?.trim()
    || agent.user_email?.trim()
    || agent.display_code?.trim()
    || agent.id.slice(0, 8);
}

function agencyLabel(agency: AgencyOption): string {
  return agency.name?.trim()
    || agency.slug?.trim()
    || agency.display_code?.trim()
    || agency.id.slice(0, 8);
}

export default function PaymentsPanel() {
  const [filters, setFilters] = useState<PaymentsFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    limit: PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [verifying, setVerifying] = useState<string | null>(null);
  const [sessionInput, setSessionInput] = useState("");
  const [reconciling, setReconciling] = useState(false);
  const [liveSummary, setLiveSummary] = useState<{
    completed_count: number;
    total_net_cents: number;
    total_fees_cents: number;
  } | null>(null);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [agencies, setAgencies] = useState<AgencyOption[]>([]);

  const listUrl = useMemo(() => buildPaymentsListUrl(filters, page), [filters, page]);

  const loadSummary = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/payments/summary");
      if (!res.ok) return;
      const body = await res.json();
      setLiveSummary(body.data ?? null);
    } catch {
      // The summary is a convenience; the payment rows remain authoritative.
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadPayments() {
      setLoading(true);
      setError(null);
      setRows([]);
      setPagination((current) => ({ ...current, page, total: 0, totalPages: 1 }));
      try {
        const res = await fetch(listUrl, { signal: controller.signal });
        const body = await res.json().catch(() => null) as {
          message?: string;
          data?: PaymentRow[];
          pagination?: Pagination;
        } | null;
        if (!res.ok) {
          throw new Error(body?.message ?? "The payments could not be loaded.");
        }
        if (controller.signal.aborted) return;
        setRows(Array.isArray(body?.data) ? body.data : []);
        setPagination({
          page: body?.pagination?.page ?? page,
          limit: body?.pagination?.limit ?? PAGE_SIZE,
          total: body?.pagination?.total ?? body?.data?.length ?? 0,
          totalPages: Math.max(1, body?.pagination?.totalPages ?? 1),
        });
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(loadError instanceof Error ? loadError.message : "Network error loading payments.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadPayments();
    return () => controller.abort();
  }, [listUrl, page, reloadToken]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadDirectories() {
      try {
        const [agentList, agencyList] = await Promise.all([
          loadAgentOptions(controller.signal),
          loadAgencyOptions(controller.signal),
        ]);
        if (controller.signal.aborted) return;
        setAgents(agentList);
        setAgencies(agencyList);
      } catch {
        // Direct identifiers can still be pasted if the directory is unavailable.
      }
    }
    void loadDirectories();
    return () => controller.abort();
  }, []);

  function updateFilter<K extends keyof PaymentsFilters>(key: K, value: PaymentsFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  async function verify(row: PaymentRow) {
    setVerifying(row.id);
    try {
      const res = await fetch("/api/v1/payments/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: row.stripe_session_id }),
      });
      const body = await res.json().catch(() => null) as {
        message?: string;
        data?: { credited?: boolean; amount_cents?: number };
      } | null;
      if (!res.ok) {
        showToast(body?.message ?? "Verification failed", "error");
        return;
      }
      showToast(
        body?.data?.credited
          ? `Credited ${formatCents(body.data.amount_cents ?? 0)}`
          : "Already completed — nothing to credit",
        "success",
      );
      setReloadToken((token) => token + 1);
      void loadSummary();
    } catch {
      showToast("Network error verifying payment", "error");
    } finally {
      setVerifying(null);
    }
  }

  async function reconcileMissing(event: React.FormEvent) {
    event.preventDefault();
    const sessionId = sessionInput.trim();
    if (!sessionId) return;
    setReconciling(true);
    try {
      const res = await fetch("/api/v1/payments/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId }),
      });
      const body = await res.json().catch(() => null) as {
        message?: string;
        data?: { credited?: boolean; amount_cents?: number };
      } | null;
      if (!res.ok) {
        showToast(body?.message ?? "Reconcile failed", "error");
        return;
      }
      showToast(
        body?.data?.credited
          ? `Recovered + credited ${formatCents(body.data.amount_cents ?? 0)}`
          : "Session verified — already credited",
        "success",
      );
      setSessionInput("");
      setReloadToken((token) => token + 1);
      void loadSummary();
    } catch {
      showToast("Network error", "error");
    } finally {
      setReconciling(false);
    }
  }

  const columns: Column<PaymentRow>[] = [
    {
      key: "created_at",
      header: "Date",
      render: (row) => (
        <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
          {new Date(row.created_at).toLocaleString()}
        </span>
      ),
    },
    {
      key: "amount_cents",
      header: "Credit / Fee",
      render: (row) => (
        <span className="u-font-size-var-text-xs u-white-space-nowrap">
          <strong>{formatCents(row.amount_cents)}</strong>
          <span className="text-muted"> + {formatCents(row.fee_cents ?? 0)} fee</span>
        </span>
      ),
    },
    {
      key: "agent_id",
      header: "Agent / Agency",
      render: (row) => (
        <span className="u-font-size-var-text-xs">
          <strong>{row.agent_name || row.agent_code || (row.agent_id ? row.agent_id.slice(0, 8) : "Agency")}</strong>
          <span className="text-muted u-display-block">
            {row.agency_name || row.agency_code || row.agency_id.slice(0, 8)}
          </span>
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => <span className={statusBadgeClass(row.status)}>{row.status}</span>,
    },
    {
      key: "livemode",
      header: "Mode",
      render: (row) => row.livemode === false
        ? <span className="badge badge-info">TEST</span>
        : <span className="badge badge-success">LIVE</span>,
    },
    {
      key: "stripe_session_id",
      header: "Stripe",
      render: (row) => (
        <span className="u-display-inline-flex u-gap-6px u-align-items-center">
          <span className="text-mono-sm u-font-size-var-text-xs">{row.stripe_session_id.slice(0, 18)}…</span>
          <a
            className="btn btn-ghost btn-sm u-font-size-var-text-xs u-padding-2px-8px"
            href={`https://dashboard.stripe.com/search?query=${encodeURIComponent(row.stripe_session_id)}`}
            target="_blank"
            rel="noreferrer"
          >
            Open ↗
          </a>
        </span>
      ),
    },
    {
      key: "id",
      header: "Verify",
      render: (row) => row.status === "pending" ? (
        <button
          className="btn btn-sm btn-secondary u-font-size-var-text-xs"
          disabled={verifying === row.id}
          onClick={() => void verify(row)}
        >
          {verifying === row.id ? "Checking…" : "Verify"}
        </button>
      ) : <span className="text-muted u-font-size-var-text-xs">—</span>,
    },
  ];

  const liveCompleted = rows.filter((row) => row.livemode !== false && row.status === "completed");
  // Number() on every term: a money column that arrives as a string would
  // otherwise concatenate ("25000" + "3000") and show a wrong collected total.
  const totalNet = liveSummary?.total_net_cents
    ?? liveCompleted.reduce((sum, row) => sum + Number(row.amount_cents ?? 0), 0);
  const totalFees = liveSummary?.total_fees_cents
    ?? liveCompleted.reduce((sum, row) => sum + Number(row.fee_cents ?? 0), 0);
  const completedCount = liveSummary?.completed_count ?? liveCompleted.length;
  const pending = rows.filter((row) => row.status === "pending");
  const hasFilters = Boolean(
    filters.agency_id
    || filters.agent_id
    || filters.q.trim()
    || filters.from
    || filters.to
    || filters.status,
  );

  return (
    <div className="stack u-gap-var-space-5">
      <section className="filter-bar" aria-label="Payment filters">
        <div className="filter-bar__primary">
          <label className="form-label u-margin-0" htmlFor="payments-agency">Agency</label>
          <select
            id="payments-agency"
            className="input u-max-width-180px"
            value={filters.agency_id}
            onChange={(event) => updateFilter("agency_id", event.target.value)}
          >
            <option value="">All agencies</option>
            {agencies.map((agency) => (
              <option key={agency.id} value={agency.id}>{agencyLabel(agency)}</option>
            ))}
          </select>
          <label className="form-label u-margin-0" htmlFor="payments-agent">Agent</label>
          <select
            id="payments-agent"
            className="input u-max-width-180px"
            value={filters.agent_id}
            onChange={(event) => updateFilter("agent_id", event.target.value)}
          >
            <option value="">All agents</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>{agentLabel(agent)}</option>
            ))}
          </select>
          <select
            className="input u-max-width-180px"
            aria-label="Payment status"
            value={filters.status}
            onChange={(event) => updateFilter("status", event.target.value)}
          >
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
            <option value="refunded">Refunded</option>
          </select>
          <input
            className="input u-max-width-180px"
            type="date"
            aria-label="Payments from"
            value={filters.from}
            onChange={(event) => updateFilter("from", event.target.value)}
          />
          <input
            className="input u-max-width-180px"
            type="date"
            aria-label="Payments to"
            value={filters.to}
            onChange={(event) => updateFilter("to", event.target.value)}
          />
          <input
            className="input u-min-width-220px"
            type="search"
            aria-label="Search payments"
            placeholder="Search payments…"
            value={filters.q}
            onChange={(event) => updateFilter("q", event.target.value)}
          />
        </div>
        <div className="filter-bar__group">
          {hasFilters ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setFilters({ ...EMPTY_FILTERS, mode: filters.mode });
                setPage(1);
              }}
            >
              Clear
            </button>
          ) : null}
          <a className="btn btn-secondary btn-sm" href={buildPaymentsExportUrl(filters, "csv")}>CSV</a>
          <a className="btn btn-secondary btn-sm" href={buildPaymentsExportUrl(filters, "xlsx")}>XLSX</a>
          <span className="filter-bar__meta">up to 5,000 rows</span>
        </div>
      </section>

      <section className="cc-metrics cc-metrics--5" aria-label="Payment totals">
        <article className="cc-metric">
          <span className="cc-metric__label">Collected (net credit) · Live</span>
          <span className="cc-metric__value">{formatCents(totalNet)}</span>
          <span className="cc-metric__foot">{completedCount} completed live payments</span>
        </article>
        <article className="cc-metric">
          <span className="cc-metric__label">Processing fees (3%) · Live</span>
          <span className="cc-metric__value">{formatCents(totalFees)}</span>
          <span className="cc-metric__foot">Passed through to payers</span>
        </article>
        <article className="cc-metric">
          <span className="cc-metric__label">Pending</span>
          <span className="cc-metric__value">{pending.length}</span>
          <span className="cc-metric__foot">{pending.length ? "Verify rows below" : "Nothing awaiting"}</span>
        </article>
      </section>

      <section className="card card--spacious u-padding-18px" aria-labelledby="recover-payment-title">
        <h2 id="recover-payment-title" className="settings-card-title u-font-size-var-text-sm">Recover a missing payment</h2>
        <p className="settings-card-sub">
          Paste a Stripe Checkout session id (starts with <span className="text-mono-sm">cs_</span>) — paid sessions are verified with Stripe and credited immediately.
        </p>
        <form onSubmit={reconcileMissing} className="u-display-flex u-gap-var-space-2 u-margin-top-var-space-3 u-flex-wrap-wrap">
          <input
            className="input u-flex-1 u-min-width-220px u-font-family-var-mono u-font-size-var-text-xs"
            value={sessionInput}
            onChange={(event) => setSessionInput(event.target.value)}
            placeholder="cs_live_… or cs_test_…"
            aria-label="Stripe Checkout session id"
          />
          <button className="btn btn-primary btn-sm" type="submit" disabled={reconciling || !sessionInput.trim()}>
            {reconciling ? "Verifying…" : "Verify + Credit"}
          </button>
        </form>
      </section>

      <section className="card card--spacious u-padding-18px" aria-labelledby="payment-history-title">
        <div className="u-display-flex u-align-items-center u-justify-content-space-between u-gap-var-space-3 u-flex-wrap-wrap">
          <div>
            <h2 id="payment-history-title" className="settings-card-title u-font-size-var-text-sm">Payment history</h2>
            <p className="settings-card-sub">Live is the default. Test-mode payments never mix into the live totals above.</p>
          </div>
          <div className="filter-bar__segment" role="group" aria-label="Stripe mode filter">
            {(["live", "test", "all"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`btn btn-sm${filters.mode === mode ? " btn-primary" : ""}`}
                aria-pressed={filters.mode === mode}
                onClick={() => updateFilter("mode", mode)}
                title={mode === "live" ? "Real charges only" : mode === "test" ? "Stripe test-mode payments" : "Everything"}
              >
                {mode === "live" ? "● Live" : mode === "test" ? "◐ Test" : "All"}
              </button>
            ))}
          </div>
        </div>

        {error ? (
          <div className="empty-state" role="alert">
            <p><strong>Payments could not be loaded</strong></p>
            <p>{error}</p>
            <button type="button" className="btn btn-secondary btn-sm u-margin-top-var-space-4" onClick={() => setReloadToken((token) => token + 1)}>
              Retry
            </button>
          </div>
        ) : loading ? (
          <div className="stack u-gap-var-space-2 u-margin-top-var-space-3">
            {Array.from({ length: 5 }).map((_, index) => <div key={index} className="skeleton skeleton-text" />)}
          </div>
        ) : rows.length === 0 ? (
          <div className="empty-state">
            <p><strong>{hasFilters ? "No payments match these filters" : "No payments yet"}</strong></p>
            <p>{hasFilters ? "Clear the filters to see every payment." : "Top-ups will appear here after Stripe confirms them."}</p>
          </div>
        ) : (
          <div className="u-overflow-x-auto u-margin-top-var-space-3">
            <DataTable
              columns={columns}
              data={rows}
              emptyMessage="No payments yet — top-ups will appear here."
              page={pagination.page}
              totalPages={pagination.totalPages}
              total={pagination.total}
              onPageChange={setPage}
              sortBy="created_at"
              order="desc"
              onSort={() => {}}
            />
          </div>
        )}
      </section>
    </div>
  );
}
