import { describe, it, expect, vi, beforeEach } from "vitest";

const queryMock = vi.hoisted(() => vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => [] as unknown[]));

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: vi.fn(async () => null),
  transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({ query: vi.fn() })),
}));

const { agentSubscriptions } = await import("./agent-subscriptions");

beforeEach(() => {
  vi.clearAllMocks();
  queryMock.mockResolvedValue([]);
});

describe("agentSubscriptions.findActiveByAgentForUpdate", () => {
  it("LOCKS the plan row so a concurrent crossing cannot read a stale allowance", async () => {
    queryMock.mockResolvedValueOnce([{ id: "sub-1", agent_id: "agent-1", calls_used: 0 }]);

    const sub = await agentSubscriptions.findActiveByAgentForUpdate("agent-1");

    expect(sub?.id).toBe("sub-1");
    const sql = queryMock.mock.calls[0][0] as string;
    // `FOR UPDATE` is the whole point: the row is locked until the caller's
    // transaction ends, and PostgreSQL re-checks the WHERE clause after the
    // blocking transaction commits — so the second crossing sees the
    // allowance the first one just consumed.
    expect(sql).toContain("FOR UPDATE");
    expect(sql).toContain("calls_used <");
  });

  it("only counts a plan that still has allowance", async () => {
    queryMock.mockResolvedValueOnce([]);
    expect(await agentSubscriptions.findActiveByAgentForUpdate("agent-1")).toBeNull();
    const sql = queryMock.mock.calls[0][0] as string;
    expect(sql).toContain("status = 'active'");
    expect(sql).toContain("call_allowance");
  });

  it("passes the transaction client through (the lock must outlive the call)", async () => {
    queryMock.mockResolvedValueOnce([]);
    const client = { query: vi.fn() };
    await agentSubscriptions.findActiveByAgentForUpdate("agent-1", client as never);
    expect(queryMock.mock.calls[0][2]).toBe(client);
  });
});

describe("agentSubscriptions.incrementCallsUsed — the allowance is a CAP", () => {
  it("bumps the counter only while there is allowance left", async () => {
    queryMock
      .mockResolvedValueOnce([{ id: "usage-1" }]) // the per-call usage row
      .mockResolvedValueOnce([{ id: "sub-1" }]); // the conditional bump

    const consumed = await agentSubscriptions.incrementCallsUsed("sub-1", "call-1");

    expect(consumed).toBe(true);
    const bump = queryMock.mock.calls[1][0] as string;
    // The counter can NEVER be pushed past the plan's cap.
    expect(bump).toContain("calls_used < (SELECT call_allowance FROM app.agent_plans WHERE id = s.plan_id)");
    expect(bump).toContain("RETURNING");
  });

  it("reports that NOTHING was consumed when the allowance is exhausted", async () => {
    queryMock
      .mockResolvedValueOnce([{ id: "usage-1" }]) // the usage row…
      .mockResolvedValueOnce([]) // …but the conditional bump affected no row
      .mockResolvedValueOnce([]); // the usage marker is removed again

    const consumed = await agentSubscriptions.incrementCallsUsed("sub-1", "call-1");

    expect(consumed).toBe(false);
    // The marker is removed so the counter and the marker agree: this call
    // was NOT covered by the plan.
    const cleanup = queryMock.mock.calls[2][0] as string;
    expect(cleanup).toContain("DELETE FROM app.subscription_call_charges");
  });

  it("never counts the same call twice", async () => {
    queryMock.mockResolvedValueOnce([]); // the usage row already exists

    const consumed = await agentSubscriptions.incrementCallsUsed("sub-1", "call-1");

    expect(consumed).toBe(false);
    // The counter was not touched at all.
    expect(queryMock.mock.calls).toHaveLength(1);
  });

  it("keeps both writes in the caller's transaction", async () => {
    queryMock
      .mockResolvedValueOnce([{ id: "usage-1" }])
      .mockResolvedValueOnce([{ id: "sub-1" }]);
    const client = { query: vi.fn() };

    await agentSubscriptions.incrementCallsUsed("sub-1", "call-1", client as never);

    expect(queryMock.mock.calls[0][2]).toBe(client);
    expect(queryMock.mock.calls[1][2]).toBe(client);
  });
});

describe("agentSubscriptions.releaseCallsUsed", () => {
  it("puts the counter and the per-call marker back", async () => {
    await agentSubscriptions.releaseCallsUsed("sub-1", "call-1");

    const deleteSql = queryMock.mock.calls[0][0] as string;
    const updateSql = queryMock.mock.calls[1][0] as string;
    expect(deleteSql).toContain("DELETE FROM app.subscription_call_charges");
    expect(updateSql).toContain("calls_used = GREATEST(calls_used - 1, 0)");
  });
});
