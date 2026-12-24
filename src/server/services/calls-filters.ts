import { createHash, createHmac } from "node:crypto";
import { normalizeE164 } from "@/domain/phone";
import { QUALIFIED_OUTCOMES } from "@/server/constants";
import { ValidationError } from "@/server/errors";
import { BUFFER_CROSSED_SQL } from "@/server/services/buffer-boundary";

/**
 * Canonical Calls Hub filter contract.
 *
 * Both GET /api/v1/calls and GET /api/v1/calls/export parse this exact shape
 * and hand it to the same repository query builder. User values are always
 * bind parameters; only repository-owned column aliases and sort names are
 * interpolated into SQL.
 */
export interface CallFilters {
  from?: string;
  to?: string;
  caller?: string;
  campaign?: string;
  agent?: string;
  account?: string;
  publisher?: string;
  converted?: boolean;
  buffer?: "crossed" | "not_crossed";
  state?: string[];
  /** Legacy exact agent id (agent_id). */
  agentId?: string;
  /** Legacy provider agent-leg id (provider_agent_call_id). */
  providerAgentCallId?: string;
  /** Existing free-text search (q; search remains a compatibility alias). */
  search?: string;
}

export type CallViewer = "admin" | "head" | "agent";

export interface CallAccessScope {
  viewer: CallViewer;
  /** Agency scope for heads, and the legacy export scope for admins/agents. */
  agencyId?: string;
  /** Forced own-agent id for plain agents. Query-string agent ids are ignored. */
  agentId?: string;
}

export interface CallFilterSql {
  clauses: string[];
  values: unknown[];
}

/**
 * Only real app.calls columns are sortable; unknown values fall back safely.
 * The values are BARE column names — the caller decides which relation alias
 * prefixes them, because the same sort is used inside the `limited` CTE
 * (where `c` is not in scope) and in the outer query (where only `limited` is).
 */
const CALL_SORT_COLUMNS: Record<string, string> = {
  id: "id",
  display_code: "display_code",
  state: "state",
  provider: "provider",
  provider_call_id: "provider_call_id",
  agency_id: "agency_id",
  campaign_id: "campaign_id",
  agent_id: "agent_id",
  started_at: "started_at",
  connected_at: "connected_at",
  ended_at: "ended_at",
};

export function safeCallSortBy(sortBy?: string): string {
  return CALL_SORT_COLUMNS[sortBy ?? ""] ?? CALL_SORT_COLUMNS.started_at;
}

/**
 * @param alias relation to prefix the column with, e.g. "limited" in the outer
 *   query. Omit it when the sort column is already in scope unqualified.
 *
 * The `id` tiebreaker is MANDATORY. Without it, rows that share the sort
 * column (in particular the many rows whose `started_at` is NULL) have no
 * stable order, so offset pagination can repeat or drop a row and an export
 * cut-off can move between two identical exports. `id` is the primary key and
 * is never NULL, so the total order is deterministic in both directions.
 */
export function safeCallOrderBy(sortBy?: string, order?: "asc" | "desc", alias?: string): string {
  const direction = order === "asc" ? "ASC" : "DESC";
  const column = safeCallSortBy(sortBy);
  const prefix = alias ? `${alias}.` : "";
  return `${prefix}${column} ${direction} NULLS LAST, ${prefix}id ${direction}`;
}

function trimmed(params: URLSearchParams, key: string): string | undefined {
  const value = params.get(key)?.trim();
  return value ? value : undefined;
}

function dateBoundary(params: URLSearchParams, key: string, endOfDay = false): string | undefined {
  const value = trimmed(params, key);
  if (!value) return undefined;

  // The dashboard sends calendar dates (YYYY-MM-DD). Treat `from` as the
  // start of that UTC day and `to` as the end of it so a one-day range does
  // not silently exclude every call after midnight. Full ISO timestamps keep
  // their caller-supplied instant and offset.
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    const [, yearRaw, monthRaw, dayRaw] = dateOnly;
    const year = Number(yearRaw);
    const month = Number(monthRaw);
    const day = Number(dayRaw);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      throw new ValidationError("Validation failed", [`${key}: Invalid date/time`]);
    }
    return endOfDay
      ? `${value}T23:59:59.999Z`
      : `${value}T00:00:00.000Z`;
  }

  if (!Number.isFinite(Date.parse(value))) {
    throw new ValidationError("Validation failed", [`${key}: Invalid date/time`]);
  }
  return value;
}

/**
 * Parse the canonical Calls Hub query contract.
 *
 * `q` is the canonical search parameter. `search` is retained as a legacy
 * alias because the pre-Phase-C dashboard used that API parameter name.
 */
export function parseCallFilters(params: URLSearchParams): CallFilters {
  const state = trimmed(params, "state")
    ?.split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  const convertedRaw = trimmed(params, "converted")?.toLowerCase();
  const bufferRaw = trimmed(params, "buffer")?.toLowerCase();

  return {
    from: dateBoundary(params, "from"),
    to: dateBoundary(params, "to", true),
    caller: trimmed(params, "caller"),
    campaign: trimmed(params, "campaign"),
    agent: trimmed(params, "agent"),
    account: trimmed(params, "account"),
    publisher: trimmed(params, "publisher"),
    converted: convertedRaw === "true" ? true : convertedRaw === "false" ? false : undefined,
    buffer: bufferRaw === "crossed" || bufferRaw === "not_crossed" ? bufferRaw : undefined,
    state: state && state.length > 0 ? state : undefined,
    agentId: trimmed(params, "agent_id"),
    providerAgentCallId: trimmed(params, "provider_agent_call_id"),
    search: trimmed(params, "q") ?? trimmed(params, "search"),
  };
}

/**
 * Derive the server HMAC key from ENCRYPTION_KEY exactly as src/server/crypto.ts
 * derives its AES key. The HMAC input is the caller's digits only.
 */
function callerHashKey(): Buffer {
  const secret = process.env.ENCRYPTION_KEY;
  if (!secret) throw new Error("ENCRYPTION_KEY is required for hashing caller numbers");
  return createHash("sha256").update(secret).digest();
}

export function callerDigitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

export function hashCallerNumberDigits(value: string): string {
  const digits = callerDigitsOnly(value);
  if (!digits) throw new Error("Caller number has no digits");
  return createHmac("sha256", callerHashKey()).update(digits, "utf8").digest("hex");
}

export interface CallerSearchFields {
  hash: string;
  last4: string;
}

/** Searchable fields derived from a decrypted caller number. */
export function callerSearchFieldsFromPlain(plain: string): CallerSearchFields {
  const digits = callerDigitsOnly(plain);
  if (!digits) throw new Error("Caller number has no digits");
  return {
    hash: hashCallerNumberDigits(digits),
    last4: digits.slice(-4),
  };
}

export type CallerSearchMode = "exact" | "partial";

export interface CallerSearchQuery {
  mode: CallerSearchMode;
  value: string;
}

/**
 * A complete phone number is matched by HMAC. A shorter partial search is
 * matched by the stored last four digits. Plaintext is never returned to SQL.
 */
export function callerSearchQuery(input: string): CallerSearchQuery | null {
  const trimmedInput = input.trim();
  if (!trimmedInput) return null;

  const normalized = normalizeE164(trimmedInput);
  if (normalized) {
    return { mode: "exact", value: hashCallerNumberDigits(normalized) };
  }

  const digits = callerDigitsOnly(trimmedInput);
  if (digits.length < 4) return null;
  return { mode: "partial", value: digits.slice(-4) };
}

/**
 * Build the shared WHERE clause for the Calls list and export.
 * Every user-controlled value is represented by a bind parameter.
 */
export function buildCallFilterSql(
  filters: CallFilters,
  scope: CallAccessScope,
): CallFilterSql {
  const clauses: string[] = ["c.deleted_at IS NULL"];
  const values: unknown[] = [];
  const bind = (value: unknown): string => {
    values.push(value);
    return `$${values.length}`;
  };

  // Tenant scope first. A plain agent is always forced to their own agent id;
  // the agent_id request parameter is never trusted for that viewer.
  if (scope.viewer === "agent") {
    if (scope.agencyId) clauses.push(`c.agency_id = ${bind(scope.agencyId)}`);
    if (scope.agentId) clauses.push(`c.agent_id = ${bind(scope.agentId)}`);
    else clauses.push("1=0");
  } else if (scope.viewer === "head") {
    if (scope.agencyId) clauses.push(`c.agency_id = ${bind(scope.agencyId)}`);
    else clauses.push("1=0");
  } else if (scope.agencyId) {
    // Platform admins may list all agencies. The legacy export endpoint keeps
    // its narrower membership-agency scope when one is present.
    clauses.push(`c.agency_id = ${bind(scope.agencyId)}`);
  }

  if (filters.from) clauses.push(`c.started_at >= ${bind(filters.from)}`);
  if (filters.to) clauses.push(`c.started_at <= ${bind(filters.to)}`);

  if (filters.caller) {
    const caller = callerSearchQuery(filters.caller);
    if (caller?.mode === "exact") {
      clauses.push(`c.caller_number_hash = ${bind(caller.value)}`);
    } else if (caller?.mode === "partial") {
      clauses.push(`c.caller_number_last4 = ${bind(caller.value)}`);
    } else {
      // A caller value that cannot be searched safely matches no rows.
      clauses.push("1=0");
    }
  }

  if (filters.campaign) {
    const value = bind(filters.campaign);
    clauses.push(`(
      camp.id::text = ${value}
      OR LOWER(camp.name) = LOWER(${value})
      OR LOWER(COALESCE(camp.display_code, '')) = LOWER(${value})
    )`);
  }

  if (filters.agent) {
    const value = bind(filters.agent);
    clauses.push(`(
      a.id::text = ${value}
      OR LOWER(COALESCE(u.name, u2.name, '')) = LOWER(${value})
      OR LOWER(COALESCE(a.display_code, '')) = LOWER(${value})
    )`);
  }

  if (filters.account) {
    const value = bind(filters.account);
    clauses.push(`(
      c.agency_id::text = ${value}
      OR LOWER(agency.name) = LOWER(${value})
      OR LOWER(COALESCE(agency.display_code, '')) = LOWER(${value})
    )`);
  }

  if (filters.publisher) {
    const value = bind(filters.publisher);
    clauses.push(`(
      COALESCE(rc.publisher_id, camp.publisher_id)::text = ${value}
      OR LOWER(COALESCE(pub.name, '')) = LOWER(${value})
      OR LOWER(COALESCE(pub.display_code, '')) = LOWER(${value})
    )`);
  }

  if (filters.converted !== undefined) {
    const qualifiedOutcomes = bind([...QUALIFIED_OUTCOMES]);
    const convertedExpression = `(
      EXISTS (
        SELECT 1 FROM app.dispositions qualified_d
        WHERE qualified_d.call_id = c.id
          AND qualified_d.outcome = ANY(${qualifiedOutcomes}::text[])
      )
      OR EXISTS (
        SELECT 1 FROM app.leads converted_l
        WHERE (converted_l.call_id = c.id OR converted_l.id = c.lead_id)
          AND converted_l.deleted_at IS NULL
      )
    )`;
    clauses.push(filters.converted ? convertedExpression : `NOT ${convertedExpression}`);
  }

  if (filters.buffer) {
    // One boundary definition for the charge, the sweep and the Calls hub
    // (`elapsed >= buffer_seconds`, fractional seconds, database clock).
    clauses.push(
      filters.buffer === "crossed"
        ? BUFFER_CROSSED_SQL
        : `NOT (${BUFFER_CROSSED_SQL})`,
    );
  }

  if (filters.state && filters.state.length > 0) {
    clauses.push(`c.state::text = ANY(${bind(filters.state)}::text[])`);
  }

  // Legacy exact agent id. Ignore it for a plain agent; their forced scope is
  // already the only agent id they may query.
  if (scope.viewer !== "agent" && filters.agentId) {
    clauses.push(`c.agent_id::text = ${bind(filters.agentId)}`);
  }

  if (filters.providerAgentCallId) {
    clauses.push(`c.provider_agent_call_id = ${bind(filters.providerAgentCallId)}`);
  }

  if (filters.search) {
    const value = bind(`%${filters.search}%`);
    clauses.push(`(c.id::text ILIKE ${value} OR c.display_code ILIKE ${value} OR c.from_hash ILIKE ${value})`);
  }

  return { clauses, values };
}
