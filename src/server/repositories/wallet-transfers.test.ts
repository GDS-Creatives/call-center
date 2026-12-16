import { describe, it, expect, vi, beforeEach } from "vitest";

const queryMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => [] as { amount_cents: number }[]),
);
const queryOneMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => ({ id: "agent-1", agency_id: "agency-1" })),
);
const lockPotMock = vi.hoisted(() =>
  vi.fn(async (_agencyId: string, _agentId: string | null, _client?: unknown) => undefined),
);
const walletCreateMock = vi.hoisted(() =>
  vi.fn(async (_data: Record<string, unknown>, _client?: unknown) => ({ id: "w-1" })),
);

const order: string[] = [];

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: queryOneMock,
  transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({ query: vi.fn() })),
}));

vi.mock("./wallet-entries", () => ({
  walletEntries: { create: walletCreateMock, lockPot: lockPotMock },
}));

const { walletTransfers } = await import("./wallet-transfers");

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes("pg_advisory_xact_lock")) order.push("agency-funds");
    if (sql.includes("FROM app.wallet_entries")) order.push("balance-read");
    // The db helper returns the rows array directly (not a pg result).
    return [{ amount_cents: 100000 }];
  });
  queryOneMock.mockImplementation(async (sql: string) => {
    if (sql.includes("INSERT INTO app.wallet_transfers")) return { id: "t-1", agency_id: "agency-1" };
    return { id: "agent-1", agency_id: "agency-1" };
  });
  lockPotMock.mockImplementation(async () => { order.push("pot-lock"); });
});

describe("walletTransfers.transferToAgent — locking", () => {
  it("takes the agency-funds lock, then the agency POT lock, then reads the balance", async () => {
    await walletTransfers.transferToAgent({
      fromMembershipId: "m-1",
      fromAgencyId: "agency-1",
      toAgentId: "agent-1",
      amountCents: 500,
    });

    // The order matters: the balance read must happen while the pot is
    // locked, or a concurrent writer could change the pot between the read
    // and the transfer and leave it overdrawn.
    expect(order.indexOf("agency-funds")).toBeLessThan(order.indexOf("pot-lock"));
    expect(order.indexOf("pot-lock")).toBeLessThan(order.indexOf("balance-read"));
  });

  it("locks the AGENCY pot (agent_id null), not the agent's pot", async () => {
    await walletTransfers.transferToAgent({
      fromMembershipId: "m-1",
      fromAgencyId: "agency-1",
      toAgentId: "agent-1",
      amountCents: 500,
    });
    expect(lockPotMock).toHaveBeenCalledWith("agency-1", null, expect.anything());
  });

  it("writes exactly one debit and one credit", async () => {
    await walletTransfers.transferToAgent({
      fromMembershipId: "m-1",
      fromAgencyId: "agency-1",
      toAgentId: "agent-1",
      amountCents: 500,
    });
    const debits = walletCreateMock.mock.calls.filter(
      (c) => (c[0] as { amount_cents: number }).amount_cents < 0,
    );
    const credits = walletCreateMock.mock.calls.filter(
      (c) => (c[0] as { amount_cents: number }).amount_cents > 0,
    );
    expect(debits).toHaveLength(1);
    expect(credits).toHaveLength(1);
    expect((debits[0][0] as { agent_id?: string }).agent_id).toBeUndefined();
    expect((credits[0][0] as { agent_id?: string }).agent_id).toBe("agent-1");
  });
});
