import { isIP } from "node:net";
import { z } from "zod";
import { callStates } from "@/domain/calls";
import { LOG_TABS, type LogTab, type LogTypeOption } from "@/domain/logs";
import { AppError } from "@/server/errors";
import { calls } from "@/server/repositories/calls";
import {
  accessLogs,
  type AccessLogReadFilters,
  type AccessLogReadRow,
} from "@/server/repositories/access-logs";
import {
  webhookEvents,
  type WebhookEventReadFilters,
  type WebhookEventReadRow,
} from "@/server/repositories/webhook-events";
import {
  buildFinanceExportRows,
  EXPORT_COLUMNS,
  exportFinanceRows,
  FINANCE_PAYMENT_MODES,
  FINANCE_PAYMENT_STATUSES,
  listFinance,
  parseFinanceFilters,
  type FinanceFilters,
} from "@/server/services/admin-finance";
import { parseCallFilters, type CallFilters } from "@/server/services/calls-filters";
import { ACCESS_EVENTS } from "@/server/services/access-log";
import { WEBHOOK_STATUSES } from "@/server/services/webhook-log";

export const ADMIN_LOG_EXPORT_LIMIT = 5000;

export interface AdminLogFilters {
  tab: LogTab;
  page: number;
  limit: number;
  agent_id?: string;
  agency_id?: string;
  from?: string;
  to?: string;
  ip?: string;
  type?: string;
  /** Payments only: the canonical finance payment mode (live | test | all). */
  mode?: (typeof FINANCE_PAYMENT_MODES)[number];
}

export interface AdminLogRow extends Record<string, unknown> {}

export interface AdminLogPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface AdminLogExportColumn {
  key: string;
  label: string;
}

export class AdminLogQueryError extends AppError {
  constructor(message: string) {
    super(message, 400);
    this.name = "AdminLogQueryError";
  }
}

const ACCESS_TYPE_OPTIONS: LogTypeOption[] = [
  { value: "request", label: "Request" },
  { value: "login_success", label: "Login success" },
  { value: "login_failure", label: "Login failure" },
  { value: "logout", label: "Logout" },
  { value: "session_revoked", label: "Session revoked" },
  { value: "password_reset", label: "Password reset" },
  { value: "signup", label: "Signup" },
];

const WEBHOOK_TYPE_OPTIONS: LogTypeOption[] = [
  { value: "ok", label: "Delivered" },
  { value: "error", label: "Error" },
  { value: "ignored", label: "Ignored" },
  { value: "duplicate", label: "Duplicate" },
];

const PAYMENT_TYPE_OPTIONS: LogTypeOption[] = [
  { value: "pending", label: "Pending" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
  { value: "refunded", label: "Refunded" },
];

const CALL_TYPE_OPTIONS: LogTypeOption[] = callStates.map((state) => ({
  value: state,
  label: state.replaceAll("_", " "),
}));

export const ADMIN_LOG_TYPE_OPTIONS: Record<LogTab, LogTypeOption[]> = {
  access: ACCESS_TYPE_OPTIONS,
  webhooks: WEBHOOK_TYPE_OPTIONS,
  payments: PAYMENT_TYPE_OPTIONS,
  calls: CALL_TYPE_OPTIONS,
};

const ACCESS_EXPORT_COLUMNS: AdminLogExportColumn[] = [
  { key: "date", label: "Date" },
  { key: "event", label: "Event" },
  { key: "agent", label: "Agent" },
  { key: "user_email", label: "Email" },
  { key: "user_role", label: "Role" },
  { key: "account", label: "Account" },
  { key: "method", label: "Method" },
  { key: "path", label: "Path" },
  { key: "status", label: "Status" },
  { key: "duration_ms", label: "Duration (ms)" },
  { key: "ip", label: "Access IP" },
  { key: "ip_source", label: "IP Source" },
  { key: "ip_trusted", label: "IP Trusted" },
  { key: "request_id", label: "Request ID" },
  { key: "user_agent", label: "User Agent" },
  { key: "device_fingerprint", label: "Device Fingerprint" },
];

const WEBHOOK_EXPORT_COLUMNS: AdminLogExportColumn[] = [
  { key: "date", label: "Date" },
  { key: "source", label: "Source" },
  { key: "event_type", label: "Event Type" },
  { key: "provider_event_id", label: "Provider Event ID" },
  { key: "status", label: "Delivery Status" },
  { key: "delivery_count", label: "Delivery Count" },
  { key: "agent", label: "Agent" },
  { key: "account", label: "Account" },
  { key: "delivery_ip", label: "Delivery IP" },
  { key: "ip_source", label: "Delivery IP Source" },
  { key: "ip_trusted", label: "Delivery IP Trusted" },
  { key: "response_code", label: "Response Code" },
  { key: "related_type", label: "Related Type" },
  { key: "related_id", label: "Related ID" },
  { key: "payload_hash", label: "Payload Hash" },
];

const CALL_EXPORT_COLUMNS: AdminLogExportColumn[] = [
  { key: "date", label: "Date" },
  { key: "account", label: "Account" },
  { key: "agent", label: "Agent" },
  { key: "campaign", label: "Campaign" },
  { key: "state", label: "State" },
  { key: "duration_seconds", label: "Duration (seconds)" },
  { key: "connected_at", label: "Connected At" },
  { key: "ended_at", label: "Ended At" },
  { key: "call_id", label: "Call ID" },
  // §6.2 visible fields. Every key below is in CALL_LOG_SAFE_FIELDS — the
  // export and the Calls table show the SAME facts, and no caller identifier
  // is ever added here.
  { key: "display_code", label: "Call Code" },
  { key: "provider", label: "Provider" },
  { key: "publisher", label: "Publisher" },
  { key: "buffer_crossed", label: "Buffer Crossed" },
  { key: "buffer_seconds", label: "Buffer (seconds)" },
  { key: "disposition_outcome", label: "Disposition" },
  { key: "annual_premium_cents", label: "Annual Premium (cents)" },
];

export const ADMIN_LOG_EXPORT_COLUMNS: Record<LogTab, AdminLogExportColumn[]> = {
  access: ACCESS_EXPORT_COLUMNS,
  webhooks: WEBHOOK_EXPORT_COLUMNS,
  payments: EXPORT_COLUMNS.payments,
  calls: CALL_EXPORT_COLUMNS,
};

function invalid(message: string): never {
  throw new AdminLogQueryError(message);
}

function parseTab(raw: string | null): LogTab {
  if (!raw) invalid(`tab is required. Valid tabs: ${LOG_TABS.join(", ")}`);
  if (!(LOG_TABS as readonly string[]).includes(raw)) {
    invalid(`Invalid tab "${raw}". Valid tabs: ${LOG_TABS.join(", ")}`);
  }
  return raw as LogTab;
}

function parseUuid(raw: string, field: "agent_id" | "agency_id"): string {
  const parsed = z.string().uuid(`${field} must be a uuid`).safeParse(raw);
  if (!parsed.success) invalid(`Invalid ${field}: ${field} must be a uuid`);
  return parsed.data;
}

function parseIp(raw: string): string {
  if (isIP(raw) === 0) invalid(`Invalid ip "${raw}". Use a valid IPv4 or IPv6 address`);
  return raw;
}

function allowedTypes(tab: LogTab): readonly string[] {
  if (tab === "access") return ACCESS_EVENTS;
  if (tab === "webhooks") return WEBHOOK_STATUSES;
  if (tab === "payments") return FINANCE_PAYMENT_STATUSES;
  return callStates;
}

/**
 * Parse the ONE shared filter contract used by the list and export routes.
 * Values are normalised here; each tab then hands them to its canonical
 * reader (finance, calls, or the evidence repository).
 */
export function parseAdminLogFilters(searchParams: URLSearchParams): {
  filters: AdminLogFilters;
} {
  const tab = parseTab(searchParams.get("tab"));
  const pageParsed = z.coerce.number().int().min(1).safeParse(searchParams.get("page") ?? "1");
  if (!pageParsed.success) invalid("Invalid page: page must be at least 1");
  const limitParsed = z.coerce.number().int().min(1).max(200).safeParse(
    searchParams.get("limit") ?? "25",
  );
  if (!limitParsed.success) invalid("Invalid limit: limit must be between 1 and 200");

  const filters: AdminLogFilters = {
    tab,
    page: pageParsed.data,
    limit: limitParsed.data,
  };

  const agentId = searchParams.get("agent_id")?.trim();
  const agencyId = searchParams.get("agency_id")?.trim();
  const ip = searchParams.get("ip")?.trim();
  const type = searchParams.get("type")?.trim();

  if (agentId) filters.agent_id = parseUuid(agentId, "agent_id");
  if (agencyId) filters.agency_id = parseUuid(agencyId, "agency_id");
  if (ip) filters.ip = parseIp(ip);
  if (type) {
    const allowed = allowedTypes(tab);
    if (!allowed.includes(type)) {
      invalid(`Invalid type "${type}" for ${tab}. Allowed values: ${allowed.join(", ")}`);
    }
    filters.type = type;
  }

  if (tab === "calls" && filters.ip) {
    invalid("ip is not supported for the calls tab because calls do not store an IP address");
  }

  // The Payments mode is the CANONICAL finance mode. The log centre used to
  // force `all` silently, which meant the same visible filters returned a
  // different row set than the finance page. The mode is now an explicit,
  // visible filter and it is passed through UNCHANGED; when it is not set,
  // the canonical finance default (`live`) applies.
  const mode = searchParams.get("mode")?.trim();
  if (mode) {
    if (tab !== "payments") {
      invalid(`mode is not supported for the ${tab} tab`);
    }
    if (!(FINANCE_PAYMENT_MODES as readonly string[]).includes(mode)) {
      invalid(`Invalid mode "${mode}". Allowed values: ${FINANCE_PAYMENT_MODES.join(", ")}`);
    }
    filters.mode = mode as (typeof FINANCE_PAYMENT_MODES)[number];
  }

  // The Calls date semantics are the canonical product contract, so the shared
  // bar uses them for every tab: a date-only `to` includes the whole day.
  try {
    const dates = parseCallFilters(searchParams);
    if (dates.from) filters.from = dates.from;
    if (dates.to) filters.to = dates.to;
  } catch (error) {
    if (error instanceof AppError) invalid(error.message);
    throw error;
  }

  if (filters.from && filters.to && new Date(filters.from) > new Date(filters.to)) {
    invalid("from must not be after to");
  }

  return { filters };
}

function financeFiltersFor(filters: AdminLogFilters): FinanceFilters {
  const params = new URLSearchParams({
    view: "payments",
    page: String(filters.page),
    limit: String(filters.limit),
  });
  if (filters.agent_id) params.set("agent_id", filters.agent_id);
  if (filters.agency_id) params.set("agency_id", filters.agency_id);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.ip) params.set("ip", filters.ip);
  if (filters.type) params.set("status", filters.type);
  // Passed through UNCHANGED. When the mode is not set, the canonical finance
  // default (`live`) applies — the log centre never silently widens the set.
  if (filters.mode) params.set("mode", filters.mode);
  return parseFinanceFilters(params).filters;
}

function callFiltersFor(filters: AdminLogFilters): CallFilters {
  const params = new URLSearchParams();
  if (filters.agent_id) params.set("agent", filters.agent_id);
  if (filters.agency_id) params.set("account", filters.agency_id);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.type) params.set("state", filters.type);
  return parseCallFilters(params);
}

function evidenceFilters(filters: AdminLogFilters): AccessLogReadFilters & WebhookEventReadFilters {
  return {
    agent_id: filters.agent_id,
    agency_id: filters.agency_id,
    from: filters.from,
    to: filters.to,
    ip: filters.ip,
    type: filters.type,
  };
}

export async function listAdminLogs(filters: AdminLogFilters): Promise<{
  rows: AdminLogRow[];
  pagination: AdminLogPagination;
}> {
  if (filters.tab === "access") {
    const result = await accessLogs.findMany(evidenceFilters(filters), {
      page: filters.page,
      limit: filters.limit,
    });
    return {
      rows: result.rows as unknown as AdminLogRow[],
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / filters.limit)),
      },
    };
  }

  if (filters.tab === "webhooks") {
    const result = await webhookEvents.findMany(evidenceFilters(filters), {
      page: filters.page,
      limit: filters.limit,
    });
    return {
      rows: result.rows as unknown as AdminLogRow[],
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / filters.limit)),
      },
    };
  }

  if (filters.tab === "payments") {
    const result = await listFinance(financeFiltersFor(filters));
    return {
      rows: result.rows as AdminLogRow[],
      pagination: result.pagination,
    };
  }

  const result = await calls.findManyFiltered({
    pagination: { page: filters.page, limit: filters.limit },
    filters: callFiltersFor(filters),
    scope: { viewer: "admin" },
    sortBy: "started_at",
    order: "desc",
  });
  return {
    rows: projectCallLogRows(result.rows as unknown as Array<Record<string, unknown>>),
    pagination: result.pagination,
  };
}

function rowText(row: object, key: string): string {
  const value = (row as Record<string, unknown>)[key];
  return value === null || value === undefined ? "" : String(value);
}

function rowTimestamp(row: object, key: string): string {
  const value = (row as Record<string, unknown>)[key];
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  return String(value);
}

function rowAgent(row: AccessLogReadRow | WebhookEventReadRow | Record<string, unknown>): string {
  return rowText(row, "agent_name") || rowText(row, "agent_code");
}

function rowAccount(row: AccessLogReadRow | WebhookEventReadRow | Record<string, unknown>): string {
  return rowText(row, "agency_name") || rowText(row, "agency_code");
}

/**
 * The Calls list and export project through ONE explicit allowlist.
 *
 * `app.calls` carries the caller-number escrow (`caller_number_encrypted`),
 * the HMAC search key (`caller_number_hash`), the partial-search key
 * (`caller_number_last4`), the UNKEYED caller hash (`from_hash`), the dialled
 * number (`to_number`) and the routing/qualification snapshots. The canonical
 * Calls API strips or gates those fields; the log centre must not become the
 * second reader that hands them out, so it names the fields it may show
 * instead of selecting everything and hoping.
 */
export const CALL_LOG_SAFE_FIELDS = [
  "id",
  "display_code",
  "started_at",
  "connected_at",
  "ended_at",
  "connected_seconds",
  "state",
  "provider",
  "publisher_name",
  "campaign_name",
  "agent_name",
  "account_name",
  "agent_id",
  "agency_id",
  "campaign_id",
  "buffer_crossed",
  "buffer_seconds",
  "disposition_outcome",
  "annual_premium_cents",
] as const;

/** The fields the log centre must NEVER expose for a call row. */
export const CALL_LOG_FORBIDDEN_FIELDS = [
  "caller_number_encrypted",
  "caller_number_hash",
  "caller_number_last4",
  "from_hash",
  "to_number",
  "caller_state",
  "routing_snapshot",
  "qualification_snapshot",
] as const;

export function projectCallLogRow(row: Record<string, unknown>): AdminLogRow {
  const safe: Record<string, unknown> = {};
  for (const field of CALL_LOG_SAFE_FIELDS) {
    if (field in row) safe[field] = row[field];
  }
  return safe;
}

export function projectCallLogRows(
  rows: Array<Record<string, unknown>>,
): AdminLogRow[] {
  return rows.map((row) => projectCallLogRow(row));
}

export function buildAccessLogExportRows(rows: AccessLogReadRow[]): Array<Record<string, unknown>> {
  return rows.map((row) => ({
    date: rowTimestamp(row, "created_at"),
    event: row.event,
    agent: rowAgent(row),
    user_email: rowText(row, "user_email"),
    user_role: rowText(row, "user_role"),
    account: rowAccount(row),
    method: rowText(row, "method"),
    path: rowText(row, "path"),
    status: row.status ?? "",
    duration_ms: row.duration_ms ?? "",
    ip: row.ip ?? "unknown",
    ip_source: rowText(row, "ip_source"),
    ip_trusted: row.ip_trusted ? "true" : "false",
    request_id: rowText(row, "request_id"),
    user_agent: rowText(row, "user_agent"),
    device_fingerprint: rowText(row, "device_fingerprint"),
  }));
}

export function buildWebhookEventExportRows(
  rows: WebhookEventReadRow[],
): Array<Record<string, unknown>> {
  return rows.map((row) => ({
    date: rowTimestamp(row, "created_at"),
    source: row.source,
    event_type: rowText(row, "event_type"),
    provider_event_id: rowText(row, "provider_event_id"),
    status: row.status,
    delivery_count: row.delivery_count,
    agent: rowAgent(row),
    account: rowAccount(row),
    delivery_ip: row.request_ip ?? "unknown",
    ip_source: rowText(row, "ip_source"),
    ip_trusted: row.ip_trusted ? "true" : "false",
    response_code: row.response_code ?? "",
    related_type: rowText(row, "related_type"),
    related_id: rowText(row, "related_id"),
    payload_hash: rowText(row, "payload_hash"),
  }));
}

export function buildCallLogExportRows(
  rows: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  return rows.map((row) => ({
    date: rowTimestamp(row, "started_at"),
    account: rowText(row, "account_name"),
    agent: rowText(row, "agent_name"),
    campaign: rowText(row, "campaign_name"),
    state: rowText(row, "state"),
    duration_seconds: row.connected_seconds ?? "",
    connected_at: rowTimestamp(row, "connected_at"),
    ended_at: rowTimestamp(row, "ended_at"),
    call_id: rowText(row, "id"),
    display_code: rowText(row, "display_code"),
    provider: rowText(row, "provider"),
    publisher: rowText(row, "publisher_name"),
    buffer_crossed: row.buffer_crossed === true ? "true" : "false",
    buffer_seconds: row.buffer_seconds ?? "",
    disposition_outcome: rowText(row, "disposition_outcome"),
    annual_premium_cents: row.annual_premium_cents ?? "",
  }));
}

export async function exportAdminLogs(filters: AdminLogFilters): Promise<{
  rows: Array<Record<string, unknown>>;
  columns: AdminLogExportColumn[];
  truncated: boolean;
}> {
  if (filters.tab === "access") {
    const raw = await accessLogs.findManyForExport(
      evidenceFilters(filters),
      ADMIN_LOG_EXPORT_LIMIT + 1,
    );
    const truncated = raw.length > ADMIN_LOG_EXPORT_LIMIT;
    return {
      rows: buildAccessLogExportRows(raw.slice(0, ADMIN_LOG_EXPORT_LIMIT)),
      columns: ACCESS_EXPORT_COLUMNS,
      truncated,
    };
  }

  if (filters.tab === "webhooks") {
    const raw = await webhookEvents.findManyForExport(
      evidenceFilters(filters),
      ADMIN_LOG_EXPORT_LIMIT + 1,
    );
    const truncated = raw.length > ADMIN_LOG_EXPORT_LIMIT;
    return {
      rows: buildWebhookEventExportRows(raw.slice(0, ADMIN_LOG_EXPORT_LIMIT)),
      columns: WEBHOOK_EXPORT_COLUMNS,
      truncated,
    };
  }

  if (filters.tab === "payments") {
    const result = await exportFinanceRows(financeFiltersFor(filters));
    return {
      rows: buildFinanceExportRows("payments", result.rows),
      columns: EXPORT_COLUMNS.payments,
      truncated: result.truncated,
    };
  }

  const result = await calls.findManyFiltered({
    filters: callFiltersFor(filters),
    scope: { viewer: "admin" },
    sortBy: "started_at",
    order: "desc",
    literalLimit: ADMIN_LOG_EXPORT_LIMIT,
  });
  return {
    rows: buildCallLogExportRows(
      projectCallLogRows(result.rows as unknown as Array<Record<string, unknown>>),
    ),
    columns: CALL_EXPORT_COLUMNS,
    truncated: result.pagination.total > result.rows.length,
  };
}
