import { describe, it, expect, vi, beforeEach } from "vitest";

const queryMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => [] as unknown[]),
);

vi.mock("@/server/repositories", () => ({
  walletEntries: { sumEffectiveByAgent: vi.fn() },
  agentSubscriptions: { findActiveByAgent: vi.fn() },
  agents: { findById: vi.fn() },
  agentCampaignSelections: { getLiveCampaignIds: vi.fn() },
  // buffer-charge.ts imports these at module load (it is imported by
  // agent-funding.ts for the shared pricing rule).
  bidOverrides: { findLatest: vi.fn() },
  campaigns: { findById: vi.fn() },
}));

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: vi.fn(),
  transaction: vi.fn(),
}));

import { queryOne } from "@/server/db";
import { walletEntries, agentSubscriptions, agents, agentCampaignSelections } from "@/server/repositories";
import { fundingStatus, canGoOnline, onlineBlockers, NOT_ENOUGH_FUNDS_MESSAGE } from "./agent-funding";

/** The prices of the campaigns the agent is live for. */
function liveCampaigns(...prices: Array<number | null>) {
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes("agent_campaign_selections")) {
      return prices.map((price_cents) => ({ price_cents }));
    }
    return [];
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(0);
  vi.mocked(agentSubscriptions.findActiveByAgent).mockResolvedValue(null);
  vi.mocked(queryOne).mockResolvedValue(null);
  vi.mocked(agents.findById).mockResolvedValue({
    id: "agent-1", approval_status: "approved", endpoint_types: ["webrtc"],
  } as never);
  vi.mocked(agentCampaignSelections.getLiveCampaignIds).mockResolvedValue(["camp-1"]);
  queryMock.mockImplementation(async () => []);
});

describe("funding gate (go-online eligibility)", () => {
  it("funded only with BOTH top-up and subscription", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(1600);
    vi.mocked(agentSubscriptions.findActiveByAgent).mockResolvedValue({ id: "sub-1" } as never);
    const s = await fundingStatus("agent-1");
    expect(s.funded).toBe(true);
    expect(s.hasSubscription).toBe(true);
    expect(s.needsSubscription).toBe(false);
    expect(s.needsTopup).toBe(false);
    await expect(canGoOnline("agent-1")).resolves.toBe(true);
  });

  it("funded by wallet alone when the agency waives subscriptions", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(25000);
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: false });
    const s = await fundingStatus("agent-1");
    expect(s).toMatchObject({ funded: true, requireSubscription: false, needsSubscription: false, needsTopup: false });
    await expect(canGoOnline("agent-1")).resolves.toBe(true);
  });

  it("still blocked on empty wallet when subscriptions are waived", async () => {
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: false });
    const s = await fundingStatus("agent-1");
    expect(s.funded).toBe(false);
    expect(s.needsTopup).toBe(true);
    expect(s.needsSubscription).toBe(false);
  });

  it("blocked with balance but no subscription", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(1600);
    const s = await fundingStatus("agent-1");
    expect(s.funded).toBe(false);
    expect(s.needsSubscription).toBe(true);
    expect(s.needsTopup).toBe(false);
    await expect(canGoOnline("agent-1")).resolves.toBe(false);
  });

  it("blocked with subscription but zero balance", async () => {
    vi.mocked(agentSubscriptions.findActiveByAgent).mockResolvedValue({ id: "sub-1" } as never);
    const s = await fundingStatus("agent-1");
    expect(s.funded).toBe(false);
    expect(s.hasSubscription).toBe(true);
    expect(s.needsTopup).toBe(true);
    await expect(canGoOnline("agent-1")).resolves.toBe(false);
  });

  it("unfunded with zero balance and no subscription", async () => {
    const s = await fundingStatus("agent-1");
    expect(s.funded).toBe(false);
    expect(s.effectiveCents).toBe(0);
    expect(s.hasSubscription).toBe(false);
    expect(s.agencyPostpaid).toBe(false);
    expect(s.requireSubscription).toBe(true);
    expect(s.needsSubscription).toBe(true);
    expect(s.needsTopup).toBe(true);
    await expect(canGoOnline("agent-1")).resolves.toBe(false);
  });

  it("funded by agency postpaid bypass with zero balance and no subscription", async () => {
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: true });
    const s = await fundingStatus("agent-1");
    expect(s.funded).toBe(true);
    expect(s.effectiveCents).toBe(0);
    expect(s.hasSubscription).toBe(false);
    expect(s.agencyPostpaid).toBe(true);
    expect(s.requireSubscription).toBe(true);
    expect(s.needsSubscription).toBe(false);
    expect(s.needsTopup).toBe(false);
    await expect(canGoOnline("agent-1")).resolves.toBe(true);
  });

  it("fails closed to unfunded when the ledger query throws", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockRejectedValue(new Error("db down"));
    await expect(canGoOnline("agent-1")).resolves.toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Phase C7 — affordability is PER CAMPAIGN.
// ---------------------------------------------------------------------------

describe("the funding gate is campaign-aware (Phase C7)", () => {
  it("blocks an agent who cannot afford the only campaign they are live for", async () => {
    // $30.00 in the wallet, one live campaign at $35.00.
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(3000);
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: false });
    liveCampaigns(3500);

    const s = await fundingStatus("agent-1");
    expect(s.cheapestLiveCampaignCents).toBe(3500);
    expect(s.cannotAffordAnyCampaign).toBe(true);
    expect(s.funded).toBe(false);
    await expect(canGoOnline("agent-1")).resolves.toBe(false);
  });

  it("lets the same agent online when ONE of their campaigns is affordable", async () => {
    // $30.00 in the wallet; a $35.00 campaign and a $20.00 campaign.
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(3000);
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: false });
    liveCampaigns(3500, 2000);

    const s = await fundingStatus("agent-1");
    expect(s.cheapestLiveCampaignCents).toBe(2000);
    expect(s.cannotAffordAnyCampaign).toBe(false);
    expect(s.funded).toBe(true);
    await expect(canGoOnline("agent-1")).resolves.toBe(true);
  });

  it("allows exactly the campaign price — the wallet covers it to the cent", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(3500);
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: false });
    liveCampaigns(3500);
    expect((await fundingStatus("agent-1")).funded).toBe(true);
  });

  it("blocks one cent short", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(3499);
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: false });
    liveCampaigns(3500);
    expect((await fundingStatus("agent-1")).funded).toBe(false);
  });

  it("prices an unpriced campaign at the legacy flat amount", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(2500);
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: false });
    liveCampaigns(null);
    const s = await fundingStatus("agent-1");
    expect(s.cheapestLiveCampaignCents).toBe(100);
    expect(s.funded).toBe(true);
  });

  it("prices an unpriced campaign at zero when a subscription covers it", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(0);
    vi.mocked(agentSubscriptions.findActiveByAgent).mockResolvedValue({ id: "sub-1" } as never);
    liveCampaigns(null);
    const s = await fundingStatus("agent-1");
    expect(s.cheapestLiveCampaignCents).toBe(0);
    expect(s.cannotAffordAnyCampaign).toBe(false);
  });

  it("keeps the legacy rule when the agent is live for no campaign", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(100);
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: false });
    liveCampaigns();
    const s = await fundingStatus("agent-1");
    expect(s.liveCampaignCount).toBe(0);
    expect(s.cheapestLiveCampaignCents).toBeNull();
    expect(s.funded).toBe(true);
  });
});

describe("onlineBlockers (server go-online checklist)", () => {
  function fundedAgent() {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(1600);
    vi.mocked(agentSubscriptions.findActiveByAgent).mockResolvedValue({ id: "sub-1" } as never);
  }

  it("returns empty when approval + funding + campaigns + endpoint all hold", async () => {
    fundedAgent();
    await expect(onlineBlockers("agent-1")).resolves.toEqual([]);
  });

  it("blocks unapproved agents first", async () => {
    vi.mocked(agents.findById).mockResolvedValue({ id: "agent-1", approval_status: "pending" } as never);
    const blockers = await onlineBlockers("agent-1");
    expect(blockers.join(" ")).toContain("approval");
  });

  it("names the missing funding leg", async () => {
    const blockers = await onlineBlockers("agent-1");
    expect(blockers.join(" ")).toContain("subscription");
    expect(blockers.join(" ")).toContain("wallet");
  });
  it("uses the client's exact wording when the wallet cannot cover any live campaign", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(3000);
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: false });
    liveCampaigns(3500);
    const blockers = await onlineBlockers("agent-1");
    expect(blockers.join(" ")).toContain(NOT_ENOUGH_FUNDS_MESSAGE);
  });

  it("uses the client's exact wording even when the agent ALSO needs a subscription", async () => {
    // THE BUG: the subscription blocker was checked FIRST, so with the
    // default "a subscription is required to go online" the agent was told
    // to buy a plan and NEVER saw the words the client asked for. The funds
    // leg and the subscription leg are two separate reasons and both are
    // reported.
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(3000);
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: true });
    liveCampaigns(3500);

    const blockers = await onlineBlockers("agent-1");

    expect(blockers).toContain(NOT_ENOUGH_FUNDS_MESSAGE);
    // The subscription is a SEPARATE reason and is still reported.
    expect(blockers.join(" ")).toContain("subscription");
  });

  it("uses the client's exact wording when the wallet is empty and a subscription is required", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(0);
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: true });
    liveCampaigns(3500);

    const blockers = await onlineBlockers("agent-1");

    expect(blockers).toContain(NOT_ENOUGH_FUNDS_MESSAGE);
  });

  it("fails CLOSED when the live campaign prices cannot be verified", async () => {
    // The price query used to swallow its error and report "no live
    // campaigns", which let the gate PASS on a database error.
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(25000);
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: false });
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("agent_campaign_selections")) throw new Error("db down");
      return [];
    });

    const s = await fundingStatus("agent-1");

    expect(s.liveCampaignPricesVerified).toBe(false);
    expect(s.funded).toBe(false);
    await expect(canGoOnline("agent-1")).resolves.toBe(false);
  });

  it("says so when the prices could not be verified", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(25000);
    vi.mocked(queryOne).mockResolvedValue({ postpaid_bypass: false, require_subscription_for_online: false });
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("agent_campaign_selections")) throw new Error("db down");
      return [];
    });

    const blockers = await onlineBlockers("agent-1");

    expect(blockers.join(" ")).toContain("could not be verified");
  });

  it("blocks agents with no live campaign", async () => {
    fundedAgent();
    vi.mocked(agentCampaignSelections.getLiveCampaignIds).mockResolvedValue([]);
    const blockers = await onlineBlockers("agent-1");
    expect(blockers.join(" ")).toContain("live campaign");
  });

  it("blocks agents with no endpoint", async () => {
    fundedAgent();
    vi.mocked(agents.findById).mockResolvedValue({ id: "agent-1", approval_status: "approved", endpoint_types: [] } as never);
    const blockers = await onlineBlockers("agent-1");
    expect(blockers.join(" ")).toContain("endpoint");
  });
});
