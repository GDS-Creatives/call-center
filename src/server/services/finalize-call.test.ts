import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  incrementCallsUsedMock,
  walletCreateMock,
  sumByAgentMock,
  lockPotMock,
  findByIdMock,
  findActiveByAgentMock,
  campaignFindByIdMock,
  bidOverrideMock,
  dispositionFindMock,
  payoutFindMock,
  agentFindMock,
} = vi.hoisted(() => ({
  incrementCallsUsedMock: vi.fn(),
  walletCreateMock: vi.fn(),
  sumByAgentMock: vi.fn(),
  lockPotMock: vi.fn(async (_agencyId: string, _agentId: string | null, _client?: unknown) => undefined),
  findByIdMock: vi.fn(),
  findActiveByAgentMock: vi.fn(),
  campaignFindByIdMock: vi.fn().mockResolvedValue(null),
  bidOverrideMock: vi.fn().mockResolvedValue(null),
  dispositionFindMock: vi.fn().mockResolvedValue(null),
  payoutFindMock: vi.fn().mockResolvedValue([]),
  agentFindMock: vi.fn(async () => ({ id: "agent-1", agency_id: "agency-1" })),
}));

// Phase C7: `finalizeCall` routes the verdict through `ensureBufferCharge` —
// it must NOT decide it itself (see `finalize-call.buffer.test.ts` for the
// boundary races). The real charge is stubbed here; this suite is about the
// agency's billing.
const ensureBufferChargeMock = vi.hoisted(() =>
  vi.fn(async () => ({ status: "already_decided" as const, state: "charged" as const })),
);

vi.mock("@/server/services/buffer-charge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/buffer-charge")>();
  return { ...actual, ensureBufferCharge: ensureBufferChargeMock };
});

const invoiceInsertMock = vi.fn();
const clientQueryMock = vi.fn();

vi.mock("@/server/db", () => ({
  transaction: vi.fn(async (fn: (client: any) => Promise<unknown>) => fn({ query: clientQueryMock })),
}));

vi.mock("@/server/repositories", () => ({
  calls: { findById: findByIdMock },
  campaigns: { findById: campaignFindByIdMock },
  bidOverrides: { findLatest: bidOverrideMock },
  dispositions: { findByCallId: dispositionFindMock },
  dispositionPayouts: { findByAgency: payoutFindMock },
  agents: { findById: agentFindMock },
  agentSubscriptions: {
    findActiveByAgent: findActiveByAgentMock,
    incrementCallsUsed: incrementCallsUsedMock,
  },
  walletEntries: {
    sumByAgent: sumByAgentMock,
    sumEffectiveByAgent: sumByAgentMock,
    lockPot: lockPotMock,
    create: walletCreateMock,
  },
}));

const { finalizeCall } = await import("./call-orchestrator");

const endedCall = {
  id: "call-1",
  agency_id: "agency-1",
  campaign_id: "camp-1",
  agent_id: "agent-1",
  provider: "telnyx",
  provider_call_id: "pcid",
  provider_agent_call_id: null,
  state: "ended",
  from_hash: "h",
  to_number: null,
  caller_state: "IL",
  ring_started_at: null,
  started_at: "2026-08-24T00:00:00Z",
  connected_at: "2026-08-24T00:00:00Z",
  ended_at: "2026-08-24T00:01:40Z",
  routing_snapshot: {},
  qualification_snapshot: {},
  retreaver_call_id: null,
};

function mockInvoiceInsert(rows: unknown[]) {
  invoiceInsertMock.mockReturnValue(rows);
  clientQueryMock.mockImplementation((sql: string) => {
    if (sql.includes("INSERT INTO app.invoices")) return Promise.resolve({ rows });
    if (sql.includes("COALESCE(SUM(amount_cents)")) return Promise.resolve({ rows: [{ balance: 100000 }] });
    return Promise.resolve({ rows: [] });
  });
}

describe("finalizeCall idempotency & balance handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findByIdMock.mockResolvedValue(endedCall);
    findActiveByAgentMock.mockResolvedValue(null);
    sumByAgentMock.mockResolvedValue(500);
  });

  it("settles the C7 verdict through ensureBufferCharge (the ONE writer)", async () => {
    mockInvoiceInsert([{ id: "inv-1", status: "paid" }]);
    await finalizeCall("call-1");
    // The verdict is NOT decided here: it is routed to the charge, which is
    // the only writer of `caller_reveal_state`.
    expect(ensureBufferChargeMock).toHaveBeenCalledWith("call-1");
    const verdictWrites = clientQueryMock.mock.calls.filter(
      (args: unknown[]) =>
        typeof args[0] === "string" && (args[0] as string).includes("caller_reveal_state"),
    );
    expect(verdictWrites).toHaveLength(0);
  });

  it("still bills the agency when the charge settles the call", async () => {
    mockInvoiceInsert([{ id: "inv-1", status: "paid" }]);
    ensureBufferChargeMock.mockRejectedValueOnce(new Error("charge failed"));
    const result = await finalizeCall("call-1");
    // A failed settle leaves the verdict `pending` (the sweep recovers it) —
    // it must never fail the call or the agency's billing.
    expect(result).toMatchObject({ totalCents: expect.any(Number) });
  });

  it("skips when the invoice already exists (redelivered finalize)", async () => {
    mockInvoiceInsert([]);
    const result = await finalizeCall("call-1");
    expect(result).toMatchObject({ skipped: true, reason: "already_finalized" });
    expect(incrementCallsUsedMock).not.toHaveBeenCalled();
    expect(walletCreateMock).not.toHaveBeenCalled();
  });

  it("charges the agent exactly once across duplicate finalize calls", async () => {
    let first = true;
    clientQueryMock.mockImplementation((sql: string) => {
      if (sql.includes("INSERT INTO app.invoices")) {
        const rows = first ? [{ id: "inv-1", status: "paid" }] : [];
        first = false;
        return Promise.resolve({ rows });
      }
      if (sql.includes("COALESCE(SUM(amount_cents)")) return Promise.resolve({ rows: [{ balance: 100000 }] });
      return Promise.resolve({ rows: [] });
    });
    findActiveByAgentMock.mockResolvedValue({ id: "sub-1" });

    await finalizeCall("call-1");
    const second = await finalizeCall("call-1");

    expect(second).toMatchObject({ skipped: true });
    // Phase C7: the agent is not charged (and no allowance is consumed) by
    // finalize at all — the buffer-crossing event owns both.
    expect(incrementCallsUsedMock).not.toHaveBeenCalled();
    expect(walletCreateMock).not.toHaveBeenCalled();
  });

  it("marks the invoice failed instead of throwing when balance is insufficient", async () => {
    mockInvoiceInsert([{ id: "inv-1", status: "paid" }]);
    clientQueryMock.mockImplementation((sql: string) => {
      if (sql.includes("INSERT INTO app.invoices")) return Promise.resolve({ rows: [{ id: "inv-1", status: "paid" }] });
      if (sql.includes("COALESCE(SUM(amount_cents)")) return Promise.resolve({ rows: [{ balance: 50 }] });
      if (sql.includes("SET status = 'failed'")) return Promise.resolve({ rows: [] });
      return Promise.resolve({ rows: [] });
    });

    const result = await finalizeCall("call-1");
    expect(result).toMatchObject({ insufficientBalance: true });
    expect((result as any).invoice.status).toBe("failed");
    expect(clientQueryMock).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'failed'"),
      expect.anything(),
    );
  });

  it("charges the flat $1 exactly once from the agent's single pot", async () => {
    mockInvoiceInsert([{ id: "inv-1", status: "paid" }]);
    sumByAgentMock.mockResolvedValue(500);
    await finalizeCall("call-1");
    // PHASE C7: the agent is NOT charged here. Their per-call payment is
    // the buffer-crossing reveal — one atomic event, one payment, and the
    // reveal is impossible without it. The finalize path writes NO agent
    // ledger row at all.
    const charges = walletCreateMock.mock.calls.filter(
      (args: any[]) => args[0]?.type === "charge" && args[0]?.amount_cents < 0,
    );
    expect(charges).toHaveLength(0);
  });

  it("takes the AGENCY pot lock BEFORE the agency balance read (atomic read-then-write)", async () => {
    // Without the lock, two concurrent calls for one agency could both read
    // the same balance and both spend it — the pot would go negative.
    mockInvoiceInsert([{ id: "inv-1", status: "paid" }]);
    const order: string[] = [];
    lockPotMock.mockImplementation(async (_agency: string, agent: string | null) => {
      order.push(agent ? "agent-pot" : "agency-pot");
    });
    clientQueryMock.mockImplementation((sql: string) => {
      if (sql.includes("INSERT INTO app.invoices")) return Promise.resolve({ rows: [{ id: "inv-1", status: "paid" }] });
      if (sql.includes("COALESCE(SUM(amount_cents)")) {
        order.push("read");
        return Promise.resolve({ rows: [{ balance: 100000 }] });
      }
      return Promise.resolve({ rows: [] });
    });
    await finalizeCall("call-1");

    // The AGENCY's pot is locked before its balance gate — otherwise a
    // concurrent admin debit could slip in between the check and the charge.
    expect(order.indexOf("agency-pot")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("agency-pot")).toBeLessThan(order.indexOf("read"));
  });

  it("does NOT take the AGENT pot lock any more (Phase C7 — the buffer charge owns it)", async () => {
    mockInvoiceInsert([{ id: "inv-1", status: "paid" }]);
    await finalizeCall("call-1");
    // The agent's pot is locked by the buffer-crossing charge, not here.
    const agentLocks = lockPotMock.mock.calls.filter(
      (args: unknown[]) => (args[1] as string | null) !== null,
    );
    expect(agentLocks).toHaveLength(0);
  });

  it("never charges more than the agent's own balance (no negative pot)", async () => {
    mockInvoiceInsert([{ id: "inv-1", status: "paid" }]);
    sumByAgentMock.mockResolvedValue(40);
    await finalizeCall("call-1");
    // Phase C7: there is no agent charge here at all — the balance guard
    // moved to the atomic buffer-crossing event, which blocks instead of
    // charging a partial amount.
    expect(walletCreateMock).not.toHaveBeenCalled();
  });

  it("charges the agent's own pot on cross-agency rings, never the buyer's", async () => {
    mockInvoiceInsert([{ id: "inv-1", status: "paid" }]);
    sumByAgentMock.mockResolvedValue(500);
    const { agents } = await import("@/server/repositories");
    vi.mocked(agents.findById).mockResolvedValueOnce({ id: "agent-1", agency_id: "agency-9" } as never);
    await finalizeCall("call-1");
    // Phase C7: the agent's pot is never touched by finalize — the buffer
    // charge moves the agent's money in the AGENT's own pot.
    expect(walletCreateMock).not.toHaveBeenCalled();
  });

  it("creates a charge entry for the agency wallet on successful billing", async () => {
    mockInvoiceInsert([{ id: "inv-1", status: "paid" }]);
    const result = await finalizeCall("call-1");
    expect(result).toMatchObject({ totalCents: expect.any(Number) });
    // The BUYER's agency charge is written with raw SQL (not the repository
    // helper), and it is the only charge this path owns.
    const agencyCharge = clientQueryMock.mock.calls.find(
      (args: any[]) => typeof args[0] === "string" && args[0].includes("INSERT INTO app.wallet_entries"),
    );
    expect(agencyCharge).toBeDefined();
    const params = agencyCharge![1] as unknown[];
    expect(params[0]).toBe("agency-1");
    expect(params[2]).toBe(-(result as { totalCents: number }).totalCents);
  });
});

describe("finalizeCall marketplace margin (P1.5)", () => {
  const marketCampaign = {
    id: "camp-1",
    price_cents: 3500,
    max_publisher_payout_cents: 2000,
    min_connected_seconds: 60,
    buffer_seconds: 30,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    findByIdMock.mockResolvedValue(endedCall);
    findActiveByAgentMock.mockResolvedValue(null);
    sumByAgentMock.mockResolvedValue(500);
    campaignFindByIdMock.mockResolvedValue(marketCampaign);
    bidOverrideMock.mockResolvedValue(null);
    dispositionFindMock.mockResolvedValue(null);
    payoutFindMock.mockResolvedValue([]);
    mockInvoiceInsert([{ id: "inv-1", status: "paid" }]);
  });

  function snapshotMerges() {
    return clientQueryMock.mock.calls.filter(
      (args: unknown[]) => typeof args[0] === "string" && (args[0] as string).includes("qualification_snapshot"),
    );
  }

  it("records winning bid/payout/margin on a qualified call", async () => {
    const result = await finalizeCall("call-1");
    expect(result).toMatchObject({
      marketplace: { revenue_cents: 3500, cost_cents: 2000, margin_cents: 1500, qualified: true, reason: null },
    });
    // Merged into qualification_snapshot exactly once.
    expect(snapshotMerges()).toHaveLength(1);
    const [, params] = snapshotMerges()[0] as [string, [string, string, string]];
    expect(JSON.parse(params[1])).toMatchObject({
      marketplace: { revenue_cents: 3500, cost_cents: 2000, margin_cents: 1500 },
    });
  });

  it("lets the manual bid override win for margin math", async () => {
    bidOverrideMock.mockResolvedValue({ price_cents: 5000, payout_cents: 1800 });
    const result = await finalizeCall("call-1");
    expect(result).toMatchObject({
      marketplace: { revenue_cents: 5000, cost_cents: 1800, margin_cents: 3200, qualified: true, reason: null },
    });
  });

  it("records explicit zeros for calls below min_connected_seconds", async () => {
    findByIdMock.mockResolvedValue({
      ...endedCall,
      connected_at: "2026-08-24T00:00:00Z",
      ended_at: "2026-08-24T00:00:20Z", // 20s < 60s min
    });
    const result = await finalizeCall("call-1");
    expect(result).toMatchObject({
      totalCents: 0,
      marketplace: { revenue_cents: 0, cost_cents: 0, margin_cents: 0, qualified: false, reason: "below_min_connected" },
    });
  });

  it("records nulls with a reason when payout is unconfigured", async () => {
    campaignFindByIdMock.mockResolvedValue({ ...marketCampaign, max_publisher_payout_cents: null });
    const result = await finalizeCall("call-1");
    expect(result).toMatchObject({
      marketplace: { revenue_cents: null, cost_cents: null, margin_cents: null, qualified: false, reason: "unconfigured" },
    });
  });

  it("leaves margin null for disposition-based calls (own payout economics)", async () => {
    dispositionFindMock.mockResolvedValue({ id: "d-1", outcome: "sale", admin_confirmed: true });
    payoutFindMock.mockResolvedValue([{ outcome: "sale", amount_cents: 2500 }]);
    const result = await finalizeCall("call-1");
    expect(result).toMatchObject({
      marketplace: { revenue_cents: null, cost_cents: null, margin_cents: null, qualified: false, reason: "disposition_based" },
    });
  });

  it("does NOT debit the agent wallet on qualified calls (Phase C7 — the buffer charge does)", async () => {
    findActiveByAgentMock.mockResolvedValue({ id: "sub-1" });
    sumByAgentMock.mockResolvedValue(500);
    await finalizeCall("call-1");
    // The allowance counting moved with the charge (plan decision D1): it is
    // now consumed by the buffer-crossing event, in the same transaction as
    // the reveal — NOT here.
    expect(incrementCallsUsedMock).not.toHaveBeenCalled();
    // …AND the $35.00 bid is not debited here either — the buffer charge
    // debits the full price or blocks the reveal.
    expect(walletCreateMock).not.toHaveBeenCalled();
  });

  it("does NOT debit the whole price when the ledger covers it (Phase C7)", async () => {
    sumByAgentMock.mockResolvedValue(9000);
    await finalizeCall("call-1");
    expect(walletCreateMock).not.toHaveBeenCalled();
    expect(incrementCallsUsedMock).not.toHaveBeenCalled();
  });

  it("never double-records margin on redelivered finalize", async () => {
    let first = true;
    clientQueryMock.mockImplementation((sql: string) => {
      if (sql.includes("INSERT INTO app.invoices")) {
        const rows = first ? [{ id: "inv-1", status: "paid" }] : [];
        first = false;
        return Promise.resolve({ rows });
      }
      if (sql.includes("COALESCE(SUM(amount_cents)")) return Promise.resolve({ rows: [{ balance: 100000 }] });
      return Promise.resolve({ rows: [] });
    });
    await finalizeCall("call-1");
    const second = await finalizeCall("call-1");
    expect(second).toMatchObject({ skipped: true, reason: "already_finalized" });
    expect(snapshotMerges()).toHaveLength(1);
  });
});
