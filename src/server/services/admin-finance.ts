import { z } from "zod";
import { isIP } from "node:net";
import { query } from "@/server/db";
import { AppError } from "@/server/errors";
import { LEDGER_TYPES } from "@/server/services/admin-credits";
import { formatCents } from "@/lib/format";

export const FINANCE_VIEWS = ["ledger", "invoices", "fees", "payments"] as const;
export type FinanceView = (typeof FINANCE_VIEWS)[number];

/** `app.agent_fees.status` — the DB CHECK list (migration 0031). */
export const FINANCE_STATUSES = ["pending", "charged", "waived", "failed"] as const;
export type FinanceFeeStatus = (typeof FINANCE_STATUSES)[number];

/**
 * `app.payments.status` — the DB CHECK list (migration 0003). A status that
 * the database cannot hold is a typo, and an admin who types one deserves an
 * answer that names the real values rather than an empty table that looks
 * like "no money matched".
 */
export const FINANCE_PAYMENT_STATUSES = ["pending", "completed", "failed", "refunded"] as const;

/**
 * `app.invoices.status` is free text (migration 0001), so the allow-list is
 * the set the admin UI offers plus every value a writer produces: `paid`
 * (a settled call), `pending` (a weekly fee invoice) and `failed` (a call
 * invoice that could not be settled).
 */
export const FINANCE_INVOICE_STATUSES = [
  "pending",
  "paid",
  "open",
  "overdue",
  "failed",
  "disputed",
  "void",
  "cancelled",
] as const;

export const FINANCE_DIRECTIONS = ["in", "out"] as const;
export const FINANCE_FEE_KINDS = ["dialer", "software"] as const;
export const FINANCE_PAYMENT_MODES = ["live", "test", "all"] as const;

/**
 * Finance exports are bounded so an admin cannot turn one request into an
 * unbounded memory allocation. This matches the established calls-export cap.
 */
export const FINANCE_EXPORT_LIMIT = 5000;

/**
 * The ledger's running balance is defined over `(created_at, id)`. Its list
 * order must match that definition or the displayed balance sequence lies.
 */
export const FINANCE_ORDER_BY: Record<FinanceView, string> = {
  ledger: "we.created_at DESC, we.id DESC",
  invoices: "i.created_at DESC, i.id DESC",
  fees: "f.created_at DESC, f.id DESC",
  payments: "p.created_at DESC, p.id DESC",
};

export interface FinanceFilters {
  view: FinanceView;
  page: number;
  limit: number;
  agency_id?: string;
  agent_id?: string;
  q?: string;
  from?: Date;
  to?: Date;
  type?: (typeof LEDGER_TYPES)[number];
  direction?: (typeof FINANCE_DIRECTIONS)[number];
  status?: string;
  kind?: (typeof FINANCE_FEE_KINDS)[number];
  mode?: (typeof FINANCE_PAYMENT_MODES)[number];
  call_id?: string;
  /** Exact checkout-customer IP filter for the Payments view. */
  ip?: string;
}

/**
 * Payments mode is a PROPERTY of the Stripe Checkout session id, not a
 * trusted boolean. Old rows written before `livemode` was stamped reliably
 * carried the default `true` for test sessions; deriving mode from the
 * prefix here keeps the Payments table, filters, exports and live totals
 * honest even if a legacy/stale row slips through. Migration 0102 corrects
 * the four known historical rows as well.
 */
export const PAYMENT_MODE_SQL =
  "CASE WHEN p.stripe_session_id LIKE 'cs_test_%' THEN false WHEN p.stripe_session_id LIKE 'cs_live_%' THEN true ELSE p.livemode END";

export interface FinanceWhere {
  sql: string;
  params: unknown[];
}

export interface FinanceRow extends Record<string, unknown> {}

export interface FinanceExportColumn {
  key: string;
  label: string;
}

export const EXPORT_COLUMNS: Record<FinanceView, FinanceExportColumn[]> = {
  ledger: [
    { key: "date", label: "Date" },
    { key: "agent", label: "Agent" },
    { key: "agency", label: "Agency" },
    { key: "type", label: "Type" },
    { key: "direction", label: "Direction" },
    { key: "amount", label: "Amount" },
    { key: "amount_cents", label: "Amount (cents)" },
    { key: "currency", label: "Currency" },
    { key: "balance_after", label: "Balance After" },
    { key: "balance_after_cents", label: "Balance After (cents)" },
    { key: "call_id", label: "Call ID" },
    { key: "reference", label: "Reference" },
    { key: "idempotency_key", label: "Idempotency Key" },
    { key: "entry_id", label: "Entry ID" },
  ],
  invoices: [
    { key: "date", label: "Date" },
    { key: "invoice_id", label: "Invoice ID" },
    { key: "call_id", label: "Call ID" },
    { key: "agency", label: "Agency" },
    { key: "agent", label: "Agent" },
    { key: "amount", label: "Amount" },
    { key: "amount_cents", label: "Amount (cents)" },
    { key: "currency", label: "Currency" },
    { key: "status", label: "Status" },
  ],
  fees: [
    { key: "created", label: "Created" },
    { key: "due", label: "Due" },
    { key: "agent", label: "Agent" },
    { key: "agency", label: "Agency" },
    { key: "type", label: "Type" },
    { key: "amount", label: "Amount" },
    { key: "amount_cents", label: "Amount (cents)" },
    { key: "status", label: "Status" },
    { key: "invoice_id", label: "Invoice ID" },
    { key: "charged_at", label: "Charged At" },
    { key: "fee_id", label: "Fee ID" },
  ],
  payments: [
    { key: "date", label: "Date" },
    { key: "agency", label: "Agency" },
    { key: "agent", label: "Agent" },
    { key: "amount", label: "Amount" },
    { key: "amount_cents", label: "Amount (cents)" },
    { key: "fee", label: "Fee" },
    { key: "fee_cents", label: "Fee (cents)" },
    { key: "currency", label: "Currency" },
    { key: "status", label: "Status" },
    { key: "mode", label: "Mode" },
    { key: "stripe_session", label: "Stripe Session" },
    { key: "payment_intent", label: "Payment Intent" },
    { key: "payment_id", label: "Payment ID" },
    { key: "checkout_ip", label: "Checkout IP" },
    { key: "checkout_ip_source", label: "Checkout IP Source" },
    { key: "checkout_ip_trusted", label: "Checkout IP Trusted" },
  ],
};

/** A bad finance query is a client error, never a failed money operation. */
export class FinanceQueryError extends AppError {
  constructor(message: string) {
    super(message, 400);
    this.name = "FinanceQueryError";
  }
}

const universalFinanceSchema = z.object({
  page: z.coerce.number().int().min(1, "page must be at least 1").default(1),
  limit: z.coerce.number().int().min(1, "limit must be at least 1").max(200, "limit must be at most 200").default(25),
  agency_id: z.string().uuid("agency_id must be a uuid").optional(),
  agent_id: z.string().uuid("agent_id must be a uuid").optional(),
  q: z.string().trim().max(200, "q must be at most 200 characters").optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  type: z.string().optional(),
  direction: z.string().optional(),
  status: z.string().optional(),
  kind: z.string().optional(),
  mode: z.string().optional(),
  call_id: z.string().optional(),
  ip: z.string().trim().max(64, "ip must be at most 64 characters").optional(),
});

const isoDatePattern = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

function invalid(message: string): never {
  throw new FinanceQueryError(message);
}

function parseDateBoundary(raw: string, field: "from" | "to"): Date {
  if (!isoDatePattern.test(raw)) invalid(`${field} must be an ISO date or datetime`);
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  const parsed = dateOnly ? new Date(`${raw}T${field === "to" ? "23:59:59.999" : "00:00:00.000"}Z`) : new Date(raw);
  if (Number.isNaN(parsed.getTime())) invalid(`${field} must be an ISO date or datetime`);
  if (dateOnly && parsed.toISOString().slice(0, 10) !== raw) invalid(`${field} must be an ISO date or datetime`);
  return parsed;
}

function parseEnumValue<T extends readonly [string, ...string[]]>(
  raw: string,
  field: string,
  allowed: T,
): T[number] {
  const parsed = z.enum(allowed).safeParse(raw);
  if (!parsed.success) {
    invalid(`Invalid ${field} "${raw}". Allowed values: ${allowed.join(", ")}`);
  }
  return parsed.data;
}

function parseStatus(raw: string): string {
  const parsed = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).safeParse(raw);
  if (!parsed.success) invalid(`Invalid status "${raw}". Use a short status token`);
  return parsed.data;
}

/**
 * Parse the one filter contract shared by the list and export routes.
 *
 * A filter that does not apply to the selected view is ignored. A filter that
 * DOES apply is validated strictly: silently dropping an invalid filter would
 * make an admin believe the rows were narrowed when they were not.
 */
export function parseFinanceFilters(searchParams: URLSearchParams): { filters: FinanceFilters } {
  const viewRaw = searchParams.get("view");
  const validViews = FINANCE_VIEWS.join(", ");
  if (!viewRaw) invalid(`view is required. Valid views: ${validViews}`);
  if (!(FINANCE_VIEWS as readonly string[]).includes(viewRaw)) {
    invalid(`Invalid view "${viewRaw}". Valid views: ${validViews}`);
  }
  const view = viewRaw as FinanceView;

  const raw = Object.fromEntries(searchParams.entries());
  const parsed = universalFinanceSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue.path[0]?.toString() ?? "query";
    invalid(`Invalid ${field}: ${issue.message}`);
  }

  const filters: FinanceFilters = {
    view,
    page: parsed.data.page,
    limit: parsed.data.limit,
  };

  if (parsed.data.agency_id) filters.agency_id = parsed.data.agency_id;
  if (parsed.data.agent_id) filters.agent_id = parsed.data.agent_id;
  if (parsed.data.q) filters.q = parsed.data.q;
  if (parsed.data.call_id) {
    if (view !== "ledger" && view !== "invoices") {
      // Only the ledger and the invoice carry a call. `app.payments` has no
      // `call_id` column at all (migration 0003 + 0056/0059/0063), so a
      // `call_id` filter here could never narrow anything — and it used to
      // bind a column that does not exist, which is a 500 waiting to happen.
      // Silently ignoring it would also tell the admin their filter applied
      // when it did not.
      invalid(`call_id is not supported for the ${view} view`);
    }
    const callId = z.string().uuid("call_id must be a uuid").safeParse(parsed.data.call_id);
    if (!callId.success) invalid("Invalid call_id: call_id must be a uuid");
    filters.call_id = callId.data;
  }

  if (parsed.data.from) filters.from = parseDateBoundary(parsed.data.from, "from");
  if (parsed.data.to) filters.to = parseDateBoundary(parsed.data.to, "to");
  if (filters.from && filters.to && filters.from > filters.to) {
    invalid("from must not be after to");
  }

  if (view === "ledger") {
    if (parsed.data.type) filters.type = parseEnumValue(parsed.data.type, "type", LEDGER_TYPES);
    if (parsed.data.direction) filters.direction = parseEnumValue(parsed.data.direction, "direction", FINANCE_DIRECTIONS);
  }

  if (view === "invoices" || view === "fees" || view === "payments") {
    if (parsed.data.status) filters.status = parseStatus(parsed.data.status);
  }

  if (view === "fees") {
    if (parsed.data.kind) filters.kind = parseEnumValue(parsed.data.kind, "kind", FINANCE_FEE_KINDS);
    if (parsed.data.status && !FINANCE_STATUSES.includes(parsed.data.status as FinanceFeeStatus)) {
      invalid(`Invalid status "${parsed.data.status}". Allowed values: ${FINANCE_STATUSES.join(", ")}`);
    }
  }

  if (view === "invoices" && parsed.data.status) {
    const allowed = FINANCE_INVOICE_STATUSES as readonly string[];
    if (!allowed.includes(parsed.data.status)) {
      invalid(`Invalid status "${parsed.data.status}". Allowed values: ${allowed.join(", ")}`);
    }
  }

  if (view === "payments" && parsed.data.status) {
    const allowed = FINANCE_PAYMENT_STATUSES as readonly string[];
    if (!allowed.includes(parsed.data.status)) {
      invalid(`Invalid status "${parsed.data.status}". Allowed values: ${allowed.join(", ")}`);
    }
  }

  if (view === "payments") {
    filters.mode = parsed.data.mode
      ? parseEnumValue(parsed.data.mode, "mode", FINANCE_PAYMENT_MODES)
      : "live";
    if (parsed.data.ip) {
      if (isIP(parsed.data.ip) === 0) invalid(`Invalid ip "${parsed.data.ip}". Use a valid IPv4 or IPv6 address`);
      filters.ip = parsed.data.ip;
    }
  } else if (parsed.data.ip) {
    invalid(`ip is not supported for the ${view} view`);
  }

  return { filters };
}

function bind(
  conditions: string[],
  params: unknown[],
  template: (placeholder: string) => string,
  value: unknown,
): void {
  params.push(value);
  conditions.push(template(`$${params.length}`));
}

export function buildLedgerWhere(filters: FinanceFilters): FinanceWhere {
  const conditions: string[] = [];
  const params: unknown[] = [];

  // The pot key is the agent alone. agency_id on an agent row is bookkeeping,
  // so adding it here would split one agent's pot across two agencies.
  if (filters.agent_id) {
    bind(conditions, params, (p) => `we.agent_id = ${p}`, filters.agent_id);
  } else if (filters.agency_id) {
    bind(
      conditions,
      params,
      (p) => `we.agency_id = ${p} AND we.agent_id IS NULL`,
      filters.agency_id,
    );
  }

  if (filters.type) bind(conditions, params, (p) => `we.type = ${p}`, filters.type);
  if (filters.direction === "in") conditions.push("we.amount_cents > 0");
  if (filters.direction === "out") conditions.push("we.amount_cents < 0");
  if (filters.from) bind(conditions, params, (p) => `we.created_at >= ${p}`, filters.from);
  if (filters.to) bind(conditions, params, (p) => `we.created_at <= ${p}`, filters.to);
  if (filters.call_id) bind(conditions, params, (p) => `we.call_id = ${p}`, filters.call_id);
  if (filters.q) {
    const pattern = `%${filters.q}%`;
    bind(
      conditions,
      params,
      (p) => `(we.type ILIKE ${p} OR we.provider_reference ILIKE ${p} OR we.idempotency_key ILIKE ${p} OR we.call_id::text ILIKE ${p} OR a.display_code ILIKE ${p} OR COALESCE(u.name, u2.name, '') ILIKE ${p} OR COALESCE(u.email, u2.email, '') ILIKE ${p})`,
      pattern,
    );
  }

  return { sql: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

export function buildInvoicesWhere(filters: FinanceFilters): FinanceWhere {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.agency_id) bind(conditions, params, (p) => `i.agency_id = ${p}`, filters.agency_id);
  if (filters.agent_id) bind(conditions, params, (p) => `c.agent_id = ${p}`, filters.agent_id);
  if (filters.status) bind(conditions, params, (p) => `i.status = ${p}`, filters.status);
  if (filters.from) bind(conditions, params, (p) => `i.created_at >= ${p}`, filters.from);
  if (filters.to) bind(conditions, params, (p) => `i.created_at <= ${p}`, filters.to);
  if (filters.call_id) bind(conditions, params, (p) => `i.call_id = ${p}`, filters.call_id);
  if (filters.q) {
    const pattern = `%${filters.q}%`;
    bind(
      conditions,
      params,
      (p) => `(i.id::text ILIKE ${p} OR i.call_id::text ILIKE ${p} OR ag.name ILIKE ${p} OR COALESCE(u.name, u2.name, '') ILIKE ${p})`,
      pattern,
    );
  }

  return { sql: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

export function buildFeesWhere(filters: FinanceFilters): FinanceWhere {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.agency_id) bind(conditions, params, (p) => `f.agency_id = ${p}`, filters.agency_id);
  if (filters.agent_id) bind(conditions, params, (p) => `f.agent_id = ${p}`, filters.agent_id);
  if (filters.kind) bind(conditions, params, (p) => `f.kind = ${p}`, filters.kind);
  if (filters.status) bind(conditions, params, (p) => `f.status = ${p}`, filters.status);
  if (filters.from) bind(conditions, params, (p) => `f.created_at >= ${p}`, filters.from);
  if (filters.to) bind(conditions, params, (p) => `f.created_at <= ${p}`, filters.to);
  if (filters.q) {
    const pattern = `%${filters.q}%`;
    bind(
      conditions,
      params,
      (p) => `(f.id::text ILIKE ${p} OR a.display_code ILIKE ${p} OR COALESCE(u.name, u2.name, '') ILIKE ${p} OR ag.name ILIKE ${p})`,
      pattern,
    );
  }

  return { sql: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

export function buildPaymentsWhere(filters: FinanceFilters): FinanceWhere {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.agency_id) bind(conditions, params, (p) => `p.agency_id = ${p}`, filters.agency_id);
  if (filters.agent_id) bind(conditions, params, (p) => `p.agent_id = ${p}`, filters.agent_id);
  if (filters.status) bind(conditions, params, (p) => `p.status = ${p}`, filters.status);
  if (filters.from) bind(conditions, params, (p) => `p.created_at >= ${p}`, filters.from);
  if (filters.to) bind(conditions, params, (p) => `p.created_at <= ${p}`, filters.to);
  if (filters.ip) bind(conditions, params, (p) => `p.ip_address = ${p}::inet`, filters.ip);
  // No `p.call_id`: `app.payments` has no call column. The filter is rejected
  // at parse time for this view, so it can never reach the SQL.

  const mode = filters.mode ?? "live";
  if (mode === "live") conditions.push(`(${PAYMENT_MODE_SQL}) = true`);
  if (mode === "test") conditions.push(`(${PAYMENT_MODE_SQL}) = false`);

  if (filters.q) {
    const pattern = `%${filters.q}%`;
    bind(
      conditions,
      params,
      (p) => `(p.stripe_session_id ILIKE ${p} OR p.stripe_payment_intent_id ILIKE ${p} OR a.display_code ILIKE ${p} OR COALESCE(u.name, u2.name, '') ILIKE ${p} OR ag.name ILIKE ${p})`,
      pattern,
    );
  }

  return { sql: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

export function buildFinanceWhere(view: FinanceView, filters: FinanceFilters): FinanceWhere {
  if (view === "ledger") return buildLedgerWhere(filters);
  if (view === "invoices") return buildInvoicesWhere(filters);
  if (view === "fees") return buildFeesWhere(filters);
  return buildPaymentsWhere(filters);
}

const LEDGER_SELECT = `
  SELECT we.id::text, we.type, we.amount_cents::text AS amount_cents, we.currency, we.call_id::text, we.agent_id::text,
         we.agency_id::text, we.provider_reference, we.idempotency_key, we.created_at, we.running_balance::text AS running_balance,
         a.display_code AS agent_code,
         COALESCE(u.name, u2.name, '') AS agent_name,
         COALESCE(u.email, u2.email, '') AS agent_email,
         ag.name AS agency_name, ag.slug AS agency_slug, ag.display_code AS agency_code`;

const LEDGER_FROM = `
  FROM app.wallet_entries we
  LEFT JOIN app.agents a ON a.id = we.agent_id
  LEFT JOIN app.memberships m ON m.id = a.membership_id
  LEFT JOIN "user" u ON u.id = m.user_id
  LEFT JOIN "user" u2 ON u2.id = a.user_id
  LEFT JOIN app.agencies ag ON ag.id = we.agency_id`;

const INVOICES_SELECT = `
  SELECT i.id::text, i.call_id::text, i.agency_id::text, i.total_cents::text AS total_cents, i.currency, i.status, i.created_at,
         ag.name AS agency_name, ag.slug AS agency_slug, ag.display_code AS agency_code,
         a.display_code AS agent_code, COALESCE(u.name, u2.name, '') AS agent_name`;

const INVOICES_FROM = `
  FROM app.invoices i
  LEFT JOIN app.agencies ag ON ag.id = i.agency_id
  LEFT JOIN app.calls c ON c.id = i.call_id
  LEFT JOIN app.agents a ON a.id = c.agent_id
  LEFT JOIN app.memberships m ON m.id = a.membership_id
  LEFT JOIN "user" u ON u.id = m.user_id
  LEFT JOIN "user" u2 ON u2.id = a.user_id`;

const FEES_SELECT = `
  SELECT f.id::text, f.agent_id::text, f.agency_id::text, f.kind, f.amount_cents, f.status,
         f.due_date::text AS due_date,
         f.invoice_id::text, f.charged_at, f.created_at,
         a.display_code AS agent_code,
         COALESCE(u.name, u2.name, '') AS agent_name,
         COALESCE(u.email, u2.email, '') AS agent_email,
         ag.name AS agency_name, ag.slug AS agency_slug, ag.display_code AS agency_code`;

const FEES_FROM = `
  FROM app.agent_fees f
  LEFT JOIN app.agents a ON a.id = f.agent_id
  LEFT JOIN app.memberships m ON m.id = a.membership_id
  LEFT JOIN "user" u ON u.id = m.user_id
  LEFT JOIN "user" u2 ON u2.id = a.user_id
  LEFT JOIN app.agencies ag ON ag.id = f.agency_id`;

const PAYMENTS_SELECT = `
  SELECT p.id::text, p.agency_id::text, p.agent_id::text, p.plan_id::text, p.stripe_session_id,
         p.stripe_payment_intent_id, p.amount_cents::text AS amount_cents, p.fee_cents::text AS fee_cents,
         p.currency, (${PAYMENT_MODE_SQL}) AS livemode, p.status,
         p.ip_address::text AS ip_address, p.ip_source, p.ip_trusted,
         p.created_at, p.completed_at,
         a.display_code AS agent_code,
         COALESCE(u.name, u2.name, '') AS agent_name,
         ag.name AS agency_name, ag.slug AS agency_slug, ag.display_code AS agency_code`;

const PAYMENTS_FROM = `
  FROM app.payments p
  LEFT JOIN app.agents a ON a.id = p.agent_id
  LEFT JOIN app.memberships m ON m.id = a.membership_id
  LEFT JOIN "user" u ON u.id = m.user_id
  LEFT JOIN "user" u2 ON u2.id = a.user_id
  LEFT JOIN app.agencies ag ON ag.id = p.agency_id`;

function queryParts(view: FinanceView): { select: string; from: string } {
  if (view === "ledger") return { select: LEDGER_SELECT, from: LEDGER_FROM };
  if (view === "invoices") return { select: INVOICES_SELECT, from: INVOICES_FROM };
  if (view === "fees") return { select: FEES_SELECT, from: FEES_FROM };
  return { select: PAYMENTS_SELECT, from: PAYMENTS_FROM };
}

/**
 * Postgres returns `bigint` (int8) as a string so a value beyond 2^53 is
 * never silently rounded. Cents never approach that range, but a JSON money
 * field that changes type between views is a trap: `amount_cents` is an
 * `int4` for fees (a number) and an `int8` for the ledger, the invoices and
 * the payments (a string), so `sum + row.amount_cents` would concatenate
 * "25000" and "3000" into "250003000" and the admin would read a wrong
 * money figure. Every money column is normalised to a number here so the API
 * contract is ONE type no matter which view it came from.
 */
const MONEY_COLUMNS = ["amount_cents", "fee_cents", "total_cents", "running_balance"] as const;

export function normaliseMoneyColumns(row: FinanceRow): FinanceRow {
  const normalised: FinanceRow = { ...row };
  for (const key of MONEY_COLUMNS) {
    if (!(key in normalised)) continue;
    const value = normalised[key];
    if (value === null || value === undefined) {
      normalised[key] = null;
      continue;
    }
    const cents = typeof value === "number" ? value : Number(String(value).trim());
    normalised[key] = Number.isFinite(cents) ? Math.trunc(cents) : null;
  }
  return normalised;
}

/**
 * The exact SQL the canonical finance read sends for a view.
 *
 * Exported so the live gate can run the SHIPPING string for the ledger on the
 * same connection its fixture rows were written on (an uncommitted fixture is
 * invisible to the pooled reader) and prove the agent scope, the canonical
 * total order (`created_at DESC, id DESC`) and the offset pagination on the
 * real database. `listFinance` USES this builder; there is no second copy.
 */
export function buildFinanceReadQuery(
  view: FinanceView,
  filters: FinanceFilters,
  pagination: { page: number; limit: number },
): { sql: string; params: unknown[] } {
  const where = buildFinanceWhere(view, filters);
  const parts = queryParts(view);
  const offset = (pagination.page - 1) * pagination.limit;
  return {
    sql: `${parts.select} ${parts.from} ${where.sql} ORDER BY ${FINANCE_ORDER_BY[view]} LIMIT $${where.params.length + 1} OFFSET $${where.params.length + 2}`,
    params: [...where.params, pagination.limit, offset],
  };
}

export async function listFinance(filters: FinanceFilters): Promise<{
  rows: FinanceRow[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const where = buildFinanceWhere(filters.view, filters);
  const parts = queryParts(filters.view);
  const read = buildFinanceReadQuery(filters.view, filters, {
    page: filters.page,
    limit: filters.limit,
  });

  const [countRows, rows] = await Promise.all([
    query<{ count: number | string }>(
      `SELECT COUNT(*)::int AS count ${parts.from} ${where.sql}`,
      [...where.params],
    ),
    query<FinanceRow>(read.sql, read.params),
  ]);

  const total = Number(countRows[0]?.count ?? 0);
  return {
    rows: rows.map(normaliseMoneyColumns),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: Math.ceil(total / filters.limit),
    },
  };
}

/**
 * The export is capped so one request cannot become an unbounded memory
 * allocation, but a cap that is silent is worse than no cap: an admin who
 * downloads a truncated ledger believes they hold the whole ledger. The
 * query therefore asks for one row more than the cap, and the route tells
 * the admin the file was cut.
 */
export async function exportFinanceRows(filters: FinanceFilters): Promise<{
  rows: FinanceRow[];
  truncated: boolean;
}> {
  const where = buildFinanceWhere(filters.view, filters);
  const parts = queryParts(filters.view);
  const rows = await query<FinanceRow>(
    `${parts.select} ${parts.from} ${where.sql} ORDER BY ${FINANCE_ORDER_BY[filters.view]} LIMIT $${where.params.length + 1}`,
    [...where.params, FINANCE_EXPORT_LIMIT + 1],
  );
  const truncated = rows.length > FINANCE_EXPORT_LIMIT;
  return {
    rows: rows.slice(0, FINANCE_EXPORT_LIMIT).map(normaliseMoneyColumns),
    truncated,
  };
}

/**
 * Postgres hands a `timestamptz` back as a JS `Date`. `String(date)` prints
 * "Tue Dec 15 2026 15:30:00 GMT+0530 (India Standard Time)" — a
 * server-timezone-dependent string that changes with the machine's timezone
 * and is not what a spreadsheet expects. An export must be ISO so a file
 * downloaded in one timezone still sorts and reads correctly in another.
 */
function rowTimestamp(row: FinanceRow, key: string): string {
  const value = row[key];
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  }
  return String(value);
}

function rowText(row: FinanceRow, key: string): string {
  const value = row[key];
  return value === null || value === undefined ? "" : String(value);
}

function rowCents(row: FinanceRow, key: string): number {
  const value = Number(row[key]);
  return Number.isFinite(value) ? value : 0;
}

function rowAgent(row: FinanceRow): string {
  return rowText(row, "agent_name") || rowText(row, "agent_code");
}

function rowAgency(row: FinanceRow): string {
  return rowText(row, "agency_name") || rowText(row, "agency_code");
}

export function buildFinanceExportRows(
  view: FinanceView,
  rows: FinanceRow[],
): Array<Record<string, unknown>> {
  if (view === "ledger") {
    return rows.map((row) => {
      const amountCents = rowCents(row, "amount_cents");
      const balanceAfterCents = rowCents(row, "running_balance");
      return {
        date: rowTimestamp(row, "created_at"),
        agent: rowAgent(row),
        agency: rowAgency(row),
        type: rowText(row, "type"),
        direction: amountCents > 0 ? "IN" : "OUT",
        amount: formatCents(amountCents),
        amount_cents: amountCents,
        currency: rowText(row, "currency"),
        balance_after: formatCents(balanceAfterCents),
        balance_after_cents: balanceAfterCents,
        call_id: rowText(row, "call_id"),
        reference: rowText(row, "provider_reference"),
        idempotency_key: rowText(row, "idempotency_key"),
        entry_id: rowText(row, "id"),
      };
    });
  }

  if (view === "invoices") {
    return rows.map((row) => {
      const amountCents = rowCents(row, "total_cents");
      return {
        date: rowTimestamp(row, "created_at"),
        invoice_id: rowText(row, "id"),
        call_id: rowText(row, "call_id"),
        agency: rowAgency(row),
        agent: rowAgent(row),
        amount: formatCents(amountCents),
        amount_cents: amountCents,
        currency: rowText(row, "currency"),
        status: rowText(row, "status"),
      };
    });
  }

  if (view === "fees") {
    return rows.map((row) => {
      const amountCents = rowCents(row, "amount_cents");
      return {
        created: rowTimestamp(row, "created_at"),
        due: rowText(row, "due_date"),
        agent: rowAgent(row),
        agency: rowAgency(row),
        type: rowText(row, "kind"),
        amount: formatCents(amountCents),
        amount_cents: amountCents,
        status: rowText(row, "status"),
        invoice_id: rowText(row, "invoice_id"),
        charged_at: rowTimestamp(row, "charged_at"),
        fee_id: rowText(row, "id"),
      };
    });
  }

  return rows.map((row) => {
    const amountCents = rowCents(row, "amount_cents");
    const feeCents = rowCents(row, "fee_cents");
    return {
      date: rowTimestamp(row, "created_at"),
      agency: rowAgency(row),
      agent: rowAgent(row),
      amount: formatCents(amountCents),
      amount_cents: amountCents,
      fee: formatCents(feeCents),
      fee_cents: feeCents,
      currency: rowText(row, "currency"),
      status: rowText(row, "status"),
      mode: row.livemode === true ? "LIVE" : "TEST",
      stripe_session: rowText(row, "stripe_session_id"),
      payment_intent: rowText(row, "stripe_payment_intent_id"),
      payment_id: rowText(row, "id"),
      checkout_ip: rowText(row, "ip_address"),
      checkout_ip_source: rowText(row, "ip_source"),
      checkout_ip_trusted: row.ip_trusted === true ? "true" : "false",
    };
  });
}
