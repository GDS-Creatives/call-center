import { beforeEach, describe, expect, it, vi } from "vitest";

const findManyMock = vi.hoisted(() => vi.fn());
const listFundingStatesMock = vi.hoisted(() => vi.fn(async () => new Map()));
const isFundingLockEnforcedMock = vi.hoisted(() => vi.fn(() => false));

vi.mock("@/server/repositories", () => ({
  agents: { findMany: findManyMock },
  memberships: {},
}));

vi.mock("@/server/services/agent-funding-lock", () => ({
  listFundingStates: listFundingStatesMock,
  isFundingLockEnforced: isFundingLockEnforcedMock,
}));

vi.mock("@/server/services/skills.service", () => ({
  assertValidSkills: vi.fn(async (skills: unknown) => skills),
}));

vi.mock("@/server/services/action-emails", () => ({
  sendAgentWelcome: vi.fn(),
}));

type CallerContext = {
  user: { id: string; role: string };
  agencyId: string | null;
  isHead: boolean;
};

let caller: CallerContext;

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (
      handler: (req: Request, context: unknown) => Promise<Response>,
    ) => {
      return async (req: Request, context: unknown) =>
        handler(req, { ...(context as object), ...caller });
    },
  };
});

const { GET } = await import("./route");

const selfAgent = {
  id: "agent-self",
  user_id: "user-self",
  effective_user_id: "user-self",
  agency_id: "agency-1",
};
const otherAgent = {
  id: "agent-other",
  user_id: "user-other",
  effective_user_id: "user-other",
  agency_id: "agency-1",
};
/**
 * THE LIVE CASE that broke ownership: the agent row has NO `agents.user_id`
 * (the membership owns the login), and the caller's id is the effective
 * owner. On the live database 2 of the 20 active agents look exactly like
 * this, and matching on `user_id` alone hid them from their OWN row.
 */
const membershipOwnedAgent = {
  id: "agent-membership-owned",
  user_id: null,
  effective_user_id: "user-self",
  agency_id: "agency-1",
};

function fundingState(agentId: string, balanceCents = 4200) {
  return {
    agent_id: agentId,
    agency_id: "agency-1",
    balance_cents: balanceCents,
    last_funding_at: "2026-12-15T00:00:00.000Z",
    clock_start: "2026-12-15T00:00:00.000Z",
    days_since_funding: 2,
    funding_locked: false,
    funding_warning: false,
  };
}

function get() {
  return GET(
    new Request("http://x/api/v1/agents", { method: "GET" }),
    { params: Promise.resolve({}) } as never,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  caller = {
    user: { id: "user-self", role: "agent" },
    agencyId: "agency-1",
    isHead: false,
  };
  findManyMock.mockResolvedValue({
    rows: [selfAgent, otherAgent],
    pagination: { page: 1, limit: 25, total: 2, totalPages: 1 },
  });
  listFundingStatesMock.mockResolvedValue(
    new Map([
      [selfAgent.id, fundingState(selfAgent.id, 1250)],
      [otherAgent.id, fundingState(otherAgent.id, 9900)],
    ]),
  );
  isFundingLockEnforcedMock.mockReturnValue(false);
});

describe("GET /api/v1/agents funding visibility", () => {
  it("shows funding only on an ordinary agent's own row and omits every funding field on other rows", async () => {
    const response = await get();
    const body = (await response.json()) as {
      data: Array<Record<string, unknown>>;
    };
    const [self, other] = body.data;

    expect(response.status).toBe(200);
    expect(listFundingStatesMock).toHaveBeenCalledWith([selfAgent.id]);
    expect(self.funding_balance_cents).toBe(1250);
    expect(self.funding_locked).toBe(false);
    expect(self.funding_warning).toBe(false);
    expect(self.days_since_funding).toBe(2);
    expect(self.funding_lock_enforced).toBe(false);

    for (const field of [
      "funding_balance_cents",
      "funding_locked",
      "funding_warning",
      "days_since_funding",
      "funding_lock_enforced",
    ]) {
      expect(Object.hasOwn(other, field)).toBe(false);
    }
  });

  it("shows funding on a MEMBERSHIP-OWNED agent's own row (agents.user_id is NULL)", async () => {
    // THE LIVE DEFECT this test locks down. On the live database 2 of the 20
    // active agents have `agents.user_id = NULL` and a membership owner
    // instead. Matching on `user_id` alone hid those agents from their OWN
    // roster row — so they could not see their own balance or their own lock
    // state, and nobody could see it either (not the agency head, who sees
    // the agency but not a missing row, and not an admin, who never saw it
    // because the row was omitted).
    findManyMock.mockResolvedValue({
      rows: [membershipOwnedAgent, otherAgent],
      pagination: { page: 1, limit: 25, total: 2, totalPages: 1 },
    });
    listFundingStatesMock.mockResolvedValue(
      new Map([
        [membershipOwnedAgent.id, fundingState(membershipOwnedAgent.id, 750)],
        [otherAgent.id, fundingState(otherAgent.id, 9900)],
      ]),
    );

    const response = await get();
    const body = (await response.json()) as {
      data: Array<Record<string, unknown>>;
    };
    const [mine, other] = body.data;

    expect(response.status).toBe(200);
    // The owner's row IS in the funding query…
    expect(listFundingStatesMock).toHaveBeenCalledWith([
      membershipOwnedAgent.id,
    ]);
    // …and it carries the money fields.
    expect(mine.funding_balance_cents).toBe(750);
    expect(mine.funding_locked).toBe(false);
    expect(mine.funding_lock_enforced).toBe(false);
    // The other agent's row still carries nothing.
    expect(Object.hasOwn(other, "funding_balance_cents")).toBe(false);
  });

  it("shows agency-wide funding to an agency head", async () => {
    caller.isHead = true;

    const response = await get();
    const body = (await response.json()) as {
      data: Array<Record<string, unknown>>;
    };

    expect(response.status).toBe(200);
    expect(listFundingStatesMock).toHaveBeenCalledWith([
      selfAgent.id,
      otherAgent.id,
    ]);
    expect(body.data[0].funding_balance_cents).toBe(1250);
    expect(body.data[1].funding_balance_cents).toBe(9900);
  });

  it("shows every agency's funding to a platform admin and reports enforcement state", async () => {
    caller.user = { id: "user-admin", role: "admin" };
    caller.agencyId = null;
    isFundingLockEnforcedMock.mockReturnValue(true);

    const response = await get();
    const body = (await response.json()) as {
      data: Array<Record<string, unknown>>;
    };

    expect(response.status).toBe(200);
    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ agencyId: undefined }),
    );
    expect(listFundingStatesMock).toHaveBeenCalledWith([
      selfAgent.id,
      otherAgent.id,
    ]);
    expect(body.data[0].funding_lock_enforced).toBe(true);
    expect(body.data[1].funding_lock_enforced).toBe(true);
  });

  it("keeps the 403 scope guard for a non-admin without an agency", async () => {
    caller.agencyId = null;

    const response = await get();

    expect(response.status).toBe(403);
    expect(findManyMock).not.toHaveBeenCalled();
    expect(listFundingStatesMock).not.toHaveBeenCalled();
  });
});
