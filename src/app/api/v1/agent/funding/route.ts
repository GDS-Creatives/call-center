import { apiHandler, ok, fail } from "@/server/api-utils";
import { agents, agentCampaignSelections } from "@/server/repositories";
import {
  fundingStatus,
  NOT_ENOUGH_FUNDS_MESSAGE,
  FUNDING_LOCKED_MESSAGE,
} from "@/server/services/agent-funding";

export const runtime = "nodejs";

/**
 * GET /api/v1/agent/funding — can this agent actually receive calls, money-wise?
 * `funded` is the SAME verdict the availability toggle enforces (single
 * helper: subscription AND top-up, postpaid agencies exempt). On top it
 * reports whether the wallet covers the cheapest live+active campaign price
 * (bid override wins) so Take Calls can show the more specific "top up $X"
 * hint. The router enforces affordability per call — this endpoint just
 * surfaces both so Take Calls can refuse Go Online with a useful message
 * instead of letting agents sit online unrung.
 *
 * Phase C7: affordability is PER CAMPAIGN. The cheapest live campaign's
 * price is the bar — an agent with $30.00 can go online for a $20.00
 * campaign even when a $35.00 campaign is also live.
 */
export const GET = apiHandler(async (req, context) => {
  let agentId: string | null = null;
  if (context.membership?.id) {
    try {
      agentId = (await agents.findByMembershipId(context.membership.id))?.id ?? null;
    } catch {}
  }
  if (!agentId) return fail("Agent profile not found", 404);

  const [status, liveIds] = await Promise.all([
    fundingStatus(agentId),
    agentCampaignSelections.getLiveCampaignIds(agentId).catch(() => [] as string[]),
  ]);

  // `status.cheapestLiveCampaignCents` is THE price the gate used — the
  // same helper the Go Online toggle uses. It is not recomputed here, so
  // the API can never disagree with the verdict it reports.
  const minLivePrice = status.cheapestLiveCampaignCents;

  return ok({
    effective_balance_cents: status.effectiveCents,
    has_active_subscription: status.hasSubscription,
    agency_postpaid: status.agencyPostpaid,
    needs_subscription: status.needsSubscription,
    needs_topup: status.needsTopup,
    min_live_price_cents: minLivePrice,
    covers_min_live_price:
      minLivePrice == null ? status.effectiveCents > 0 : status.effectiveCents >= minLivePrice,
    cannot_afford_any_campaign: status.cannotAffordAnyCampaign,
    not_enough_funds_message: NOT_ENOUGH_FUNDS_MESSAGE,
    // D8: the computed funding lock. Derived from the ledger on every read —
    // never a stored flag — so the agent's own screens can show the day-10
    // warning and the lock without a separate "is locked?" endpoint.
    funding_locked: status.fundingLocked,
    funding_lock_enforced: status.fundingLockEnforced,
    funding_locked_since: status.fundingLockedSince,
    days_since_funding: status.daysSinceFunding,
    funding_warning: status.fundingWarning,
    funding_locked_message: FUNDING_LOCKED_MESSAGE,
    live_campaign_count: liveIds.length,
    funded: status.funded,
  });
}, { resource: "calls", action: "view" });
