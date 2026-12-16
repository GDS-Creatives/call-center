"use client";

import { useEffect, useMemo, useState } from "react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { formatCents } from "@/lib/format";
import { loadAgencyOptions, loadAgentOptions } from "./directory-options";
import type { AgencyOption, AgentOption } from "./directory-options";

const PAGE_SIZE = 25;

const LEDGER_TYPES = [
  "top_up",
  "charge",
  "manual_adjustment",
  "transfer",
  "payout",
  "disposition_payout",
  "refund",
  "reserve",
  "release",
] as const;

const TYPE_LABELS: Record<string, string> = {
  top_up: "Top up",
  charge: "Charge",
  manual_adjustment: "Manual adjustment",
  transfer: "Transfer",
  payout: "Payout",
  disposition_payout: "Disposition payout",
  refund: "Refund",
  reserve: "Reserve",
  release: "Release",
};

interface LedgerRow {
  id: string;
  type: string;
  amount_cents: number;
  currency: string;
  call_id: string | null;
  agent_id: string | null;
  agency_id: string;
  provider_reference: string | null;
  idempotency_key: string | null;
  created_at: string;
  running_balance: number;
  agent_code?: string | null;
  agent_name?: string | null;
  agent_email?: string | null;
  agency_name?: string | null;
  agency_slug?: string | null;
  agency_code?: string | null;
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface LedgerFilters {  agency_id: string;
  agent_id: string;
  q: string;
  from: string;
  to: string;
  type: string;
  direction: string;
}

const EMPTY_FILTERS: LedgerFilters = {
  agency_id: "",
  agent_id: "",
  q: "",
  from: "",
  to: "",
  type: "",
  direction: "",
};

function appendFilters(params: URLSearchParams, filters: LedgerFilters) {
  if (filters.agency_id) params.set("agency_id", filters.agency_id);
  if (filters.agent_id) params.set("agent_id", filters.agent_id);
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.type) params.set("type", filters.type);
  if (filters.direction) params.set("direction", filters.direction);
}

export function buildLedgerListUrl(filters: LedgerFilters, page: number): string {
  const params = new URLSearchParams({
    view: "ledger",
    page: String(page),
    limit: String(PAGE_SIZE),
  });
  appendFilters(params, filters);
  return `/api/v1/admin/finance?${params.toString()}`;
}

export function buildLedgerExportUrl(
  filters: LedgerFilters,
  format: "csv" | "xlsx",
): string {
  const params = new URLSearchParams({ view: "ledger", format });
  appendFilters(params, filters);
  return `/api/v1/admin/finance/export?${params.toString()}`;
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

function signedCents(cents: number): string {
  return cents < 0
    ? `−${formatCents(Math.abs(cents))}`
    : `+${formatCents(Math.abs(cents))}`;
}

export default function LedgerPanel() {
  const [filters, setFilters] = useState<LedgerFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<LedgerRow[]>([]);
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

  const listUrl = useMemo(() => buildLedgerListUrl(filters, page), [filters, page]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadLedger() {
      setLoading(true);
      setError(null);
      setRows([]);
      setPagination((current) => ({ ...current, page, total: 0, totalPages: 1 }));
      try {
        const res = await fetch(listUrl, { signal: controller.signal });
        const body = await res.json().catch(() => null) as {
          message?: string;
          data?: LedgerRow[];
          pagination?: Pagination;
        } | null;
        if (!res.ok) {
          throw new Error(body?.message ?? "The ledger could not be loaded.");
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
        setError(loadError instanceof Error ? loadError.message : "Network error loading the ledger.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadLedger();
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

  function updateFilter<K extends keyof LedgerFilters>(key: K, value: LedgerFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  const columns: Column<LedgerRow>[] = [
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
      key: "agent_id",
      header: "Agent",
      render: (row) => row.agent_id ? (
        <span className="u-font-size-var-text-xs">
          <strong>{row.agent_name || row.agent_code || row.agent_id.slice(0, 8)}</strong>
          {row.agent_email ? <span className="text-muted u-display-block">{row.agent_email}</span> : null}
        </span>
      ) : <span className="badge badge-info">Agency pot</span>,
    },
    {
      key: "agency_id",
      header: "Agency",
      render: (row) => (
        <span className="u-font-size-var-text-xs">
          {row.agency_name || row.agency_code || row.agency_slug || row.agency_id.slice(0, 8)}
        </span>
      ),
    },
    {
      key: "type",
      header: "Type",
      render: (row) => (
        <span className={`badge ${row.type === "charge" ? "badge-danger" : row.type === "top_up" || row.type === "refund" || row.type === "release" ? "badge-success" : "badge-info"}`}>
          {TYPE_LABELS[row.type] ?? row.type}
        </span>
      ),
    },
    {
      key: "direction",
      header: "Direction",
      render: (row) => row.amount_cents < 0
        ? <span className="badge badge-danger">OUT</span>
        : <span className="badge badge-success">IN</span>,
    },
    {
      key: "amount_cents",
      header: "Amount",
      render: (row) => (
        <strong className="text-mono-sm u-white-space-nowrap">{signedCents(row.amount_cents)}</strong>
      ),
    },
    {
      key: "running_balance",
      header: "Balance After",
      render: (row) => (
        <strong className="text-mono-sm u-white-space-nowrap">{formatCents(row.running_balance)}</strong>
      ),
    },
    {
      key: "call_id",
      header: "Call",
      render: (row) => (
        <span className="text-mono-sm u-font-size-var-text-xs">{row.call_id?.slice(0, 8) ?? "—"}</span>
      ),
    },
    {
      key: "provider_reference",
      header: "Reference",
      render: (row) => (
        <span className="text-mono-sm u-font-size-var-text-xs" title={row.provider_reference ?? ""}>
          {row.provider_reference ? row.provider_reference.slice(0, 16) : "—"}
        </span>
      ),
    },
    {
      key: "id",
      header: "Entry ID",
      render: (row) => (
        <span className="text-mono-sm u-font-size-var-text-xs" title={row.id}>{row.id.slice(0, 8)}</span>
      ),
    },
  ];

  const hasFilters = Boolean(
    filters.agency_id
    || filters.agent_id
    || filters.q.trim()
    || filters.from
    || filters.to
    || filters.type
    || filters.direction,
  );

  return (
    <div className="stack u-gap-var-space-5">
      <section className="filter-bar" aria-label="Ledger filters">
        <div className="filter-bar__primary">
          <label className="form-label u-margin-0" htmlFor="ledger-agency">Agency pot</label>
          <select
            id="ledger-agency"
            className="input u-max-width-180px"
            value={filters.agency_id}
            onChange={(event) => {
              const agencyId = event.target.value;
              setFilters((current) => ({
                ...current,
                agency_id: agencyId,
                agent_id: agencyId ? "" : current.agent_id,
              }));
              setPage(1);
            }}
          >
            <option value="">All pots</option>
            {agencies.map((agency) => (
              <option key={agency.id} value={agency.id}>{agencyLabel(agency)}</option>
            ))}
          </select>
          <label className="form-label u-margin-0" htmlFor="ledger-agent">Agent pot</label>
          <select
            id="ledger-agent"
            className="input u-max-width-180px"
            value={filters.agent_id}
            onChange={(event) => {
              const agentId = event.target.value;
              setFilters((current) => ({
                ...current,
                agent_id: agentId,
                agency_id: agentId ? "" : current.agency_id,
              }));
              setPage(1);
            }}
          >
            <option value="">All agents</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>{agentLabel(agent)}</option>
            ))}
          </select>
          <select
            className="input u-max-width-180px"
            aria-label="Ledger type"
            value={filters.type}
            onChange={(event) => updateFilter("type", event.target.value)}
          >
            <option value="">All types</option>
            {LEDGER_TYPES.map((type) => (
              <option key={type} value={type}>{TYPE_LABELS[type]}</option>
            ))}
          </select>
          <select
            className="input u-max-width-180px"
            aria-label="Ledger direction"
            value={filters.direction}
            onChange={(event) => updateFilter("direction", event.target.value)}
          >
            <option value="">In and out</option>
            <option value="in">Money in</option>
            <option value="out">Money out</option>
          </select>
          <input
            className="input u-max-width-180px"
            type="date"
            aria-label="Ledger from"
            value={filters.from}
            onChange={(event) => updateFilter("from", event.target.value)}
          />
          <input
            className="input u-max-width-180px"
            type="date"
            aria-label="Ledger to"
            value={filters.to}
            onChange={(event) => updateFilter("to", event.target.value)}
          />
          <input
            className="input u-min-width-220px"
            type="search"
            aria-label="Search ledger"
            placeholder="Search reference, agent, call…"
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
                setFilters(EMPTY_FILTERS);
                setPage(1);
              }}
            >
              Clear
            </button>
          ) : null}
          <a className="btn btn-secondary btn-sm" href={buildLedgerExportUrl(filters, "csv")}>CSV</a>
          <a className="btn btn-secondary btn-sm" href={buildLedgerExportUrl(filters, "xlsx")}>XLSX</a>
          <span className="filter-bar__meta">up to 5,000 rows</span>
        </div>
      </section>

      <p className="text-muted u-font-size-var-text-xs u-margin-0">
        An agent&apos;s wallet is one pot keyed by the agent; the agency filter shows the agency&apos;s own pot.
      </p>

      <section className="card card--spacious u-padding-18px" aria-labelledby="ledger-table-title">
        <div className="u-display-flex u-align-items-center u-justify-content-space-between u-gap-var-space-3 u-flex-wrap-wrap">
          <div>
            <h2 id="ledger-table-title" className="settings-card-title u-font-size-var-text-sm">Platform ledger</h2>
            <p className="settings-card-sub">Append-only entries. Balance After is the pot balance immediately after that row.</p>
          </div>
          <span className="filter-bar__meta">{loading ? "Loading…" : `${pagination.total} filtered entries`}</span>
        </div>

        {error ? (
          <div className="empty-state" role="alert">
            <p><strong>The ledger could not be loaded</strong></p>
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
            <p><strong>{hasFilters ? "No ledger entries match these filters" : "No ledger entries yet"}</strong></p>
            <p>{hasFilters ? "Clear the filters to see the full ledger." : "Top-ups, charges and transfers will appear here as money moves."}</p>
          </div>
        ) : (
          <div className="u-overflow-x-auto u-margin-top-var-space-3">
            <DataTable
              columns={columns}
              data={rows}
              emptyMessage="No ledger entries yet — money movements will appear here."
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
