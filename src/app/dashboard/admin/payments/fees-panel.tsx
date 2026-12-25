"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { formatCents } from "@/lib/format";
import { showToast } from "@/lib/use-toast";
import { loadAgencyOptions, loadAgentOptions } from "./directory-options";
import type { AgencyOption, AgentOption } from "./directory-options";
import { FilterBar } from "@/components/ui/filter-bar";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { AlertTriangle, Receipt } from "lucide-react";

const PAGE_SIZE = 25;

interface FeeRow {
  id: string;
  agent_id: string;
  agency_id: string;
  kind: "dialer" | "software";
  amount_cents: number;
  status: string;
  due_date: string;
  invoice_id: string | null;
  charged_at: string | null;
  created_at: string;
  agent_code?: string | null;
  agent_name?: string | null;
  agent_email?: string | null;
  agency_name?: string | null;
  agency_code?: string | null;
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface FeesFilters {
  agency_id: string;
  agent_id: string;
  q: string;
  from: string;
  to: string;
  status: string;
  kind: string;
}

const EMPTY_FILTERS: FeesFilters = {
  agency_id: "",
  agent_id: "",
  q: "",
  from: "",
  to: "",
  status: "",
  kind: "",
};

const KIND_LABELS: Record<string, string> = {
  dialer: "Dialer Fee",
  software: "Software Access",
};

function appendFilters(params: URLSearchParams, filters: FeesFilters) {
  if (filters.agency_id) params.set("agency_id", filters.agency_id);
  if (filters.agent_id) params.set("agent_id", filters.agent_id);
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.status) params.set("status", filters.status);
  if (filters.kind) params.set("kind", filters.kind);
}

export function buildFeesListUrl(filters: FeesFilters, page: number): string {
  const params = new URLSearchParams({
    view: "fees",
    page: String(page),
    limit: String(PAGE_SIZE),
  });
  appendFilters(params, filters);
  return `/api/v1/admin/finance?${params.toString()}`;
}

export function buildFeesExportUrl(
  filters: FeesFilters,
  format: "csv" | "xlsx",
): string {
  const params = new URLSearchParams({ view: "fees", format });
  appendFilters(params, filters);
  return `/api/v1/admin/finance/export?${params.toString()}`;
}

function statusBadgeVariant(status: string): BadgeVariant {
  if (status === "charged") return "success";
  if (status === "failed") return "danger";
  if (status === "pending" || status === "waived") return "warning";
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

/**
 * `due_date` arrives as a plain `YYYY-MM-DD` calendar date. It is read in
 * LOCAL time on purpose: `new Date("2026-12-15")` is UTC midnight, which in
 * any timezone behind UTC lands on the previous local day and would mark a
 * fee overdue on the day it is due.
 */
function isOverdue(dueDate: string): boolean {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dueDate.trim());
  const due = parts
    ? new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]))
    : new Date(dueDate);
  if (Number.isNaN(due.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return due < today;
}

export default function FeesPanel() {
  const [filters, setFilters] = useState<FeesFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<FeeRow[]>([]);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    limit: PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [agencies, setAgencies] = useState<AgencyOption[]>([]);

  const listUrl = useMemo(() => buildFeesListUrl(filters, page), [filters, page]);

  const refresh = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function loadFees() {
      setLoading(true);
      setError(null);
      setRows([]);
      setPagination((current) => ({ ...current, page, total: 0, totalPages: 1 }));
      try {
        const res = await fetch(listUrl, { signal: controller.signal });
        const body = await res.json().catch(() => null) as {
          message?: string;
          data?: FeeRow[];
          pagination?: Pagination;
        } | null;
        if (!res.ok) {
          throw new Error(body?.message ?? "The fees could not be loaded.");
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
        setError(loadError instanceof Error ? loadError.message : "Network error loading fees.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadFees();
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

  function updateFilter<K extends keyof FeesFilters>(key: K, value: FeesFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  async function act(id: string, action: "charge" | "waive") {
    if (!confirm(`${action === "charge" ? "Charge" : "Waive"} this fee?`)) return;
    setBusy(id);
    try {
      const res = await fetch(`/api/v1/agent-fees/${id}/${action}`, { method: "POST" });
      const body = await res.json().catch(() => null) as { message?: string } | null;
      if (!res.ok) {
        showToast(body?.message ?? "Action failed", "error");
        return;
      }
      showToast(body?.message ?? "Done", "success");
      refresh();
    } catch {
      showToast("Network error", "error");
    } finally {
      setBusy(null);
    }
  }

  async function generateMonthly() {
    if (!confirm("Generate monthly fees for all eligible agents? This will create pending fees for the current billing period.")) return;
    setBusy("monthly");
    try {
      const res = await fetch("/api/v1/agent-fees", { method: "POST" });
      const body = await res.json().catch(() => null) as { message?: string; data?: { generated?: number } } | null;
      if (!res.ok) {
        showToast(body?.message ?? "Failed", "error");
        return;
      }
      showToast(`${body?.data?.generated ?? 0} fee(s) generated`, "success");
      refresh();
    } catch {
      showToast("Network error", "error");
    } finally {
      setBusy(null);
    }
  }

  async function generateWeekly() {
    if (!confirm("Generate weekly invoices? This will create invoices due Monday for pending weekly fees.")) return;
    setBusy("weekly");
    try {
      const res = await fetch("/api/v1/agent-fees/weekly", { method: "POST" });
      const body = await res.json().catch(() => null) as { message?: string; data?: { invoices?: number } } | null;
      if (!res.ok) {
        showToast(body?.message ?? "Failed", "error");
        return;
      }
      showToast(`${body?.data?.invoices ?? 0} weekly invoice(s) generated`, "success");
      refresh();
    } catch {
      showToast("Network error", "error");
    } finally {
      setBusy(null);
    }
  }

  const columns: Column<FeeRow>[] = [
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
      key: "agent_id",
      header: "Agent",
      render: (row) => (
        <span className="u-font-size-var-text-xs">
          <strong>{row.agent_name || row.agent_code || row.agent_id.slice(0, 8)}</strong>
          {row.agent_email ? <span className="text-muted u-display-block">{row.agent_email}</span> : null}
        </span>
      ),
    },
    {
      key: "agency_id",
      header: "Agency",
      render: (row) => (
        <span className="u-font-size-var-text-xs">
          {row.agency_name || row.agency_code || row.agency_id.slice(0, 8)}
        </span>
      ),
    },
    {
      key: "kind",
      header: "Type",
      nowrap: true,
      render: (row) => (
        <Badge variant={row.kind === "dialer" ? "warning" : "info"}>
          {KIND_LABELS[row.kind] ?? row.kind}
        </Badge>
      ),
    },
    {
      key: "amount_cents",
      header: "Amount",
      nowrap: true,
      align: "right",
      render: (row) => <strong className="text-mono-sm">{formatCents(row.amount_cents)}</strong>,
    },
    {
      key: "due_date",
      header: "Due",
      nowrap: true,
      render: (row) => isOverdue(row.due_date)
        ? <Badge variant="danger">{row.due_date} · Overdue</Badge>
        : <span className="text-mono-sm u-font-size-var-text-xs">{row.due_date}</span>,
    },
    {
      key: "invoice_id",
      header: "Invoice",
      nowrap: true,
      render: (row) => (
        <span className="text-mono-sm u-font-size-var-text-xs">
          {row.invoice_id ? row.invoice_id.slice(0, 8) : "—"}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      nowrap: true,
      render: (row) => <Badge variant={statusBadgeVariant(row.status)}>{row.status}</Badge>,
    },
    {
      key: "actions",
      header: "Actions",
      nowrap: true,
      align: "right",
      render: (row) => (
        <div className="u-display-flex u-gap-6px u-justify-content-flex-end">
          <button className="btn btn-sm btn-primary" disabled={busy === row.id} onClick={() => void act(row.id, "charge")}>
            Charge
          </button>
          <button className="btn btn-sm" disabled={busy === row.id} onClick={() => void act(row.id, "waive")}>
            Waive
          </button>
        </div>
      ),
    },
  ];

  const hasFilters = Boolean(
    filters.agency_id
    || filters.agent_id
    || filters.q.trim()
    || filters.from
    || filters.to
    || filters.status
    || filters.kind,
  );

  return (
    <div className="stack u-gap-var-space-5">
      <div role="region" aria-label="Fee filters and actions">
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
              <a className="btn btn-secondary btn-sm" href={buildFeesExportUrl(filters, "csv")}>CSV</a>
              <a className="btn btn-secondary btn-sm" href={buildFeesExportUrl(filters, "xlsx")}>XLSX</a>
            </>
          }
        >
          <div className="filter-bar__primary">
            <label className="filter-field" htmlFor="fees-agency">
              <span className="form-label u-margin-0">Agency</span>
              <select
                id="fees-agency"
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
            <label className="filter-field" htmlFor="fees-agent">
              <span className="form-label u-margin-0">Agent</span>
              <select
                id="fees-agent"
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
                aria-label="Fee status"
                value={filters.status}
                onChange={(event) => updateFilter("status", event.target.value)}
              >
                <option value="">All statuses</option>
                <option value="pending">Pending</option>
                <option value="charged">Charged</option>
                <option value="waived">Waived</option>
                <option value="failed">Failed</option>
              </select>
            </div>
            <div className="filter-field">
              <select
                className="select"
                aria-label="Fee type"
                value={filters.kind}
                onChange={(event) => updateFilter("kind", event.target.value)}
              >
                <option value="">All types</option>
                <option value="dialer">Dialer Fee</option>
                <option value="software">Software Access</option>
              </select>
            </div>
            <div className="filter-field">
              <input
                className="input"
                type="date"
                aria-label="Fees from"
                value={filters.from}
                onChange={(event) => updateFilter("from", event.target.value)}
              />
            </div>
            <div className="filter-field">
              <input
                className="input"
                type="date"
                aria-label="Fees to"
                value={filters.to}
                onChange={(event) => updateFilter("to", event.target.value)}
              />
            </div>
            <div className="filter-field filter-field--wide">
              <input
                className="input"
                type="search"
                aria-label="Search fees"
                placeholder="Search agent, invoice…"
                value={filters.q}
                onChange={(event) => updateFilter("q", event.target.value)}
              />
            </div>
          </div>
        </FilterBar>
      </div>

      <section className="card" aria-label="Fee generation actions">
        <SectionHeader
          as="h3"
          title="Generate fees & invoices"
          description="Per-call only: pay-as-you-go agents pay per call from their wallet and are not charged a monthly Software Access fee. Postpaid plan agents: Dialer Fee (plan price). Weekly invoices are generated every Monday and emailed to the agency automatically."
          actions={
            <>
              <button className="btn btn-secondary btn-sm" type="button" onClick={() => void generateMonthly()} disabled={busy === "monthly"}>
                {busy === "monthly" ? "Generating…" : "Generate Monthly Fees"}
              </button>
              <button className="btn btn-primary btn-sm" type="button" onClick={() => void generateWeekly()} disabled={busy === "weekly"}>
                {busy === "weekly" ? "Generating…" : "Generate Weekly Invoices"}
              </button>
            </>
          }
        />
      </section>

      <section className="card" aria-label="Agent fees">
        <SectionHeader
          as="h3"
          title="Agent fees"
          description="Pending and settled fees for the selected period."
          actions={<span className="filter-bar__meta">{loading ? "Loading…" : `${pagination.total} filtered fees`}</span>}
        />

        {error ? (
          <div role="alert">
            <EmptyState
              compact
              icon={<AlertTriangle size={22} aria-hidden />}
              title="Fees could not be loaded"
              message={error}
              action={{ label: "Retry", onClick: refresh }}
            />
          </div>
        ) : (
          <div className="u-overflow-x-auto u-margin-top-var-space-3">
            <DataTable
              columns={columns}
              data={rows}
              loading={loading}
              emptyTitle={hasFilters ? "No fees match these filters" : "No pending fees"}
              emptyIcon={<Receipt size={22} aria-hidden />}
              emptyMessage={
                hasFilters
                  ? "Clear the filters to see every fee."
                  : "Monthly generation runs on the 1st, or generate manually above."
              }
              emptyAction={hasFilters ? { label: "Clear filters", onClick: () => { setFilters(EMPTY_FILTERS); setPage(1); } } : undefined}
              page={pagination.page}
              totalPages={pagination.totalPages}
              total={pagination.total}
              onPageChange={setPage}
              sortBy="created_at"
              order="desc"
              ariaLabel="Agent fees"
            />
          </div>
        )}
      </section>
    </div>
  );
}
