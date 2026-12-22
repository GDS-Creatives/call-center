import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ role: "admin" }));
const findByMembershipMock = vi.hoisted(() => vi.fn(async () => ({ id: "agent-self" })));
const findAgentForSaleMock = vi.hoisted(() =>
  vi.fn(async () => ({ id: "agent-1", agency_id: "agency-1", name: "John Smith", showcase_opt_in: false })),
);
const recordClosedSaleMock = vi.hoisted(() =>
  vi.fn(async () => ({
    sale: { id: "sale-1" },
    announcement: { announcement: "John closed an FE policy with AP" },
  })),
);
const listLeaderboardMock = vi.hoisted(() =>
  vi.fn(async (): Promise<Array<{ agent_id: string; name: string; closed_count: number }>> => []),
);
const listFeedMock = vi.hoisted(() =>
  vi.fn(async (): Promise<Array<{ id: string; announcement: string }>> => []),
);
const queryMock = vi.hoisted(() => vi.fn(async () => []));
const queryOneMock = vi.hoisted(() => vi.fn());
const transactionMock = vi.hoisted(() =>
  vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({ fake: true })),
);

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: queryOneMock,
  transaction: transactionMock,
}));

vi.mock("@/server/repositories", () => ({
  agents: { findByMembershipId: findByMembershipMock },
}));

vi.mock("@/server/services/closed-sales", () => ({
  findAgentForClosedSale: findAgentForSaleMock,
  recordClosedSale: recordClosedSaleMock,
  listClosedSaleLeaderboard: listLeaderboardMock,
  listClosedSaleFeed: listFeedMock,
}));

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (handler: (req: Request, ctx: unknown) => Promise<Response>) => {
      return async (req: Request, ctx: unknown) => {
        try {
          return await handler(req, {
            ...(ctx as object),
            user: { id: "user-1", role: state.role },
            membership: state.role === "admin" ? null : { id: "m-1" },
            agencyId: "agency-1",
          });
        } catch (e: unknown) {
          const err = e as { message?: string; status?: number };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500);
        }
      };
    },
  };
});

const { GET, POST } = await import("./route");

function post(body: unknown) {
  return POST(
    new Request("http://x/api/v1/closed-sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );
}

const AGENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LEAD_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

beforeEach(() => {
  state.role = "admin";
  vi.clearAllMocks();
  queryMock.mockResolvedValue([]);
  transactionMock.mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn({ fake: true }));
});

describe("/api/v1/closed-sales", () => {
  it("GET returns leaderboard, feed and the stated basis", async () => {
    listLeaderboardMock.mockResolvedValueOnce([{ agent_id: "a", name: "John", closed_count: 2 }]);
    listFeedMock.mockResolvedValueOnce([{ id: "n-1", announcement: "John closed an FE policy with AP" }]);
    const res = await GET(new Request("http://x/api/v1/closed-sales"), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.leaderboard).toEqual([{ agent_id: "a", name: "John", closed_count: 2 }]);
    expect(body.data.feed).toEqual([{ id: "n-1", announcement: "John closed an FE policy with AP" }]);
    expect(body.data.basis.toLowerCase()).toContain("count");
    expect(JSON.stringify(body)).not.toMatch(/recorded_at|occurred_at|timestamp/);
  });

  it("admin entry records a closed sale for a chosen agent", async () => {
    queryOneMock.mockResolvedValueOnce(null);
    const res = await post({ agent_id: AGENT_ID, policy_type: "FE", carrier: "AP" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual({ id: "sale-1", announcement: "John closed an FE policy with AP" });
    expect(recordClosedSaleMock).toHaveBeenCalledWith(
      expect.objectContaining({ source: "admin_entry", agentId: AGENT_ID, agencyId: "agency-1" }),
      { fake: true },
    );
  });

  it("admin entry without an agent is rejected", async () => {
    const res = await post({ policy_type: "FE", carrier: "AP" });
    expect(res.status).toBe(422);
    expect(recordClosedSaleMock).not.toHaveBeenCalled();
  });

  it("an agent must name their own lead (agent_id cannot be another agent)", async () => {
    state.role = "agent";
    const res = await post({ agent_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", lead_id: LEAD_ID, policy_type: "FE", carrier: "AP" });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.message).toMatch(/your own lead/i);
    expect(recordClosedSaleMock).not.toHaveBeenCalled();
  });

  it("an agent recording without a lead is rejected", async () => {
    state.role = "agent";
    findByMembershipMock.mockResolvedValueOnce({ id: "agent-self" });
    const res = await post({ policy_type: "FE", carrier: "AP" });
    expect(res.status).toBe(422);
    expect(recordClosedSaleMock).not.toHaveBeenCalled();
  });

  it("publishers are forbidden", async () => {
    state.role = "publisher";
    const res = await post({ policy_type: "FE", carrier: "AP" });
    expect(res.status).toBe(403);
  });
});
