import { query, queryOne } from "@/server/db";
import { normalizeE164 } from "@/domain/phone";
import { presenceFreshSql } from "@/lib/presence";
import { effectiveBalanceSql } from "@/server/repositories/wallet-entries";
import { findRoutableAgencyIds } from "@/server/repositories/campaign-assignments";
import { fundingLockSql, isFundingLockEnforced } from "@/server/services/agent-funding-lock";
import { walletPriceCents } from "@/server/services/buffer-charge";

export type PingRejectReason =
  | "unknown_campaign"
  | "campaign_paused"
  | "state_mismatch"
  | "no_agent_available";

export type PingDecision =
  | {
      decision: "accept";
      state: string | null;
      campaignId: string;
      agencyId: string;
      agentId: string;
    }
  | {
      decision: "reject";
      reason: PingRejectReason;
      state: string | null;
      campaignId: string | null;
      /**
       * The agency that OWNS the campaign, when it was resolved.
       *
       * A rejection is still evidence, and the evidence table carries a
       * tenant dimension (RLS `agency_isolation`) — so a rejected ping with
       * a known campaign but no agency id could never be seen by an
       * agency-scoped reader. It is null only when the campaign itself was
       * never resolved.
       */
      agencyId: string | null;
    };

/**
 * Extracts the 3-digit NPA (area code) from a caller number. Returns null for
 * toll-free, non-NANP, or unparseable numbers.
 */
export function callerStateFromNumber(caller: string | null): string | null {
  if (!caller) return null;
  const e164 = normalizeE164(caller);
  if (!e164) return null;
  const digits = e164.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) return digits.slice(1, 4);
  return null;
}

// Static reference data (355 rows, changes ~never). Loaded once per process;
// avoids a per-ping DB round trip on the hot path.
let npaCache: Map<string, string> | null = null;

export async function loadNpaCache(): Promise<Map<string, string>> {
  if (!npaCache) {
    const rows = await query<{ npa: string; state: string }>(
      "SELECT npa, state FROM app.npa_states",
    );
    npaCache = new Map(rows.map((r) => [r.npa.trim(), r.state.trim()]));
  }
  return npaCache;
}

export async function resolveNpaState(npa: string): Promise<string | null> {
  const cache = await loadNpaCache();
  return cache.get(npa) ?? null;
}

interface PingCampaignRow {
  campaign_id: string;
  agency_id: string;
  status: string;
  target_states: string[] | null;
  effective_price_cents: number | null;
}

/**
 * Ping-first evaluation (client requirement): decide accept/reject BEFORE the
 * publisher forwards the call. Never hangs up anything — the publisher only
 * delivers the call after an accept.
 *
 * Checks in order:
 *  1. DID resolves to an active campaign (else unknown_campaign / campaign_paused)
 *  2. Caller state (3-digit NPA) is in the campaign's allowed states (else state_mismatch)
 *  3. An approved, available, not-busy agent exists whose states match AND who is
 *     live for THIS campaign (else no_agent_available). Legacy: campaigns nobody
 *     ever selected stay open (all agents pass the live gate).
 *
 * Latency: 1 JOIN query (phone + campaign) + 1 agent query. NPA lookup is an
 * in-memory cache. Target <300ms.
 */
export async function evaluatePing(input: {
  did: string;
  caller: string | null;
}): Promise<PingDecision> {
  const e164Did = normalizeE164(input.did);
  if (!e164Did) {
    return { decision: "reject", reason: "unknown_campaign", state: null, campaignId: null, agencyId: null };
  }

  const phone = await queryOne<PingCampaignRow>(
    `SELECT c.id AS campaign_id, c.agency_id, c.status, c.target_states,
            COALESCE(bo.price_cents, c.price_cents) AS effective_price_cents
     FROM app.phone_numbers pn
     JOIN app.campaigns c ON c.id = pn.campaign_id
     LEFT JOIN app.bid_overrides bo ON bo.campaign_id = c.id
     WHERE pn.e164 = $1 AND pn.status = 'active'`,
    [e164Did],
  );
  if (!phone) {
    return { decision: "reject", reason: "unknown_campaign", state: null, campaignId: null, agencyId: null };
  }
  if (phone.status !== "active") {
    return {
      decision: "reject",
      reason: "campaign_paused",
      state: null,
      campaignId: phone.campaign_id,
      agencyId: phone.agency_id,
    };
  }

  const npa = callerStateFromNumber(input.caller);
  const state = npa ? await resolveNpaState(npa) : null;

  const allowedStates = phone.target_states ?? [];
  if (allowedStates.length > 0 && (!state || !allowedStates.includes(state))) {
    return {
      decision: "reject",
      reason: "state_mismatch",
      state,
      campaignId: phone.campaign_id,
      agencyId: phone.agency_id,
    };
  }

  const priceCents = walletPriceCents(phone.effective_price_cents ?? null);
  // Assigned campaigns ring agents outside the owner agency (incl. agent-only
  // assignments) — the scope must widen the same way routeCall does, or ping
  // rejects with no_agent_available while routeCall would have found someone.
  const agencyScope = await findRoutableAgencyIds(phone.campaign_id, phone.agency_id).catch(() => undefined);
  const agentId = await findRoutableAgentId({
    agencyId: phone.agency_id,
    agencyIds: agencyScope,
    platformWide: agencyScope === undefined,
    campaignId: phone.campaign_id,
    state,
    priceCents,
  });
  if (!agentId) {
    return {
      decision: "reject",
      reason: "no_agent_available",
      state,
      campaignId: phone.campaign_id,
      agencyId: phone.agency_id,
    };
  }

  return {
    decision: "accept",
    state,
    campaignId: phone.campaign_id,
    agencyId: phone.agency_id,
    agentId,
  };
}

/**
 * Shared "routable agent exists" gate (ping-first + marketplace eligibility).
 * One agent query: approved + available + not-busy + state match + wallet covers
 * the price (or active subscription with allowance) + live for THIS campaign.
 * Legacy: campaigns nobody ever selected stay open (all agents pass the live
 * gate) — same rule as routeCall's post-filter.
 */
export async function findRoutableAgentId(input: {
  agencyId: string;
  /** Extra agencies whose agents may ring (campaign assignments). Spans the
   * owner + all of these — but NEVER platform-wide on its own. */
  agencyIds?: string[];
  /**
   * Open campaign (no assignments, default visibility): search EVERY agency
   * platform-wide, exactly like routeCall's findAvailable(undefined). Without
   * this, ping/eligibility only searched the owner agency while routeCall
   * searched everywhere — ping rejected calls routeCall would have taken.
   * Callers pass `platformWide: agencyScope === undefined`.
   */
  platformWide?: boolean;
  campaignId: string;
  state: string | null;
  priceCents: number;
  /**
   * Skip the not-busy check. Used ONLY by the wallet sync job: a campaign
   * whose agents are merely busy (mid-call) must not flap paused in
   * Retreaver. Ping/route/eligibility always leave this false.
   */
  ignoreBusy?: boolean;
}): Promise<string | null> {
  // NULL $1 = no agency filter (platform-wide). Kept as a param (rather than
  // string-interpolating the clause away) so every $N below keeps its number.
  const scopeIds = input.platformWide
    ? null
    : [...new Set([input.agencyId, ...(input.agencyIds ?? [])].filter(Boolean))];
  const params: unknown[] = [scopeIds];
  const clauses: string[] = [];
  if (input.state) {
    params.push(input.state);
    clauses.push(`AND (COALESCE(array_length(a.states, 1), 0) = 0 OR $2 = ANY(a.states))`);
  }
  // Call-readiness gate (client Q2): the agent's EFFECTIVE balance (single pot
  // since Phase D2 — the agency pool is retired) covers the price OR an active
  // subscription with remaining allowance OR the agency-level postpaid bypass
  // (mirrors routeCall — without it postpaid agents ping no_agent_available yet
  // route fine). Unfunded agents are never ping targets.
  params.push(input.priceCents);
  clauses.push(`AND (
      ${effectiveBalanceSql("a")} >= $${params.length}
      OR EXISTS (
        SELECT 1 FROM app.agent_subscriptions s
        JOIN app.agent_plans p ON p.id = s.plan_id
        WHERE s.agent_id = a.id AND s.status = 'active'
          AND (s.end_date IS NULL OR s.end_date > now())
          AND s.calls_used < p.call_allowance
      )
      OR EXISTS (
        SELECT 1 FROM app.agencies ag
         WHERE ag.id = a.agency_id AND ag.postpaid_bypass IS TRUE
      )
      OR $${params.length} <= 0
    )`);
  const busyClause = input.ignoreBusy
    ? ``
    : `AND NOT EXISTS (
         SELECT 1 FROM app.calls c
         WHERE c.agent_id = a.id
           AND c.state IN ('ringing','connecting','connected')
       )`;
  const sql = (withLock: boolean) => `
    SELECT a.id
    FROM app.agents a
    WHERE ($1::uuid[] IS NULL OR a.agency_id = ANY($1::uuid[]))
      AND a.approval_status = 'approved'
      AND a.availability = 'available'
      AND ${presenceFreshSql("a")}
      AND a.deleted_at IS NULL
      ${clauses.join("\n       ")}
      ${
        withLock
          ? // D8: the funding lock is an INDEPENDENT hard exclusion, so it is
            // NOT folded into the readiness gate above: a locked agent is
            // dropped even with an active subscription or a postpaid agency.
            // Same predicate, same SQL, as routeCall's candidate gate.
            `AND NOT ${fundingLockSql("a")}`
          : ""
      }
      AND (
        NOT EXISTS (SELECT 1 FROM app.agent_campaign_selections WHERE campaign_id = $${params.length + 1})
        OR EXISTS (
          SELECT 1 FROM app.agent_campaign_selections s
          WHERE s.agent_id = a.id AND s.campaign_id = $${params.length + 1} AND s.is_live = true
        )
      )
      ${busyClause}
    ORDER BY a.priority ASC, a.last_assigned_at ASC NULLS FIRST
    LIMIT 1`;
  const queryArgs = [...params, input.campaignId];
  const lockEnforced = isFundingLockEnforced();
  try {
    // With enforcement off the lock clause is never built, so a failure in
    // the D8 database function cannot affect the publisher ping path.
    const agent = await queryOne<{ id: string }>(sql(lockEnforced), queryArgs);
    return agent?.id ?? null;
  } catch (e) {
    // With enforcement off there is no D8 expression in the query, so this is
    // an ordinary agent-read failure and must not be hidden by a retry.
    if (!lockEnforced) throw e;
    const code = (e as { code?: string })?.code;
    console.warn(
      code === "42883" || code === "42P01"
        ? "[ping] funding lock unavailable (migration 0092 not applied) — ping without the lock"
        : "[ping] funding lock read failed — ping without the lock",
    );
    // A locked read can fail for ANY reason (missing migration, permission,
    // reset connection, timeout). Retry without the lock so D8 never takes the
    // publisher ping path down; an unknown lock state must never lock an agent.
    const agent = await queryOne<{ id: string }>(sql(false), queryArgs);
    return agent?.id ?? null;
  }
}
