import { z } from "zod";
import {
  AGENT_360_DEFAULT_TAB,
  AGENT_360_TABS,
  feeConsentReasonCopy,
  type Agent360Tab,
} from "@/domain/agent-360";
import {
  AGENT_360_RISK_LOOKBACK_DAYS,
  AUTH_BURST_WINDOW_MINUTES,
  REPEATED_WEBHOOK_FAILURE_WINDOW_HOURS,
  evaluateAccessRisk,
  unavailableRiskSignals,
  type AccessLoginObservation,
  type AuthFailureObservation,
  type LocatedObservation,
  type RiskSignalResult,
  type WebhookDeliveryObservation,
} from "@/domain/access-risk";
import type { IdentityVerificationRead } from "@/domain/identity-verification";
import { AppError, NotFoundError } from "@/server/errors";
import { currentDatabaseTime, readOnlyRepeatableReadTransaction } from "@/server/db";
import { agencies, type AgencyRow } from "@/server/repositories/agencies";
import { agents, type AgentWithUser } from "@/server/repositories/agents";
import {
  accessLogs,
  findFingerprintGroupsForAgent,
  findLoginFailuresForIps,
  findLoginSuccessesForAgent,
  findPriorLoginIpsForAgent,
} from "@/server/repositories/access-logs";
import {
  findErrorGroupsForAgent,
  type WebhookErrorGroupRow,
} from "@/server/repositories/webhook-events";
import {
  countHistoryForAgent,
  findHistoryForAgent,
  type FeeConsentEventRow,
} from "@/server/repositories/fee-consents";
import {
  countCallerRevealEvidenceForAgent,
  findCallerRevealEvidenceForAgent,
  type CallerRevealEvidenceRow,
} from "@/server/repositories/audit-logs";
import { walletEntries } from "@/server/repositories/wallet-entries";
import {
  ADMIN_LOG_EXPORT_LIMIT,
  exportAdminLogs,
  listAdminLogs,
  parseAdminLogFilters,
  projectCallLogRow,
  type AdminLogExportColumn,
  type AdminLogFilters,
} from "@/server/services/admin-logs";
import {
  EXPORT_COLUMNS,
  buildFinanceExportRows,
  exportFinanceRows,
  listFinance,
  parseFinanceFilters,
  type FinanceFilters,
  type FinanceRow,
} from "@/server/services/admin-finance";
import { deviceFingerprintConfigured } from "@/server/services/access-log";
import { resolveCurrentFeeConsent, type FeeConsentResolution } from "@/server/services/fee-consent";
import { readIdentityVerificationForAgent } from "@/server/services/identity-verification";

/**
 * Phase E4 — the canonical Agent 360 orchestrator.
 *
 * Binding contract: docs/plans/PLAN_E4_AGENT_360_2026-12-18.md §3, §6, §7.
 *
 * THIS FILE CONTAINS ORCHESTRATION ONLY:
 *   1. resolve and authorise the subject (the path id is the only subject;
 *      a caller-supplied agent_id / agency_id is rejected);
 *   2. parse the request through the canonical filter contracts (E3's shared
 *      parser, and the canonical finance parser for the Payments ledger);
 *   3. force the server-resolved agent id on every reader and remove agency
 *      scope;
 *   4. delegate Calls, Payments, Access Logs and Webhooks to the owning
 *      canonical readers (no evidence query lives here);
 *   5. project a tab-specific response; and
 *   6. call the PURE risk rules with ONE database snapshot and ONE `as_of`.
 *
 * There is NO stored risk verdict anywhere: no risk table, signal column,
 * score, cache, snapshot or reviewed flag. Every read re-derives the signals.
 *
 * The G1 identity verdict is consumed through ONE seam:
 * `readIdentityVerificationForAgent(agentId)`. E4 never queries
 * `app.identity_verifications` and never recomputes the verdict.
 */

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export class Agent360QueryError extends AppError {
  constructor(message: string) {
    super(message, 400);
    this.name = "Agent360QueryError";
  }
}

/* ------------------------------------------------------------------------- */
/* Subject resolution — docs/plans/PLAN_E4_AGENT_360_2026-12-18.md §3.3       */
/* ------------------------------------------------------------------------- */

export interface Agent360Subject {
  id: string;
  display_code: string | null;
  name: string;
  email: string;
  agency_id: string | null;
  agency_name: string | null;
  agency_code: string | null;
  approval_status: string;
  availability: string;
  priority: number;
}

type AgentSubjectRow = AgentWithUser & { deleted_at?: string | null };

/**
 * Resolve the Agent 360 subject from the PATH id only.
 *
 *  - the id must be a UUID (400 otherwise);
 *  - the agent is resolved through `agents.findByIdWithUser(id, undefined)` —
 *    a platform admin may inspect any agency, and no caller-supplied agency
 *    id is ever authority;
 *  - a soft-deleted agent is treated as not found (404);
 *  - the agency is derived from the resolved agent row.
 */
export async function resolveAgent360Subject(id: string): Promise<Agent360Subject> {
  const parsed = z.string().uuid().safeParse(id);
  if (!parsed.success) {
    throw new Agent360QueryError("Invalid agent id: id must be a uuid");
  }
  const agent = (await agents.findByIdWithUser(parsed.data, undefined)) as AgentSubjectRow | null;
  if (!agent || agent.deleted_at) {
    throw new NotFoundError("Agent not found");
  }

  let agency: Pick<AgencyRow, "name" | "display_code"> | null = null;
  if (agent.agency_id) {
    try {
      agency = await agencies.findById(agent.agency_id);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
  }

  return {
    id: agent.id,
    display_code: agent.display_code ?? null,
    name: agent.user_name ?? "",
    email: agent.user_email ?? "",
    agency_id: agent.agency_id ?? null,
    agency_name: agency?.name ?? null,
    agency_code: agency?.display_code ?? null,
    approval_status: agent.approval_status,
    availability: agent.availability,
    priority: typeof agent.priority === "number" ? agent.priority : 0,
  };
}

/* ------------------------------------------------------------------------- */
/* Filter parsing — canonical contracts, fixed subject scope                  */
/* ------------------------------------------------------------------------- */

export interface ParsedAgent360Overview {
  tab: "overview";
  page: number;
  limit: number;
}

export interface ParsedAgent360Compliance {
  tab: "compliance";
  page: number;
  limit: number;
}

export type ParsedAgent360Simple = ParsedAgent360Overview | ParsedAgent360Compliance;

export interface ParsedAgent360LogTab {
  tab: "calls" | "access-logs" | "webhooks";
  page: number;
  limit: number;
  adminLogFilters: AdminLogFilters;
}

export interface ParsedAgent360Payments {
  tab: "payments";
  page: number;
  limit: number;
  financeFilters: FinanceFilters;
}

export type ParsedAgent360Query =
  | ParsedAgent360Simple
  | ParsedAgent360LogTab
  | ParsedAgent360Payments;

const QUERY_KEYS_BY_TAB: Record<Agent360Tab, readonly string[]> = {
  overview: [],
  compliance: [],
  calls: ["from", "to", "type", "ip"],
  "access-logs": ["from", "to", "ip", "type"],
  webhooks: ["from", "to", "ip", "type"],
  payments: ["from", "to", "type", "direction", "q", "call_id"],
};

const COMMON_KEYS = ["tab", "page", "limit"];

function parseTab(searchParams: URLSearchParams): Agent360Tab {
  const raw = searchParams.get("tab");
  if (raw === null || raw.trim() === "") return AGENT_360_DEFAULT_TAB;
  if (!(AGENT_360_TABS as readonly string[]).includes(raw)) {
    throw new Agent360QueryError(
      `Invalid tab "${raw}". Valid tabs: ${AGENT_360_TABS.join(", ")}`,
    );
  }
  return raw as Agent360Tab;
}

/**
 * Parse the Agent 360 query through the canonical filter contracts.
 *
 *  - `agent_id` and `agency_id` query values are REJECTED, not ignored: the
 *    path id is the subject and the server resolves the agency;
 *  - page / limit are E3-compatible (page ≥ 1, limit 1–200, default 25);
 *  - Calls, Access Logs and Webhooks delegate validation to E3's shared
 *    `parseAdminLogFilters()` (date semantics, IP validation, tab-specific
 *    type values);
 *  - Payments delegates to the canonical finance ledger parser
 *    (`parseFinanceFilters({ view: "ledger" })`) with the subject forced.
 */
export function parseAgent360Query(
  searchParams: URLSearchParams,
  subjectId: string,
): ParsedAgent360Query {
  if (searchParams.has("agent_id")) {
    throw new Agent360QueryError(
      "agent_id is not accepted on Agent 360 — the path agent is the subject",
    );
  }
  if (searchParams.has("agency_id")) {
    throw new Agent360QueryError(
      "agency_id is not accepted on Agent 360 — the server resolves the agent's agency",
    );
  }

  const tab = parseTab(searchParams);

  if (searchParams.has("mode")) {
    throw new Agent360QueryError(
      "mode is not supported on Agent 360 — the Payments tab is the agent wallet ledger",
    );
  }

  const allowed = new Set<string>([...COMMON_KEYS, ...QUERY_KEYS_BY_TAB[tab]]);
  for (const key of searchParams.keys()) {
    if (!allowed.has(key)) {
      throw new Agent360QueryError(
        `Unknown query parameter "${key}" for the ${tab} tab.`,
      );
    }
  }

  const pageParsed = z.coerce.number().int().min(1).safeParse(searchParams.get("page") ?? "1");
  if (!pageParsed.success) throw new Agent360QueryError("Invalid page: page must be at least 1");
  const limitParsed = z.coerce.number().int().min(1).max(200).safeParse(searchParams.get("limit") ?? "25");
  if (!limitParsed.success) {
    throw new Agent360QueryError("Invalid limit: limit must be between 1 and 200");
  }
  const page = pageParsed.data;
  const limit = limitParsed.data;

  if (tab === "overview") return { tab, page, limit };
  if (tab === "compliance") return { tab, page, limit };

  if (tab === "payments") {
    const params = new URLSearchParams();
    params.set("view", "ledger");
    // The canonical finance parser validates agent_id as a uuid; the server-
    // resolved subject is the only value ever passed.
    params.set("agent_id", subjectId);
    params.set("page", String(page));
    params.set("limit", String(limit));
    for (const key of ["from", "to", "type", "direction", "q", "call_id"]) {
      const value = searchParams.get(key)?.trim();
      if (value) params.set(key, value);
    }
    let financeFilters: FinanceFilters;
    try {
      financeFilters = parseFinanceFilters(params).filters;
    } catch (error) {
      if (error instanceof AppError) throw new Agent360QueryError(error.message);
      throw error;
    }
    // The subject is authoritative; force it again and never carry agency scope.
    financeFilters.agent_id = subjectId;
    delete financeFilters.agency_id;
    return { tab, page, limit, financeFilters };
  }

  const e3Tab = tab === "access-logs" ? "access" : tab;
  const params = new URLSearchParams();
  params.set("tab", e3Tab);
  params.set("page", String(page));
  params.set("limit", String(limit));
  for (const key of ["from", "to", "ip", "type"]) {
    const value = searchParams.get(key)?.trim();
    if (value) params.set(key, value);
  }
  let parsed: AdminLogFilters;
  try {
    parsed = parseAdminLogFilters(params).filters;
  } catch (error) {
    if (error instanceof AppError) throw new Agent360QueryError(error.message);
    throw error;
  }
  const adminLogFilters: AdminLogFilters = {
    tab: e3Tab,
    page,
    limit,
  };
  if (parsed.from) adminLogFilters.from = parsed.from;
  if (parsed.to) adminLogFilters.to = parsed.to;
  if (parsed.ip) adminLogFilters.ip = parsed.ip;
  if (parsed.type) adminLogFilters.type = parsed.type;
  // Fixed subject scope: the path agent, never a query value. No agency scope.
  adminLogFilters.agent_id = subjectId;

  return { tab, page, limit, adminLogFilters };
}

/* ------------------------------------------------------------------------- */
/* Shared helpers                                                             */
/* ------------------------------------------------------------------------- */

function toIsoString(value: string | Date | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  }
  const text = String(value);
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : text;
}

function toInteger(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? Math.trunc(value) : 0;
  const parsed = Number(String(value ?? "").trim());
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
}

/** The identity seam's allowlisted fields only — never a spread of extras. */
export function projectIdentityRead(read: IdentityVerificationRead): IdentityVerificationRead {
  return {
    state: read.state,
    reason: read.reason,
    decided_at: read.decided_at ?? null,
  };
}

/* ------------------------------------------------------------------------- */
/* Projections — tab-specific safe shapes                                     */
/* ------------------------------------------------------------------------- */

function projectAccessRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    created_at: toIsoString(row.created_at as string | Date | null | undefined),
    event: row.event,
    session_id: row.session_id ?? null,
    method: row.method ?? null,
    path: row.path ?? null,
    status: row.status ?? null,
    duration_ms: row.duration_ms ?? null,
    // "show unknown for an unresolved IP and IP Trusted = false"
    ip: row.ip ?? "unknown",
    ip_source: row.ip_source ?? null,
    ip_trusted: row.ip_trusted === true,
    user_agent: row.user_agent ?? null,
    device_fingerprint: row.device_fingerprint ?? null,
    request_id: row.request_id ?? null,
  };
}

function projectWebhookRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    created_at: toIsoString(row.created_at as string | Date | null | undefined),
    source: row.source,
    event_type: row.event_type ?? null,
    provider_event_id: row.provider_event_id ?? null,
    status: row.status,
    delivery_count: toInteger(row.delivery_count ?? 1),
    // The provider delivery address — never the customer checkout IP.
    delivery_ip: row.request_ip ?? null,
    ip_source: row.ip_source ?? null,
    ip_trusted: row.ip_trusted === true,
    response_code: row.response_code ?? null,
    related_type: row.related_type ?? null,
    related_id: row.related_id ?? null,
    payload_hash: row.payload_hash ?? null,
  };
}

function projectLedgerRow(row: FinanceRow): Record<string, unknown> {
  return {
    id: row.id,
    created_at: toIsoString(row.created_at as string | Date | null | undefined),
    type: row.type,
    amount_cents: toInteger(row.amount_cents),
    currency: row.currency ?? "usd",
    running_balance: toInteger(row.running_balance),
    call_id: row.call_id ?? null,
    provider_reference: row.provider_reference ?? null,
    idempotency_key: row.idempotency_key ?? null,
  };
}

function projectConsentEvent(row: FeeConsentEventRow): Record<string, unknown> {
  return {
    id: row.id,
    created_at: toIsoString(row.created_at),
    consented: row.consented === true,
    policy_version: row.policy_version,
    policy_url: row.policy_url,
    ip: row.ip_address ?? "unknown",
    ip_source: row.ip_source ?? null,
    ip_trusted: row.ip_trusted === true,
    user_agent: row.user_agent ?? null,
    device_fingerprint: row.device_fingerprint ?? null,
  };
}

function projectCallerReveal(row: CallerRevealEvidenceRow): Record<string, unknown> {
  return {
    id: row.id,
    created_at: toIsoString(row.created_at),
    call_id: row.call_id,
    call_code: row.call_code ?? null,
    campaign_id: row.campaign_id ?? null,
    campaign_name: row.campaign_name ?? null,
    viewer_role: row.viewer_role ?? null,
    viewer_identity: row.viewer_identity ?? "",
    ip_address: row.ip_address ?? null,
  };
}

/* ------------------------------------------------------------------------- */
/* Risk snapshot — ONE repeatable-read snapshot, read-time derivation only    */
/* ------------------------------------------------------------------------- */

function isKnownIpValue(ip: unknown): ip is string {
  return typeof ip === "string" && ip.trim() !== "" && ip.trim().toLowerCase() !== "unknown";
}

/**
 * Derive the five risk signals at read time.
 *
 * All counts come from ONE `REPEATABLE READ READ ONLY` transaction; `as_of` is
 * the database transaction time. Nothing is written, cached or persisted.
 * If the risk read itself fails, the group fails closed as five `unavailable`
 * signals — the rest of the profile remains usable and nothing is marked safe.
 */
export async function loadRiskSignals(agentId: string): Promise<RiskSignalResult[]> {
  try {
    return await readOnlyRepeatableReadTransaction(async (client) => {
      const now = await currentDatabaseTime(client);
      const asOfIso = now.toISOString();
      const asOfMs = now.getTime();
      const lookbackStart = new Date(
        asOfMs - AGENT_360_RISK_LOOKBACK_DAYS * DAY_MS,
      ).toISOString();
      const webhookWindowStart = new Date(
        asOfMs - REPEATED_WEBHOOK_FAILURE_WINDOW_HOURS * HOUR_MS,
      ).toISOString();

      const priorIpBaseline = await findPriorLoginIpsForAgent(agentId, lookbackStart, client);
      const successRows = await findLoginSuccessesForAgent(
        agentId,
        { from: lookbackStart, to: asOfIso },
        client,
      );
      const loginSuccesses: AccessLoginObservation[] = successRows.map((row) => ({
        id: row.id,
        occurred_at: toIsoString(row.created_at),
        ip: row.ip,
      }));

      const candidateIps = Array.from(
        new Set(
          loginSuccesses
            .map((row) => row.ip)
            .filter(isKnownIpValue)
            // Lower-case so an IPv6 hex-case difference cannot look like a
            // second address (the inet text form is lower-case anyway).
            .map((ip) => ip.trim().toLowerCase()),
        ),
      );
      // A success at the very first instant of the lookback has its 15-minute
      // burst window BEFORE lookbackStart, so the failure read starts one
      // AUTH_BURST_WINDOW_MINUTES earlier than the success lookback.
      const failureWindowStart = new Date(
        asOfMs - AGENT_360_RISK_LOOKBACK_DAYS * DAY_MS - AUTH_BURST_WINDOW_MINUTES * 60_000,
      ).toISOString();
      const failureRows = candidateIps.length
        ? await findLoginFailuresForIps(
            candidateIps,
            { from: failureWindowStart, to: asOfIso },
            client,
          )
        : [];
      const loginFailures: AuthFailureObservation[] = failureRows.map((row) => ({
        id: row.id,
        occurred_at: toIsoString(row.created_at),
        ip: row.ip,
      }));

      const fingerprintGroups = await findFingerprintGroupsForAgent(
        agentId,
        { from: lookbackStart, to: asOfIso },
        client,
      );
      const webhookGroups: WebhookErrorGroupRow[] = await findErrorGroupsForAgent(
        agentId,
        { from: webhookWindowStart, to: asOfIso },
        client,
      );
      const deliveries: WebhookDeliveryObservation[] = [];
      for (const group of webhookGroups) {
        for (const error of group.errors ?? []) {
          deliveries.push({
            id: error.id,
            source: group.source,
            occurred_at: toIsoString(error.occurred_at),
            status: "error",
          });
        }
      }

      // Current E4 has no geolocation field, provider or adapter: the located
      // observations list is deliberately EMPTY, so the impossible-travel rule
      // renders as `unavailable` / `location_evidence_not_configured`.
      const locatedObservations: LocatedObservation[] = [];

      return evaluateAccessRisk({
        as_of: asOfIso,
        target_agent_id: agentId,
        new_ip: { prior_ip_baseline: priorIpBaseline, login_successes: loginSuccesses },
        located_observations: locatedObservations,
        shared_device: {
          fingerprint_secret_configured: deviceFingerprintConfigured(),
          groups: fingerprintGroups.map((group) => ({
            fingerprint: group.fingerprint,
            agent_ids: Array.isArray(group.agent_ids) ? group.agent_ids : [],
            last_seen_at: group.last_seen_at ? toIsoString(group.last_seen_at) : null,
          })),
        },
        authentication_burst: {
          login_successes: loginSuccesses,
          login_failures: loginFailures,
        },
        repeated_webhook_failure: { deliveries },
      });
    });
  } catch {
    return unavailableRiskSignals("risk_read_error");
  }
}

/* ------------------------------------------------------------------------- */
/* Tab responses                                                              */
/* ------------------------------------------------------------------------- */

export interface Agent360Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface Agent360LastAccess {
  id: string;
  created_at: string;
  event: string;
  method: string | null;
  path: string | null;
  ip: string;
  ip_trusted: boolean;
}

export interface Agent360OverviewResponse {
  tab: "overview";
  subject: Agent360Subject;
  identity: IdentityVerificationRead;
  balance_cents: number;
  call_count: number;
  last_access: Agent360LastAccess | null;
  risk: RiskSignalResult[];
}

export interface Agent360ListResponse {
  tab: "calls" | "access-logs" | "webhooks";
  subject: Agent360Subject;
  rows: Array<Record<string, unknown>>;
  pagination: Agent360Pagination;
}

export interface Agent360PaymentsResponse {
  tab: "payments";
  subject: Agent360Subject;
  balance_cents: number;
  rows: Array<Record<string, unknown>>;
  pagination: Agent360Pagination;
}

export interface Agent360ComplianceResponse {
  tab: "compliance";
  subject: Agent360Subject;
  identity: IdentityVerificationRead;
  fee_consent: {
    current: {
      mayCharge: boolean;
      consented: boolean;
      reason: string;
      policy_version: string;
      policy: {
        active: boolean;
        version: string;
        url: string;
        published_version: string | null;
        reason: string | null;
      };
      event: Record<string, unknown> | null;
    };
    history: Array<Record<string, unknown>>;
    /** E3-compatible pagination for the consent-history stream. */
    pagination: Agent360Pagination;
  };
  caller_reveals: Array<Record<string, unknown>>;
  /** E3-compatible pagination for the caller-reveal stream. */
  caller_reveals_pagination: Agent360Pagination;
}

export type Agent360Response =
  | Agent360OverviewResponse
  | Agent360ListResponse
  | Agent360PaymentsResponse
  | Agent360ComplianceResponse;

function projectConsentResolution(consent: FeeConsentResolution): Agent360ComplianceResponse["fee_consent"]["current"] {
  return {
    mayCharge: consent.mayCharge === true,
    consented: consent.consented === true,
    reason: consent.reason,
    policy_version: consent.policyVersion,
    policy: {
      active: consent.policy?.active === true,
      version: consent.policy?.version ?? consent.policyVersion,
      url: consent.policy?.url ?? "",
      published_version: consent.policy?.published_version ?? null,
      reason: consent.policy?.reason ?? null,
    },
    event: consent.event ? projectConsentEvent(consent.event) : null,
  };
}

async function buildOverview(
  subject: Agent360Subject,
  query: ParsedAgent360Simple,
): Promise<Agent360OverviewResponse> {
  const [identity, balanceCents, callCountPage, accessPage, risk] = await Promise.all([
    readIdentityVerificationForAgent(subject.id),
    walletEntries.sumEffectiveByAgent(subject.id),
    // The canonical filtered Calls reader — never a second call query.
    listAdminLogs({ tab: "calls", page: 1, limit: 1, agent_id: subject.id }),
    // The canonical access reader resolves the actor via LATERAL.
    accessLogs.findMany({ agent_id: subject.id }, { page: 1, limit: 1 }),
    loadRiskSignals(subject.id),
  ]);
  void query;

  const lastAccessRow = accessPage.rows[0];
  const lastAccess: Agent360LastAccess | null = lastAccessRow
    ? {
        id: lastAccessRow.id,
        created_at: toIsoString(lastAccessRow.created_at),
        event: lastAccessRow.event,
        method: lastAccessRow.method ?? null,
        path: lastAccessRow.path ?? null,
        ip: lastAccessRow.ip ?? "unknown",
        ip_trusted: lastAccessRow.ip_trusted === true,
      }
    : null;

  return {
    tab: "overview",
    subject,
    identity: projectIdentityRead(identity),
    balance_cents: toInteger(balanceCents),
    call_count: toInteger(callCountPage.pagination.total),
    last_access: lastAccess,
    risk,
  };
}

function compliancePagination(
  page: number,
  limit: number,
  total: number,
): Agent360Pagination {
  return {
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

async function buildCompliance(
  subject: Agent360Subject,
  query: ParsedAgent360Simple,
): Promise<Agent360ComplianceResponse> {
  // Both evidence streams page together: the SAME `page` + `limit` the
  // canonical query parser validated, translated to an offset and applied to
  // the agent-scoped readers, with a count reader each so the response
  // carries an honest total ("newest N of M") instead of silently truncating.
  const offset = (query.page - 1) * query.limit;
  const [identity, consent, history, historyTotal, reveals, revealsTotal] = await Promise.all([
    // The ONE G1 seam — called exactly once per response, same result as Overview.
    readIdentityVerificationForAgent(subject.id),
    // The canonical current-consent resolver — current consent is never recomputed.
    resolveCurrentFeeConsent(subject.id),
    findHistoryForAgent(subject.id, query.limit, undefined, offset),
    countHistoryForAgent(subject.id),
    findCallerRevealEvidenceForAgent(subject.id, query.limit, undefined, offset),
    countCallerRevealEvidenceForAgent(subject.id),
  ]);

  return {
    tab: "compliance",
    subject,
    identity: projectIdentityRead(identity),
    fee_consent: {
      current: projectConsentResolution(consent),
      history: history.map(projectConsentEvent),
      pagination: compliancePagination(query.page, query.limit, historyTotal),
    },
    caller_reveals: reveals.map(projectCallerReveal),
    caller_reveals_pagination: compliancePagination(query.page, query.limit, revealsTotal),
  };
}

async function buildPayments(
  subject: Agent360Subject,
  query: ParsedAgent360Payments,
): Promise<Agent360PaymentsResponse> {
  const filters: FinanceFilters = { ...query.financeFilters, agent_id: subject.id };
  delete filters.agency_id;
  const [result, balanceCents] = await Promise.all([
    // Canonical finance ledger query — never a sum in the service or the UI.
    listFinance(filters),
    walletEntries.sumEffectiveByAgent(subject.id),
  ]);

  return {
    tab: "payments",
    subject,
    balance_cents: toInteger(balanceCents),
    rows: result.rows.map(projectLedgerRow),
    pagination: result.pagination,
  };
}

async function buildLogTab(
  subject: Agent360Subject,
  query: ParsedAgent360LogTab,
): Promise<Agent360ListResponse> {
  const filters: AdminLogFilters = { ...query.adminLogFilters, agent_id: subject.id };
  delete filters.agency_id;
  const result = await listAdminLogs(filters);

  let rows: Agent360ListResponse["rows"];
  if (query.tab === "calls") {
    // The E3 allowlist projection again, defensively: caller escrow, hashes,
    // last-four, from-hash, dialled number, caller state and snapshots can
    // never leave this boundary.
    rows = result.rows.map((row) => projectCallLogRow(row as Record<string, unknown>));
  } else if (query.tab === "access-logs") {
    rows = result.rows.map((row) => projectAccessRow(row as Record<string, unknown>));
  } else {
    rows = result.rows.map((row) => projectWebhookRow(row as Record<string, unknown>));
  }

  return {
    tab: query.tab,
    subject,
    rows,
    pagination: result.pagination,
  };
}

/**
 * Resolve the subject, parse the query and return ONE tab response.
 * The route guard (`agents:manage`, platform-admin only) runs before this.
 */
export async function getAgent360(
  id: string,
  searchParams: URLSearchParams,
): Promise<Agent360Response> {
  const subject = await resolveAgent360Subject(id);
  const query = parseAgent360Query(searchParams, subject.id);

  if (query.tab === "overview") return buildOverview(subject, query);
  if (query.tab === "compliance") return buildCompliance(subject, query);
  if (query.tab === "payments") return buildPayments(subject, query);
  return buildLogTab(subject, query);
}

/* ------------------------------------------------------------------------- */
/* Exports — E3 cap, X-Export-Truncated, formula-safe CSV via the route       */
/* ------------------------------------------------------------------------- */

export interface Agent360ExportColumn {
  key: string;
  label: string;
}

export interface Agent360ExportResult {
  tab: Agent360Tab;
  rows: Array<Record<string, unknown>>;
  columns: Agent360ExportColumn[];
  truncated: boolean;
}

const OVERVIEW_EXPORT_COLUMNS: Agent360ExportColumn[] = [
  { key: "agent_id", label: "Agent ID" },
  { key: "agent_code", label: "Agent Code" },
  { key: "agent_name", label: "Agent Name" },
  { key: "agent_email", label: "Agent Email" },
  { key: "agency", label: "Agency" },
  { key: "approval_status", label: "Approval Status" },
  { key: "availability", label: "Availability" },
  { key: "balance_cents", label: "Balance (cents)" },
  { key: "call_count", label: "Call Count" },
  { key: "last_access_at", label: "Last Access" },
  { key: "identity_state", label: "Identity State" },
  { key: "identity_reason", label: "Identity Reason" },
  { key: "identity_decided_at", label: "Identity Decided At" },
  { key: "new_ip_state", label: "New IP State" },
  { key: "new_ip_count", label: "New IP Count" },
  { key: "new_ip_reason", label: "New IP Reason" },
  { key: "impossible_travel_state", label: "Impossible Travel State" },
  { key: "impossible_travel_count", label: "Impossible Travel Count" },
  { key: "impossible_travel_reason", label: "Impossible Travel Reason" },
  { key: "shared_device_state", label: "Shared Device State" },
  { key: "shared_device_count", label: "Shared Device Count" },
  { key: "shared_device_reason", label: "Shared Device Reason" },
  { key: "authentication_burst_state", label: "Authentication Burst State" },
  { key: "authentication_burst_count", label: "Authentication Burst Count" },
  { key: "authentication_burst_reason", label: "Authentication Burst Reason" },
  { key: "repeated_webhook_failure_state", label: "Repeated Webhook Failure State" },
  { key: "repeated_webhook_failure_count", label: "Repeated Webhook Failure Count" },
  { key: "repeated_webhook_failure_reason", label: "Repeated Webhook Failure Reason" },
];

const COMPLIANCE_EXPORT_COLUMNS: Agent360ExportColumn[] = [
  { key: "evidence_type", label: "Evidence Type" },
  { key: "occurred_at", label: "Time" },
  { key: "detail", label: "Detail" },
  { key: "consent", label: "Grant / Revoke" },
  { key: "policy_version", label: "Policy Version" },
  { key: "policy_url", label: "Policy URL" },
  { key: "ip", label: "IP" },
  { key: "ip_source", label: "IP Source" },
  { key: "ip_trusted", label: "IP Trusted" },
  { key: "user_agent", label: "User Agent" },
  { key: "device_fingerprint", label: "Device Fingerprint" },
  { key: "call_id", label: "Call ID" },
  { key: "campaign_id", label: "Campaign ID" },
  { key: "viewer_role", label: "Viewer Role" },
  { key: "viewer_identity", label: "Viewer" },
  // The current-consent legal-state summary row (§6.6 "Current legal state").
  { key: "may_charge", label: "May Charge" },
  { key: "policy_active", label: "Policy Active" },
  { key: "consent_reason", label: "Consent Reason" },
];

function overviewExportRow(overview: Agent360OverviewResponse): Record<string, unknown> {
  const row: Record<string, unknown> = {
    agent_id: overview.subject.id,
    agent_code: overview.subject.display_code ?? "",
    agent_name: overview.subject.name,
    agent_email: overview.subject.email,
    agency: overview.subject.agency_name ?? overview.subject.agency_code ?? "",
    approval_status: overview.subject.approval_status,
    availability: overview.subject.availability,
    balance_cents: overview.balance_cents,
    call_count: overview.call_count,
    last_access_at: overview.last_access?.created_at ?? "",
    identity_state: overview.identity.state,
    identity_reason: overview.identity.reason,
    identity_decided_at: overview.identity.decided_at ?? "",
  };
  for (const signal of overview.risk) {
    row[`${signal.signal}_state`] = signal.state;
    row[`${signal.signal}_count`] = signal.count ?? "";
    row[`${signal.signal}_reason`] = signal.reason;
  }
  return row;
}

function consentExportRow(row: FeeConsentEventRow): Record<string, unknown> {
  return {
    evidence_type: "fee_consent",
    occurred_at: toIsoString(row.created_at),
    detail: row.consented ? "Consent granted" : "Consent revoked",
    consent: row.consented ? "grant" : "revoke",
    policy_version: row.policy_version,
    policy_url: row.policy_url,
    ip: row.ip_address ?? "unknown",
    ip_source: row.ip_source ?? "",
    ip_trusted: row.ip_trusted === true ? "true" : "false",
    user_agent: row.user_agent ?? "",
    device_fingerprint: row.device_fingerprint ?? "",
  };
}

function callerRevealExportRow(row: CallerRevealEvidenceRow): Record<string, unknown> {
  return {
    evidence_type: "caller_reveal",
    occurred_at: toIsoString(row.created_at),
    detail: `Caller revealed on call ${row.call_code || row.call_id}`,
    call_id: row.call_id,
    campaign_id: row.campaign_id ?? "",
    viewer_role: row.viewer_role ?? "",
    viewer_identity: row.viewer_identity ?? "",
    ip: row.ip_address ?? "",
  };
}

/**
 * Export one tab using the SAME subject, filters, ordering and cap as the list.
 *
 * Row-based exports reuse E3's `ADMIN_LOG_EXPORT_LIMIT` (5,000), which is also
 * the canonical finance cap; the Overview one-row export is never truncated;
 * Compliance's evidence rows share ONE 5,000-row total cap.
 */
export async function exportAgent360(
  id: string,
  searchParams: URLSearchParams,
): Promise<Agent360ExportResult> {
  const subject = await resolveAgent360Subject(id);
  const query = parseAgent360Query(searchParams, subject.id);

  if (query.tab === "overview") {
    const overview = await buildOverview(subject, query);
    return {
      tab: "overview",
      rows: [overviewExportRow(overview)],
      columns: OVERVIEW_EXPORT_COLUMNS,
      truncated: false,
    };
  }

  if (query.tab === "compliance") {
    const [identity, consent, history, reveals] = await Promise.all([
      readIdentityVerificationForAgent(subject.id),
      resolveCurrentFeeConsent(subject.id),
      findHistoryForAgent(subject.id, ADMIN_LOG_EXPORT_LIMIT + 1),
      findCallerRevealEvidenceForAgent(subject.id, ADMIN_LOG_EXPORT_LIMIT + 1),
    ]);
    const projectedIdentity = projectIdentityRead(identity);
    const projectedConsent = projectConsentResolution(consent);
    const identityRow: Record<string, unknown> = {
      evidence_type: "identity_verification",
      occurred_at: projectedIdentity.decided_at ?? "",
      detail: `${projectedIdentity.state} / ${projectedIdentity.reason}`,
    };
    // The current-consent legal-state summary (mayCharge, policy active,
    // reason) — the same canonical resolution the Compliance screen shows.
    const currentConsentRow: Record<string, unknown> = {
      evidence_type: "fee_consent_current",
      occurred_at: consent.event ? toIsoString(consent.event.created_at) : "",
      detail: feeConsentReasonCopy(projectedConsent.reason),
      consent: projectedConsent.mayCharge ? "may_charge" : "no_charge",
      policy_version: projectedConsent.policy_version,
      policy_url: projectedConsent.policy.url,
      may_charge: projectedConsent.mayCharge ? "true" : "false",
      policy_active: projectedConsent.policy.active ? "true" : "false",
      consent_reason: projectedConsent.reason,
    };
    const consentRows = history.map(consentExportRow);
    const revealRows = reveals.map(callerRevealExportRow);
    const allRows = [identityRow, currentConsentRow, ...consentRows, ...revealRows];
    const truncated = allRows.length > ADMIN_LOG_EXPORT_LIMIT;
    return {
      tab: "compliance",
      rows: allRows.slice(0, ADMIN_LOG_EXPORT_LIMIT),
      columns: COMPLIANCE_EXPORT_COLUMNS,
      truncated,
    };
  }

  if (query.tab === "payments") {
    const filters: FinanceFilters = { ...query.financeFilters, agent_id: subject.id };
    delete filters.agency_id;
    const result = await exportFinanceRows(filters);
    return {
      tab: "payments",
      rows: buildFinanceExportRows("ledger", result.rows),
      columns: EXPORT_COLUMNS.ledger,
      truncated: result.truncated,
    };
  }

  const filters: AdminLogFilters = { ...query.adminLogFilters, agent_id: subject.id };
  delete filters.agency_id;
  const result = await exportAdminLogs(filters);
  const columns: AdminLogExportColumn[] = result.columns;
  return {
    tab: query.tab,
    rows: result.rows as Array<Record<string, unknown>>,
    columns,
    truncated: result.truncated,
  };
}
