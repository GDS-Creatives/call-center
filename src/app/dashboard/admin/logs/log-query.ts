import type { LogFilters, LogTab } from "@/domain/logs";
import { LOG_PAGE_SIZE } from "@/domain/logs";

export function appendLogFilters(
  params: URLSearchParams,
  filters: LogFilters,
  tab: LogTab,
): void {
  if (filters.agent_id) params.set("agent_id", filters.agent_id);
  if (filters.agency_id) params.set("agency_id", filters.agency_id);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.ip) params.set("ip", filters.ip);
  if (filters.type) params.set("type", filters.type);
  // The payment mode belongs to the Payments tab. The API rejects it on any
  // other tab, so the URL never carries it there.
  if (filters.mode && tab === "payments") params.set("mode", filters.mode);
}

export function buildLogsListUrl(
  tab: LogTab,
  filters: LogFilters,
  page = 1,
): string {
  const params = new URLSearchParams({
    tab,
    page: String(page),
    limit: String(LOG_PAGE_SIZE),
  });
  appendLogFilters(params, filters, tab);
  return `/api/v1/admin/logs?${params.toString()}`;
}

export function buildLogsExportUrl(
  tab: LogTab,
  filters: LogFilters,
  format: "csv" | "xlsx",
): string {
  const params = new URLSearchParams({ tab, format });
  appendLogFilters(params, filters, tab);
  return `/api/v1/admin/logs/export?${params.toString()}`;
}
