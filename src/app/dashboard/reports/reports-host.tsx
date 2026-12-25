"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  DEFAULT_REPORT_DAYS,
  REPORT_PAGE_SIZE,
  REPORT_RANGES,
  REPORT_TABS,
  REPORT_TAB_LABELS,
  parseReportTab,
  type ReportColumn,
  type ReportFilters,
  type ReportResult,
  type ReportSummary,
  type ReportTab,
} from "@/domain/reports";
import { BarChart3 } from "lucide-react";
import { formatCents, formatDuration } from "@/lib/format";
import { showToast } from "@/lib/use-toast";
import EmptyState from "@/components/empty-state";
import ErrorState from "@/components/error-state";
import Skeleton from "@/components/skeleton";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { StatCard } from "@/components/ui/stat-card";
import { FilterBar } from "@/components/ui/filter-bar";
import { Badge } from "@/components/ui/badge";
import {
  loadAgencyOptions,
  loadAgentOptions,
  type AgencyOption,
  type AgentOption,
} from "../admin/payments/directory-options";
import {
  buildReportExportUrl,
  buildReportListUrl,
  buildReportsPageQuery,
  filtersFromSearchParams,
  nextReportTab,
} from "./report-query";

const Charts = dynamic(() => import("@/components/reports-charts"), { ssr: false });

export interface ReportsHostProps {
  viewerRole: string;
  isHead: boolean;
}

function displayValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (key.endsWith("_cents")) {
    const cents = Number(value);
    return Number.isFinite(cents) ? formatCents(cents) : String(value);
  }
  if (key === "conversion_rate") {
    const rate = Number(value);
    return Number.isFinite(rate) ? `${rate}%` : String(value);
  }
  return String(value);
}

function agencyLabel(agency: AgencyOption): string {
  return (
    agency.name?.trim() ||
    agency.slug?.trim() ||
    agency.display_code?.trim() ||
    agency.id.slice(0, 8)
  );
}

function agentOptionLabel(agent: AgentOption): string {
  return (
    agent.user_name?.trim() ||
    agent.user_email?.trim() ||
    agent.display_code?.trim() ||
    agent.id.slice(0, 8)
  );
}

function scopeCopy(role: string, isHead: boolean): string {
  if (role === "admin") return "Platform-wide data. Narrow by account or agent with the filters.";
  if (role === "publisher") return "Your own calls and payouts only.";
  if (isHead) return "Your agency only.";
  return "Your own calls only.";
}

function cardsFor(
  tab: ReportTab,
  summary: ReportSummary,
  publisherCount: number,
  isPublisher: boolean,
): { label: string; value: string | number; accent: "purple" | "blue" | "amber" | "red" }[] {
  if (tab === "overview") {
    return [
      { label: "CALLS", value: summary.total_calls, accent: "purple" },
      {
        label: isPublisher ? "PAYOUTS" : "REVENUE",
        value: formatCents(isPublisher ? summary.payout_cents : summary.total_revenue_cents),
        accent: "blue",
      },
      { label: "CONVERSION", value: `${summary.conversion_rate}%`, accent: "amber" },
      { label: "AVG DURATION", value: formatDuration(summary.avg_duration_seconds), accent: "red" },
    ];
  }
  if (tab === "calls") {
    return [
      { label: "CALLS", value: summary.total_calls, accent: "purple" },
      { label: "CONNECTED", value: summary.connected_calls, accent: "blue" },
      { label: "CONVERSION", value: `${summary.conversion_rate}%`, accent: "amber" },
      { label: "AVG DURATION", value: formatDuration(summary.avg_duration_seconds), accent: "red" },
    ];
  }
  if (tab === "revenue") {
    if (isPublisher) {
      return [
        { label: "PAYOUTS", value: formatCents(summary.payout_cents), accent: "blue" },
        { label: "CALLS", value: summary.total_calls, accent: "purple" },
        { label: "QUALIFIED CALLS", value: summary.qualified_calls, accent: "amber" },
      ];
    }
    return [
      { label: "REVENUE (PAID)", value: formatCents(summary.total_revenue_cents), accent: "blue" },
      { label: "PAID INVOICES", value: summary.paid_invoice_count, accent: "purple" },
    ];
  }
  if (tab === "agents") {
    return [
      { label: "CALLS", value: summary.total_calls, accent: "purple" },
      { label: "CONNECTED", value: summary.connected_calls, accent: "blue" },
      { label: "CONVERSION", value: `${summary.conversion_rate}%`, accent: "amber" },
      { label: "AVG DURATION", value: formatDuration(summary.avg_duration_seconds), accent: "red" },
    ];
  }
  return [
    { label: "PUBLISHERS", value: publisherCount, accent: "purple" },
    { label: "CALLS", value: summary.total_calls, accent: "blue" },
    { label: "QUALIFIED CALLS", value: summary.qualified_calls, accent: "amber" },
    { label: "PAYOUTS", value: formatCents(summary.payout_cents), accent: "red" },
  ];
}

export default function ReportsHost({ viewerRole, isHead }: ReportsHostProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const tab = parseReportTab(searchParams.get("tab"));
  const filters = useMemo(
    () => filtersFromSearchParams(new URLSearchParams(queryString)),
    [queryString],
  );
  const isAdmin = viewerRole === "admin";
  const isPublisher = viewerRole === "publisher";

  const [report, setReport] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<"csv" | "xlsx" | null>(null);
  const [page, setPage] = useState(1);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [agencies, setAgencies] = useState<AgencyOption[]>([]);
  const tabListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    void Promise.all([
      loadAgentOptions(controller.signal),
      loadAgencyOptions(controller.signal),
    ])
      .then(([agentList, agencyList]) => {
        if (controller.signal.aborted) return;
        setAgents(agentList);
        setAgencies(agencyList);
      })
      .catch(() => {
        /* The filters still work with an empty directory. */
      });
    return () => controller.abort();
  }, [isAdmin]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setPage(1);
    fetch(buildReportListUrl(tab, filters), { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as
          | { data?: ReportResult; message?: string }
          | null;
        if (!res.ok) {
          throw new Error(body?.message ?? `Report request failed (${res.status})`);
        }
        if (!body?.data) throw new Error("The report response was incomplete.");
        setReport(body.data);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setReport(null);
        setError(err instanceof Error ? err.message : "The report could not be loaded.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [tab, filters]);

  function navigate(nextTab: ReportTab, nextFilters: ReportFilters) {
    router.push(`${pathname}${buildReportsPageQuery(nextTab, nextFilters)}`, { scroll: false });
  }

  function selectTab(next: ReportTab) {
    navigate(next, filters);
  }

  function moveTab(event: React.KeyboardEvent<HTMLButtonElement>, current: ReportTab) {
    const next = nextReportTab(current, event.key);
    if (!next) return;
    event.preventDefault();
    navigate(next, filters);
    const target = tabListRef.current?.querySelector<HTMLButtonElement>(`#${next}-tab`);
    target?.focus();
  }

  function updateFilter(key: "days" | "agency_id" | "agent_id", value: string | number) {
    const next: ReportFilters = { ...filters };
    if (key === "days") {
      next.days = Number(value) || DEFAULT_REPORT_DAYS;
    } else if (value) {
      next[key] = String(value);
    } else {
      delete next[key];
    }
    navigate(tab, next);
  }

  async function handleExport(format: "csv" | "xlsx") {
    if (exporting) return;
    setExporting(format);
    try {
      const res = await fetch(buildReportExportUrl(tab, filters, format));
      if (!res.ok) {
        let message = `Export failed (${res.status})`;
        try {
          const body = (await res.json()) as { message?: string };
          if (body?.message) message = body.message;
        } catch {
          /* non-JSON error body */
        }
        showToast(message, "error");
        return;
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const filename =
        disposition.match(/filename="([^"]+)"/)?.[1] ||
        `reports-${tab}-export.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (res.headers.get("X-Export-Truncated") === "true") {
        showToast(
          "Export capped at 5,000 rows — narrow the filters for the complete set",
          "warning",
        );
      } else {
        showToast(`${format.toUpperCase()} downloaded`, "success");
      }
    } catch {
      showToast("Export failed — network error", "error");
    } finally {
      setExporting(null);
    }
  }

  const rangeOptions = useMemo(() => {
    const options: number[] = [...REPORT_RANGES];
    if (!options.includes(filters.days)) options.push(filters.days);
    options.sort((a, b) => a - b);
    return options;
  }, [filters.days]);

  const rows = report?.rows ?? [];
  const totalPages = Math.max(1, Math.ceil(rows.length / REPORT_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visibleRows = rows.slice(
    (safePage - 1) * REPORT_PAGE_SIZE,
    safePage * REPORT_PAGE_SIZE,
  );
  const columns: ReportColumn[] = report?.columns ?? [];
  const summary: ReportSummary = report?.summary ?? {
    total_calls: 0,
    connected_calls: 0,
    missed_calls: 0,
    failed_calls: 0,
    conversion_rate: 0,
    avg_duration_seconds: 0,
    total_revenue_cents: 0,
    paid_invoice_count: 0,
    payout_cents: 0,
    qualified_calls: 0,
    settlement: null,
  };
  const cards = cardsFor(tab, summary, rows.length, isPublisher);
  const hasOptionalFilters = Boolean(filters.agency_id || filters.agent_id || filters.publisher_id);
  const settlement = report?.summary.settlement ?? null;

  const chartVolume = rows.map((row) => ({
    date: String(row.date ?? ""),
    count: Number(row.calls ?? 0),
  }));
  const chartRevenue = rows.map((row) => ({
    date: String(row.date ?? ""),
    revenue_cents: Number(row.revenue_cents ?? 0),
    count: Number(row.calls ?? 0),
  }));
  const chartConversion = rows.map((row) => ({
    date: String(row.date ?? ""),
    total: Number(row.calls ?? 0),
    connected: Number(row.connected ?? 0),
    conversion_rate: Number(row.conversion_rate ?? 0),
  }));
  const chartDuration = rows.map((row) => ({
    date: String(row.date ?? ""),
    avg_seconds: Number(row.avg_duration_seconds ?? 0),
    total_calls: Number(row.connected ?? 0),
  }));

  return (
    <div className="dashboard-page cc-page cc-tabs">
      <PageHeader
        eyebrow="Analytics"
        title="Reports"
        description={`${scopeCopy(viewerRole, isHead)} Every tab exports the same rows it shows, capped at 5,000 rows.`}
        actions={
          isPublisher ? undefined : (
            <>
              {isAdmin ? (
                <>
                  <Link href="/dashboard/admin/revenue" className="btn btn-ghost btn-sm">
                    Revenue
                  </Link>
                  <Link href="/dashboard/admin/disputes" className="btn btn-ghost btn-sm">
                    Disputes
                  </Link>
                  <Link href="/dashboard/admin/closed-sales" className="btn btn-ghost btn-sm">
                    Closed Sales
                  </Link>
                </>
              ) : (
                <Link href="/dashboard/closed-sales" className="btn btn-ghost btn-sm">
                  Closed Sales
                </Link>
              )}
            </>
          )
        }
        tabs={
          <div className="tabs" role="tablist" aria-label="Report views" ref={tabListRef}>
            {REPORT_TABS.map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                id={`${item}-tab`}
                aria-selected={tab === item}
                aria-controls={`${item}-panel`}
                tabIndex={tab === item ? 0 : -1}
                className={`tab-trigger${tab === item ? " tab-trigger--active" : ""}`}
                onClick={() => selectTab(item)}
                onKeyDown={(event) => moveTab(event, item)}
              >
                {REPORT_TAB_LABELS[item]}
              </button>
            ))}
          </div>
        }
      />

      <section aria-label="Report filters">
        <FilterBar
          meta="up to 5,000 rows"
          actions={
            <>
              {hasOptionalFilters ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => navigate(tab, { days: filters.days })}
                >
                  Clear
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handleExport("csv")}
                disabled={exporting !== null}
              >
                {exporting === "csv" ? "Exporting…" : "CSV"}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handleExport("xlsx")}
                disabled={exporting !== null}
              >
                {exporting === "xlsx" ? "Exporting…" : "XLSX"}
              </button>
            </>
          }
        >
          <div className="filter-bar__primary">
            <label className="filter-field" htmlFor="reports-range">
              <span className="form-label u-margin-0">Range</span>
              <select
                id="reports-range"
                className="select"
                value={filters.days}
                onChange={(event) => updateFilter("days", event.target.value)}
              >
                {rangeOptions.map((days) => (
                  <option key={days} value={days}>{days} days</option>
                ))}
              </select>
            </label>

            {isAdmin ? (
              <>
                <label className="filter-field" htmlFor="reports-agency">
                  <span className="form-label u-margin-0">Account</span>
                  <select
                    id="reports-agency"
                    className="select"
                    value={filters.agency_id ?? ""}
                    onChange={(event) => updateFilter("agency_id", event.target.value)}
                  >
                    <option value="">All accounts</option>
                    {agencies.map((agency) => (
                      <option key={agency.id} value={agency.id}>{agencyLabel(agency)}</option>
                    ))}
                  </select>
                </label>

                <label className="filter-field" htmlFor="reports-agent">
                  <span className="form-label u-margin-0">Agent</span>
                  <select
                    id="reports-agent"
                    className="select"
                    value={filters.agent_id ?? ""}
                    onChange={(event) => updateFilter("agent_id", event.target.value)}
                  >
                    <option value="">All agents</option>
                    {agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>{agentOptionLabel(agent)}</option>
                    ))}
                  </select>
                </label>
              </>
            ) : null}
          </div>
        </FilterBar>
      </section>

      <div
        role="tabpanel"
        id={`${tab}-panel`}
        aria-labelledby={`${tab}-tab`}
        className="cc-tabpanel"
        tabIndex={0}
      >
        <div className="grid-4 u-margin-bottom-var-space-4">
          {cards.map((card) => (
            <StatCard key={card.label} label={card.label} value={card.value} accent={card.accent} />
          ))}
        </div>

        {error ? (
          <ErrorState title="The report could not be loaded" message={error} />
        ) : loading ? (
          <div aria-busy="true">
            <Skeleton variant="card" count={3} />
          </div>
        ) : (
          <>
            {tab === "overview" ? (
              <div className="u-margin-bottom-var-space-4">
                <Charts
                  volume={chartVolume}
                  revenue={chartRevenue}
                  conversion={chartConversion}
                  duration={chartDuration}
                />
              </div>
            ) : null}

            {tab === "overview" && settlement ? (
              <section className="card card--spacious" aria-label="Settlement verdicts">
                <SectionHeader
                  title="Settlement verdicts"
                  description="Read from the D7 reconciliation judge — this report never recomputes a charge."
                />
                <div className="u-display-flex u-gap-var-space-3 u-margin-top-var-space-4 u-flex-wrap-wrap">
                  <Badge variant="success">Reconciled {settlement.reconciled}</Badge>
                  <Badge variant="neutral">Not charged {settlement.not_charged}</Badge>
                  <Badge variant="warning">Short {settlement.short}</Badge>
                  <Badge variant="warning">Unknown {settlement.unknown}</Badge>
                  <Badge variant={settlement.mismatch > 0 ? "danger" : "neutral"}>
                    Mismatch {settlement.mismatch}
                  </Badge>
                </div>
                {settlement.truncated ? (
                  <p className="subtle-meta u-margin-top-var-space-2">
                    Counts cover the latest 5,000 calls in scope.
                  </p>
                ) : null}
              </section>
            ) : null}

            {report?.notice ? <EmptyState compact message={report.notice} /> : null}

            {!report?.notice && rows.length === 0 ? (
              <EmptyState
                icon={<BarChart3 size={22} strokeWidth={2} />}
                title={`No ${REPORT_TAB_LABELS[tab].toLowerCase()} for this range`}
                message="Try a wider range or clear the filters."
                action={
                  hasOptionalFilters
                    ? { label: "Clear filters", onClick: () => navigate(tab, { days: filters.days }) }
                    : undefined
                }
              />
            ) : null}

            {!report?.notice && rows.length > 0 ? (
              <>
                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        {columns.map((column) => (
                          <th key={column.key}>{column.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map((row, index) => (
                        <tr key={String(row.id ?? `${safePage}-${index}`)}>
                          {columns.map((column) => (
                            <td key={column.key}>{displayValue(column.key, row[column.key])}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="data-table-footer">
                  <p className="data-table-count">
                    {rows.length} row{rows.length === 1 ? "" : "s"} in this report
                    {report?.truncated ? " (capped at 5,000)" : ""}
                  </p>
                  {totalPages > 1 ? (
                    <nav className="pagination" aria-label="Report pagination">
                      <button
                        type="button"
                        className="pagination-item"
                        aria-label="Previous page"
                        disabled={safePage <= 1}
                        onClick={() => setPage(safePage - 1)}
                      >
                        &lsaquo;
                      </button>
                      <span className="text-mono-sm">
                        Page {safePage} of {totalPages}
                      </span>
                      <button
                        type="button"
                        className="pagination-item"
                        aria-label="Next page"
                        disabled={safePage >= totalPages}
                        onClick={() => setPage(safePage + 1)}
                      >
                        &rsaquo;
                      </button>
                    </nav>
                  ) : null}
                </div>
              </>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
