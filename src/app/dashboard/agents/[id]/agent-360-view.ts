import { formatCents } from "@/lib/format";
import {
  AGENT_360_DEFAULT_TAB,
  AGENT_360_EMPTY_STATES,
  AGENT_360_EXPORT_TRUNCATION_NOTICE,
  AGENT_360_PAGE_SIZE,
  AGENT_360_RISK_DISCLAIMER,
  AGENT_360_RISK_LABELS,
  AGENT_360_RISK_TRIGGERED_NOTE,
  AGENT_360_TABS,
  AGENT_360_TAB_LABELS,
  AGENT_360_TYPE_OPTIONS,
  EMPTY_AGENT360_FILTERS,
  feeConsentReasonCopy,
  identityBadgeClass,
  identityCopyFor,
  riskSignalBadgeClass,
  riskSignalDetail,
  riskSignalStateLabel,
  type Agent360Filters,
  type Agent360Tab,
  type Agent360TypeOption,
} from "@/domain/agent-360";

export {
  AGENT_360_DEFAULT_TAB,
  AGENT_360_EMPTY_STATES,
  AGENT_360_EXPORT_TRUNCATION_NOTICE,
  AGENT_360_PAGE_SIZE,
  AGENT_360_RISK_DISCLAIMER,
  AGENT_360_RISK_LABELS,
  AGENT_360_RISK_TRIGGERED_NOTE,
  AGENT_360_TABS,
  AGENT_360_TAB_LABELS,
  AGENT_360_TYPE_OPTIONS,
  EMPTY_AGENT360_FILTERS,
  feeConsentReasonCopy,
  identityBadgeClass,
  identityCopyFor,
  riskSignalBadgeClass,
  riskSignalDetail,
  riskSignalStateLabel,
};

export type { Agent360Filters, Agent360Tab, Agent360TypeOption };

/* ------------------------------------------------------------------------- */
/* Tab state and URL contract — docs/plans/PLAN_E4_AGENT_360_2026-12-18.md §6.7 */
/* ------------------------------------------------------------------------- */

/** An unknown `?tab=` value falls back to `overview` in the client shell. */
export function parseAgent360Tab(value: string | null): Agent360Tab {
  return (AGENT_360_TABS as readonly string[]).includes(value ?? "")
    ? (value as Agent360Tab)
    : AGENT_360_DEFAULT_TAB;
}

export function nextAgent360Tab(current: Agent360Tab, key: string): Agent360Tab | null {
  const index = AGENT_360_TABS.indexOf(current);
  if (key === "ArrowRight") return AGENT_360_TABS[(index + 1) % AGENT_360_TABS.length];
  if (key === "ArrowLeft") {
    return AGENT_360_TABS[(index - 1 + AGENT_360_TABS.length) % AGENT_360_TABS.length];
  }
  if (key === "Home") return AGENT_360_TABS[0];
  if (key === "End") return AGENT_360_TABS[AGENT_360_TABS.length - 1];
  return null;
}

export function focusAgent360Tab(
  tab: Agent360Tab,
  focus: (id: string) => void = (id) => document.getElementById(id)?.focus(),
): void {
  focus(`${tab}-tab`);
}

export function markAgent360TabVisited(
  visited: readonly Agent360Tab[],
  tab: Agent360Tab,
): Agent360Tab[] {
  return visited.includes(tab) ? [...visited] : [...visited, tab];
}

export function shouldMountAgent360Panel(
  visited: readonly Agent360Tab[],
  tab: Agent360Tab,
): boolean {
  return visited.includes(tab);
}

/** The selected tab is stored in `?tab=` so refresh and browser Back preserve it. */
export function agent360TabUrl(currentQuery: string, tab: Agent360Tab): string {
  const params = new URLSearchParams(currentQuery);
  params.set("tab", tab);
  return `?${params.toString()}`;
}

/** Only the filters that belong to the active tab are ever sent. */
export function appendAgent360Filters(
  params: URLSearchParams,
  tab: Agent360Tab,
  filters: Agent360Filters,
): void {
  if (tab === "calls" || tab === "payments" || tab === "access-logs" || tab === "webhooks") {
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if (filters.type) params.set("type", filters.type);
  }
  if (tab === "access-logs" || tab === "webhooks") {
    if (filters.ip) params.set("ip", filters.ip);
  }
  if (tab === "payments") {
    if (filters.direction) params.set("direction", filters.direction);
    if (filters.q) params.set("q", filters.q);
    if (filters.call_id) params.set("call_id", filters.call_id);
  }
}

export function buildAgent360ListUrl(
  agentId: string,
  tab: Agent360Tab,
  filters: Agent360Filters,
  page = 1,
): string {
  const params = new URLSearchParams({
    tab,
    page: String(page),
    limit: String(AGENT_360_PAGE_SIZE),
  });
  appendAgent360Filters(params, tab, filters);
  return `/api/v1/admin/agents/${encodeURIComponent(agentId)}/360?${params.toString()}`;
}

export function buildAgent360ExportUrl(
  agentId: string,
  tab: Agent360Tab,
  filters: Agent360Filters,
  format: "csv" | "xlsx",
): string {
  const params = new URLSearchParams({ tab, format });
  appendAgent360Filters(params, tab, filters);
  return `/api/v1/admin/agents/${encodeURIComponent(agentId)}/360/export?${params.toString()}`;
}

/** The honest truncation feedback required by §7.2. */
export function exportNoticeFor(truncated: boolean): string | null {
  return truncated ? AGENT_360_EXPORT_TRUNCATION_NOTICE : null;
}

/* ------------------------------------------------------------------------- */
/* Presentation helpers                                                       */
/* ------------------------------------------------------------------------- */

export function formatTimestamp(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString();
}

export function formatMoney(cents: unknown): string {
  const numeric = Number(cents ?? 0);
  return formatCents(Number.isFinite(numeric) ? Math.trunc(numeric) : 0);
}

export function rowText(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  return value === null || value === undefined ? "" : String(value);
}

/**
 * The §6.5 visible delivery count. `webhook_events` keeps a repeat counter in
 * `webhook_event_keys`; the API defaults it to 1, so every row (not only a
 * duplicate) can show how many times its provider event was delivered.
 */
export function deliveryCountLabel(value: unknown): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 1) return "1";
  return String(Math.trunc(numeric));
}

/**
 * Compliance empty-state honesty: "No fee-consent evidence recorded" is only
 * true when the current policy version has no event AND the append-only
 * history holds no rows at all. When the policy is inactive, the canonical
 * `feeConsentReasonCopy("policy_not_active")` carries the copy instead — even
 * if older-policy history rows are still visible in the table below.
 */
export function shouldShowNoConsentEvidence(
  current: { reason?: string | null; event?: unknown } | null | undefined,
  historyLength: number,
): boolean {
  return current?.reason === "no_event" && !current?.event && historyLength === 0;
}

/** "Newest N of M" for a paginated evidence stream. */
export function newestOfTotalLabel(
  pagination: { page?: number; limit?: number; total?: number } | null | undefined,
  shownCount: number,
): string {
  const total = Math.max(0, Math.trunc(Number(pagination?.total ?? shownCount) || 0));
  if (total === 0) return "No rows";
  const limit = Math.max(1, Math.trunc(Number(pagination?.limit ?? shownCount) || 1));
  const page = Math.max(1, Math.trunc(Number(pagination?.page ?? 1) || 1));
  const end = Math.min(total, (page - 1) * limit + shownCount);
  return `Newest ${end} of ${total}`;
}

export interface AccessSessionGroup {
  session_id: string | null;
  rows: Array<Record<string, unknown>>;
}

/**
 * Connect access-evidence rows by `session_id` to form the session timeline.
 * The first-seen order is preserved (rows arrive newest first), and rows with
 * no recorded session id are grouped under an explicit `null` session.
 */
export function groupAccessSessions(
  rows: ReadonlyArray<Record<string, unknown>>,
): AccessSessionGroup[] {
  const groups: AccessSessionGroup[] = [];
  const index = new Map<string, AccessSessionGroup>();
  for (const row of rows) {
    const raw = typeof row.session_id === "string" && row.session_id ? row.session_id : null;
    const key = raw ?? "__unrecorded_session__";
    let group = index.get(key);
    if (!group) {
      group = { session_id: raw, rows: [] };
      index.set(key, group);
      groups.push(group);
    }
    group.rows.push(row);
  }
  return groups;
}
