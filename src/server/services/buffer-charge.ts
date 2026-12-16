import type { PoolClient } from "pg";
import { transaction, query, queryOne } from "@/server/db";
import {
  agentSubscriptions,
  bidOverrides,
  walletEntries,
} from "@/server/repositories";
import {
  BUFFER_CROSSED_SQL,
  CONNECTED_ELAPSED_SECONDS_SQL,
  DEFAULT_BUFFER_SECONDS,
} from "@/server/services/buffer-boundary";

/**
 * C7 — the post-buffer caller-ID deduction.
 *
 * THE CONTRACT (docs/client/CLIENT_DECISIONS_2026-12-10.md §2):
 *
 *   "the 19 dollars will only be deducted from the wallet after the 30
 *    seconds crossed and the caller ID will be revealed"
 *
 *   "Under any circumstances if the client has less balance … then he should
 *    be out of routing"
 *
 *   "A blocked reveal writes no ledger row."
 *
 * So the reveal and the deduction are ONE ATOMIC EVENT, and the reveal is
 * IMPOSSIBLE without the deduction.
 *
 * HOW THAT IS GUARANTEED
 * -----------------------
 * The event's VERDICT is persisted on the call (`app.calls.caller_reveal_state`,
 * migration 0090). The money path writes it; the reveal gate reads it. Both
 * halves read the same fact, so they cannot disagree:
 *
 *   charged     — the wallet paid. The reveal is unlocked. A ledger row exists.
 *   blocked     — the wallet was short. The reveal stays masked. NO ledger row.
 *   free        — nothing to pay. The reveal is unlocked. NO ledger row.
 *   not_crossed — the call ended before the buffer. The reveal stays masked.
 *
 * THE LOCK ORDER
 * --------------
 * This path touches ONLY the agent's pot, so it takes ONLY the agent pot
 * lock. Every other money path takes `agency-funds` -> AGENCY pot -> AGENT
 * pot; a path that never takes an agency lock cannot form a cycle with
 * them, so it cannot deadlock. The balance read and the charge that
 * follows it are one atomic unit, so two concurrent buffer crossings can
 * never both spend the same money.
 *
 * IDEMPOTENCY
 * -----------
 * Two independent anchors:
 *   1. the `caller_reveal_state` guard — the verdict is written with
 *      `WHERE caller_reveal_state = 'pending'`, so the second writer sees
 *      no row and reports `already_decided`;
 *   2. the unique `idempotency_key` (`agent_buffer_charge_<callId>`) on the
 *      ledger row.
 * A retried job, a duplicated worker, and the on-demand read path can all
 * call this function safely.
 *
 * ONE WRITER, ONE CLOCK
 * ---------------------
 * This function is the ONLY writer of a C7 verdict. `finalizeCall` routes
 * its verdict through here instead of deciding it on its own (it used to
 * write `not_crossed` from a ROUNDED duration, which permanently poisoned a
 * call that had crossed its buffer).
 *
 * The elapsed connected time is measured by the DATABASE (`buffer-boundary
 * .ts`), and the sweep and the calls list use the SAME expression and the
 * SAME `>=` comparison, so the three readers of "has this call crossed its
 * buffer?" can never disagree.
 */

/** The persisted verdict (migration 0090). */
export type CallerRevealState =
  | "legacy"
  | "pending"
  | "charged"
  | "blocked"
  | "free"
  | "not_crossed";

/** The states that unlock the reveal for the assigned agent. */
export const REVEAL_UNLOCKED_STATES: readonly CallerRevealState[] = ["charged", "free"];

/** The legacy flat charge for a call with no campaign price (cents). */
export const LEGACY_UNPRICED_CHARGE_CENTS = 100;

/**
 * The price a WALLET-ONLY agent must be able to cover for one call.
 *
 * ONE rule, used by EVERY path that decides whether an agent can afford a
 * call: the routing gate (`call-orchestrator.ts`), the Go-Online gate
 * (`agent-funding.ts`) and the charge itself (below).
 *
 * It exists because those three paths used to disagree: routing fell back to
 * **10 cents** for an unpriced campaign while the charge fell back to **100
 * cents**, so an agent with 10 cents was routed to a call that then cost them
 * $1 — and the reveal was blocked after they had already handled it. The
 * fallback is now the same number everywhere.
 *
 * A campaign with a REAL price uses it. An unpriced campaign (or a price of
 * zero) costs the legacy flat amount.
 */
export function walletPriceCents(priceCents: number | null): number {
  if (priceCents !== null && priceCents > 0) return priceCents;
  return LEGACY_UNPRICED_CHARGE_CENTS;
}

/** The idempotency anchor of the buffer charge. Unique per call. */
export function bufferChargeKey(callId: string): string {
  return `agent_buffer_charge_${callId}`;
}

/** The provider reference that marks a ledger row as a C7 buffer charge. */
export const BUFFER_CHARGE_REFERENCE = "buffer-crossing";

export type BufferChargeOutcome =
  /** The buffer has not elapsed yet — nothing was decided. */
  | { status: "not_crossed" }
  /** The call ended before the buffer elapsed — the number stays masked. */
  | { status: "ended_before_buffer" }
  /** Nobody was assigned to the call. */
  | { status: "no_agent" }
  /** Nothing to pay (an unpriced call with a subscription, or a postpaid agency). */
  | { status: "free"; reason: "subscription" | "postpaid" | "unpriced"; balanceCents: number }
  /** The wallet paid. The reveal is unlocked. */
  | { status: "charged"; cents: number; balanceAfter: number }
  /** The wallet was short. The number stays masked and NO row was written. */
  | { status: "blocked"; requiredCents: number; balanceCents: number }
  /** The verdict was already decided (a retried job, or a duplicate worker). */
  | { status: "already_decided"; state: CallerRevealState };

interface ChargeContext {
  callId: string;
  agentId: string;
  /** The agent's OWN agency — the pot the money moves in and out of. */
  ownerAgencyId: string;
  /** The campaign's per-call price, or null when the campaign has none. */
  priceCents: number | null;
  bufferSeconds: number;
  agencyPostpaid: boolean;
  connectedSeconds: number;
}

/**
 * The charge the rules call for, in cents.
 *
 * - a PRICED call costs the campaign's per-call price — all of it, or the
 *   reveal is blocked (there are no partial charges any more: see the plan's
 *   decision D2);
 * - an UNPRICED call costs the legacy flat amount, unless a subscription
 *   covers it.
 *
 * A SUBSCRIPTION COVERS THE CALL (plan decision D6). This is the ONE place
 * C7 changes an existing money rule, and it is recorded as a decision:
 *
 *   Today's rule is "qualified calls debit the campaign price ON TOP of
 *   allowance counting", but the ROUTING gate treats a subscriber as
 *   eligible REGARDLESS of the wallet (`walletEligible = … || hasSub`). If
 *   C7 blocked a subscriber's reveal for an empty wallet, an agent could
 *   ring a call and be shown nothing — the routing gate and the reveal gate
 *   would disagree. So the PLAN pays for the call: the wallet is not
 *   charged, the reveal is allowed, and the allowance is counted (in the
 *   same transaction, by `ensureBufferCharge`).
 */
export function chargeCentsFor(ctx: {
  priceCents: number | null;
  hasSubscription: boolean;
  agencyPostpaid: boolean;
}): number {
  if (ctx.agencyPostpaid) return 0;
  if (ctx.hasSubscription) return 0;
  return walletPriceCents(ctx.priceCents);
}

/**
 * Read everything the decision needs, inside the caller's transaction.
 *
 * Everything is read through the SAME client so the decision is made from
 * one snapshot.
 *
 * THE ELAPSED TIME AND THE BOUNDARY BOTH COME FROM THE DATABASE (see
 * `buffer-boundary.ts`) — never from the app server's clock. An ENDED call
 * is measured to `ended_at` (deterministic: the same verdict on every
 * retry), a LIVE call to `NOW()`.
 *
 * The elapsed time used to be computed in JavaScript from the app server's
 * clock and rounded to whole seconds. Two things were wrong with that:
 *
 *   1. the app clock and the database clock can disagree, so the charge
 *      could run BEFORE the buffer had really elapsed (early reveal), and
 *      the sweep (which uses PostgreSQL's `NOW()`) could select a call the
 *      service then called "not crossed";
 *   2. rounding to whole seconds made 30.1s look like 30s, and the
 *      comparison was `<=`, so a call that crossed the buffer was judged
 *      "not crossed" — and, once the call had ended, that verdict was
 *      written as the TERMINAL `not_crossed`: never charged, never revealed.
 *
 * The boundary is now the SAME expression the sweep and the calls list use
 * (`elapsed >= buffer_seconds`).
 */
async function loadContext(
  callId: string,
  client: PoolClient,
): Promise<
  | ChargeContext
  | { status: "not_crossed" | "ended_before_buffer" | "no_agent" | "missing" | "already_decided"; state?: CallerRevealState }
> {
  const call = await queryOne<{
    id: string;
    agent_id: string | null;
    campaign_id: string;
    connected_at: string | null;
    ended_at: string | null;
    caller_reveal_state: CallerRevealState;
    price_cents: number | null;
    buffer_seconds: number | null;
    elapsed_seconds: number | null;
    buffer_crossed: boolean | null;
  }>(
    `SELECT c.id, c.agent_id, c.campaign_id, c.connected_at, c.ended_at, c.caller_reveal_state,
            camp.price_cents,
            COALESCE(camp.buffer_seconds, ${DEFAULT_BUFFER_SECONDS}) AS buffer_seconds,
            ${CONNECTED_ELAPSED_SECONDS_SQL} AS elapsed_seconds,
            ${BUFFER_CROSSED_SQL} AS buffer_crossed
       FROM app.calls c
       LEFT JOIN app.campaigns camp ON camp.id = c.campaign_id
      WHERE c.id = $1 AND c.deleted_at IS NULL`,
    [callId],
    client,
  );
  if (!call) return { status: "missing" };

  // Already decided? Nothing to do — and nothing may be done twice.
  if (call.caller_reveal_state !== "pending") {
    return { status: "already_decided", state: call.caller_reveal_state };
  }

  if (!call.agent_id) return { status: "no_agent" };
  if (!call.connected_at) return { status: "not_crossed" };

  const bufferSeconds = Number(call.buffer_seconds ?? DEFAULT_BUFFER_SECONDS);
  const elapsedSeconds = Number(call.elapsed_seconds ?? 0);

  // The buffer has not elapsed yet: the event has not happened. The boundary
  // is EXACT and it is decided by the DATABASE, with the SAME expression and
  // the SAME comparison the sweep's query makes (see
  // `findPendingBufferCalls`): `elapsed >= buffer_seconds`.
  if (!call.buffer_crossed) {
    // A call that ENDED before the buffer will never cross it.
    if (call.ended_at) return { status: "ended_before_buffer" };
    return { status: "not_crossed" };
  }

  const override = await bidOverrides.findLatest(call.campaign_id, client);
  const priceCents = override?.price_cents ?? call.price_cents ?? null;

  const agent = await queryOne<{ agency_id: string | null }>(
    `SELECT agency_id FROM app.agents WHERE id = $1`,
    [call.agent_id],
    client,
  );
  const ownerAgencyId = agent?.agency_id ?? "";

  const agencyPostpaid = await queryOne<{ postpaid_bypass: boolean }>(
    `SELECT postpaid_bypass FROM app.agencies WHERE id = $1`,
    [ownerAgencyId],
    client,
  ).then((r) => r?.postpaid_bypass === true);

  return {
    callId: call.id,
    agentId: call.agent_id,
    ownerAgencyId,
    priceCents,
    bufferSeconds,
    agencyPostpaid,
    connectedSeconds: elapsedSeconds,
  };
}

/**
 * Apply the buffer-crossing charge to ONE call.
 *
 * Idempotent. Safe to call from the delayed worker job, from the on-demand
 * read path, from `finalizeCall` and from a retry of any of them.
 *
 * `client` lets a caller own the transaction (the read path does not own
 * one — it calls this without a client and gets its own).
 */
export async function ensureBufferCharge(
  callId: string,
  opts: { client?: PoolClient } = {},
): Promise<BufferChargeOutcome> {
  const run = async (client: PoolClient): Promise<BufferChargeOutcome> => {
    const ctx = await loadContext(callId, client);
    if ("status" in ctx) {
      if (ctx.status === "already_decided") {
        return { status: "already_decided", state: ctx.state ?? "pending" };
      }
      if (ctx.status === "ended_before_buffer") {
        // The call ended before the buffer: the number stays masked and NO
        // ledger row is written. Persist the verdict so the reconciliation
        // judge knows this call was decided under the C7 rules.
        //
        // This is the ONLY place that writes a C7 verdict (`finalizeCall`
        // routes its verdict through this function too), so the money path
        // and the reveal gate can never disagree.
        await client.query(
          `UPDATE app.calls
              SET caller_reveal_state = 'not_crossed', buffer_charge_cents = 0
            WHERE id = $1 AND caller_reveal_state = 'pending'`,
          [callId],
        );
        return { status: "ended_before_buffer" };
      }
      if (ctx.status === "no_agent") {
        // NOBODY IS ASSIGNED YET — this is NOT a decision.
        //
        // A call is assigned and connected later (the agent accepts it), and
        // THAT is when the buffer crossing happens. Writing a terminal
        // verdict here would poison the call forever: the state would no
        // longer be `pending`, so the real crossing would see
        // `already_decided` and the agent would never be charged and the
        // caller ID would stay masked permanently.
        //
        // So `no_agent` leaves the call `pending`. The queue is enqueued
        // again when the call is accepted (`acceptCall`), and the worker's
        // sweep picks up anything the queue missed.
        return { status: "no_agent" };
      }
      if (ctx.status === "missing") return { status: "no_agent" };
      return { status: "not_crossed" };
    }

    // The agent's pot lock — the SAME lock every money path takes, so the
    // balance read below and the charge that follows are one atomic unit.
    await walletEntries.lockPot(ctx.ownerAgencyId, ctx.agentId, client);

    // Re-read the balance UNDER the lock. The context read above happened
    // before the lock was granted.
    const balance = await walletEntries.sumByAgent(ctx.agentId, client);

    // The plan is re-read UNDER the lock as well, and this time it is read
    // FOR UPDATE.
    //
    // The subscription used to be read BEFORE the lock was granted, so two
    // concurrent crossings for the same agent both saw the same active plan
    // — even when only ONE allowance was left. Both then decided "the plan
    // covers this call", both were free, and `calls_used` was pushed past
    // `call_allowance`.
    //
    // Under the lock the second crossing sees the allowance the first one
    // just consumed (the `FOR UPDATE` re-checks the row after the blocking
    // transaction commits), so it falls back to the wallet decision.
    const subscription = await agentSubscriptions.findActiveByAgentForUpdate(ctx.agentId, client);

    // The allowance is consumed ONLY if it is really there: the counter bump
    // is conditional on the remaining capacity, so `calls_used` can never be
    // pushed past `call_allowance`.
    //
    // When the conditional increment refuses, the plan does NOT cover this
    // call: the counter and the verdict must never disagree, so the call
    // falls back to the wallet decision (charged, or blocked when the wallet
    // is short) IN THIS TRANSACTION.
    let consumedSubscriptionId: string | null = null;
    if (subscription?.id) {
      const consumed = await agentSubscriptions.incrementCallsUsed(subscription.id, ctx.callId, client);
      if (consumed) consumedSubscriptionId = subscription.id;
    }

    // A postpaid agency never pays for a call.
    if (ctx.agencyPostpaid) {
      return persistFreeVerdict(ctx, "postpaid", balance, consumedSubscriptionId, client);
    }

    if (consumedSubscriptionId) {
      // The plan REALLY covers this call: no wallet charge, the reveal is
      // unlocked, and the allowance moved in THIS transaction (plan
      // decision D6).
      return persistFreeVerdict(ctx, "subscription", balance, consumedSubscriptionId, client);
    }

    // The wallet pays: the FULL price or nothing (plan decision D2 — there
    // are no partial charges any more).
    const required = chargeCentsFor({
      priceCents: ctx.priceCents,
      hasSubscription: false,
      agencyPostpaid: false,
    });

    if (balance < required) {
      // SHORT. The reveal is BLOCKED, no money moves, and NO ledger row is
      // written. The agent is excluded from this campaign's routing by the
      // funding gate (which already compares the balance to the campaign
      // price, per campaign).
      const updated = await client.query(
        `UPDATE app.calls
            SET caller_reveal_state = 'blocked', buffer_charged_at = now(), buffer_charge_cents = 0
          WHERE id = $1 AND caller_reveal_state = 'pending'`,
        [ctx.callId],
      );
      if (updated.rowCount === 0) {
        return { status: "already_decided", state: "blocked" };
      }
      return { status: "blocked", requiredCents: required, balanceCents: balance };
    }

    // FUNDED. CLAIM THE VERDICT FIRST, then write the ledger row.
    //
    // The claim is the atomic conditional transition
    // (`WHERE caller_reveal_state = 'pending'`). If another writer already
    // decided this call, the claim affects ZERO rows — and then we must NOT
    // write a charge. Writing the row first and checking the claim
    // afterwards was a real bug: the row was committed with the verdict
    // still `pending`, so the agent was charged and the caller ID stayed
    // masked — the one outcome this contract forbids.
    //
    // The claim and the row are in ONE transaction, so if the INSERT fails
    // the claim rolls back with it: the call is still `pending` and the
    // next trigger tries again.
    const claimed = await client.query(
      `UPDATE app.calls
          SET caller_reveal_state = 'charged', buffer_charged_at = now(), buffer_charge_cents = $2
        WHERE id = $1 AND caller_reveal_state = 'pending'`,
      [ctx.callId, required],
    );
    if (claimed.rowCount === 0) {
      // Another writer decided this call first. NO ledger row is written.
      return { status: "already_decided", state: "charged" };
    }

    await client.query(
      `INSERT INTO app.wallet_entries
         (agency_id, agent_id, type, amount_cents, currency, call_id, provider_reference, idempotency_key)
       VALUES ($1, $2, 'charge'::app.ledger_type, $3, 'USD', $4, $5, $6)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        ctx.ownerAgencyId,
        ctx.agentId,
        -required,
        ctx.callId,
        BUFFER_CHARGE_REFERENCE,
        bufferChargeKey(ctx.callId),
      ],
    );

    return { status: "charged", cents: required, balanceAfter: balance - required };
  };

  if (opts.client) return run(opts.client);
  return transaction(run);
}

/**
 * Persist the `free` verdict — the reveal opens and NO ledger row is written.
 *
 * The allowance is consumed BEFORE the verdict is written (the caller passes
 * the subscription id it just consumed), because the verdict may only say
 * "free" when the allowance was REALLY consumed.
 *
 * If the verdict claim loses the race, the allowance that was just consumed
 * is released again — the counter and the verdict must never disagree.
 */
async function persistFreeVerdict(
  ctx: ChargeContext,
  reason: "subscription" | "postpaid" | "unpriced",
  balance: number,
  consumedSubscriptionId: string | null,
  client: PoolClient,
): Promise<BufferChargeOutcome> {
  const updated = await client.query(
    `UPDATE app.calls
        SET caller_reveal_state = 'free', buffer_charged_at = now(), buffer_charge_cents = 0
      WHERE id = $1 AND caller_reveal_state = 'pending'`,
    [ctx.callId],
  );
  if (updated.rowCount === 0) {
    // Another writer decided this call first. The allowance we consumed for
    // it is released, so the counter matches the verdict that was written.
    if (consumedSubscriptionId) {
      await agentSubscriptions.releaseCallsUsed(consumedSubscriptionId, ctx.callId, client);
    }
    return { status: "already_decided", state: "free" };
  }
  return { status: "free", reason, balanceCents: balance };
}

/**
 * The calls whose buffer has elapsed but whose verdict is still pending.
 *
 * Used by the worker's sweep as a SAFETY NET: the delayed job is the normal
 * trigger, but a worker that was down when the buffer elapsed would
 * otherwise leave the call undecided forever (and the agent would never see
 * the number, and would never be charged).
 *
 * The query uses the SAME elapsed expression and the SAME comparison as the
 * charge (`buffer-boundary.ts`) — the DATABASE's clock, fractional seconds,
 * `>=` — so the sweep and the charge can never reach different verdicts for
 * the same call.
 *
 * `COALESCE(c.ended_at, NOW())` also makes the sweep able to settle a call
 * that ENDED while its verdict was still `pending` (a finalize that failed
 * to settle it, for instance): an ended call is measured to `ended_at`, so
 * the sweep sees exactly what the charge would see.
 */
export async function findPendingBufferCalls(
  limit = 50,
  client?: PoolClient,
): Promise<Array<{ id: string }>> {
  return query<{ id: string }>(
    `SELECT c.id
       FROM app.calls c
       JOIN app.campaigns camp ON camp.id = c.campaign_id
      WHERE c.caller_reveal_state = 'pending'
        AND c.connected_at IS NOT NULL
        AND c.agent_id IS NOT NULL
        AND c.deleted_at IS NULL
        AND ${BUFFER_CROSSED_SQL}
      ORDER BY c.connected_at
      LIMIT $1`,
    [limit],
    client,
  );
}

/**
 * Apply the buffer charge to every call whose buffer has elapsed.
 *
 * The safety net for a worker that was down at the moment the buffer
 * crossed. Each call is applied in its OWN transaction, so one failure
 * cannot roll back the others.
 */
export async function sweepPendingBufferCalls(limit = 50): Promise<{
  applied: number;
  charged: number;
  blocked: number;
  free: number;
  failed: number;
}> {
  const pending = await findPendingBufferCalls(limit);
  const tally = { applied: 0, charged: 0, blocked: 0, free: 0, failed: 0 };
  for (const row of pending) {
    try {
      const outcome = await ensureBufferCharge(row.id);
      tally.applied++;
      if (outcome.status === "charged") tally.charged++;
      else if (outcome.status === "blocked") tally.blocked++;
      else if (outcome.status === "free") tally.free++;
    } catch (e) {
      tally.failed++;
      console.error(
        JSON.stringify({
          event: "buffer_charge_failed",
          callId: row.id.slice(0, 8),
          error: String(e),
        }),
      );
    }
  }
  return tally;
}
