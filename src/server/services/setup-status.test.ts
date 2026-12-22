import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/db", () => ({
  query: vi.fn(),
  queryOne: vi.fn(),
}));

vi.mock("@/server/repositories", () => ({
  walletEntries: {
    sumEffectiveByAgent: vi.fn(),
  },
}));

vi.mock("@/server/services/agent-funding", () => ({
  fundingStatus: vi.fn(),
  onlineBlockers: vi.fn(),
}));

const resolveIdentityGoLiveGateMock = vi.hoisted(() =>
  vi.fn(async () => ({ status: "not_required", blocker: null as string | null })),
);

vi.mock("@/server/services/identity-verification", () => ({
  resolveIdentityGoLiveGate: resolveIdentityGoLiveGateMock,
}));

import { queryOne } from "@/server/db";
import { walletEntries } from "@/server/repositories";
import { fundingStatus, onlineBlockers } from "@/server/services/agent-funding";
import {
  AGENT_EFFECTIVE_OWNER_SQL,
  type AgentRow,
} from "@/server/repositories/agents";
import { getSetupStatus } from "./setup-status";

const agentFixture = (overrides: Partial<AgentRow> = {}): AgentRow => ({
  id: "agent-1",
  agency_id: "agency-1",
  membership_id: "membership-1",
  user_id: "user-1",
  approval_status: "approved",
  availability: "offline",
  priority: 0,
  states: ["TX"],
  zip_prefixes: [],
  licenses: [],
  skills: ["Medicare", "Final Expense"],
  endpoint_types: ["webrtc"],
  last_assigned_at: null,
  forwarding_number: null,
  npn: null,
  display_code: "AG-0001",
  presence_seen_at: null,
  ...overrides,
});

const fundedStatus = {
  funded: true,
  effectiveCents: 4_825,
  hasSubscription: true,
  agencyPostpaid: false,
  requireSubscription: true,
  needsSubscription: false,
  needsTopup: false,
  fundingLocked: false,
  fundingLockEnforced: false,
  fundingLockedSince: null,
  daysSinceFunding: 3,
  fundingWarning: false,
  liveCampaignCount: 2,
  cheapestLiveCampaignCents: 1_600,
  cannotAffordAnyCampaign: false,
  liveCampaignPricesVerified: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(0);
  vi.mocked(fundingStatus).mockResolvedValue({
    ...fundedStatus,
    funded: false,
    effectiveCents: 0,
    hasSubscription: false,
    needsSubscription: true,
    needsTopup: true,
  });
  vi.mocked(onlineBlockers).mockResolvedValue([]);
  resolveIdentityGoLiveGateMock.mockResolvedValue({ status: "not_required", blocker: null });
  vi.mocked(queryOne).mockResolvedValue({
    onboarding_booked: false,
    tutorial_count: 0,
    completed_tutorial_count: 0,
  });
});

describe("getSetupStatus", () => {
  it("returns the complete null-agent shape without throwing", async () => {
    await expect(getSetupStatus(null)).resolves.toEqual({
      agent_id: null,
      identity_status: "not_required",
      approval_status: null,
      wallet_balance_cents: 0,
      wallet_funded: false,
      funding_locked: false,
      funding_lock_enforced: false,
      funding_locked_since: null,
      days_since_funding: null,
      funding_warning: false,
      onboarding_booked: false,
      training_done: false,
      training_published: false,
      can_go_live: false,
      blockers: ["agent profile not found"],
      products: [],
      licensed_states: [],
    });

    expect(walletEntries.sumEffectiveByAgent).not.toHaveBeenCalled();
    expect(fundingStatus).not.toHaveBeenCalled();
    expect(onlineBlockers).not.toHaveBeenCalled();
    expect(queryOne).not.toHaveBeenCalled();
  });

  it("keeps a pending agent offline and reports the approval blocker", async () => {
    const agent = agentFixture({ approval_status: "pending" });
    vi.mocked(onlineBlockers).mockResolvedValue([
      "awaiting admin approval (status: pending)",
    ]);

    const status = await getSetupStatus(agent);

    expect(status.approval_status).toBe("pending");
    expect(status.can_go_live).toBe(false);
    expect(status.blockers).toEqual(["awaiting admin approval (status: pending)"]);
  });

  it("allows a funded, approved agent with a live campaign and endpoint to go live", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(4_825);
    vi.mocked(fundingStatus).mockResolvedValue(fundedStatus);
    vi.mocked(onlineBlockers).mockResolvedValue([]);

    const status = await getSetupStatus(agentFixture());

    expect(status).toMatchObject({
      agent_id: "agent-1",
      approval_status: "approved",
      wallet_balance_cents: 4_825,
      wallet_funded: true,
      can_go_live: true,
      blockers: [],
      products: ["Medicare", "Final Expense"],
      licensed_states: ["TX"],
    });
    expect(onlineBlockers).toHaveBeenCalledWith("agent-1");
  });

  it("keeps identity_status as not_required when the G1 flag is OFF (today's behaviour)", async () => {
    const withoutAgent = await getSetupStatus(null);
    const withAgent = await getSetupStatus(agentFixture());

    expect(withoutAgent.identity_status).toBe("not_required");
    expect(withAgent.identity_status).toBe("not_required");
    expect(withAgent.blockers).toEqual([]);
    expect(withAgent.can_go_live).toBe(true);
  });

  it("reports the real G1 identity status when the gate is ON", async () => {
    resolveIdentityGoLiveGateMock.mockResolvedValue({ status: "approved", blocker: null });
    const status = await getSetupStatus(agentFixture());
    expect(status.identity_status).toBe("approved");
    expect(status.can_go_live).toBe(true);
  });

  it("ON + require blocks go-live until approved and lists the blocker once", async () => {
    const blocker =
      "identity verification approval (your identity must be verified before going live)";
    resolveIdentityGoLiveGateMock.mockResolvedValue({ status: "pending", blocker });
    const status = await getSetupStatus(agentFixture());
    expect(status.identity_status).toBe("pending");
    expect(status.can_go_live).toBe(false);
    expect(status.blockers).toEqual([blocker]);
  });

  it("does not duplicate the identity blocker when onlineBlockers already carries it", async () => {
    const blocker =
      "identity verification approval (your identity must be verified before going live)";
    resolveIdentityGoLiveGateMock.mockResolvedValue({ status: "declined", blocker });
    vi.mocked(onlineBlockers).mockResolvedValue([blocker]);
    const status = await getSetupStatus(agentFixture());
    expect(status.blockers).toEqual([blocker]);
    expect(status.can_go_live).toBe(false);
  });

  it("fails open when the identity gate rejects unexpectedly", async () => {
    resolveIdentityGoLiveGateMock.mockRejectedValue(new Error("identity read down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const status = await getSetupStatus(agentFixture());
    expect(status.identity_status).toBe("unavailable");
    expect(status.can_go_live).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("returns the derived wallet ledger balance rather than a stored field", async () => {
    vi.mocked(walletEntries.sumEffectiveByAgent).mockResolvedValue(4_825);

    const status = await getSetupStatus(agentFixture());

    expect(status.wallet_balance_cents).toBe(4_825);
    expect(walletEntries.sumEffectiveByAgent).toHaveBeenCalledWith("agent-1");
  });

  it("computes training_done from the published tutorial list and completion rows", async () => {
    // F2 — zero published tutorials is NOT started, never "done".
    vi.mocked(queryOne)
      .mockResolvedValueOnce({
        onboarding_booked: false,
        tutorial_count: 0,
        completed_tutorial_count: 0,
      })
      .mockResolvedValueOnce({
        onboarding_booked: false,
        tutorial_count: 2,
        completed_tutorial_count: 1,
      })
      .mockResolvedValueOnce({
        onboarding_booked: false,
        tutorial_count: 2,
        completed_tutorial_count: 2,
      });

    const noTutorials = await getSetupStatus(agentFixture());
    const partiallyComplete = await getSetupStatus(agentFixture());
    const fullyComplete = await getSetupStatus(agentFixture());

    expect(noTutorials.training_published).toBe(false);
    expect(noTutorials.training_done).toBe(false);
    expect(partiallyComplete.training_published).toBe(true);
    expect(partiallyComplete.training_done).toBe(false);
    expect(fullyComplete.training_published).toBe(true);
    expect(fullyComplete.training_done).toBe(true);

    const [sql, params] = vi.mocked(queryOne).mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("t.published = true");
    expect(sql).toContain("t.deleted_at IS NULL");
    expect(sql).toContain("tp.completed = true");
    expect(sql).not.toContain("required");
    expect(params).toEqual(["agent-1"]);
  });

  it("treats a user-linked booking as booked even when agent_id is null", async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce({
        onboarding_booked: true,
        tutorial_count: 0,
        completed_tutorial_count: 0,
      })
      .mockResolvedValueOnce({
        onboarding_booked: true,
        tutorial_count: 0,
        completed_tutorial_count: 0,
      })
      .mockResolvedValueOnce({
        onboarding_booked: false,
        tutorial_count: 0,
        completed_tutorial_count: 0,
      });

    const pendingUserBooking = await getSetupStatus(agentFixture());
    const confirmedUserBooking = await getSetupStatus(agentFixture());
    const cancelledUserBooking = await getSetupStatus(agentFixture());

    expect(pendingUserBooking.onboarding_booked).toBe(true);
    expect(confirmedUserBooking.onboarding_booked).toBe(true);
    expect(cancelledUserBooking.onboarding_booked).toBe(false);

    const [sql, params] = vi.mocked(queryOne).mock.calls[0] as [string, unknown[]];
    expect(sql).toContain(`(b.agent_id = a.id OR b.user_id = ${AGENT_EFFECTIVE_OWNER_SQL})`);
    expect(sql).toContain("b.status IN ('pending', 'confirmed')");
    expect(params).toEqual(["agent-1"]);
  });

  it("treats pending and confirmed onboarding bookings as booked, but not cancelled", async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce({
        onboarding_booked: true,
        tutorial_count: 0,
        completed_tutorial_count: 0,
      })
      .mockResolvedValueOnce({
        onboarding_booked: true,
        tutorial_count: 0,
        completed_tutorial_count: 0,
      })
      .mockResolvedValueOnce({
        onboarding_booked: false,
        tutorial_count: 0,
        completed_tutorial_count: 0,
      });

    const pending = await getSetupStatus(agentFixture());
    const confirmed = await getSetupStatus(agentFixture());
    const cancelled = await getSetupStatus(agentFixture());

    expect(pending.onboarding_booked).toBe(true);
    expect(confirmed.onboarding_booked).toBe(true);
    expect(cancelled.onboarding_booked).toBe(false);

    const [sql] = vi.mocked(queryOne).mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("b.status IN ('pending', 'confirmed')");
    expect(sql).not.toContain("'cancelled'");
  });

  it("uses the membership owner for onboarding and tutorials when agents.user_id is null", async () => {
    // THE LIVE SHAPE: an approved agent can have agents.user_id = NULL and a
    // non-NULL membership owner. Reading agents.user_id alone lost both the
    // onboarding booking and the completed tutorial rows.
    const agent = agentFixture({
      user_id: null,
      membership_id: "membership-owner",
    });
    vi.mocked(queryOne).mockResolvedValueOnce({
      onboarding_booked: true,
      tutorial_count: 1,
      completed_tutorial_count: 1,
    });

    const status = await getSetupStatus(agent);

    expect(status.onboarding_booked).toBe(true);
    expect(status.training_done).toBe(true);

    const [sql, params] = vi.mocked(queryOne).mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("LEFT JOIN app.memberships m ON m.id = a.membership_id");
    expect(sql).toContain(`b.user_id = ${AGENT_EFFECTIVE_OWNER_SQL}`);
    expect(sql).toContain(`tp.user_id = ${AGENT_EFFECTIVE_OWNER_SQL}`);
    expect(sql).toContain("WHERE a.id = $1");
    expect(params).toEqual(["agent-1"]);
  });

  it("keeps agents.user_id as the owner fallback when there is no membership", async () => {
    // A pending-at-sign-up row has no membership, so the canonical owner
    // expression must fall back to the agent's own login id.
    const agent = agentFixture({
      user_id: "fallback-user",
      membership_id: null,
    });
    vi.mocked(queryOne).mockResolvedValueOnce({
      onboarding_booked: true,
      tutorial_count: 1,
      completed_tutorial_count: 1,
    });

    const status = await getSetupStatus(agent);

    expect(status.onboarding_booked).toBe(true);
    expect(status.training_done).toBe(true);

    const [sql, params] = vi.mocked(queryOne).mock.calls[0] as [string, unknown[]];
    expect(sql).toContain(AGENT_EFFECTIVE_OWNER_SQL);
    expect(AGENT_EFFECTIVE_OWNER_SQL).toContain("a.user_id");
    expect(sql).toContain("LEFT JOIN app.memberships m ON m.id = a.membership_id");
    expect(params).toEqual(["agent-1"]);
  });
});
