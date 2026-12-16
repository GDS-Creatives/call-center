import { describe, it, expect, vi, beforeEach } from "vitest";

const queryMock = vi.hoisted(() => vi.fn());
const queryOneMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: queryOneMock,
  transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({ query: vi.fn() })),
}));

const { walletEntries, effectiveBalanceSql } = await import("./wallet-entries");

describe("effectiveBalanceSql — single pot (Phase D2)", () => {
  it("reads the agent's own ledger rows and nothing else", () => {
    const sql = effectiveBalanceSql("a");
    expect(sql).toContain("app.wallet_entries");
    expect(sql).toContain("we.agent_id = a.id");
    expect(sql).toContain("SUM(we.amount_cents)");
  });

  it("never touches the retired pool tables", () => {
    const sql = effectiveBalanceSql("a");
    expect(sql).not.toContain("agency_wallet_allocations");
    expect(sql).not.toContain("agency_wallets");
  });

  it("honours the agents-table alias it is given", () => {
    expect(effectiveBalanceSql("ag")).toContain("we.agent_id = ag.id");
  });
});

describe("walletEntries.sumEffectiveByAgent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("is an alias of sumByAgent (one pot, one number)", async () => {
    queryMock.mockResolvedValueOnce([{ total: "25000" }]);
    const viaSum = await walletEntries.sumByAgent("agent-1");
    expect(viaSum).toBe(25000);
    const sql = queryMock.mock.calls[0][0] as string;
    const params = queryMock.mock.calls[0][1] as unknown[];
    expect(sql).toContain("FROM app.wallet_entries WHERE agent_id = $1");
    expect(params).toEqual(["agent-1"]);

    queryMock.mockResolvedValueOnce([{ total: "25000" }]);
    const viaEffective = await walletEntries.sumEffectiveByAgent("agent-1");
    expect(viaEffective).toBe(viaSum);
    expect(queryMock.mock.calls[1][0]).toBe(sql);
  });

  it("never reads the pool allocation tables", async () => {
    queryMock.mockResolvedValueOnce([{ total: "0" }]);
    await walletEntries.sumEffectiveByAgent("agent-1");
    const sql = queryMock.mock.calls[0][0] as string;
    expect(sql).not.toContain("agency_wallet_allocations");
    expect(sql).not.toContain("agency_wallets");
  });
});

describe("walletEntries.lockPot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("takes the shared pot lock through the one database function", async () => {
    queryMock.mockResolvedValueOnce([]);
    await walletEntries.lockPot("agency-1", "agent-1");
    const sql = queryMock.mock.calls[0][0] as string;
    const params = queryMock.mock.calls[0][1] as unknown[];
    expect(sql).toContain("app.wallet_pot_lock");
    expect(params).toEqual(["agency-1", "agent-1"]);
  });

  it("passes the transaction client through (the lock must outlive the call)", async () => {
    queryMock.mockResolvedValueOnce([]);
    const client = { query: vi.fn() };
    await walletEntries.lockPot("agency-1", null, client as never);
    expect(queryMock.mock.calls[0][2]).toBe(client);
  });
});

describe("walletEntries.runningBalanceByAgent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads the ledger's own last running balance (migration 0078)", async () => {
    queryOneMock.mockResolvedValueOnce({ running_balance: "12345" });
    const balance = await walletEntries.runningBalanceByAgent("agent-1");
    expect(balance).toBe(12345);
    const sql = queryOneMock.mock.calls[0][0] as string;
    expect(sql).toContain("running_balance");
    expect(sql).toContain("ORDER BY created_at DESC, id DESC");
  });

  it("falls back to 0 when the agent has no ledger rows", async () => {
    queryOneMock.mockResolvedValueOnce(null);
    expect(await walletEntries.runningBalanceByAgent("agent-1")).toBe(0);
  });});
