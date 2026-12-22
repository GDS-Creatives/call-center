"use client";

import { useEffect, useMemo, useState } from "react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { formatCents } from "@/lib/format";
import { loadAgencyOptions, loadAgentOptions } from "./directory-options";
import type { AgencyOption, AgentOption } from "./directory-options";
import { FilterBar } from "@/components/ui/filter-bar";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { AlertTriangle, Receipt } from "lucide-react";

const PAGE_SIZE = 25;

const INVOICE_STATUSES = [
  "pending",
  "paid",
  "open",
  "overdue",
  "failed",
  "disputed",
  "void",
  "cancelled",
] as const;

interface InvoiceRow {
  id: string;
  call_id: string | null;
  agency_id: string;
  total_cents: number;
  currency: string;
  status: string;
  created_at: string;
  agency_name?: string | null;
  agency_slug?: string | null;
  agency_code?: string | null;
  agent_code?: string | null;
  agent_name?: string | null;
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface InvoicesFilters {
  agency_id: string;
  agent_id: string;
  q: string;
  from: string;
  to: string;
  status: string;
}

const EMPTY_FILTERS: InvoicesFilters = {
  agency_id: "",
  agent_id: "",
  q: "",
  from: "",
  to: "",
  status: "",
};

function appendFilters(params: URLSearchParams, filters: InvoicesFilters) {
  if (filters.agency_id) params.set("agency_id", filters.agency_id);
  if (filters.agent_id) params.set("agent_id", filters.agent_id);
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.status) params.set("status", filters.status);
}

export function buildInvoicesListUrl(filters: InvoicesFilters, page: number): string {
  const params = new URLSearchParams({
    view: "invoices",
    page: String(page),
    limit: String(PAGE_SIZE),
  });
  appendFilters(params, filters);
  return `/api/v1/admin/finance?${params.toString()}`;
}

export function buildInvoicesExportUrl(
  filters: InvoicesFilters,
  format: "csv" | "xlsx",
): string {
  const params = new URLSearchParams({ view: "invoices", format });
  appendFilters(params, filters);
  return `/api/v1/admin/finance/export?${params.toString()}`;
}

function statusBadgeVariant(status: string): BadgeVariant {
  if (status === "paid" || status === "void") return "success";
  if (status === "failed" || status === "disputed" || status === "overdue") return "danger";
  if (status === "pending" || status === "open") return "warning";
  return "info";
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

export default function InvoicesPanel() {
  const [filters, setFilters] = useState<InvoicesFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<InvoiceRow[]>([]);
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

  const listUrl = useMemo(() => buildInvoicesListUrl(filters, page), [filters, page]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadInvoices() {
      setLoading(true);
      setError(null);
      setRows([]);
      setPagination((current) => ({ ...current, page, total: 0, totalPages: 1 }));
      try {
        const res = await fetch(listUrl, { signal: controller.signal });
        const body = await res.json().catch(() => null) as {
          message?: string;
          data?: InvoiceRow[];
          pagination?: Pagination;
        } | null;
        if (!res.ok) {
          throw new Error(body?.message ?? "The invoices could not be loaded.");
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
        setError(loadError instanceof Error ? loadError.message : "Network error loading invoices.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadInvoices();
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

  function updateFilter<K extends keyof InvoicesFilters>(key: K, value: InvoicesFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  const columns: Column<InvoiceRow>[] = [
    {
      key: "created_at",
      header: "Date",
      nowrap: true,
      render: (row) => (
        <span className="text-mono-sm u-font-size-var-text-xs">
          {new Date(row.created_at).toLocaleDateString()}
        </span>
      ),
    },
    {
      key: "id",
      header: "Invoice",
      nowrap: true,
      render: (row) => (
        <span className="text-mono-sm u-font-size-var-text-xs" title={row.id}>{row.id.slice(0, 8)}</span>
      ),
    },
    {
      key: "call_id",
      header: "Call",
      nowrap: true,
      render: (row) => (
        <span className="text-mono-sm u-font-size-var-text-xs">{row.call_id?.slice(0, 8) ?? "—"}</span>
      ),
    },
    {
      key: "agency_id",
      header: "Agency",
      render: (row) => (
        <span className="u-font-size-var-text-xs">
          <strong>{row.agency_name || row.agency_code || row.agency_slug || row.agency_id.slice(0, 8)}</strong>
        </span>
      ),
    },
    {
      key: "agent_id",
      header: "Agent",
      render: (row) => row.agent_name || row.agent_code
        ? (
          <span className="u-font-size-var-text-xs">
            {row.agent_name || "Unnamed agent"}
            {row.agent_code ? <span className="text-muted u-margin-left-6px">{row.agent_code}</span> : null}
          </span>
        )
        : <span className="text-muted u-font-size-var-text-xs">—</span>,
    },
    {
      key: "total_cents",
      header: "Amount",
      nowrap: true,
      align: "right",
      render: (row) => (
        <strong className="text-mono-sm">
          {formatCents(row.total_cents)} <span className="text-muted">{row.currency}</span>
        </strong>
      ),
    },
    {
      key: "status",
      header: "Status",
      nowrap: true,
      render: (row) => <Badge variant={statusBadgeVariant(row.status)}>{row.status}</Badge>,
    },
  ];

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
      <div role="region" aria-label="Invoice filters">
        <FilterBar
          meta="up to 5,000 rows"
          actions={
            <>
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
              <a className="btn btn-secondary btn-sm" href={buildInvoicesExportUrl(filters, "csv")}>CSV</a>
              <a className="btn btn-secondary btn-sm" href={buildInvoicesExportUrl(filters, "xlsx")}>XLSX</a>
            </>
          }
        >
          <div className="filter-bar__primary">
            <label className="filter-field" htmlFor="invoices-agency">
              <span className="form-label u-margin-0">Agency</span>
              <select
                id="invoices-agency"
                className="select"
                value={filters.agency_id}
                onChange={(event) => updateFilter("agency_id", event.target.value)}
              >
                <option value="">All agencies</option>
                {agencies.map((agency) => (
                  <option key={agency.id} value={agency.id}>{agencyLabel(agency)}</option>
                ))}
              </select>
            </label>
            <label className="filter-field" htmlFor="invoices-agent">
              <span className="form-label u-margin-0">Agent</span>
              <select
                id="invoices-agent"
                className="select"
                value={filters.agent_id}
                onChange={(event) => updateFilter("agent_id", event.target.value)}
              >
                <option value="">All agents</option>
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>{agentLabel(agent)}</option>
                ))}
              </select>
            </label>
            <div className="filter-field">
              <select
                className="select"
                aria-label="Invoice status"
                value={filters.status}
                onChange={(event) => updateFilter("status", event.target.value)}
              >
                <option value="">All statuses</option>
                {INVOICE_STATUSES.map((status) => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </select>
            </div>
            <div className="filter-field">
              <input
                className="input"
                type="date"
                aria-label="Invoices from"
                value={filters.from}
                onChange={(event) => updateFilter("from", event.target.value)}
              />
            </div>
            <div className="filter-field">
              <input
                className="input"
                type="date"
                aria-label="Invoices to"
                value={filters.to}
                onChange={(event) => updateFilter("to", event.target.value)}
              />
            </div>
            <div className="filter-field filter-field--wide">
              <input
                className="input"
                type="search"
                aria-label="Search invoices"
                placeholder="Search invoice, call, agent…"
                value={filters.q}
                onChange={(event) => updateFilter("q", event.target.value)}
              />
            </div>
          </div>
        </FilterBar>
      </div>

      <section className="card" aria-label="Invoices">
        <SectionHeader
          as="h3"
          title="Invoices"
          description="Agency invoices created for calls and fee periods."
          actions={<span className="filter-bar__meta">{loading ? "Loading…" : `${pagination.total} filtered invoices`}</span>}
        />

        {error ? (
          <div role="alert">
            <EmptyState
              compact
              icon={<AlertTriangle size={22} aria-hidden />}
              title="Invoices could not be loaded"
              message={error}
              action={{ label: "Retry", onClick: () => setReloadToken((token) => token + 1) }}
            />
          </div>
        ) : (
          <div className="u-overflow-x-auto u-margin-top-var-space-3">
            <DataTable
              columns={columns}
              data={rows}
              loading={loading}
              emptyTitle={hasFilters ? "No invoices match these filters" : "No invoices yet"}
              emptyIcon={<Receipt size={22} aria-hidden />}
              emptyMessage={
                hasFilters
                  ? "Clear the filters to see every invoice."
                  : "Invoices will appear here after calls or fee periods are billed."
              }
              emptyAction={hasFilters ? { label: "Clear filters", onClick: () => { setFilters(EMPTY_FILTERS); setPage(1); } } : undefined}
              page={pagination.page}
              totalPages={pagination.totalPages}
              total={pagination.total}
              onPageChange={setPage}
              sortBy="created_at"
              order="desc"
              ariaLabel="Invoices"
            />
          </div>
        )}
      </section>
    </div>
  );
}
