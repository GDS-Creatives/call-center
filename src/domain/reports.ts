/**
 * Reports — shared vocabulary for the Phase F1 five-tab report host.
 *
 * Pure constants and types only, so the server service and the dashboard
 * client can share ONE definition of the tabs, the filter shape and the
 * export contract without importing server code into the browser.
 */

export const REPORT_TABS = ["overview", "calls", "revenue", "agents", "publishers"] as const;
export type ReportTab = (typeof REPORT_TABS)[number];

export const REPORT_TAB_LABELS: Record<ReportTab, string> = {
  overview: "Overview",
  calls: "Calls",
  revenue: "Revenue",
  agents: "Agents",
  publishers: "Publishers",
};

/** The range presets offered by the host. */
export const REPORT_RANGES = [7, 30, 90] as const;
export const DEFAULT_REPORT_DAYS = 30;
/** An upper bound so a hand-edited URL cannot ask for a multi-decade scan. */
export const REPORT_MAX_DAYS = 3650;

/**
 * The D5 export cap. The list and the export both read the same service
 * result; the export truncates at this many rows and signals it with
 * `X-Export-Truncated`.
 */
export const REPORT_EXPORT_LIMIT = 5000;

/** Client-side table page size (the API returns the full capped table). */
export const REPORT_PAGE_SIZE = 25;

export interface ReportFilters {
  days: number;
  agency_id?: string;
  agent_id?: string;
  publisher_id?: string;
}

export const EMPTY_REPORT_FILTERS: ReportFilters = { days: DEFAULT_REPORT_DAYS };

export interface ReportColumn {
  key: string;
  label: string;
}

/** The resolved range the service actually queried (ISO instants). */
export interface ReportRange {
  days: number;
  from: string;
  to: string;
}

/** The D7 reconciliation judge's verdicts for the scoped calls. */
export interface SettlementSummary {
  reconciled: number;
  not_charged: number;
  short: number;
  unknown: number;
  mismatch: number;
  total: number;
  truncated: boolean;
}

export interface ReportSummary {
  total_calls: number;
  connected_calls: number;
  missed_calls: number;
  failed_calls: number;
  conversion_rate: number;
  avg_duration_seconds: number;
  total_revenue_cents: number;
  paid_invoice_count: number;
  payout_cents: number;
  qualified_calls: number;
  settlement: SettlementSummary | null;
}

export interface ReportResult {
  tab: ReportTab;
  filters: ReportFilters;
  range: ReportRange;
  columns: ReportColumn[];
  rows: Array<Record<string, unknown>>;
  summary: ReportSummary;
  truncated: boolean;
  notice?: string;
}

export function isReportTab(value: string | null | undefined): value is ReportTab {
  return !!value && (REPORT_TABS as readonly string[]).includes(value);
}

export function parseReportTab(value: string | null | undefined): ReportTab {
  return isReportTab(value) ? value : "overview";
}
