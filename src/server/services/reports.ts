/**
 * Reports — Phase F1: the ONE canonical report service.
 *
 * WHAT THIS SERVICE OWNS
 * ----------------------
 * Every report metric the five-tab host shows or exports:
 *
 *   - calls, connected calls, missed/failed calls, conversion rate and
 *     average connected duration  → `app.calls` (the canonical call facts);
 *   - revenue                     → `admin-finance.ts` (the D5 canonical money
 *                                   query: PAID invoices only, via its own
 *                                   `parseFinanceFilters` / `buildInvoicesWhere`
 *                                   / `exportFinanceRows` / `buildFinanceExportRows`);
 *   - settlement                  → the D7 reconciliation judge
 *                                   (`listReconciliation` — its verdicts are
 *                                   read, NEVER recomputed here);
 *   - publisher earnings          → the persisted `app.retreaver_calls.payout_cents`
 *                                   the publisher portal itself aggregates
 *                                   (`status = 'finished'`).
 *
 * A report never recomputes a charge. The D7 three-era rule and the persisted
 * `app.calls.buffer_charge_cents` stay authoritative: settlement counts come
 * straight from `listReconciliation`.
 *
 * ONE RESULT, TWO DOORS
 * ---------------------
 * The tab's list endpoint and the export endpoint both call `getReport()` with
 * the same scope and filters. The export is literally a serialisation of the
 * same rows/columns the table renders, so the download and the screen cannot
 * disagree.
 *
 * SCOPE RULES (enforced here, server-side, for every tab and export)
 * ------------------------------------------------------------------
 *   Platform admin  → every agency (may optionally narrow by agency/agent/publisher)
 *   Agency head     → their own agency only
 *   Ordinary agent  → their own calls only (never agency-wide counts/revenue)
 *   Publisher       → their own calls and payouts only (a scoped read, never
 *                     a management permission — the permission matrix is untouched)
 */

import { query, queryOne } from "@/server/db";
import { AppError, ForbiddenError } from "@/server/errors";
import { agents } from "@/server/repositories/agents";
import { publishers } from "@/server/repositories/publishers";
import { calls, type CallListRow } from "@/server/repositories/calls";
import {
  buildFinanceExportRows,
  buildInvoicesWhere,
  EXPORT_COLUMNS,
  exportFinanceRows,
  parseFinanceFilters,
  type FinanceFilters,
} from "@/server/services/admin-finance";
import {
  listReconciliation,
  type ReconciliationSummary,
} from "@/server/services/ledger-reconciliation";
import { presenceFreshSql } from "@/lib/presence";
import { formatCents } from "@/lib/format";
import {
  DEFAULT_REPORT_DAYS,
  REPORT_EXPORT_LIMIT,
  REPORT_MAX_DAYS,
  REPORT_TABS,
  type ReportColumn,
  type ReportFilters,
  type ReportRange,
  type ReportResult,
  type ReportSummary,
  type ReportTab,
  type SettlementSummary,
} from "@/domain/reports";
import type { CallAccessScope, CallFilters } from "@/server/services/calls-filters";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** A malformed report query is a client error (400), never a failed report. */
export class ReportQueryError extends AppError {
  constructor(message: string) {
    super(message, 400);
    this.name = "ReportQueryError";
  }
}

/** A requested filter outside the caller's scope (403). */
export class ReportScopeError extends ForbiddenError {
  constructor(message = "Requested filters are outside your report scope") {
    super(message);
    this.name = "ReportScopeError";
  }
}

// ---------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------

export type ReportScopeKind = "platform" | "agency" | "agent" | "publisher";

export interface ReportScope {
  kind: ReportScopeKind;
  agencyId: string | null;
  agentId: string | null;
  publisherId: string | null;
}

/** The subset of the auth context the reports surface reads. */
export interface ReportAuthContext {
  user?: { id?: string; role?: string } | null;
  agencyId?: string | null;
  membership?: { id?: string; agency_id?: string; role?: string } | null;
  isHead?: boolean;
}

/**
 * The page guard asks this: admins, agents (agency heads are agents) and
 * publishers may open the host. Every role is still scoped by the service —
 * an agent sees only their own calls, a publisher only their own calls and
 * payouts. Publisher access is this scoped read, never a management permission.
 */
export function canViewReports(context: ReportAuthContext): boolean {
  const role = context.user?.role;
  return role === "admin" || role === "agent" || role === "publisher";
}

/**
 * Resolve who the caller is into the ONE scope the rest of the service reads.
 * Every loader takes a `ReportScope` — there is no second place that decides
 * who may see what.
 */
export async function resolveReportScope(context: ReportAuthContext): Promise<ReportScope> {
  const role = context.user?.role;

  if (role === "admin") {
    return { kind: "platform", agencyId: null, agentId: null, publisherId: null };
  }

  if (role === "publisher") {
    const userId = context.user?.id;
    if (!userId) throw new ForbiddenError("Publisher profile not found");
    const publisher = await publishers.findByUserId(userId).catch(() => null);
    if (!publisher) throw new ForbiddenError("Publisher profile not found");
    return { kind: "publisher", agencyId: null, agentId: null, publisherId: publisher.id };
  }

  if (role === "agent") {
    // Agency head: an agent whose membership is the agency's head. Confined to
    // their own agency — never platform-wide.
    if (context.isHead) {
      const agencyId = context.agencyId ?? context.membership?.agency_id ?? null;
      if (!agencyId) throw new ForbiddenError("Agency scope required");
      return { kind: "agency", agencyId, agentId: null, publisherId: null };
    }
    // Ordinary agent: resolve the agent row through the membership (the
    // canonical ownership path), with the pending-at-signup fallback.
    const membershipId = context.membership?.id ?? null;
    let agent = membershipId
      ? await agents.findByMembershipId(membershipId).catch(() => null)
      : null;
    if (!agent && context.user?.id) {
      agent = await agents.findByUserId(context.user.id).catch(() => null);
    }
    if (!agent) throw new ForbiddenError("Agent profile not found");
    return {
      kind: "agent",
      agencyId: agent.agency_id ?? context.agencyId ?? null,
      agentId: agent.id,
      publisherId: null,
    };
  }

  throw new ForbiddenError("Reports access required");
}

/**
 * Apply the caller's requested filters ON TOP of their scope.
 *
 * A platform admin may narrow to any agency/agent/publisher. Everyone else is
 * held to their own scope: a request for someone else's agency/agent/publisher
 * is refused loudly (403) rather than silently ignored — the UI must never
 * believe a narrower filter was applied when it was not.
 */
export function applyReportFilters(scope: ReportScope, filters: ReportFilters): ReportScope {
  const agencyId = filters.agency_id ?? null;
  const agentId = filters.agent_id ?? null;
  const publisherId = filters.publisher_id ?? null;

  if (scope.kind === "platform") {
    return { kind: "platform", agencyId, agentId, publisherId };
  }

  if (scope.kind === "agency") {
    if (agencyId && agencyId !== scope.agencyId) {
      throw new ReportScopeError("Agency filter is outside your report scope");
    }
    if (publisherId) {
      throw new ReportScopeError("Publisher filter is outside your report scope");
    }
    return { kind: "agency", agencyId: scope.agencyId, agentId, publisherId: null };
  }

  if (scope.kind === "agent") {
    if (agencyId && agencyId !== scope.agencyId) {
      throw new ReportScopeError("Agency filter is outside your report scope");
    }
    if (agentId && agentId !== scope.agentId) {
      throw new ReportScopeError("Agent filter is outside your report scope");
    }
    if (publisherId) {
      throw new ReportScopeError("Publisher filter is outside your report scope");
    }
    return { kind: "agent", agencyId: scope.agencyId, agentId: scope.agentId, publisherId: null };
  }

  // Publisher: their own calls and payouts only.
  if (agencyId || agentId) {
    throw new ReportScopeError("Publisher reports are scoped to your own calls and payouts");
  }
  if (publisherId && publisherId !== scope.publisherId) {
    throw new ReportScopeError("Publisher filter is outside your report scope");
  }
  return { kind: "publisher", agencyId: null, agentId: null, publisherId: scope.publisherId };
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseReportFilters(searchParams: URLSearchParams): ReportFilters {
  const rawDays = searchParams.get("days")?.trim();
  let days = DEFAULT_REPORT_DAYS;
  if (rawDays) {
    if (!/^\d+$/.test(rawDays)) {
      throw new ReportQueryError(
        `Invalid days "${rawDays}". Use a whole number between 1 and ${REPORT_MAX_DAYS}`,
      );
    }
    const parsed = Number(rawDays);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > REPORT_MAX_DAYS) {
      throw new ReportQueryError(
        `Invalid days "${rawDays}". Use a whole number between 1 and ${REPORT_MAX_DAYS}`,
      );
    }
    days = parsed;
  }

  const filters: ReportFilters = { days };
  for (const key of ["agency_id", "agent_id", "publisher_id"] as const) {
    const value = searchParams.get(key)?.trim();
    if (!value) continue;
    if (!UUID_PATTERN.test(value)) {
      throw new ReportQueryError(`Invalid ${key}: ${key} must be a uuid`);
    }
    filters[key] = value;
  }
  return filters;
}

/** The one parser shared by the report list, the export and the legacy metric routes. */
export function parseReportSearch(searchParams: URLSearchParams): {
  tab: ReportTab;
  filters: ReportFilters;
} {
  const rawTab = searchParams.get("tab")?.trim();
  if (rawTab && !(REPORT_TABS as readonly string[]).includes(rawTab)) {
    throw new ReportQueryError(
      `Invalid tab "${rawTab}". Valid tabs: ${REPORT_TABS.join(", ")}`,
    );
  }
  return {
    tab: (rawTab as ReportTab) || "overview",
    filters: parseReportFilters(searchParams),
  };
}

// ---------------------------------------------------------------------------
// Range
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

export interface ResolvedReportRange {
  days: number;
  from: Date;
  to: Date;
}

/** The selected range, resolved ONCE and passed to every loader. */
export function resolveReportRange(
  filters: ReportFilters,
  asOf: Date = new Date(),
): ResolvedReportRange {
  const to = new Date(asOf);
  const from = new Date(to.getTime() - filters.days * DAY_MS);
  return { days: filters.days, from, to };
}

// ---------------------------------------------------------------------------
// Small row helpers
// ---------------------------------------------------------------------------

function num(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number(String(value ?? "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundRate(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function normalizeDate(value: unknown): string {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  }
  const text = value === null || value === undefined ? "" : String(value);
  return text.length >= 10 ? text.slice(0, 10) : text;
}

function normalizeTimestamp(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  }
  return String(value);
}

function requireId(value: string | null, label: string): string {
  if (!value) throw new ForbiddenError(`${label} scope required`);
  return value;
}

function pushParam(params: unknown[], value: unknown): string {
  params.push(value);
  return `$${params.length}`;
}

// ---------------------------------------------------------------------------
// Shared SQL fragments
// ---------------------------------------------------------------------------

/**
 * The event instant for a call. `calls-volume` / `conversion` already use
 * COALESCE(started_at, ended_at) because missed/failed calls never get a
 * started_at; one definition keeps every calls metric on the same date.
 */
const CALL_EVENT_AT_SQL = "COALESCE(c.started_at, c.ended_at)";

const CALLS_FROM_SQL = `
  FROM app.calls c
  LEFT JOIN app.campaigns camp ON camp.id = c.campaign_id
  LEFT JOIN app.retreaver_calls rc ON rc.id = c.retreaver_call_id
`;

/**
 * The scope predicate for the `app.calls` metrics queries. `camp` and `rc`
 * must be joined (CALLS_FROM_SQL) so the publisher scope uses the canonical
 * COALESCE(rc.publisher_id, camp.publisher_id) expression the Calls Hub itself
 * uses.
 */
function callScopeClauses(scope: ReportScope, params: unknown[]): string[] {
  const clauses: string[] = [];

  if (scope.kind === "platform") {
    if (scope.agencyId) clauses.push(`c.agency_id = ${pushParam(params, scope.agencyId)}`);
    if (scope.agentId) clauses.push(`c.agent_id = ${pushParam(params, scope.agentId)}`);
    if (scope.publisherId) {
      clauses.push(
        `COALESCE(rc.publisher_id, camp.publisher_id) = ${pushParam(params, scope.publisherId)}`,
      );
    }
    return clauses;
  }

  if (scope.kind === "agency") {
    clauses.push(
      `c.agency_id = ${pushParam(params, requireId(scope.agencyId, "Agency"))}`,
    );
    if (scope.agentId) clauses.push(`c.agent_id = ${pushParam(params, scope.agentId)}`);
    return clauses;
  }

  if (scope.kind === "agent") {
    clauses.push(
      `c.agent_id = ${pushParam(params, requireId(scope.agentId, "Agent"))}`,
    );
    if (scope.agencyId) clauses.push(`c.agency_id = ${pushParam(params, scope.agencyId)}`);
    return clauses;
  }

  clauses.push(
    `COALESCE(rc.publisher_id, camp.publisher_id) = ${pushParam(
      params,
      requireId(scope.publisherId, "Publisher"),
    )}`,
  );
  return clauses;
}

// ---------------------------------------------------------------------------
// Calls metrics (canonical `app.calls`)
// ---------------------------------------------------------------------------

interface CallSummaryMetrics {
  total_calls: number;
  connected_calls: number;
  missed_calls: number;
  failed_calls: number;
  avg_duration_seconds: number;
  duration_calls: number;
  conversion_rate: number;
}

interface CallSummaryRow {
  total_calls?: number | string;
  connected_calls?: number | string;
  missed_calls?: number | string;
  failed_calls?: number | string;
  avg_duration_seconds?: number | string | null;
  duration_calls?: number | string;
}

async function loadCallSummary(
  scope: ReportScope,
  range: ResolvedReportRange,
): Promise<CallSummaryMetrics> {
  const params: unknown[] = [];
  const from = pushParam(params, range.from.toISOString());
  const to = pushParam(params, range.to.toISOString());
  const scopeClauses = callScopeClauses(scope, params);
  const where = [
    "c.deleted_at IS NULL",
    `${CALL_EVENT_AT_SQL} >= ${from}`,
    `${CALL_EVENT_AT_SQL} <= ${to}`,
    ...scopeClauses,
  ].join(" AND ");

  const row = await queryOne<CallSummaryRow>(
    `SELECT
       COUNT(*)::int AS total_calls,
       COUNT(*) FILTER (WHERE c.state::text IN ('connected','ended'))::int AS connected_calls,
       COUNT(*) FILTER (WHERE c.state::text = 'missed')::int AS missed_calls,
       COUNT(*) FILTER (WHERE c.state::text IN ('failed','cancelled','disputed'))::int AS failed_calls,
       COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (c.ended_at - c.connected_at)))
         FILTER (WHERE c.connected_at IS NOT NULL AND c.ended_at IS NOT NULL)), 0)::int AS avg_duration_seconds,
       COUNT(*) FILTER (WHERE c.connected_at IS NOT NULL AND c.ended_at IS NOT NULL)::int AS duration_calls
     ${CALLS_FROM_SQL}
     WHERE ${where}`,
    params,
  );

  const totalCalls = num(row?.total_calls);
  const connectedCalls = num(row?.connected_calls);
  return {
    total_calls: totalCalls,
    connected_calls: connectedCalls,
    missed_calls: num(row?.missed_calls),
    failed_calls: num(row?.failed_calls),
    avg_duration_seconds: num(row?.avg_duration_seconds),
    duration_calls: num(row?.duration_calls),
    conversion_rate: roundRate(connectedCalls, totalCalls),
  };
}

interface CallDailyMetric {
  date: string;
  calls: number;
  connected: number;
  missed: number;
  failed: number;
  duration_calls: number;
  avg_duration_seconds: number;
  conversion_rate: number;
}

interface CallDailyRow {
  date?: string | Date;
  calls?: number | string;
  connected?: number | string;
  missed?: number | string;
  failed?: number | string;
  duration_calls?: number | string;
  avg_duration_seconds?: number | string | null;
}

async function loadCallsDaily(
  scope: ReportScope,
  range: ResolvedReportRange,
): Promise<CallDailyMetric[]> {
  const params: unknown[] = [];
  const from = pushParam(params, range.from.toISOString());
  const to = pushParam(params, range.to.toISOString());
  const scopeClauses = callScopeClauses(scope, params);
  const where = [
    "c.deleted_at IS NULL",
    `${CALL_EVENT_AT_SQL} >= ${from}`,
    `${CALL_EVENT_AT_SQL} <= ${to}`,
    ...scopeClauses,
  ].join(" AND ");

  const rows = await query<CallDailyRow>(
    `SELECT
       to_char(DATE(${CALL_EVENT_AT_SQL}), 'YYYY-MM-DD') AS date,
       COUNT(*)::int AS calls,
       COUNT(*) FILTER (WHERE c.state::text IN ('connected','ended'))::int AS connected,
       COUNT(*) FILTER (WHERE c.state::text = 'missed')::int AS missed,
       COUNT(*) FILTER (WHERE c.state::text IN ('failed','cancelled','disputed'))::int AS failed,
       COUNT(*) FILTER (WHERE c.connected_at IS NOT NULL AND c.ended_at IS NOT NULL)::int AS duration_calls,
       COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (c.ended_at - c.connected_at)))
         FILTER (WHERE c.connected_at IS NOT NULL AND c.ended_at IS NOT NULL)), 0)::int AS avg_duration_seconds
     ${CALLS_FROM_SQL}
     WHERE ${where}
     GROUP BY DATE(${CALL_EVENT_AT_SQL})
     ORDER BY date ASC`,
    params,
  );

  return rows.map((row) => {
    const callCount = num(row.calls);
    const connected = num(row.connected);
    return {
      date: normalizeDate(row.date),
      calls: callCount,
      connected,
      missed: num(row.missed),
      failed: num(row.failed),
      duration_calls: num(row.duration_calls),
      avg_duration_seconds: num(row.avg_duration_seconds),
      conversion_rate: roundRate(connected, callCount),
    };
  });
}

// ---------------------------------------------------------------------------
// Revenue (canonical `admin-finance.ts` — PAID invoices only)
// ---------------------------------------------------------------------------

/**
 * Build the CANONICAL finance filter object through admin-finance's own
 * parser: `view=invoices`, `status=paid`, the resolved range and the scoped
 * agency/agent. Nothing here re-implements a finance filter.
 */
function financeFiltersFor(
  scope: ReportScope,
  range: ResolvedReportRange,
): FinanceFilters {
  const params = new URLSearchParams({
    view: "invoices",
    status: "paid",
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    page: "1",
    limit: "1",
  });
  if (scope.agencyId) params.set("agency_id", scope.agencyId);
  if (scope.agentId) params.set("agent_id", scope.agentId);
  return parseFinanceFilters(params).filters;
}

async function loadRevenueSummary(
  scope: ReportScope,
  range: ResolvedReportRange,
): Promise<{ total_cents: number; invoice_count: number }> {
  const filters = financeFiltersFor(scope, range);
  const where = buildInvoicesWhere(filters);
  // The same FROM join admin-finance's invoices view uses for its agent
  // filter (`c.agent_id`), and its own WHERE builder (paid-only + dates +
  // agency/agent). One money definition, reused.
  const row = await queryOne<{ total_cents?: number | string; invoice_count?: number | string }>(
    `SELECT COALESCE(SUM(i.total_cents), 0)::bigint AS total_cents,
            COUNT(*)::int AS invoice_count
       FROM app.invoices i
       LEFT JOIN app.calls c ON c.id = i.call_id
       ${where.sql}`,
    [...where.params],
  );
  return {
    total_cents: num(row?.total_cents),
    invoice_count: num(row?.invoice_count),
  };
}

interface RevenueDailyRow {
  date: string;
  revenue_cents: number;
  count: number;
}

async function loadRevenueDaily(
  scope: ReportScope,
  range: ResolvedReportRange,
): Promise<RevenueDailyRow[]> {
  const filters = financeFiltersFor(scope, range);
  const where = buildInvoicesWhere(filters);
  const rows = await query<{
    date?: string | Date;
    revenue_cents?: number | string;
    count?: number | string;
  }>(
    `SELECT to_char(DATE(i.created_at), 'YYYY-MM-DD') AS date,
            COALESCE(SUM(i.total_cents), 0)::bigint AS revenue_cents,
            COUNT(*)::int AS count
       FROM app.invoices i
       LEFT JOIN app.calls c ON c.id = i.call_id
       ${where.sql}
      GROUP BY DATE(i.created_at)
      ORDER BY date ASC`,
    [...where.params],
  );
  return rows.map((row) => ({
    date: normalizeDate(row.date),
    revenue_cents: num(row.revenue_cents),
    count: num(row.count),
  }));
}

async function loadRevenueRows(
  scope: ReportScope,
  range: ResolvedReportRange,
): Promise<{ rows: Array<Record<string, unknown>>; truncated: boolean }> {
  const filters = financeFiltersFor(scope, range);
  // The D5 canonical export read: 5,000-row cap + `truncated`, normalised
  // money columns, and the canonical invoice export shape.
  const result = await exportFinanceRows(filters);
  return {
    rows: buildFinanceExportRows("invoices", result.rows),
    truncated: result.truncated,
  };
}

// ---------------------------------------------------------------------------
// Publisher earnings (persisted `app.retreaver_calls.payout_cents`)
// ---------------------------------------------------------------------------

interface PublisherMetricsRow {
  publisher_id: string;
  publisher_name: string;
  publisher_code: string;
  calls: number;
  qualified_calls: number;
  payout_cents: number;
}

interface PayoutSummary {
  calls: number;
  qualified_calls: number;
  payout_cents: number;
}

async function loadPublisherPayoutSummary(
  publisherId: string,
  range: ResolvedReportRange,
): Promise<PayoutSummary> {
  const row = await queryOne<{
    calls?: number | string;
    qualified_calls?: number | string;
    payout_cents?: number | string;
  }>(
    `SELECT COUNT(*)::int AS calls,
            COUNT(*) FILTER (WHERE r.payout_cents > 0)::int AS qualified_calls,
            COALESCE(SUM(r.payout_cents), 0)::bigint AS payout_cents
       FROM app.retreaver_calls r
      WHERE r.publisher_id = $1
        AND r.status = 'finished'
        AND r.created_at >= $2
        AND r.created_at <= $3`,
    [publisherId, range.from.toISOString(), range.to.toISOString()],
  );
  return {
    calls: num(row?.calls),
    qualified_calls: num(row?.qualified_calls),
    payout_cents: num(row?.payout_cents),
  };
}

interface PublisherPayoutDailyRow {
  date: string;
  calls: number;
  qualified_calls: number;
  payout_cents: number;
}

async function loadPublisherPayoutDaily(
  publisherId: string,
  range: ResolvedReportRange,
): Promise<PublisherPayoutDailyRow[]> {
  const rows = await query<{
    date?: string | Date;
    calls?: number | string;
    qualified_calls?: number | string;
    payout_cents?: number | string;
  }>(
    `SELECT to_char(DATE(r.created_at), 'YYYY-MM-DD') AS date,
            COUNT(*)::int AS calls,
            COUNT(*) FILTER (WHERE r.payout_cents > 0)::int AS qualified_calls,
            COALESCE(SUM(r.payout_cents), 0)::bigint AS payout_cents
       FROM app.retreaver_calls r
      WHERE r.publisher_id = $1
        AND r.status = 'finished'
        AND r.created_at >= $2
        AND r.created_at <= $3
      GROUP BY DATE(r.created_at)
      ORDER BY date ASC`,
    [publisherId, range.from.toISOString(), range.to.toISOString()],
  );
  return rows.map((row) => ({
    date: normalizeDate(row.date),
    calls: num(row.calls),
    qualified_calls: num(row.qualified_calls),
    payout_cents: num(row.payout_cents),
  }));
}

async function loadPublisherMetrics(
  scope: ReportScope,
  range: ResolvedReportRange,
): Promise<PublisherMetricsRow[]> {
  // Agents never see publisher payouts.
  if (scope.kind === "agent") return [];

  const params: unknown[] = [];
  const from = pushParam(params, range.from.toISOString());
  const to = pushParam(params, range.to.toISOString());
  const clauses = [
    "r.status = 'finished'",
    "r.publisher_id IS NOT NULL",
    `r.created_at >= ${from}`,
    `r.created_at <= ${to}`,
  ];

  if (scope.kind === "platform") {
    if (scope.agencyId) clauses.push(`r.agency_id = ${pushParam(params, scope.agencyId)}`);
    if (scope.publisherId) {
      clauses.push(`r.publisher_id = ${pushParam(params, scope.publisherId)}`);
    }
  } else if (scope.kind === "agency") {
    clauses.push(`r.agency_id = ${pushParam(params, requireId(scope.agencyId, "Agency"))}`);
  } else if (scope.kind === "publisher") {
    clauses.push(
      `r.publisher_id = ${pushParam(params, requireId(scope.publisherId, "Publisher"))}`,
    );
  }

  const rows = await query<{
    publisher_id?: string;
    publisher_name?: string | null;
    publisher_code?: string | null;
    calls?: number | string;
    qualified_calls?: number | string;
    payout_cents?: number | string;
  }>(
    `SELECT r.publisher_id::text AS publisher_id,
            COALESCE(p.name, '') AS publisher_name,
            COALESCE(p.display_code, '') AS publisher_code,
            COUNT(*)::int AS calls,
            COUNT(*) FILTER (WHERE r.payout_cents > 0)::int AS qualified_calls,
            COALESCE(SUM(r.payout_cents), 0)::bigint AS payout_cents
       FROM app.retreaver_calls r
       LEFT JOIN app.publishers p ON p.id = r.publisher_id
      WHERE ${clauses.join(" AND ")}
      GROUP BY r.publisher_id, p.name, p.display_code
      ORDER BY payout_cents DESC, publisher_name ASC, r.publisher_id ASC`,
    params,
  );

  return rows.map((row) => ({
    publisher_id: String(row.publisher_id ?? ""),
    publisher_name: String(row.publisher_name ?? ""),
    publisher_code: String(row.publisher_code ?? ""),
    calls: num(row.calls),
    qualified_calls: num(row.qualified_calls),
    payout_cents: num(row.payout_cents),
  }));
}

// ---------------------------------------------------------------------------
// Per-agent metrics (canonical `app.calls`, no money)
// ---------------------------------------------------------------------------

interface AgentMetricsRow {
  agent_id: string;
  agent_name: string;
  agent_code: string;
  calls: number;
  connected: number;
  missed: number;
  failed: number;
  conversion_rate: number;
  avg_duration_seconds: number;
}

async function loadAgentMetrics(
  scope: ReportScope,
  range: ResolvedReportRange,
): Promise<AgentMetricsRow[]> {
  // Publishers never see agent-level metrics.
  if (scope.kind === "publisher") return [];

  const params: unknown[] = [];
  const from = pushParam(params, range.from.toISOString());
  const to = pushParam(params, range.to.toISOString());
  const scopeClauses = callScopeClauses(scope, params);
  const where = [
    "c.deleted_at IS NULL",
    `${CALL_EVENT_AT_SQL} >= ${from}`,
    `${CALL_EVENT_AT_SQL} <= ${to}`,
    "c.agent_id IS NOT NULL",
    ...scopeClauses,
  ].join(" AND ");

  const rows = await query<{
    agent_id?: string;
    agent_name?: string | null;
    agent_code?: string | null;
    calls?: number | string;
    connected?: number | string;
    missed?: number | string;
    failed?: number | string;
    avg_duration_seconds?: number | string | null;
  }>(
    `SELECT c.agent_id::text AS agent_id,
            COALESCE(u.name, u2.name, '') AS agent_name,
            COALESCE(a.display_code, '') AS agent_code,
            COUNT(*)::int AS calls,
            COUNT(*) FILTER (WHERE c.state::text IN ('connected','ended'))::int AS connected,
            COUNT(*) FILTER (WHERE c.state::text = 'missed')::int AS missed,
            COUNT(*) FILTER (WHERE c.state::text IN ('failed','cancelled','disputed'))::int AS failed,
            COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (c.ended_at - c.connected_at)))
              FILTER (WHERE c.connected_at IS NOT NULL AND c.ended_at IS NOT NULL)), 0)::int AS avg_duration_seconds
       ${CALLS_FROM_SQL}
       LEFT JOIN app.agents a ON a.id = c.agent_id
       LEFT JOIN app.memberships m ON m.id = a.membership_id
       LEFT JOIN "user" u ON u.id = m.user_id
       LEFT JOIN "user" u2 ON u2.id = a.user_id
      WHERE ${where}
      GROUP BY c.agent_id, u.name, u2.name, a.display_code
      ORDER BY calls DESC, agent_name ASC, c.agent_id ASC`,
    params,
  );

  return rows.map((row) => {
    const callCount = num(row.calls);
    const connected = num(row.connected);
    return {
      agent_id: String(row.agent_id ?? ""),
      agent_name: String(row.agent_name ?? ""),
      agent_code: String(row.agent_code ?? ""),
      calls: callCount,
      connected,
      missed: num(row.missed),
      failed: num(row.failed),
      conversion_rate: roundRate(connected, callCount),
      avg_duration_seconds: num(row.avg_duration_seconds),
    };
  });
}

// ---------------------------------------------------------------------------
// Calls table rows (canonical Calls reader, safe projection)
// ---------------------------------------------------------------------------

/**
 * The report's Calls table only shows these facts. The canonical Calls reader
 * selects `c.*` (including the caller-number escrow, hashes, snapshots), so
 * the report projects an explicit allowlist — the same discipline the E3 log
 * centre uses — before a row can reach a JSON response or a CSV.
 */
function projectReportCallRow(row: CallListRow): Record<string, unknown> {
  return {
    id: String(row.id ?? ""),
    date: normalizeTimestamp(row.started_at ?? row.ended_at),
    call_code: String(row.display_code ?? ""),
    account: String(row.account_name ?? ""),
    campaign: String(row.campaign_name ?? ""),
    agent: String(row.agent_name ?? ""),
    publisher: String(row.publisher_name ?? ""),
    state: String(row.state ?? ""),
    duration_seconds: num(row.connected_seconds),
    converted: row.converted === true ? "yes" : "no",
    disposition: String(row.disposition_outcome ?? ""),
    buffer_crossed: row.buffer_crossed === true ? "yes" : "no",
    agent_id: String(row.agent_id ?? ""),
    agency_id: String(row.agency_id ?? ""),
  };
}

async function loadPublisherCallRows(
  scope: ReportScope,
  range: ResolvedReportRange,
): Promise<{
  rows: Array<Record<string, unknown>>;
  truncated: boolean;
  total_calls: number;
  connected_calls: number;
  payout_cents: number;
}> {
  const publisherId = requireId(scope.publisherId, "Publisher");
  const [rows, totals] = await Promise.all([
    query<{
      id?: string;
      uuid?: string;
      created_at?: string | Date;
      campaign_name?: string | null;
      status?: string | null;
      connected?: boolean | null;
      payout_cents?: number | string | null;
    }>(
      `SELECT r.id::text AS id,
              r.uuid,
              r.created_at,
              c.name AS campaign_name,
              r.status,
              r.connected,
              r.payout_cents
         FROM app.retreaver_calls r
         LEFT JOIN app.campaigns c ON c.id = r.campaign_id
        WHERE r.publisher_id = $1
          AND r.created_at >= $2
          AND r.created_at <= $3
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT ${REPORT_EXPORT_LIMIT + 1}`,
      [publisherId, range.from.toISOString(), range.to.toISOString()],
    ),
    queryOne<{
      publisher_total_calls?: number | string;
      publisher_connected_calls?: number | string;
      publisher_payout_cents?: number | string;
    }>(
      `SELECT COUNT(*)::int AS publisher_total_calls,
              COUNT(*) FILTER (WHERE r.connected = true)::int AS publisher_connected_calls,
              COALESCE(SUM(r.payout_cents), 0)::bigint AS publisher_payout_cents
         FROM app.retreaver_calls r
        WHERE r.publisher_id = $1
          AND r.created_at >= $2
          AND r.created_at <= $3`,
      [publisherId, range.from.toISOString(), range.to.toISOString()],
    ),
  ]);

  const truncated = rows.length > REPORT_EXPORT_LIMIT;
  const capped = rows.slice(0, REPORT_EXPORT_LIMIT);
  return {
    rows: capped.map((row) => {
      const payoutCents = num(row.payout_cents);
      return {
        id: String(row.id ?? ""),
        date: normalizeTimestamp(row.created_at),
        call_uuid: String(row.uuid ?? ""),
        campaign: String(row.campaign_name ?? ""),
        status: String(row.status ?? ""),
        connected: row.connected === true ? "yes" : "no",
        payout_cents: payoutCents,
        payout: formatCents(payoutCents),
      };
    }),
    truncated,
    total_calls: num(totals?.publisher_total_calls),
    connected_calls: num(totals?.publisher_connected_calls),
    payout_cents: num(totals?.publisher_payout_cents),
  };
}

async function loadCallRows(
  scope: ReportScope,
  range: ResolvedReportRange,
): Promise<{ rows: Array<Record<string, unknown>>; truncated: boolean }> {
  if (scope.kind === "publisher") return loadPublisherCallRows(scope, range);

  const filters: CallFilters = {
    from: range.from.toISOString(),
    to: range.to.toISOString(),
  };

  let callScope: CallAccessScope;
  if (scope.kind === "platform") {
    callScope = {
      viewer: "admin",
      ...(scope.agencyId ? { agencyId: scope.agencyId } : {}),
    };
    if (scope.agentId) filters.agentId = scope.agentId;
    if (scope.publisherId) filters.publisher = scope.publisherId;
  } else if (scope.kind === "agency") {
    callScope = { viewer: "head", agencyId: requireId(scope.agencyId, "Agency") };
    if (scope.agentId) filters.agentId = scope.agentId;
  } else {
    callScope = {
      viewer: "agent",
      ...(scope.agencyId ? { agencyId: scope.agencyId } : {}),
      agentId: requireId(scope.agentId, "Agent"),
    };
  }

  // The canonical Calls Hub reader — the same repository the Calls page and
  // its export use — with the export cap expressed as the repository's own
  // `literalLimit` (clamped to 5,000 inside the repository).
  const result = await calls.findManyFiltered({
    filters,
    scope: callScope,
    sortBy: "started_at",
    order: "desc",
    literalLimit: REPORT_EXPORT_LIMIT,
  });

  const rows = result.rows.map(projectReportCallRow);
  const total = num(result.pagination?.total);
  return { rows, truncated: total > rows.length };
}

// ---------------------------------------------------------------------------
// Legacy summary counts (active campaigns / agents online / leads)
// ---------------------------------------------------------------------------

interface LegacyCounts {
  active_campaigns: number;
  agents_online: number;
  total_leads: number;
}

async function loadLegacyCounts(scope: ReportScope): Promise<LegacyCounts> {
  const params: unknown[] = [];
  const bind = (value: unknown): string => pushParam(params, value);
  let sql: string;

  if (scope.kind === "agent") {
    const p1 = bind(requireId(scope.agentId, "Agent"));
    const p2 = bind(requireId(scope.agentId, "Agent"));
    const p3 = bind(requireId(scope.agentId, "Agent"));
    const agency = scope.agencyId ? bind(scope.agencyId) : null;
    const campaignAgency = agency ? ` AND ac.agency_id = ${agency}` : "";
    const agentAgency = agency ? ` AND a.agency_id = ${agency}` : "";
    const leadAgency = agency ? ` AND l.agency_id = ${agency}` : "";
    sql = `SELECT
      (SELECT COUNT(DISTINCT cam.id)::int
         FROM app.campaigns cam
         JOIN app.calls ac ON ac.campaign_id = cam.id
        WHERE cam.deleted_at IS NULL AND cam.status = 'active'
          AND ac.deleted_at IS NULL AND ac.agent_id = ${p1}${campaignAgency}) AS active_campaigns,
      (SELECT COUNT(*)::int FROM app.agents a
        WHERE a.id = ${p2} AND a.deleted_at IS NULL
          AND a.approval_status = 'approved' AND a.availability = 'available'
          AND ${presenceFreshSql("a")}${agentAgency}) AS agents_online,
      (SELECT COUNT(*)::int FROM app.leads l
        WHERE l.deleted_at IS NULL AND l.assigned_agent_id = ${p3}${leadAgency}) AS total_leads`;
  } else if (scope.kind === "agency") {
    const agency = bind(requireId(scope.agencyId, "Agency"));
    sql = `SELECT
      (SELECT COUNT(*)::int FROM app.campaigns cam
        WHERE cam.deleted_at IS NULL AND cam.status = 'active'
          AND cam.agency_id = ${agency}) AS active_campaigns,
      (SELECT COUNT(*)::int FROM app.agents a
        WHERE a.deleted_at IS NULL AND a.approval_status = 'approved'
          AND a.availability = 'available' AND ${presenceFreshSql("a")}
          AND a.agency_id = ${agency}) AS agents_online,
      (SELECT COUNT(*)::int FROM app.leads l
        WHERE l.deleted_at IS NULL AND l.agency_id = ${agency}) AS total_leads`;
  } else if (scope.kind === "publisher") {
    const publisher = bind(requireId(scope.publisherId, "Publisher"));
    sql = `SELECT
      (SELECT COUNT(DISTINCT cam.id)::int
         FROM app.campaigns cam
         LEFT JOIN app.campaign_publishers cp
           ON cp.campaign_id = cam.id AND cp.publisher_id = ${publisher}
        WHERE cam.deleted_at IS NULL AND cam.status = 'active'
          AND (cp.publisher_id IS NOT NULL OR cam.publisher_id = ${publisher})) AS active_campaigns,
      0::int AS agents_online,
      0::int AS total_leads`;
  } else {
    const agency = scope.agencyId ? bind(scope.agencyId) : null;
    const agent = scope.agentId ? bind(scope.agentId) : null;
    const campaignWhere = [
      "cam.deleted_at IS NULL",
      "cam.status = 'active'",
      agency ? `cam.agency_id = ${agency}` : null,
      agent
        ? `EXISTS (SELECT 1 FROM app.calls ac WHERE ac.campaign_id = cam.id AND ac.agent_id = ${agent} AND ac.deleted_at IS NULL)`
        : null,
    ].filter(Boolean).join(" AND ");
    const agentWhere = [
      "a.deleted_at IS NULL",
      "a.approval_status = 'approved'",
      "a.availability = 'available'",
      presenceFreshSql("a"),
      agency ? `a.agency_id = ${agency}` : null,
      agent ? `a.id = ${agent}` : null,
    ].filter(Boolean).join(" AND ");
    const leadWhere = [
      "l.deleted_at IS NULL",
      agency ? `l.agency_id = ${agency}` : null,
      agent ? `l.assigned_agent_id = ${agent}` : null,
    ].filter(Boolean).join(" AND ");
    sql = `SELECT
      (SELECT COUNT(*)::int FROM app.campaigns cam WHERE ${campaignWhere}) AS active_campaigns,
      (SELECT COUNT(*)::int FROM app.agents a WHERE ${agentWhere}) AS agents_online,
      (SELECT COUNT(*)::int FROM app.leads l WHERE ${leadWhere}) AS total_leads`;
  }

  const row = await queryOne<{
    active_campaigns?: number | string;
    agents_online?: number | string;
    total_leads?: number | string;
  }>(sql, params);
  return {
    active_campaigns: num(row?.active_campaigns),
    agents_online: num(row?.agents_online),
    total_leads: num(row?.total_leads),
  };
}

// ---------------------------------------------------------------------------
// Settlement (the D7 reconciliation judge's verdicts — read, never recomputed)
// ---------------------------------------------------------------------------

const SETTLEMENT_PAGE_SIZE = 200;
const SETTLEMENT_MAX_PAGES = Math.ceil(REPORT_EXPORT_LIMIT / SETTLEMENT_PAGE_SIZE);

export async function loadSettlementSummary(
  scope: ReportScope,
): Promise<SettlementSummary | null> {
  // Publishers have no settlement verdicts in their own scope.
  if (scope.kind === "publisher") return null;

  const filter: { agencyId?: string; agentId?: string } = {};
  if (scope.agencyId) filter.agencyId = scope.agencyId;
  if (scope.agentId) filter.agentId = scope.agentId;

  const totals: ReconciliationSummary = {
    reconciled: 0,
    not_charged: 0,
    short: 0,
    unknown: 0,
    mismatch: 0,
    total: 0,
  };
  let fetched = 0;
  let grandTotal = 0;

  for (let page = 1; page <= SETTLEMENT_MAX_PAGES; page += 1) {
    const result = await listReconciliation({
      page,
      limit: SETTLEMENT_PAGE_SIZE,
      ...filter,
    });
    grandTotal = num(result.total);
    for (const key of [
      "reconciled",
      "not_charged",
      "short",
      "unknown",
      "mismatch",
      "total",
    ] as const) {
      totals[key] += num(result.summary[key]);
    }
    fetched += result.rows.length;
    if (result.rows.length === 0 || fetched >= grandTotal) break;
  }

  return {
    reconciled: totals.reconciled,
    not_charged: totals.not_charged,
    short: totals.short,
    unknown: totals.unknown,
    mismatch: totals.mismatch,
    total: totals.total,
    truncated: fetched < grandTotal,
  };
}

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

const OVERVIEW_COLUMNS = (publisher: boolean): ReportColumn[] => [
  { key: "date", label: "Date" },
  { key: "calls", label: "Calls" },
  { key: "connected", label: "Connected" },
  { key: "missed", label: "Missed" },
  { key: "failed", label: "Failed" },
  { key: "conversion_rate", label: "Conversion Rate (%)" },
  { key: "avg_duration_seconds", label: "Avg Duration (s)" },
  { key: "revenue_cents", label: publisher ? "Payout (cents)" : "Revenue (cents)" },
  { key: "revenue", label: publisher ? "Payout" : "Revenue" },
];

const CALL_COLUMNS: ReportColumn[] = [
  { key: "date", label: "Started" },
  { key: "call_code", label: "Call Code" },
  { key: "account", label: "Account" },
  { key: "campaign", label: "Campaign" },
  { key: "agent", label: "Agent" },
  { key: "publisher", label: "Publisher" },
  { key: "state", label: "State" },
  { key: "duration_seconds", label: "Duration (s)" },
  { key: "converted", label: "Converted" },
  { key: "disposition", label: "Disposition" },
  { key: "buffer_crossed", label: "Buffer Crossed" },
];

const PUBLISHER_CALL_COLUMNS: ReportColumn[] = [
  { key: "date", label: "Date" },
  { key: "call_uuid", label: "Call UUID" },
  { key: "campaign", label: "Campaign" },
  { key: "status", label: "Status" },
  { key: "connected", label: "Connected" },
  { key: "payout_cents", label: "Payout (cents)" },
  { key: "payout", label: "Payout" },
];

const PUBLISHER_REVENUE_COLUMNS: ReportColumn[] = [
  { key: "date", label: "Date" },
  { key: "calls", label: "Calls" },
  { key: "qualified_calls", label: "Qualified Calls" },
  { key: "payout_cents", label: "Payout (cents)" },
  { key: "payout", label: "Payout" },
];

const AGENT_COLUMNS: ReportColumn[] = [
  { key: "agent_name", label: "Agent" },
  { key: "agent_code", label: "Agent Code" },
  { key: "calls", label: "Calls" },
  { key: "connected", label: "Connected" },
  { key: "missed", label: "Missed" },
  { key: "failed", label: "Failed" },
  { key: "conversion_rate", label: "Conversion Rate (%)" },
  { key: "avg_duration_seconds", label: "Avg Duration (s)" },
];

const PUBLISHER_COLUMNS: ReportColumn[] = [
  { key: "publisher_name", label: "Publisher" },
  { key: "publisher_code", label: "Publisher Code" },
  { key: "calls", label: "Calls" },
  { key: "qualified_calls", label: "Qualified Calls" },
  { key: "payout_cents", label: "Payout (cents)" },
  { key: "payout", label: "Payout" },
];

// ---------------------------------------------------------------------------
// Summary helpers
// ---------------------------------------------------------------------------

function emptySummary(): ReportSummary {
  return {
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
}

function summaryFromCallMetrics(metrics: CallSummaryMetrics): ReportSummary {
  return {
    ...emptySummary(),
    total_calls: metrics.total_calls,
    connected_calls: metrics.connected_calls,
    missed_calls: metrics.missed_calls,
    failed_calls: metrics.failed_calls,
    conversion_rate: metrics.conversion_rate,
    avg_duration_seconds: metrics.avg_duration_seconds,
  };
}

function summaryFromRows(rows: Array<Record<string, unknown>>): ReportSummary {
  const summary = emptySummary();
  let weightedDuration = 0;
  let durationWeight = 0;
  for (const row of rows) {
    const callsCount = num(row.calls);
    const connected = num(row.connected);
    summary.total_calls += callsCount;
    summary.connected_calls += connected;
    summary.missed_calls += num(row.missed);
    summary.failed_calls += num(row.failed);
    summary.payout_cents += num(row.payout_cents);
    summary.qualified_calls += num(row.qualified_calls);
    const avgDuration = num(row.avg_duration_seconds);
    if (connected > 0) {
      weightedDuration += avgDuration * connected;
      durationWeight += connected;
    }
  }
  summary.conversion_rate = roundRate(summary.connected_calls, summary.total_calls);
  summary.avg_duration_seconds = durationWeight > 0
    ? Math.round(weightedDuration / durationWeight)
    : 0;
  return summary;
}

// ---------------------------------------------------------------------------
// The ONE report call (list + export)
// ---------------------------------------------------------------------------

export interface GetReportInput {
  tab: ReportTab;
  scope: ReportScope;
  filters: ReportFilters;
  /** Injectable clock for deterministic tests; defaults to now. */
  asOf?: Date;
}

export async function getReport(input: GetReportInput): Promise<ReportResult> {
  const { tab } = input;
  // Validate requested filters against the caller's scope BEFORE any query.
  const scope = applyReportFilters(input.scope, input.filters);
  const range = resolveReportRange(input.filters, input.asOf);
  const rangeOut: ReportRange = {
    days: range.days,
    from: range.from.toISOString(),
    to: range.to.toISOString(),
  };
  const filtersOut: ReportFilters = { days: input.filters.days };
  if (input.filters.agency_id) filtersOut.agency_id = input.filters.agency_id;
  if (input.filters.agent_id) filtersOut.agent_id = input.filters.agent_id;
  if (input.filters.publisher_id) filtersOut.publisher_id = input.filters.publisher_id;

  const base = { tab, filters: filtersOut, range: rangeOut };

  if (tab === "overview") {
    const isPublisher = scope.kind === "publisher";
    const [callsDaily, revenueDaily, callMetrics, revenue, settlement] = await Promise.all([
      loadCallsDaily(scope, range),
      isPublisher
        ? loadPublisherPayoutDaily(requireId(scope.publisherId, "Publisher"), range)
        : loadRevenueDaily(scope, range),
      loadCallSummary(scope, range),
      isPublisher
        ? loadPublisherPayoutSummary(requireId(scope.publisherId, "Publisher"), range)
        : loadRevenueSummary(scope, range),
      loadSettlementSummary(scope),
    ]);

    const revenueByDate = new Map<string, number>();
    if (isPublisher) {
      for (const row of revenueDaily as PublisherPayoutDailyRow[]) {
        revenueByDate.set(row.date, row.payout_cents);
      }
    } else {
      for (const row of revenueDaily as RevenueDailyRow[]) {
        revenueByDate.set(row.date, row.revenue_cents);
      }
    }
    const callsByDate = new Map(callsDaily.map((row) => [row.date, row]));
    const dates = Array.from(new Set([...callsDaily.map((r) => r.date), ...revenueByDate.keys()]))
      .filter(Boolean)
      .sort();

    const rows = dates.map((date) => {
      const callRow = callsByDate.get(date);
      const revenueCents = revenueByDate.get(date) ?? 0;
      return {
        id: date,
        date,
        calls: callRow?.calls ?? 0,
        connected: callRow?.connected ?? 0,
        missed: callRow?.missed ?? 0,
        failed: callRow?.failed ?? 0,
        conversion_rate: callRow?.conversion_rate ?? 0,
        avg_duration_seconds: callRow?.avg_duration_seconds ?? 0,
        revenue_cents: revenueCents,
        revenue: formatCents(revenueCents),
      };
    });

    const summary = summaryFromCallMetrics(callMetrics);
    if (isPublisher) {
      const payout = revenue as PayoutSummary;
      summary.total_revenue_cents = payout.payout_cents;
      summary.payout_cents = payout.payout_cents;
      summary.qualified_calls = payout.qualified_calls;
    } else {
      const money = revenue as { total_cents: number; invoice_count: number };
      summary.total_revenue_cents = money.total_cents;
      summary.paid_invoice_count = money.invoice_count;
    }
    summary.settlement = settlement;

    const capped = rows.slice(0, REPORT_EXPORT_LIMIT);
    return {
      ...base,
      columns: OVERVIEW_COLUMNS(isPublisher),
      rows: capped,
      summary,
      truncated: rows.length > REPORT_EXPORT_LIMIT,
    };
  }

  if (tab === "calls") {
    const isPublisher = scope.kind === "publisher";
    const [callMetrics, callRows] = await Promise.all([
      isPublisher ? Promise.resolve(null) : loadCallSummary(scope, range),
      loadCallRows(scope, range),
    ]);
    let summary: ReportSummary;
    if (isPublisher) {
      // A publisher's calls are the persisted Retreaver call records their
      // portal lists — the summary comes from the SAME table as the rows.
      const publisherCalls = callRows as Awaited<ReturnType<typeof loadPublisherCallRows>>;
      summary = emptySummary();
      summary.total_calls = publisherCalls.total_calls;
      summary.connected_calls = publisherCalls.connected_calls;
      summary.conversion_rate = roundRate(
        publisherCalls.connected_calls,
        publisherCalls.total_calls,
      );
      summary.payout_cents = publisherCalls.payout_cents;
    } else {
      summary = summaryFromCallMetrics(callMetrics as CallSummaryMetrics);
    }
    return {
      ...base,
      columns: isPublisher ? PUBLISHER_CALL_COLUMNS : CALL_COLUMNS,
      rows: callRows.rows.slice(0, REPORT_EXPORT_LIMIT),
      summary,
      truncated: callRows.truncated || callRows.rows.length > REPORT_EXPORT_LIMIT,
    };
  }

  if (tab === "revenue") {
    if (scope.kind === "publisher") {
      const publisherId = requireId(scope.publisherId, "Publisher");
      const [payout, daily] = await Promise.all([
        loadPublisherPayoutSummary(publisherId, range),
        loadPublisherPayoutDaily(publisherId, range),
      ]);
      const rows = daily.map((row) => ({
        id: row.date,
        date: row.date,
        calls: row.calls,
        qualified_calls: row.qualified_calls,
        payout_cents: row.payout_cents,
        payout: formatCents(row.payout_cents),
      }));
      const summary = emptySummary();
      summary.total_revenue_cents = payout.payout_cents;
      summary.payout_cents = payout.payout_cents;
      summary.total_calls = payout.calls;
      summary.qualified_calls = payout.qualified_calls;
      return {
        ...base,
        columns: PUBLISHER_REVENUE_COLUMNS,
        rows: rows.slice(0, REPORT_EXPORT_LIMIT),
        summary,
        truncated: rows.length > REPORT_EXPORT_LIMIT,
      };
    }

    const [money, revenueRows] = await Promise.all([
      loadRevenueSummary(scope, range),
      loadRevenueRows(scope, range),
    ]);
    const summary = emptySummary();
    summary.total_revenue_cents = money.total_cents;
    summary.paid_invoice_count = money.invoice_count;
    return {
      ...base,
      columns: EXPORT_COLUMNS.invoices.map((column) => ({
        key: column.key,
        label: column.label,
      })),
      rows: revenueRows.rows.slice(0, REPORT_EXPORT_LIMIT),
      summary,
      truncated: revenueRows.truncated || revenueRows.rows.length > REPORT_EXPORT_LIMIT,
    };
  }

  if (tab === "agents") {
    if (scope.kind === "publisher") {
      return {
        ...base,
        columns: AGENT_COLUMNS,
        rows: [],
        summary: emptySummary(),
        truncated: false,
        notice: "Agent metrics are not available for publisher accounts.",
      };
    }
    const rows = await loadAgentMetrics(scope, range);
    const mapped = rows.map((row) => ({
      id: row.agent_id,
      ...row,
    }));
    return {
      ...base,
      columns: AGENT_COLUMNS,
      rows: mapped.slice(0, REPORT_EXPORT_LIMIT),
      summary: summaryFromRows(mapped),
      truncated: mapped.length > REPORT_EXPORT_LIMIT,
    };
  }

  // tab === "publishers"
  if (scope.kind === "agent") {
    return {
      ...base,
      columns: PUBLISHER_COLUMNS,
      rows: [],
      summary: emptySummary(),
      truncated: false,
      notice: "Publisher payouts are not available for agent accounts.",
    };
  }
  const publisherRows = await loadPublisherMetrics(scope, range);
  const mapped = publisherRows.map((row) => ({
    id: row.publisher_id,
    ...row,
    payout: formatCents(row.payout_cents),
  }));
  const summary = emptySummary();
  summary.total_calls = mapped.reduce((sum, row) => sum + row.calls, 0);
  summary.qualified_calls = mapped.reduce((sum, row) => sum + row.qualified_calls, 0);
  summary.payout_cents = mapped.reduce((sum, row) => sum + row.payout_cents, 0);
  summary.total_revenue_cents = summary.payout_cents;
  return {
    ...base,
    columns: PUBLISHER_COLUMNS,
    rows: mapped.slice(0, REPORT_EXPORT_LIMIT),
    summary,
    truncated: mapped.length > REPORT_EXPORT_LIMIT,
  };
}

// ---------------------------------------------------------------------------
// Export — the SAME `getReport` call the table uses
// ---------------------------------------------------------------------------

export interface ReportExportFile {
  tab: ReportTab;
  rows: Array<Record<string, unknown>>;
  columns: ReportColumn[];
  truncated: boolean;
  filenameStem: string;
}

export async function getReportExport(input: GetReportInput): Promise<ReportExportFile> {
  const report = await getReport(input);
  const truncated = report.truncated || report.rows.length > REPORT_EXPORT_LIMIT;
  return {
    tab: report.tab,
    rows: report.rows.slice(0, REPORT_EXPORT_LIMIT),
    columns: report.columns,
    truncated,
    filenameStem: `reports-${report.tab}-export`,
  };
}

// ---------------------------------------------------------------------------
// Legacy metric endpoints (kept for the existing dashboard pages)
// ---------------------------------------------------------------------------

export interface LegacyReportSummary {
  total_calls: number;
  total_revenue_cents: number;
  active_campaigns: number;
  agents_online: number;
  total_leads: number;
}

/**
 * `GET /api/v1/reports/summary` — the legacy 5-field summary, now scoped by
 * the same rules as the report host (an agent sees their own calls/revenue,
 * never the agency's).
 */
export async function getSummaryReport(
  input: Omit<GetReportInput, "tab">,
): Promise<LegacyReportSummary> {
  const scope = applyReportFilters(input.scope, input.filters);
  const range = resolveReportRange(input.filters, input.asOf);
  const [callMetrics, revenue, legacy] = await Promise.all([
    loadCallSummary(scope, range),
    scope.kind === "publisher"
      ? loadPublisherPayoutSummary(requireId(scope.publisherId, "Publisher"), range)
      : loadRevenueSummary(scope, range),
    loadLegacyCounts(scope),
  ]);
  const revenueCents = scope.kind === "publisher"
    ? (revenue as PayoutSummary).payout_cents
    : (revenue as { total_cents: number }).total_cents;
  return {
    total_calls: callMetrics.total_calls,
    total_revenue_cents: revenueCents,
    active_campaigns: legacy.active_campaigns,
    agents_online: legacy.agents_online,
    total_leads: legacy.total_leads,
  };
}

export type LegacyReportMetric = "calls-volume" | "conversion" | "duration" | "revenue";

/**
 * The legacy per-day series endpoints used by the admin overview, agent home
 * and admin revenue pages. Every series is derived from the SAME loaders the
 * five-tab host uses, so they cannot drift from the report tables.
 */
export async function getLegacySeries(input: {
  metric: LegacyReportMetric;
  scope: ReportScope;
  filters: ReportFilters;
  asOf?: Date;
}): Promise<Array<Record<string, unknown>>> {
  const scope = applyReportFilters(input.scope, input.filters);
  const range = resolveReportRange(input.filters, input.asOf);

  if (input.metric === "revenue") {
    if (scope.kind === "publisher") {
      const daily = await loadPublisherPayoutDaily(
        requireId(scope.publisherId, "Publisher"),
        range,
      );
      return daily.map((row) => ({
        date: row.date,
        revenue_cents: row.payout_cents,
        count: row.calls,
      }));
    }
    const daily = await loadRevenueDaily(scope, range);
    return daily.map((row) => ({
      date: row.date,
      revenue_cents: row.revenue_cents,
      count: row.count,
    }));
  }

  const daily = await loadCallsDaily(scope, range);
  if (input.metric === "calls-volume") {
    return daily.map((row) => ({
      date: row.date,
      count: row.calls,
      connected: row.connected,
      missed: row.missed,
      failed: row.failed,
    }));
  }
  if (input.metric === "conversion") {
    return daily.map((row) => ({
      date: row.date,
      total: row.calls,
      connected: row.connected,
      conversion_rate: row.conversion_rate,
    }));
  }
  return daily.map((row) => ({
    date: row.date,
    avg_seconds: row.avg_duration_seconds,
    total_calls: row.duration_calls,
  }));
}
