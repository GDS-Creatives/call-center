import {
  DEFAULT_REPORT_DAYS,
  REPORT_MAX_DAYS,
  REPORT_TABS,
  type ReportFilters,
  type ReportTab,
} from "@/domain/reports";

/**
 * URL contract for the five-tab report host.
 *
 * The tab and every filter live in the query string so a link is shareable,
 * the back button works, and a reload lands on the same view. These helpers
 * are pure (no DOM, no router) so the contract is unit-testable.
 */

const FILTER_KEYS = ["agency_id", "agent_id", "publisher_id"] as const;

export function filtersFromSearchParams(params: URLSearchParams): ReportFilters {
  const rawDays = params.get("days")?.trim();
  let days = DEFAULT_REPORT_DAYS;
  if (rawDays && /^\d+$/.test(rawDays)) {
    const parsed = Number(rawDays);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= REPORT_MAX_DAYS) {
      days = parsed;
    }
  }
  const filters: ReportFilters = { days };
  for (const key of FILTER_KEYS) {
    const value = params.get(key)?.trim();
    if (value) filters[key] = value;
  }
  return filters;
}

export function appendReportFilters(params: URLSearchParams, filters: ReportFilters): void {
  params.set("days", String(filters.days));
  for (const key of FILTER_KEYS) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
}

/** `/api/v1/reports/report?...` — the ONE list call the table renders. */
export function buildReportListUrl(tab: ReportTab, filters: ReportFilters): string {
  const params = new URLSearchParams({ tab });
  appendReportFilters(params, filters);
  return `/api/v1/reports/report?${params.toString()}`;
}

/** `/api/v1/reports/export?...` — the export of that same service call. */
export function buildReportExportUrl(
  tab: ReportTab,
  filters: ReportFilters,
  format: "csv" | "xlsx",
): string {
  const params = new URLSearchParams({ tab, format });
  appendReportFilters(params, filters);
  return `/api/v1/reports/export?${params.toString()}`;
}

/** The browser URL for a tab + filters (always carries the tab explicitly). */
export function buildReportsPageQuery(tab: ReportTab, filters: ReportFilters): string {
  const params = new URLSearchParams({ tab });
  appendReportFilters(params, filters);
  return `?${params.toString()}`;
}

export function nextReportTab(current: ReportTab, key: string): ReportTab | null {
  const index = REPORT_TABS.indexOf(current);
  if (key === "ArrowRight") return REPORT_TABS[(index + 1) % REPORT_TABS.length];
  if (key === "ArrowLeft") return REPORT_TABS[(index - 1 + REPORT_TABS.length) % REPORT_TABS.length];
  if (key === "Home") return REPORT_TABS[0];
  if (key === "End") return REPORT_TABS[REPORT_TABS.length - 1];
  return null;
}
