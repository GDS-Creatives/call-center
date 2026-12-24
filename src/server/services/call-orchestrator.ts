import { calls, agents, campaigns, phoneNumbers, dispositions, dispositionPayouts, agentSubscriptions, walletEntries, campaignAssignments, bidOverrides, agentCampaignSelections } from "@/server/repositories";
import { effectiveBalanceSql } from "@/server/repositories/wallet-entries";
import { transaction, query } from "@/server/db";
import { getTelephonyProvider } from "@/server/telephony-registry";
import { selectAgent } from "@/domain/routing";
import { assertTransition, isTerminal } from "@/domain/calls";
import { calculateBilling } from "@/server/services/billing";
import { publishCallEvent } from "@/lib/event-bridge";
import { hashPhone, normalizeE164 } from "@/domain/phone";
import { encryptSecret } from "@/server/crypto";
import { callerStateFromNumber, resolveNpaState } from "@/server/services/ping-evaluator";
import { enqueueRouteCall, isAsyncRoutingEnabled } from "@/server/services/route-queue";
import { enqueueFinalizeCall } from "@/server/services/finalize-queue";
import { enqueueBufferCharge } from "@/server/services/buffer-queue";
import { ensureBufferCharge, walletPriceCents } from "@/server/services/buffer-charge";
import { fundingLockSql, isFundingLockEnforced } from "@/server/services/agent-funding-lock";
import { enqueueRecordingStore } from "@/server/services/recording-store";
import type { LedgerType } from "@/domain/ledger";
import type { NormalizedProviderEvent } from "@/domain/telephony";
import type { PoolClient } from "pg";

const PII_KEYS = /^(from|to|caller_number|caller_name|phone_number|number|ani|dnis)$/i;

/**
 * Server-encrypts the raw caller number for the post-buffer reveal escrow.
 * Returns null when there is nothing to store or crypto is unavailable —
 * inbound must never fail because of the escrow.
 */
function escrowCallerNumber(from: string | null | undefined): string | null {
  if (!from) return null;
  try {
    return encryptSecret(from);
  } catch {
    return null;
  }
}

/**
 * Removes caller PII from a raw provider webhook before persisting to
 * call_events.raw_redacted. Structure is preserved (recording ids etc. stay
 * readable for backfill scripts); only identity-bearing fields are masked.
 */
function redactWebhook(raw: Record<string, unknown>): Record<string, unknown> {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (PII_KEYS.test(k)) { out[k] = "[redacted]"; continue; }
        out[k] = walk(v);
      }
      return out;
    }
    return value;
  };
  return walk(raw) as Record<string, unknown>;
}

export async function processProviderEvent(event: NormalizedProviderEvent) {
  const t0 = Date.now();
  return transaction(async (client) => {
    // Agent-leg events carry the internal callId (decoded from client_state).
    let call = event.callId
      ? await calls.findById(event.callId, undefined, client).catch(() => null)
      : await calls.findByProviderCallId(event.provider, event.providerCallId, client);
    if (!call && event.type !== "inbound" && typeof calls.findByProviderAgentCallId === "function") {
      // Agent-leg events sometimes arrive without client_state (carrier
      // re-invites, Telnyx retries): fall back to the agent-leg lookup so
      // hangups/answers on the dialed leg are never silently dropped.
      call = await calls.findByProviderAgentCallId(event.provider, event.providerCallId, client).catch(() => null);
    }

    if (!call && event.type === "inbound") {
      // Outbound (agent) legs echo back their own call.initiated — never create calls for them.
      if (event.callId) return null;
      const fromHash = event.from ? hashPhone(event.from) : null;
      const npa = callerStateFromNumber(event.from ?? null);
      const callerState = npa ? await resolveNpaState(npa) : null;

      // Fire the early-answer IMMEDIATELY and do not await it — the Telnyx API
      // round trip (~200-500ms) must not sit on the webhook hot path. It still
      // prevents the originator's answer supervision from cancelling the call
      // while we route; the caller hears silence until bridged.
      let answerPromise: Promise<unknown> = Promise.resolve();
      try {
        const provider = getTelephonyProvider(event.provider);
        answerPromise = provider.answer({ callId: event.providerCallId }).catch((e: any) => {
          console.error(`[processProviderEvent] early-answer failed for ${String(event.providerCallId).slice(0,12)}: ${e?.message ?? e}`);
        });
      } catch (e: any) {
        console.error(`[processProviderEvent] no provider for early-answer: ${e?.message ?? e}`);
      }

      // Resolve agency and campaign from the destination phone number.
      // Fail closed on unknown/inactive DIDs — never route to a random
      // agency/campaign (mis-attribution bills the wrong client).
      let agencyId: string | null = null;
      let campaignId: string | null = null;
      if (event.to) {
        const normalizedTo = normalizeE164(event.to) ?? event.to;
        const phone = await phoneNumbers.findByE164(normalizedTo, client);
        if (phone) {
          agencyId = phone.agency_id;
          campaignId = phone.campaign_id;
        }
      }
      if (!agencyId || !campaignId) {
        // Unknown DID, inactive number, or spare-pool inventory (campaign_id
        // NULL): reject. The caller leg was already answered above, so hang it
        // up first — otherwise it dangles in silence with no call row.
        try {
          const provider = getTelephonyProvider(event.provider);
          await provider.cancel({ providerAttemptId: event.providerCallId });
        } catch (e: any) {
          console.error(`[processProviderEvent] cancel unknown-DID caller leg failed: ${e?.message ?? e}`);
        }
        // The webhook layer turns this into a 400 with no call row, so the publisher gets a machine-readable rejection instead of
        // a call silently billed to a random agency.
        throw new Error(`Unknown or unassigned DID ${event.to ?? "unknown"} — rejected, no fallback routing`);
      }
      // narrowed to string after the throws above
      const resolvedAgencyId = agencyId as string;
      const resolvedCampaignId = campaignId as string;

      call = await calls.create({
        agency_id: resolvedAgencyId,
        campaign_id: resolvedCampaignId,
        provider: event.provider,
        provider_call_id: event.providerCallId,
      }, client);
      const createdCallId = call.id;
      call = await calls.updateState(createdCallId, "received", resolvedAgencyId, {
        from_hash: fromHash,
        to_number: event.to ?? null,
        caller_state: callerState,
        started_at: event.occurredAt,
        // Encrypted escrow: enables post-buffer reveal to entitled viewers.
        // Best-effort — a crypto failure must never fail inbound.
        caller_number_encrypted: escrowCallerNumber(event.from),
      }, client).catch(async (e: unknown) => {
        // Migration-skew guard: if the deploy ran ahead of migration 0068,
        // the column doesn't exist yet (42703) — retry without the escrow
        // rather than dropping the caller's call entirely.
        if ((e as { code?: string })?.code === "42703") {
          console.warn("[inbound] caller_number_encrypted missing (run npm run migrate) — continuing without escrow");
          return calls.updateState(createdCallId, "received", resolvedAgencyId, {
            from_hash: fromHash,
            to_number: event.to ?? null,
            caller_state: callerState,
            started_at: event.occurredAt,
          }, client);
        }
        throw e;
      });

      // Let the answer finish in the background while routing proceeds.
      void answerPromise;

      // Caller comfort: the leg is answered but no agent is on it yet — raw
      // silence makes callers hang up (surfacing as missed calls). A short
      // TTS holding message covers the routing+answer gap. Fire-and-forget:
      // TTS must never sit on the webhook hot path or fail the call.
      // NOTE: speak() is queued AFTER answer() resolves, so speak into the
      // same promise chain — never before the leg is answered.
      void answerPromise.then(() => {
        try {
          const provider = getTelephonyProvider(event.provider);
          if (!provider.speak) return;
          void provider
            .speak({
              callId: event.providerCallId,
              text: "Please hold while we connect you to a specialist.",
            })
            .catch((e: unknown) => {
              console.error(
                `[processProviderEvent] hold-message failed for ${String(event.providerCallId).slice(0, 12)}: ${(e as Error)?.message ?? e}`,
              );
            });
        } catch {
          /* best-effort only */
        }
      });
    }

    if (!call) return null;

    // recording.save normally arrives AFTER call.hangup already marked the
    // row terminal — it must still be stored (storeRecording is idempotent),
    // so handle it before the terminal early-return below.
    if (event.type === "recording_ready") {
      // The raw payload nests recording_id under data.payload (webhook v2).
      const rawPayload = (event.raw as any)?.data?.payload;
      const recordingId = typeof rawPayload?.recording_id === "string"
        ? rawPayload.recording_id
        : typeof (event.raw as any)?.recording_id === "string"
          ? (event.raw as any).recording_id
          : null;
      // Store the CALLER leg's recording — it captures the full bridged conversation.
      // Agent-leg recording events (callId present) are ignored.
      if (recordingId && !event.callId) {
        try {
          await enqueueRecordingStore({
            callId: call.id,
            agencyId: call.agency_id,
            provider: call.provider,
            recordingId,
            providerCallId: call.provider_call_id,
          });
        } catch (e: any) {
          console.error(`[recording_ready] enqueue failed for call=${call.id.slice(0,8)}: ${e?.message ?? e}`);
        }
      }
      return { call };
    }

    // If call is already in a terminal state, just log the event and return
    if (isTerminal(call.state as any)) {
      return { call };
    }

    await client.query(
      `INSERT INTO app.call_events (agency_id, call_id, provider, provider_event_id, type, raw_redacted, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (provider, provider_event_id) DO NOTHING`,
      [call.agency_id, call.id, event.provider, event.eventId, event.type, JSON.stringify(redactWebhook(event.raw)), event.occurredAt],
    );

    if (event.type === "inbound") {
      // If call was already created by a duplicate event, skip routing
      if (call.state !== "received" && call.state !== "validating" && call.state !== "routing") {
        return { call };
      }
      assertTransition(call.state as any, "validating");
      call = await calls.updateState(call.id, "validating", call.agency_id, undefined, client);
      assertTransition("validating", "routing");
      call = await calls.updateState(call.id, "routing", call.agency_id, undefined, client);
      // Optional async routing: return 202 immediately and let the worker's
      // route-call job do the (slow) agent selection + dialing. Best effort —
      // falls back to inline routing if the queue can't be reached.
      if (isAsyncRoutingEnabled()) {
        try {
          await enqueueRouteCall(call.id);
          console.info(JSON.stringify({ event: "routing_queued", callId: call.id.slice(0, 8), elapsedMs: Date.now() - t0 }));
          return { call, routingResult: { queued: true } };
        } catch (e: any) {
          console.error(`[processProviderEvent] async routing enqueue failed, falling back to inline: ${e?.message ?? e}`);
        }
      }
      const result = await routeCall(call.id, { client });
      console.info(JSON.stringify({ event: "routing_done", callId: call.id.slice(0, 8), elapsedMs: Date.now() - t0, selected: result.selected?.slice(0, 8) ?? null }));
      return { call, routingResult: result };
    }

    if (event.type === "ringing") {
      return { call };
    }

    if (event.type === "connected") {
      // We answer the caller leg immediately on inbound, so Telnyx echoes call.answered
      // while the call is still being routed — ignore those. Only a call already
      // "connecting" (agent accepted) may transition to connected here.
      if (call.state === "connecting") {
        assertTransition(call.state as any, "connected");
        call = await calls.updateState(call.id, "connected", call.agency_id, {
          connected_at: event.occurredAt,
        }, client);
        // Phase C7: the buffer-crossing reveal+deduction event. Scheduled at
        // connected_at + the campaign's buffer_seconds. Best effort — the
        // worker's sweep is the safety net if the queue is unreachable, and
        // the charge itself is idempotent.
        await enqueueBufferCharge(call.id, { client }).catch((e: any) => {
          console.error(`[processProviderEvent] buffer-charge enqueue failed: ${e?.message ?? e}`);
        });
      } else if (
        (call.state === "ringing" || call.state === "accepted" || call.state === "connecting") &&
        call.provider_agent_call_id &&
        event.providerCallId &&
        event.providerCallId === call.provider_agent_call_id
      ) {
        // AGENT leg answered while ringing (browser picked up before/at the
        // Accept click). Stamp it into the snapshot so acceptCall's bridge
        // loop wakes immediately instead of sleeping out its retry gap.
        // Caller-leg echoes (providerCallId == provider_call_id) stay ignored.
        const snap = {
          ...((call.routing_snapshot ?? {}) as Record<string, unknown>),
          agent_answered_at: event.occurredAt,
        };
        try {
          await calls.update(call.id, { routing_snapshot: snap }, call.agency_id, client);
        } catch {
          /* stamp is advisory — the retry loop still converges without it */
        }
      }
      return { call };
    }

    if (event.type === "ended") {
      if (call.state === "ringing") {
        if (event.callId) {
          // Agent leg ended while ringing (agent hung up / their leg failed) —
          // fail over to the next agent immediately; the caller keeps waiting.
          const reroute = await handleNoAnswer(call.id, "agent_ended", client);
          return { call, reroute };
        }
        // Caller hung up while ringing — kill the dialed agent leg too so it
        // doesn't keep ringing (phantom ring), then miss the call.
        try {
          const provider = getTelephonyProvider(call.provider);
          if (call.provider_agent_call_id) {
            await provider.cancel({ providerAttemptId: call.provider_agent_call_id });
          }
          await provider.cancel({ providerAttemptId: call.provider_call_id });
        } catch (e: any) {
          console.error(`[processProviderEvent] cancel legs failed: ${e?.message ?? e}`);
        }
        call = await calls.updateState(call.id, "missed", call.agency_id, { ended_at: event.occurredAt }, client);
      } else if (call.state === "routing") {
        // Caller hung up mid-routing — cancel any dialed agent leg (phantom
        // ring) plus the caller leg, then miss the call.
        try {
          const provider = getTelephonyProvider(call.provider);
          if (call.provider_agent_call_id) {
            await provider.cancel({ providerAttemptId: call.provider_agent_call_id });
          }
          await provider.cancel({ providerAttemptId: call.provider_call_id });
        } catch (e: any) {
          console.error(`[processProviderEvent] cancel legs failed: ${e?.message ?? e}`);
        }
        call = await calls.updateState(call.id, "missed", call.agency_id, { ended_at: event.occurredAt }, client);
      } else {
        // Claim-guarded terminal transition: concurrent ended webhooks (caller
        // leg + agent leg hangup arrive together) race here. Only the claim
        // winner finalizes — the loser must not re-run billing.
        assertTransition(call.state as any, "ended");
        const claimed = await calls.claimState(call.id, call.state, "ended", call.agency_id, {
          ended_at: event.occurredAt,
        }, client);
        if (!claimed) return { call, finalized: false };
        call = claimed;
        // One leg hung up — the surviving leg does NOT always die on its own
        // (PSTN forwards, flaky BYE). Hang up both sides best-effort so the
        // agent stops hearing dead air and Telnyx finalizes the recording.
        try {
          const provider = getTelephonyProvider(call.provider);
          if (call.provider_agent_call_id) {
            await provider.cancel({ providerAttemptId: call.provider_agent_call_id });
          }
          await provider.cancel({ providerAttemptId: call.provider_call_id });
        } catch (e: any) {
          console.error(`[processProviderEvent] hangup surviving legs failed: ${e?.message ?? e}`);
        }
      }
      if (call.agent_id) {
        const agent = await agents.findById(call.agent_id).catch(() => null);
        if (agent?.membership_id) {
          publishCallEvent(agent.membership_id, "call:ended", { callId: call.id });
        }
      }
      // Billing runs via the worker AFTER this transaction commits (the inline
      // call could not see the uncommitted ended state). On enqueue failure,
      // fall back to inline finalization using the outer client for visibility.
      try {
        await enqueueFinalizeCall(call.id);
        return { call, billing: { queued: true } };
      } catch (e: any) {
        console.error(`[processProviderEvent] finalize enqueue failed, finalizing inline: ${e?.message ?? e}`);
        const billing = await finalizeCall(call.id, client);
        return { call, billing };
      }
    }

    return { call };
  });
}

/**
 * The per-candidate eligibility read: the wallet balance, the subscription /
 * postpaid legs and the D8 funding lock.
 *
 * ENFORCEMENT OFF: the lock SQL is not built at all. An ordinary database
 * role failure inside the D8 function therefore cannot affect routing while
 * the feature is off.
 *
 * ENFORCEMENT ON: if the locked read fails for ANY reason — a missing
 * migration, a permission error, a reset connection or a timeout — retry once
 * WITHOUT the lock. A D8 failure must never take routing down, and an unknown
 * lock state must never lock a live agent out of calls.
 */
async function readCandidateEligibility(
  agentIds: string[],
  client?: PoolClient,
  lockEnforced = isFundingLockEnforced(),
): Promise<Array<{
  id: string;
  wallet_cents: string;
  has_sub: boolean;
  agency_postpaid: boolean;
  funding_locked: boolean;
}>> {
  const sql = (withLock: boolean) => `
    SELECT a.id,
           (${effectiveBalanceSql("a")})::text AS wallet_cents,
           EXISTS (
             SELECT 1 FROM app.agent_subscriptions s
             JOIN app.agent_plans p ON p.id = s.plan_id
             WHERE s.agent_id = a.id AND s.status = 'active'
               AND (s.end_date IS NULL OR s.end_date > now())
               AND s.calls_used < p.call_allowance
           ) AS has_sub,
           COALESCE((
             SELECT ag.postpaid_bypass FROM app.agencies ag WHERE ag.id = a.agency_id
           ), false) AS agency_postpaid,
           ${withLock ? fundingLockSql("a") : "false"} AS funding_locked
    FROM app.agents a
    WHERE a.id = ANY($1::uuid[])`;
  try {
    return await query(sql(lockEnforced), [agentIds], client);
  } catch (e) {
    // With enforcement off there is no D8 expression in the query, so this is
    // an ordinary eligibility-read failure and must not be hidden by a retry.
    if (!lockEnforced) throw e;
    const code = (e as { code?: string })?.code;
    console.warn(
      code === "42883" || code === "42P01"
        ? "[routeCall] funding lock unavailable (migration 0092 not applied) — routing without the lock"
        : "[routeCall] funding lock read failed — routing without the lock",
    );
    return await query(sql(false), [agentIds], client);
  }
}

export async function routeCall(callId: string, options: { client?: PoolClient; excludeAgentIds?: string[] } = {}) {
  const { client, excludeAgentIds } = options;
  const call = await calls.findById(callId, undefined, client);
  if (!call) throw new Error(`Call ${callId} not found`);

  // Idempotency guard: only a call still in 'routing' may be dialed. A duplicate
  // or redelivered route-call job (pg-boss retry, overlapping workers) must never
  // dial a second agent.
  if (call.state !== "routing") {
    console.warn(`[routeCall] skip call=${callId.slice(0, 8)} state=${call.state} (not routing — duplicate/redelivered job)`);
    return { selected: null, claimed: false, snapshot: {} };
  }

  // Atomic claim BEFORE dialing: routing → ringing. The claim winner is the only
  // actor that may dial; losers (concurrent duplicates) bail here. ring_started_at
  // is set immediately so the orphan-ringer safety net (which only touches
  // ringing + agent IS NULL + stale) does not sweep the in-flight dial.
  const claim = await calls.claimState(call.id, "routing", "ringing", call.agency_id, {
    ring_started_at: new Date().toISOString(),
  }, client);
  if (!claim) {
    console.warn(`[routeCall] lost claim for call=${callId.slice(0, 8)} (state changed — duplicate job?)`);
    return { selected: null, claimed: false, snapshot: {} };
  }

  // Tracks whether an agent leg was actually dialed. If a later step fails
  // (e.g. the attach claim), the call row still shows no agent_id — but the
  // agent's phone is already ringing, so the claim must NOT be released to
  // `routing` or a retry would double-dial.
  let agentLegDialed = false;
  try {
  // Lookups. When running inside a transaction (client provided) the queries
  // MUST be sequential — node-postgres queues concurrent queries on one client
  // and pg@9 removes that behavior. On the pool (worker path) they parallelize.
  // Order matters: the routing scope (open platform-wide vs assigned agencies)
  // must be known BEFORE fetching candidates — otherwise assigned agencies
  // outside the call's own agency can never ring.
  let campaign: Awaited<ReturnType<typeof campaigns.findById>> | null;
  let availableAgents: Awaited<ReturnType<typeof agents.findAvailable>>;
  let hasAssignments: boolean;
  let bidOverride: Awaited<ReturnType<typeof bidOverrides.findLatest>> | null;
  if (client) {
    campaign = await campaigns.findById(call.campaign_id, call.agency_id, client).catch(() => null);
    hasAssignments = await campaignAssignments.hasAssignments(call.campaign_id, client);
    bidOverride = await bidOverrides.findLatest(call.campaign_id, client).catch(() => null);
  } else {
    [campaign, hasAssignments, bidOverride] = await Promise.all([
      campaigns.findById(call.campaign_id, call.agency_id).catch(() => null),
      campaignAssignments.hasAssignments(call.campaign_id),
      bidOverrides.findLatest(call.campaign_id).catch(() => null),
    ]);
  }

  // Exclusive campaigns ("Only For Agents/Agencies") are NEVER open: they
  // require an assignment match even when no assignment rows exist yet (which
  // restricts them to nobody until the head assigns someone in the UI).
  // Client rule: no assignments mentioned = open to every eligible agent
  // platform-wide; assignments mentioned = those agencies/agents only.
  const requireAssignment = hasAssignments
    || campaign?.is_exclusive === true
    || campaign?.visibility === "exclusive";
  let assignedAgencyIds: string[] = [];
  let assignedAgentIds: string[] = [];
  if (requireAssignment) {
    if (client) {
      assignedAgencyIds = await campaignAssignments.findAgencyIds(call.campaign_id, client);
      assignedAgentIds = await campaignAssignments.findAgentIds(call.campaign_id, client);
    } else {
      [assignedAgencyIds, assignedAgentIds] = await Promise.all([
        campaignAssignments.findAgencyIds(call.campaign_id),
        campaignAssignments.findAgentIds(call.campaign_id),
      ]);
    }
  }
  // Agent-level assignments widen the scope to the assigned agents' own
  // agencies. Without this an agent-only assignment scopes findAvailable to
  // the bare owner agency (often the platform agency with zero agents), so
  // every call misses with candidates=0.
  let assignedAgentAgencyIds: string[] = [];
  if (requireAssignment && assignedAgentIds.length > 0) {
    try {
      assignedAgentAgencyIds = await campaignAssignments.findAgentAgencyIds(call.campaign_id, client);
    } catch { assignedAgentAgencyIds = []; }
  }
  const scopeAgencies = requireAssignment
    ? [...new Set([call.agency_id, ...assignedAgencyIds, ...assignedAgentAgencyIds])]
    : undefined;
  if (client) {
    availableAgents = await agents.findAvailable(scopeAgencies, client);
  } else {
    availableAgents = await agents.findAvailable(scopeAgencies);
  }

  // Candidates came from findAvailable — reuse those rows for the selected
  // agent instead of refetching by id (one less query per call).
  const agentById = new Map(availableAgents.map((a) => [a.id, a]));

  // Call-readiness gate (client Q2): skip agents whose EFFECTIVE balance
  // (single pot since Phase D2 — the agency pool is retired) can't cover the
  // campaign price; prepaid (wallet-funded) agents are tier 1 and get calls
  // FIRST, subscription-funded agents are tier 2.
  //
  // The price is the SAME price the charge will take (Phase C7): the
  // `walletPriceCents` rule from `buffer-charge.ts`. Routing used to fall
  // back to 10 cents for an unpriced campaign while the charge fell back to
  // 100 cents — so an agent with 10 cents was routed to a call that then
  // cost them $1, and the reveal was blocked after they had already handled
  // it. Routing and charging can never disagree about the price.
  const priceCents = walletPriceCents(bidOverride?.price_cents ?? campaign?.price_cents ?? null);
  // D8: the computed lock is only APPLIED while the enforcement flag is on.
  // Read the flag BEFORE the eligibility query so the lock SQL is never even
  // built while enforcement is off.
  const lockEnforced = isFundingLockEnforced();
  const eligibilityRows = availableAgents.length > 0
    ? await readCandidateEligibility(availableAgents.map((a) => a.id), client, lockEnforced)
    : [];
  const eligibility = new Map(eligibilityRows.map((r) => [r.id, r]));

  // P1.2 live-for-campaign: only agents live for THIS campaign may ring.
  // Legacy: if nobody ever selected this campaign, treat as open (all pass).
  let liveAgentIds: Set<string> | null = null;
  try {
    const live = await agentCampaignSelections.findLiveAgentIds(call.campaign_id, client);
    liveAgentIds = live ? new Set(live) : null;
  } catch { liveAgentIds = null; }

    const candidates = [];
    for (const a of availableAgents) {
      if (excludeAgentIds?.includes(a.id)) continue;
      if (requireAssignment && !(a.agency_id != null && assignedAgencyIds.includes(a.agency_id)) && !assignedAgentIds.includes(a.id)) {
        continue;
      }
      if (liveAgentIds && !liveAgentIds.has(a.id)) {
        continue;
      }
      const elig = eligibility.get(a.id);
      const walletFunded = Number(elig?.wallet_cents ?? 0) >= priceCents;
      const hasSub = Boolean(elig?.has_sub);
      // Agency postpaid bypass (admin-set): members ring without prepay.
      // They ride tier 2 like subscribers — prepaid wallets keep priority.
      const agencyPostpaid = Boolean(elig?.agency_postpaid);
      // D8: the funding lock is an INDEPENDENT hard exclusion, so it is NOT
      // folded into `walletEligible`: a locked agent is dropped before
      // selection and dialling even with an active subscription or a postpaid
      // agency. It is only applied while the enforcement flag is on.
      const fundingLocked = lockEnforced && Boolean(elig?.funding_locked);
      candidates.push({
        id: a.id,
        approved: a.approval_status === "approved",
        available: a.availability === "available",
        busy: a.is_busy ?? false,
        walletEligible: walletFunded || hasSub || agencyPostpaid,
        fundingLocked,
        // Phase 3.2 verdict: no schedule data model exists (no working hours
        // or timezone on agents/campaigns), so there is nothing real to check
        // here. The gate itself IS wired in domain/routing (scheduleOpen=false
        // rejects outside_schedule) — when a schedule source lands, compute it
        // here. Until then the Go Online/offline toggle + live-for-campaign
        // selection are the enforcement. Never invent fake hours.
        scheduleOpen: true,
        tier: walletFunded ? 1 : 2,
        states: a.states,
        licenses: a.licenses,
        skills: a.skills,
        endpointTypes: (a.endpoint_types as string[]).map(t => t === "phone" ? "pstn" : t) as Array<"webrtc" | "pstn">,
        priority: a.priority,
        roundRobinRank: a.last_assigned_at ? new Date(a.last_assigned_at).getTime() : 0,
      });
    }

    const routingRequest = {
    // Null caller_state (toll-free, international, unparseable NPA) is NOT a
    // state — the domain matches it against everyone rather than inventing
    // a phantom mismatch (previously defaulted to "IL").
    state: (call.caller_state as string | undefined) ?? "",
    requiredLicense: campaign?.required_license ?? undefined,
    requiredSkills: campaign?.required_skills ?? [],
    allowedEndpoints: (campaign?.allowed_endpoints ?? ["webrtc", "pstn"]) as Array<"webrtc" | "pstn">,
    strategy: (campaign?.routing_strategy ?? "priority") as "priority" | "round_robin",
  };

  const result = selectAgent(candidates, routingRequest);

  console.log(`[routeCall] call=${callId.slice(0,8)} agency=${call.agency_id.slice(0,8)} candidates=${candidates.length} eligible=${candidates.length - Object.keys(result.rejected).length} selected=${result.selected?.id?.slice(0,8) ?? "none"} excluded=${excludeAgentIds?.length ?? 0} rejected=${JSON.stringify(Object.entries(result.rejected).map(([id, reasons]) => ({id: id.slice(0,8), reasons})))} campaign=${campaign?.id?.slice(0,8) ?? "none"} strategy=${routingRequest.strategy}`);

  const snapshot = {
    strategy: routingRequest.strategy,
    selectedAgent: result.selected?.id ?? null,
    rejectedCount: Object.keys(result.rejected).length,
    rejectionReasons: result.rejected,
    candidateCount: candidates.length,
    // Agents skipped because they already failed this call (failover). When a
    // single-agent campaign misses, this shows excludedCount=1/candidateCount=0
    // — i.e. "the only agent didn't pick up", not "nobody is assigned".
    excludedCount: excludeAgentIds?.length ?? 0,
    triedAgentIds: excludeAgentIds ?? (call.routing_snapshot?.triedAgentIds as string[] | undefined) ?? [],
    timestamp: new Date().toISOString(),
  };

  if (result.selected) {
    const provider = getTelephonyProvider(call.provider);
    const selectedAgent = agentById.get(result.selected.id) ?? null;
    const epTypes = (selectedAgent?.endpoint_types ?? []) as string[];
    const isPhone = epTypes.includes("phone") || epTypes.includes("pstn");
    const isWebrtc = epTypes.includes("webrtc");
    let fromNumber = "";
    let toNumber = "";

    // One lookup for both branches — the campaign's caller-id number.
    let campaignPhone: { e164: string } | null = null;
    if (isPhone || isWebrtc) {
      try {
        campaignPhone = await phoneNumbers.findByCampaign(call.campaign_id, client);
        if (campaignPhone) fromNumber = campaignPhone.e164;
      } catch (e: any) { console.error("findByCampaign error:", e.message); }
    }
    if (isPhone && selectedAgent?.forwarding_number) toNumber = selectedAgent.forwarding_number;

    let ringResult = null;
    let ringError: string | null = null;
    if (isPhone && fromNumber && toNumber) {
      try {
        ringResult = await provider.ring({
          callId: call.id,
          agentId: result.selected.id,
          endpoint: "pstn",
          from: fromNumber,
          to: toNumber,
        });
      } catch (e: any) {
        ringError = e.message;
        console.error("ring() failed:", e.message);
      }
    } else if (isWebrtc) {
      const sipUser = process.env.TELNYX_WEBRTC_SIP_USER;
      const sipRealm = process.env.TELNYX_WEBRTC_SIP_REALM ?? "sip.telnyx.com";
      const toSip = `sip:${sipUser}@${sipRealm}`;
      if (sipUser && fromNumber) {
        try {
          ringResult = await provider.ring({
            callId: call.id,
            agentId: result.selected.id,
            endpoint: "webrtc",
            from: fromNumber,
            to: toSip,
          });
        } catch (e: any) {
          ringError = e.message;
          console.error("ring() webrtc failed:", e.message);
        }
      } else {
        ringError = sipUser ? "Campaign has no phone number" : "WebRTC SIP user not configured";
      }
    } else if (isPhone) {
      ringError = fromNumber ? "Agent has no forwarding number" : "Campaign has no phone number";
    }

    if (!ringResult) {
      // No agent leg was created — the caller (already answered) must not sit in silence.
      try {
        await provider.cancel({ providerAttemptId: call.provider_call_id });
      } catch (e: any) {
        console.error(`[routeCall] cancel caller leg failed: ${e?.message ?? e}`);
      }
      const failed = await calls.claimState(call.id, "ringing", "failed", call.agency_id, {
        agent_id: result.selected.id,
        routing_snapshot: { ...snapshot, ringError },
      }, client);
      // If the claim was lost the call already moved on (caller hung up) — no write.
      if (!failed) {
        console.warn(`[routeCall] ring failed but call ${callId.slice(0, 8)} already moved on (claim lost)`);
      }
      return { selected: result.selected.id, ringResult, snapshot: { ...snapshot, ringError } };
    }

    agentLegDialed = true;
    // Re-claim with the dialed details. If the call moved on while we dialed
    // (caller hung up → missed, failover claimed → routing), cancel the just-
    // dialed agent leg so it can't keep ringing a phantom.
    const attached = await calls.claimState(call.id, "ringing", "ringing", call.agency_id, {
      agent_id: result.selected.id,
      provider_agent_call_id: ringResult?.providerAttemptId ?? null,
      routing_snapshot: { ...snapshot, ringError },
      ring_started_at: new Date().toISOString(),
    }, client);
    if (!attached) {
      try {
        await provider.cancel({ providerAttemptId: ringResult?.providerAttemptId as string });
      } catch (e: any) {
        console.error(`[routeCall] cancel newly dialed agent leg failed: ${e?.message ?? e}`);
      }
      console.warn(`[routeCall] call ${callId.slice(0, 8)} moved on during dial — agent leg cancelled`);
      return { selected: result.selected.id, ringResult, claimed: false, snapshot: { ...snapshot, ringError } };
    }

    if (selectedAgent?.membership_id) {
      publishCallEvent(selectedAgent.membership_id, "call:ringing", {
        callId: call.id,
        campaignId: call.campaign_id,
        // The caller number unlocks only after the campaign buffer crosses
        // (and the agent's wallet covers it). `from_hash` is an unkeyed
        // SHA-256 of the number — publishing it here would hand the agent a
        // reversible copy before they paid, bypassing the reveal gate.
        callerNumber: null,
        callerState: call.caller_state ?? null,
      });
    }

    // Update last_assigned_at for round-robin ordering. Scoped to the
    // SELECTED agent's own agency: cross-agency rings would otherwise
    // silently no-op (agency mismatch) and freeze rotation for them.
    try {
      await agents.update(
        result.selected.id,
        { last_assigned_at: new Date().toISOString() },
        selectedAgent?.agency_id ?? call.agency_id,
        client,
      );
    } catch { /* non-critical */ }

    return { selected: result.selected.id, ringResult, snapshot: { ...snapshot, ringError } };
  }

  // No eligible agent — hang up the caller leg (it was answered during inbound handling)
  try {
    const provider = getTelephonyProvider(call.provider);
    await provider.cancel({ providerAttemptId: call.provider_call_id });
  } catch (e: any) {
    console.error(`[routeCall] cancel caller leg failed: ${e?.message ?? e}`);
  }

  const missed = await calls.claimState(call.id, "ringing", "missed", call.agency_id, {
    routing_snapshot: { ...snapshot, noEligible: true },
  }, client);
  if (!missed) {
    // Call already moved on (caller hung up) — the webhook handled the cleanup.
    console.warn(`[routeCall] no agent but call ${callId.slice(0, 8)} already moved on (claim lost)`);
  }

  return { selected: null, snapshot };
  } catch (err) {
    // A transient failure after the routing→ringing claim (DB hiccup, provider
    // config error, etc.) must NOT strand the call in `ringing` with no agent
    // leg: pg-boss retries the route-call job, but routeCall only dials from
    // `routing` — so the retry would bail on the state guard and the caller
    // would sit until the 45s orphan cleanup marks it missed. Release the
    // claim when no agent leg was attached/dialed, letting the retry (or the
    // maintenance requeue) route it normally. If an agent leg WAS attached,
    // leave the call ringing/expire normally — never double-dial.
    try {
      const current = await calls.findById(call.id, undefined, client);
      if (!agentLegDialed && current && current.state === "ringing" && !current.agent_id && !current.provider_agent_call_id) {
        await calls.claimState(call.id, "ringing", "routing", call.agency_id, { ring_started_at: null }, client);
        console.warn(`[routeCall] released ringing claim for call=${callId.slice(0, 8)} after error — retry can route`);
      }
    } catch (releaseErr) {
      console.error(`[routeCall] failed to release claim for call=${callId.slice(0, 8)}:`, String((releaseErr as Error)?.message ?? releaseErr));
    }
    throw err;
  }
}

export type NoAnswerReason = "timeout" | "rejected" | "agent_ended";

/**
 * Shared failover for a ringing call whose agent will not pick up.
 * Cancels the ringing agent leg (no phantom ring), tells that agent the call
 * moved on, then either re-routes to the next eligible agent (excluding
 * everyone already tried) or — once campaign.max_ring_attempts is hit —
 * hangs up the caller and marks the call missed.
 */
export async function handleNoAnswer(callId: string, reason: NoAnswerReason, client?: PoolClient) {
  const call = await calls.findById(callId, undefined, client);
  if (!call || call.state !== "ringing") return null;
  const provider = getTelephonyProvider(call.provider);
  const campaign = await campaigns.findById(call.campaign_id, call.agency_id, client).catch(() => null);
  const maxAttempts = campaign?.max_ring_attempts ?? 2;
  const snapshot = (call.routing_snapshot ?? {}) as Record<string, unknown>;
  const tried = new Set<string>((call.routing_snapshot?.triedAgentIds as string[] | undefined) ?? []);
  if (call.agent_id) tried.add(call.agent_id);

  // The agent leg is done ringing — cancel it so the agent isn't left with a phantom ring.
  if (call.provider_agent_call_id) {
    try {
      await provider.cancel({ providerAttemptId: call.provider_agent_call_id });
    } catch (e: any) {
      console.error(`[handleNoAnswer] cancel agent leg failed for call=${call.id.slice(0, 8)}: ${e?.message ?? e}`);
    }
  }

  // Tell the previous agent the call moved on so their softphone clears.
  if (call.agent_id) {
    const agent = await agents.findById(call.agent_id).catch(() => null);
    if (agent?.membership_id) {
      publishCallEvent(agent.membership_id, "call:ended", { callId: call.id });
    }
  }

  const nextSnapshot = { ...snapshot, triedAgentIds: [...tried], noAnswerReason: reason };

  if (tried.size >= maxAttempts) {
    // Out of attempts — hang up the (already answered) caller leg and miss it.
    try {
      await provider.cancel({ providerAttemptId: call.provider_call_id });
    } catch (e: any) {
      console.error(`[handleNoAnswer] cancel caller leg failed for call=${call.id.slice(0, 8)}: ${e?.message ?? e}`);
    }
    const finalClaim = await calls.claimState(call.id, "ringing", "missed", call.agency_id, {
      ended_at: new Date().toISOString(),
      routing_snapshot: nextSnapshot,
    }, client);
    if (!finalClaim) return null; // another actor already moved the call — nothing to do
    return { rerouted: false, attempts: tried.size, reason };
  }

  // Re-route to the next eligible agent, excluding everyone already tried.
  // Atomic claim: with overlapping failovers (timeout sweep + agent hangup +
  // reject) only the claim winner proceeds to re-dial; losers return null.
  const claimed = await calls.claimState(call.id, "ringing", "routing", call.agency_id, {
    agent_id: null,
    provider_agent_call_id: null,
    routing_snapshot: nextSnapshot,
  }, client);
  if (!claimed) return null;
  // Re-route means another full wait cycle for the caller — replay the
  // holding message so the second wait isn't dead silence either.
  try {
    const provider = getTelephonyProvider(call.provider);
    if (provider.speak) {
      void provider
        .speak({ callId: call.provider_call_id, text: "Please continue to hold while we connect you to a specialist." })
        .catch(() => {});
    }
  } catch { /* best-effort */ }
  const result = await routeCall(call.id, { client, excludeAgentIds: [...tried] });
  return { rerouted: true, attempts: tried.size, reason, result };
}

export interface FinalizeMarketplace {
  revenue_cents: number | null;
  cost_cents: number | null;
  margin_cents: number | null;
  qualified: boolean;
  reason: string | null;
}

/**
 * Settle the C7 verdict for a call through the ONE writer
 * (`ensureBufferCharge`).
 *
 * `finalizeCall` used to decide the verdict ITSELF: it rounded the
 * connected duration to whole seconds and wrote the terminal `not_crossed`
 * when the rounded value was `<= buffer_seconds`. That disagreed with the
 * charge, which compares the EXACT elapsed time (`elapsed >= buffer_seconds`),
 * so a call that ran 30.1s against a 30-second buffer was marked
 * `not_crossed` — never charged, never revealed, and the number stayed
 * masked for good. At exactly 30.000s the `<=` was wrong in the other
 * direction.
 *
 * The verdict now belongs to `ensureBufferCharge`, which measures the
 * elapsed time with the DATABASE's clock and uses the same expression the
 * sweep and the calls list use.
 *
 * A failure here must never fail the call: the verdict stays `pending`, the
 * sweep picks it up, and the agency is still billed. That is why the error
 * is logged and swallowed.
 */
async function settleBufferVerdict(callId: string, client?: PoolClient): Promise<void> {
  try {
    if (client) {
      // The caller's transaction may still hold the call row lock (the
      // inline finalize runs inside the webhook transaction that claimed
      // "ended"), so the settle MUST join that transaction — a separate one
      // would block on the row lock and deadlock. The SAVEPOINT keeps a
      // failed settle from aborting the caller's transaction.
      await client.query("SAVEPOINT c7_buffer_settle");
      try {
        await ensureBufferCharge(callId, { client });
        await client.query("RELEASE SAVEPOINT c7_buffer_settle");
      } catch (e) {
        await client.query("ROLLBACK TO SAVEPOINT c7_buffer_settle").catch(() => {});
        throw e;
      }
    } else {
      await ensureBufferCharge(callId);
    }
  } catch (e: any) {
    console.error(JSON.stringify({
      event: "buffer_charge_finalize_failed",
      callId: callId.slice(0, 8),
      error: String(e?.message ?? e),
    }));
  }
}

export async function finalizeCall(callId: string, client?: PoolClient) {
  const call = await calls.findById(callId, undefined, client);
  if (!call || call.state !== "ended") return null;

  // PHASE C7: the call is in the `ended` state with `ended_at` set, so the
  // buffer verdict is settled HERE — before the agency's billing transaction
  // — and it is settled by `ensureBufferCharge`, the only writer of the
  // verdict. The elapsed time it measures is deterministic for an ended call
  // (`ended_at - connected_at`), so a settle that failed earlier reaches the
  // same verdict when it is retried.
  await settleBufferVerdict(call.id, client);

  const campaign = await campaigns.findById(call.campaign_id).catch(() => null);
  const bidOverride = await bidOverrides.findLatest(call.campaign_id).catch(() => null);
  const bufferSeconds = campaign?.buffer_seconds ?? 30;
  // Manual bid override applies immediately (client Q2/Q4): admin bid wins over the campaign price.
  const pricePerSecondCents = bidOverride?.price_cents ?? campaign?.price_cents ?? 10;
  const minConnectedSeconds = campaign?.min_connected_seconds ?? 0;

  const connectedSeconds = call.connected_at && call.ended_at
    ? Math.round((new Date(call.ended_at).getTime() - new Date(call.connected_at).getTime()) / 1000)
    : 0;

  // Confirmed disposition → payout instead of per-second billing
  const disposition = await dispositions.findByCallId(call.id);
  let dispositionAmountCents = 0;
  if (disposition?.admin_confirmed) {
    const payouts = await dispositionPayouts.findByAgency(call.agency_id);
    dispositionAmountCents = payouts.find((p) => p.outcome === disposition.outcome)?.amount_cents ?? 0;
  }
  const dispositionBased = Boolean(disposition?.admin_confirmed);

  let totalCents = 0;
  if (dispositionBased) {
    totalCents = dispositionAmountCents;
  } else if (connectedSeconds < minConnectedSeconds) {
    totalCents = 0;
  } else {
    totalCents = calculateBilling(connectedSeconds, bufferSeconds, pricePerSecondCents).totalCents;
  }

  // Marketplace economics (P1.5 — REPORTING ONLY, never re-bills).
  // Revenue = winning offer's effective bid, cost = its effective payout
  // (override wins in both; strict nulls — no fabricated defaults), margin =
  // revenue - cost. Duration-billed calls below min_connected_seconds earn
  // nothing (explicit zeros); disposition-based calls keep their own payout
  // economics (margin null). Persisted into qualification_snapshot inside the
  // invoice-winner branch below, so redelivery never double-records.
  const effectiveBid = bidOverride?.price_cents ?? campaign?.price_cents ?? null;
  const effectivePayout = bidOverride?.payout_cents ?? campaign?.max_publisher_payout_cents ?? null;
  let marketplace: FinalizeMarketplace;
  if (dispositionBased) {
    marketplace = { revenue_cents: null, cost_cents: null, margin_cents: null, qualified: false, reason: "disposition_based" };
  } else if (effectiveBid == null || effectivePayout == null) {
    marketplace = { revenue_cents: null, cost_cents: null, margin_cents: null, qualified: false, reason: "unconfigured" };
  } else if (connectedSeconds < minConnectedSeconds) {
    marketplace = { revenue_cents: 0, cost_cents: 0, margin_cents: 0, qualified: false, reason: "below_min_connected" };
  } else {
    marketplace = { revenue_cents: effectiveBid, cost_cents: effectivePayout, margin_cents: effectiveBid - effectivePayout, qualified: true, reason: null };
  }

  return transaction(async (client) => {
    // Serialize agency-money writers (this charge vs transfers): without it,
    // simultaneous finalizes all pass the balance gate below and drive the
    // wallet negative.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`agency-funds:${call.agency_id}`]);

    // LOCK ORDER (global, every money path follows it):
    //
    //     agency-funds:<agency>  ->  AGENCY pot  ->  AGENT pot
    //
    // The AGENCY pot lock is taken HERE, before anything else in this
    // transaction. Phase C7 removed the AGENT pot lock from this path: the
    // agent's payment is the buffer-crossing reveal (`buffer-charge.ts`),
    // which touches only the agent's pot and therefore cannot form a cycle
    // with this path. `wallet-transfers` writes the agency debit first and
    // the agent credit second, so it takes the agency pot lock before the
    // agent pot lock too. With both paths in the same order, two transactions
    // that touch the same pair of pots can never deadlock (a cycle would need
    // one path to take agent-then-agency and the other agency-then-agent).
    //
    // The lock is the one every writer of that pot shares — the ledger
    // triggers take it too — so the balance read further down and the
    // charge that follows it are one atomic unit.
    await walletEntries.lockPot(call.agency_id, null, client);

    // IDEMPOTENCY ANCHOR: only the first finalize per call creates the invoice.
    // Every money movement below runs exclusively inside this winner branch, so
    // duplicate/redelivered finalize jobs can never double-bill.
    const invoiceResult = await client.query(
      `INSERT INTO app.invoices (agency_id, call_id, total_cents, currency, status)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (call_id) DO NOTHING
       RETURNING *`,
      [call.agency_id, call.id, totalCents, "USD", "paid"],
    );

    if (invoiceResult.rows.length === 0) {
      return { skipped: true, reason: "already_finalized", totalCents, connectedSeconds, marketplace };
    }
    const invoice = invoiceResult.rows[0];

    // PHASE C7: the C7 verdict is NOT written here. `ensureBufferCharge` is
    // the only writer of it (it ran above, before this transaction), because
    // this path used to decide the verdict from a ROUNDED duration and could
    // permanently mark a crossed call as `not_crossed` — no charge, no
    // allowance consumed, and the caller ID masked forever.

    // Marketplace margin record (P1.5): jsonb merge inside the winner branch
    // only — redelivery skips above and never double-records.
    await client.query(
      `UPDATE app.calls
          SET qualification_snapshot = COALESCE(qualification_snapshot, '{}'::jsonb) || $2::jsonb
        WHERE id = $1 AND agency_id = $3`,
      [call.id, JSON.stringify({ marketplace }), call.agency_id],
    );
    console.log(JSON.stringify({
      event: "finalize_marketplace",
      callId: call.id,
      campaignId: call.campaign_id,
      revenue_cents: marketplace.revenue_cents,
      cost_cents: marketplace.cost_cents,
      margin_cents: marketplace.margin_cents,
      qualified: marketplace.qualified,
      reason: marketplace.reason,
    }));

    // The AGENT is not charged here (Phase C7). Their per-call payment is
    // the buffer-crossing reveal — one atomic event, one payment, and the
    // reveal is impossible without it. See `buffer-charge.ts`.

    // Balance gate only for per-second charges. Never throws: an underfunded
    // agency gets a failed invoice and a terminal call — no rollback, no retry loop.
    if (!dispositionBased && totalCents > 0) {
      // The agency POT's lock is ALREADY held (taken at the top of this
      // transaction, before the agent pot lock — see LOCK ORDER above), so
      // this read and the charge below are atomic: no concurrent writer (an
      // admin debit, a transfer) can change the balance in between and
      // leave the agency pot overdrawn.
      const balanceResult = await client.query(
        "SELECT COALESCE(SUM(amount_cents), 0) as balance FROM app.wallet_entries WHERE agency_id = $1 AND agent_id IS NULL",
        [call.agency_id],
      );
      const balance = Number(balanceResult.rows[0]?.balance ?? 0);
      if (balance < totalCents) {
        await client.query(
          "UPDATE app.invoices SET status = 'failed' WHERE id = $1",
          [invoice.id],
        );
        return {
          invoice: { ...invoice, status: "failed" },
          totalCents,
          connectedSeconds,
          bufferSeconds,
          marketplace,
          insufficientBalance: true,
        };
      }
    }

    if (dispositionBased && totalCents > 0) {
      await client.query(
        `INSERT INTO app.wallet_entries (agency_id, type, amount_cents, currency, call_id, provider_reference, idempotency_key)
         VALUES ($1, $2::app.ledger_type, $3, $4, $5, $6, $7)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [call.agency_id, "disposition_payout", totalCents, "USD", call.id, `disposition_${disposition!.id}`, `payout_${disposition!.id}`],
      );
    } else if (totalCents > 0) {
      await client.query(
        `INSERT INTO app.wallet_entries (agency_id, type, amount_cents, currency, call_id, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [call.agency_id, "charge", -totalCents, "USD", call.id, `charge_${call.id}`],
      );
    }

    return { invoice, totalCents, connectedSeconds, bufferSeconds, dispositionBased, marketplace };
  });
}

/**
 * PHASE C7 — the agent is NO LONGER charged here.
 *
 * The agent's per-call payment is the BUFFER-CROSSING reveal (the atomic
 * event in `buffer-charge.ts`): the wallet pays and the caller ID is
 * revealed in ONE transaction, at the moment the call crosses the campaign's
 * buffer. A second, end-of-call charge would mean paying twice for one
 * call, and it would charge an agent for a reveal they may never have seen.
 *
 * The subscription's allowance counting moved with it: it is now consumed by
 * the same atomic event, in the same transaction (plan decision D1/D6).
 *
 * The agency's per-second billing, the invoice and the disposition payout
 * are UNTOUCHED — they are the buyer's money, not the agent's.
 */

export async function acceptCall(callId: string) {
  const startedAt = Date.now();
  let call = await calls.findById(callId);
  if (!call) return null;
  if (call.state !== "ringing") return call;
  // Claim ringing->accepted FIRST: concurrent accepts (double-click,
  // multi-instance route Accept, redelivered requests) converge here — losers
  // return without spawning twin bridge loops or resurrecting terminal calls.
  const accepted = await calls.claimState(callId, "ringing", "accepted", call.agency_id).catch(() => null);
  if (!accepted) {
    const current = await calls.findById(callId).catch(() => null);
    console.log(`[acceptCall] call=${callId.slice(0, 8)} accept-claim lost (state: ${current?.state ?? "gone"}) — already handled`);
    return current;
  }
  call = accepted;
  const provider = getTelephonyProvider(call.provider);
  const agentCallId = call.provider_agent_call_id;
  console.log(`[acceptCall] call=${callId.slice(0,8)} state=${call.state} agentCallId=${agentCallId?.slice(0,12)??"null"} provider_call_id=${call.provider_call_id.slice(0,12)}`);
  // Move to connecting BEFORE bridging: the agent-leg `connected` webhook
  // transitions connecting->connected on answer, which both signals pickup
  // and keeps the machine honest (ringing->accepted->connecting->connected).
  // Claim lost = the call already moved on — stop without touching it.
  const connecting = await calls.claimState(callId, "accepted", "connecting", call.agency_id).catch(() => null);
  if (!connecting) {
    const current = await calls.findById(callId).catch(() => null);
    console.log(`[acceptCall] call=${callId.slice(0, 8)} connecting-claim lost (state: ${current?.state ?? "gone"}) — already handled`);
    return current;
  }
  call = connecting;
  // NOTE (2026-10-02): a browser-no-invite fast-fail lived here briefly and
  // was reverted the same day — the beacon proved INVITEs arrive ~instantly
  // but AFTER the accept POST fires, so "no SDK call at accept instant" is
  // normal, not proof of failed delivery. The tab answers late INVITEs via
  // the late-answer effect (softphone) and this loop bridges on arrival.
  if (agentCallId) {
    // The agent leg is OUTBOUND from Telnyx's view (we dialed the agent), so
    // only the agent's device can answer it — a server-side answer() always
    // 422s (90102) and is pure noise. Two phases instead of a blind retry
    // storm (which sprayed 90034 "not answered yet" lines into every log):
    //   1. WAIT for answer evidence (agent_answered_at stamp or a terminal
    //      state), polling silently — zero Telnyx calls, zero log lines.
    //   2. BRIDGE, at most 3 tries. A 90034 here only means the stamp raced
    //      the media; anything else fails straight to the missed path.
    // Total window stays ~8s, well under the ring timeout.
    const BRIDGE_WINDOW_MS = 8000;
    const ANSWER_WAIT_MS = 6000;
    const ANSWER_POLL_MS = 200;
    const BRIDGE_ATTEMPTS = 3;
    const isTerminalState = (s: string | undefined) =>
      s === "ended" || s === "missed" || s === "failed" || s === "cancelled";
    const deadline = Date.now() + BRIDGE_WINDOW_MS;
    let bridged = false;
    let stopped = false;
    let lastErr: string | null = null;
    const answerDeadline = Date.now() + ANSWER_WAIT_MS;
    while (Date.now() < answerDeadline && Date.now() < deadline && !stopped) {
      await new Promise((r) => setTimeout(r, ANSWER_POLL_MS));
      call = await calls.findById(callId).catch(() => null) ?? call;
      if (!call || isTerminalState(call.state)) {
        stopped = true;
        break;
      }
      const snap = (call.routing_snapshot ?? {}) as Record<string, unknown>;
      if (snap.agent_answered_at || call.state === "connected") break;
    }
    for (let attempt = 1; attempt <= BRIDGE_ATTEMPTS && !bridged && !stopped; attempt++) {
      try {
        if (attempt === 1) console.log(`[acceptCall] bridging agent=${agentCallId.slice(0, 12)} to caller=${call.provider_call_id.slice(0, 12)}`);
        const bridgeStart = Date.now();
        await provider.bridge({ callId: call.provider_call_id, providerAttemptId: agentCallId });
        console.log(`[acceptCall] bridge succeeded in ${Date.now() - bridgeStart}ms (accept total ${Date.now() - startedAt}ms)`);
        // Cut the holding message tail so it never talks over the agent's
        // greeting on instant bridges. Fire-and-forget (never on the hot path).
        try {
          void provider.stopAudio?.({ callId: call.provider_call_id })?.catch(() => {});
        } catch { /* best-effort */ }
        bridged = true;
      } catch (e: any) {
        const msg = String(e?.message ?? e);
        lastErr = msg;
        const isNotAnsweredYet = msg.includes("90034") || msg.includes("not been answered") || msg.includes("Call not answered");
        if (!isNotAnsweredYet) break; // leg gone or other fatal — straight to missed path
        if (attempt < BRIDGE_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, 500));
          call = await calls.findById(callId).catch(() => null) ?? call;
          if (!call || isTerminalState(call.state)) stopped = true;
        }
      }
    }
    if (!bridged) {
      const msg = lastErr ?? "unknown bridge error";
      const isNotAnsweredYet = msg.includes("90034") || msg.includes("not been answered") || msg.includes("Call not answered");
      if (!isNotAnsweredYet) {
        console.error(`[acceptCall] bridge FAILED for call=${callId.slice(0, 8)} after ${Date.now() - startedAt}ms: ${msg}`);
      } else {
        console.warn(`[acceptCall] agent never answered for call=${callId.slice(0, 8)} — marking missed`);
      }
      // One of the legs is gone (e.g. originator cancelled) — hang up both and finalize as missed.
      try { await provider.cancel({ providerAttemptId: call.provider_call_id }); } catch {}
      try { await provider.cancel({ providerAttemptId: agentCallId }); } catch {}
      await calls.updateState(call.id, "missed", call.agency_id, { ended_at: new Date().toISOString() });
      if (call.agent_id) {
        const agent = await agents.findById(call.agent_id).catch(() => null);
        if (agent?.membership_id) {
          publishCallEvent(agent.membership_id, "call:ended", { callId: call.id });
        }
      }
      return null;
    }
  } else {
    console.error(`[acceptCall] no agent leg for call=${callId.slice(0,8)} — hanging up caller`);
    try { await provider.cancel({ providerAttemptId: call.provider_call_id }); } catch {}
    await calls.updateState(call.id, "failed", call.agency_id, { ended_at: new Date().toISOString() });
    return null;
  }
  // Claim connecting->connected: if the call moved on mid-bridge (caller hung
  // up, failover claimed), do NOT resurrect it back to connected. EXCEPTION:
  // the agent-leg `answered` webhook often wins this exact race (it flips the
  // state the moment the device picks up, before our bridge POST returns) —
  // the call IS connected and the agent's softphone still needs its
  // call:connected event, or the popup spins on "connecting" forever while
  // both sides talk. So: connected-anyhow still publishes + records.
  const connected = await calls.claimState(call.id, "connecting", "connected", call.agency_id, {
    connected_at: new Date().toISOString(),
  }).catch(() => null);
  if (!connected) {
    const current = await calls.findById(callId).catch(() => null);
    if (current?.state !== "connected") {
      console.warn(`[acceptCall] bridge won but call=${callId.slice(0, 8)} already moved to ${current?.state ?? "gone"} — not resurrecting`);
      return current;
    }
    console.log(`[acceptCall] bridge won, call=${callId.slice(0, 8)} already connected via agent-leg webhook — publishing connected`);
    call = current;
  } else {
    call = connected;
  }
  if (call.agent_id) {
    const agent = await agents.findById(call.agent_id).catch(() => null);
    if (agent?.membership_id) {
      publishCallEvent(agent.membership_id, "call:connected", { callId: call.id });
    }
  }
  // Phase C7: the buffer-crossing reveal+deduction event. Scheduled at
  // connected_at + the campaign's buffer_seconds. Best effort — the worker's
  // sweep is the safety net if the queue is unreachable, and the charge
  // itself is idempotent (a duplicate job is a no-op).
  await enqueueBufferCharge(call.id).catch((e: any) => {
    console.error(`[acceptCall] buffer-charge enqueue failed: ${e?.message ?? e}`);
  });
  // Programmatic recording: the Telnyx-portal "record all calls" toggle is
  // off (zero recording webhooks ever received), so start dual-channel mp3
  // here when the campaign wants it — otherwise Recordings stays empty
  // forever. Recording auto-finalizes at hangup → recording.saved webhook →
  // the existing store flow. Fire-and-forget, never blocks the connect path.
  try {
    const campaign = await campaigns.findById(call.campaign_id).catch(() => null);
    if (campaign && campaign.record_calls !== false && provider.startRecording) {
      void provider.startRecording({ callId: call.provider_call_id }).catch((e: unknown) => {
        console.error(`[acceptCall] startRecording failed for call=${callId.slice(0, 8)}: ${(e as Error)?.message ?? e}`);
      });
    }
  } catch { /* best-effort */ }
  return call;
}

export async function rejectCall(callId: string) {
  const call = await calls.findById(callId);
  if (!call || call.state !== "ringing") return null;
  // Server-side reject: cancel the agent leg and fail over to the next agent
  // (or hang up the caller once attempts are exhausted).
  return handleNoAnswer(callId, "rejected");
}

export async function hangupCall(callId: string) {
  const call = await calls.findById(callId);
  // Manual hangup works from any live leg state (ringing, bridge window,
  // connected) — terminal rows stay no-ops.
  if (!call || isTerminal(call.state as any)) return null;
  const provider = getTelephonyProvider(call.provider);
  // Cancel every leg we know about — no phantom rings, no dead-air survivors.
  if (call.provider_agent_call_id) {
    try { await provider.cancel({ providerAttemptId: call.provider_agent_call_id }); } catch { /* already gone */ }
  }
  try { await provider.cancel({ providerAttemptId: call.provider_call_id }); } catch { /* already gone */ }
  await calls.updateState(call.id, "ended", call.agency_id, {
    ended_at: new Date().toISOString(),
  });
  if (call.agent_id) {
    const agent = await agents.findById(call.agent_id);
    if (agent?.membership_id) {
      publishCallEvent(agent.membership_id, "call:ended", { callId: call.id });
    }
  }
  const billing = await finalizeCall(call.id);
  return { call, billing };
}
