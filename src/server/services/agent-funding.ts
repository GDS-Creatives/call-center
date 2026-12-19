import { queryOne, query } from "@/server/db";
import { walletEntries, agentSubscriptions, agents, agentCampaignSelections } from "@/server/repositories";
import { chargeCentsFor } from "@/server/services/buffer-charge";
import { fundingLockState } from "@/server/services/agent-funding-lock";
import { resolveIdentityGoLiveGate } from "@/server/services/identity-verification";

export interface FundingStatus {
  funded: boolean;
  effectiveCents: number;
  hasSubscription: boolean;
  agencyPostpaid: boolean;
  /** Per-agency toggle (admin-set): false lets wallet-only agents online. */
  requireSubscription: boolean;
  /** True when the agent still needs to buy a plan (postpaid agencies and
   *  subscription-optional agencies exempt). */
  needsSubscription: boolean;
  /** True when the wallet is empty (postpaid agencies exempt). */
  needsTopup: boolean;
  /**
   * D8: the computed funding lock — 14 days with no funding and a balance
   * that is not positive. Derived from the ledger; never a stored flag.
   */
  fundingLocked: boolean;
  /**
   * D8: whether the computed lock is APPLIED (the environment flag). While it
   * is off the lock is computed and reported but not enforced.
   */
  fundingLockEnforced: boolean;
  /** D8: when the funding clock started (the last funding, else created_at). */
  fundingLockedSince: string | null;
  /** D8: days since the funding clock started (null when unknown). */
  daysSinceFunding: number | null;
  /** D8: the day-10 warning — past the notice period without funding. */
  fundingWarning: boolean;
  /**
   * How many campaigns the agent is live for AND that can still deliver a
   * call (the campaign itself is active and not deleted).
   */
  liveCampaignCount: number;
  /**
   * The cheapest live campaign's per-call price, in cents.
   *
   * `null` when the agent is live for NO campaign (there is nothing to
   * afford yet) — the gate then falls back to the legacy "a positive
   * balance" rule, and the "at least one live campaign" blocker covers the
   * rest.
   */
  cheapestLiveCampaignCents: number | null;
  /**
   * True when the wallet cannot cover ANY live campaign.
   *
   * The client's rule (docs/client/CLIENT_DECISIONS_2026-12-10.md §2):
   * "Under any circumstances if the client has less balance — let's say the
   * client has 30 dollars left and the campaign requires $35/60 seconds,
   * then he should be out of routing, but there is another campaign where
   * the pricing is $20 … then that campaign is available to go live."
   *
   * So affordability is PER CAMPAIGN: the agent is out of THAT campaign, not
   * out of routing altogether.
   */
  cannotAffordAnyCampaign: boolean;
  /**
   * False when the live campaigns' prices could NOT be verified (the query
   * failed). The gate then FAILS CLOSED: an agent whose affordability is
   * unknown is not told they can go live. Swallowing the error and treating
   * it as "no live campaigns" let the gate PASS on a database error.
   */
  liveCampaignPricesVerified: boolean;
}

/** The client's exact wording for the Go-Online blocker. */
export const NOT_ENOUGH_FUNDS_MESSAGE =
  "Not enough funds in the wallet. Please add funds to go live.";

/**
 * The D8 lock blocker: the agent is locked out of routing after 14 days
 * without funding. Plain and factual — the lock lifts by itself the moment
 * funds arrive, so there is no admin step to wait for.
 */
export const FUNDING_LOCKED_MESSAGE =
  "a funding top-up in the last 14 days (your account is locked — add funds to unlock automatically)";

/**
 * The live campaigns' effective per-call prices.
 *
 * The effective price is the bid OVERRIDE when there is one, else the
 * campaign's price — the same rule the money code uses when it charges
 * (call-orchestrator.ts). An unpriced campaign costs the legacy flat amount
 * unless a subscription covers it.
 */
async function liveCampaignPrices(
  agentId: string,
  hasSubscription: boolean,
  agencyPostpaid: boolean,
): Promise<number[]> {
  // Only campaigns that can actually RING are priced: the agent's own live
  // selection AND an active (not paused/archived/draft) campaign. A campaign
  // that is paused cannot deliver a call, so it must not decide whether the
  // agent may go online.
  //
  // A FAILURE here is NOT swallowed: the caller fails closed. Turning a
  // database error into "the agent has no live campaigns" let the gate PASS
  // (a positive wallet + a waived subscription) while the prices were
  // unknown — exactly the case where the agent must NOT be told they can go
  // live.
  const rows = await query<{ price_cents: number | null }>(
    `SELECT COALESCE(bo.price_cents, c.price_cents)::int AS price_cents
       FROM app.agent_campaign_selections s
       JOIN app.campaigns c ON c.id = s.campaign_id
       LEFT JOIN app.bid_overrides bo ON bo.campaign_id = c.id
      WHERE s.agent_id = $1
        AND s.is_live = true
        AND c.status = 'active'
        AND c.deleted_at IS NULL`,
    [agentId],
  );
  // The SAME rule the money code uses when it charges
  // (buffer-charge.ts → chargeCentsFor). One rule, one place: if the price
  // logic ever changes there, it changes here too.
  return rows.map((r) =>
    chargeCentsFor({
      priceCents: r.price_cents ?? null,
      hasSubscription,
      agencyPostpaid,
    }),
  );
}

/**
 * Go-online gate (default): an agent may only take calls when BOTH funded
 * legs hold — an active plan subscription AND a wallet that can cover at
 * least ONE of the campaigns they are live for — OR the agency-level
 * postpaid flag (admin-set: the whole agency takes calls without prepay).
 * Agencies with require_subscription_for_online=false accept a funded wallet
 * alone. Either missing leg keeps the agent offline; routing separately
 * still skips unfunded agents per call so a depleted wallet stops ringing
 * mid-session.
 *
 * The wallet leg is PER CAMPAIGN (Phase C7). Before C7 it was "the balance
 * is greater than zero", which let an agent with $1.00 go online when every
 * campaign they were live for cost $35.00 — they would ring, and the money
 * could not cover the call.
 */
export async function fundingStatus(agentId: string): Promise<FundingStatus> {
  const [effectiveCents, subscription, agency, lock] = await Promise.all([
    walletEntries.sumEffectiveByAgent(agentId).catch(() => 0),
    agentSubscriptions.findActiveByAgent(agentId).catch(() => null),
    queryOne<{ postpaid_bypass: boolean; require_subscription_for_online: boolean }>(
      `SELECT ag.postpaid_bypass, ag.require_subscription_for_online FROM app.agents a
       JOIN app.agencies ag ON ag.id = a.agency_id
       WHERE a.id = $1`,
      [agentId],
    ).catch(() => null),
    // D8: the funding lock is an INDEPENDENT hard exclusion, derived from
    // the ledger on every read (no unlock writer, no admin step).
    fundingLockState(agentId).catch(() => null),
  ]);
  const hasSubscription = subscription != null;
  const agencyPostpaid = agency?.postpaid_bypass === true;
  // Pre-migration rows lack the column (undefined) — default to required.
  const requireSubscription = agency?.require_subscription_for_online !== false;
  const toppedUp = effectiveCents > 0;
  const fundingLocked = lock?.fundingLocked === true;
  const fundingLockEnforced = lock?.enforcementEnabled === true;
  // The lock is enforced only while the flag is on. While it is off the lock
  // is computed and reported, but it never takes an agent out of routing.
  const lockBlocks = fundingLocked && fundingLockEnforced;

  const pricesResult = await liveCampaignPrices(agentId, hasSubscription, agencyPostpaid).then(
    (prices) => ({ prices, verified: true }),
    () => ({ prices: [] as number[], verified: false }),
  );
  const prices = pricesResult.prices;
  const liveCampaignCount = prices.length;
  const cheapestLiveCampaignCents = prices.length ? Math.min(...prices) : null;

  // Can the wallet cover AT LEAST ONE live campaign? With no live campaign
  // there is nothing to price, so the legacy "a positive balance" rule
  // applies and the "at least one live campaign" blocker does the rest.
  //
  // When the prices could NOT be verified, the answer is NO: the gate fails
  // closed rather than waving an agent through on a database error.
  const canAffordAnyCampaign = pricesResult.verified
    ? cheapestLiveCampaignCents === null
      ? toppedUp
      : effectiveCents >= cheapestLiveCampaignCents
    : false;
  const cannotAffordAnyCampaign = !canAffordAnyCampaign;

  return {
    funded:
      !lockBlocks &&
      (agencyPostpaid ||
        (pricesResult.verified && canAffordAnyCampaign && (hasSubscription || !requireSubscription))),
    effectiveCents,
    hasSubscription,
    agencyPostpaid,
    requireSubscription,
    needsSubscription: !agencyPostpaid && requireSubscription && !hasSubscription,
    needsTopup: !agencyPostpaid && !toppedUp,
    fundingLocked,
    fundingLockEnforced,
    fundingLockedSince: lock?.clockStart ?? null,
    daysSinceFunding: lock?.daysSinceFunding ?? null,
    fundingWarning: lock?.fundingWarning === true,
    liveCampaignCount,
    cheapestLiveCampaignCents,
    cannotAffordAnyCampaign,
    liveCampaignPricesVerified: pricesResult.verified,
  };
}

export async function canGoOnline(agentId: string): Promise<boolean> {
  return (await fundingStatus(agentId)).funded;
}

/**
 * Full server-checkable go-online checklist (everything except the
 * per-browser mic+speaker test, which only the client can verify and which
 * the header/sidebar toggles enforce from localStorage). PATCH availability
 * gates on this, so header toggles, Take Calls, and API clients all share
 * one verdict. Returns human-readable blockers, empty when clear.
 */
export async function onlineBlockers(agentId: string): Promise<string[]> {
  const blockers: string[] = [];
  const agent = await agents.findById(agentId).catch(() => null);
  if (!agent) return ["agent profile not found"];
  if (agent.approval_status !== "approved") {
    return [`awaiting admin approval (status: ${agent.approval_status})`];
  }
  const status = await fundingStatus(agentId);
  // D8: the funding lock is an INDEPENDENT hard exclusion — it comes first
  // because it is not a wallet-affordability rule. It is only a blocker while
  // the enforcement flag is on; while it is off the agent still sees the
  // day-10 warning on the setup screens.
  if (status.fundingLockEnforced && status.fundingLocked) {
    blockers.push(FUNDING_LOCKED_MESSAGE);
  }
  if (!status.funded) {
    // The FUNDS leg and the SUBSCRIPTION leg are TWO separate reasons, and
    // they are reported separately.
    //
    // The client's exact wording must reach the agent whenever the wallet
    // cannot cover ANY live campaign — including the (very common) case
    // where the agent ALSO needs a subscription. The old code checked the
    // subscription first, so with the default "a subscription is required to
    // go online", an agent with $30 against a $35 campaign was told to buy
    // a plan and never saw the words the client asked for.
    if (status.cannotAffordAnyCampaign && status.cheapestLiveCampaignCents !== null) {
      // The client's exact wording — the agent is out of EVERY campaign
      // they are live for, because the wallet cannot cover the cheapest one.
      blockers.push(NOT_ENOUGH_FUNDS_MESSAGE);
    } else if (!status.liveCampaignPricesVerified) {
      blockers.push("the live campaign prices could not be verified — try again");
    } else if (status.needsTopup) {
      blockers.push("a topped-up wallet");
    }
    if (status.needsSubscription) {
      blockers.push("an active subscription plan");
    }
  }
  const live = await agentCampaignSelections.getLiveCampaignIds(agentId).catch(() => [] as string[]);
  if (live.length === 0) {
    blockers.push("at least one live campaign (Take Calls → Live Campaigns)");
  }
  const eps = (agent.endpoint_types ?? []) as string[];
  const hasWebrtc = eps.includes("webrtc");
  const hasPstn = eps.includes("pstn") || eps.includes("phone");
  if (!hasWebrtc && !hasPstn) {
    blockers.push("a call endpoint (contact admin to configure one)");
  } else if (!hasWebrtc && !agent.forwarding_number) {
    blockers.push("a forwarding number for the PSTN endpoint");
  }
  // G1: identity verification gate. OFF → no blocker (today's behaviour);
  // ON + require → blocked until approved; a provider/read error FAILS OPEN
  // (the gate itself logs it).
  try {
    const identityGate = await resolveIdentityGoLiveGate(agentId);
    if (identityGate.blocker && !blockers.includes(identityGate.blocker)) {
      blockers.push(identityGate.blocker);
    }
  } catch (error) {
    console.warn(
      "[agent-funding] identity gate failed open:",
      String(error).slice(0, 160),
    );
  }
  return blockers;
}
