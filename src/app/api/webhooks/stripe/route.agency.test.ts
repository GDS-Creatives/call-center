import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  walletCreateMock,
  findBySessionIdMock,
  markCompletedMock,
  syncMock,
} = vi.hoisted(() => ({
  walletCreateMock: vi.fn(),
  findBySessionIdMock: vi.fn(),
  markCompletedMock: vi.fn(),
  syncMock: vi.fn(async () => ({ checked: 0, paused: [], unpaused: [], skipped: [] })),
}));

const fakeEvent: {
  type: string;
  data: { object: { id: string; payment_intent: string; metadata: Record<string, string>; amount_total: number } };
} = {
  type: "checkout.session.completed",
  data: {
    object: {
      id: "cs_agency_9",
      payment_intent: "pi_agency_9",
      metadata: { type: "agency_wallet_topup", agency_id: "agency-1" },
      amount_total: 500000,
    },
  },
};

vi.mock("@/server/stripe", () => ({
  getStripe: vi.fn(async () => ({ webhooks: { constructEvent: vi.fn(() => fakeEvent) } })),
  getWebhookSecret: vi.fn(async () => "whsec_test"),
  invalidateStripeCache: vi.fn(),
}));

vi.mock("@/server/repositories/payments", () => ({
  payments: {
    findBySessionId: findBySessionIdMock,
    markCompleted: markCompletedMock,
    create: vi.fn(),
  },
}));

vi.mock("@/server/repositories", () => ({
  walletEntries: { create: walletCreateMock },
  agentSubscriptions: { findActiveByAgent: vi.fn(), create: vi.fn() },
}));

vi.mock("@/server/db", () => ({
  query: vi.fn(async () => []),
  queryOne: vi.fn(async () => null),
  transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) =>
    fn({ query: vi.fn(async () => ({ rows: [] })) }),
  ),
}));

vi.mock("@/server/services/offer-wallet-sync", () => ({
  syncOfferWalletPauses: syncMock,
}));

// The webhook evidence writer is a separate concern from the money. It is
// mocked here so these tests stay about the money, and so they never touch
// a database. Its own behaviour is proved in webhook-log.test.ts.
const recordWebhookDeliveryMock = vi.hoisted(() =>
  vi.fn(async (_input: Record<string, unknown>) => ({ status: "ok", deliveryCount: 1 })),
);

vi.mock("@/server/services/webhook-log", () => ({
  recordWebhookDelivery: recordWebhookDeliveryMock,
}));

process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";

const { POST } = await import("@/app/api/webhooks/stripe/route");

function makeRequest(): Request {
  return new Request("http://localhost/api/webhooks/stripe", {
    method: "POST",
    headers: { "stripe-signature": "sig" },
    body: "{}",
  });
}

describe("stripe webhook — agency top-up (single pot, Phase D2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findBySessionIdMock.mockResolvedValue({
      id: "pay-1",
      agency_id: "agency-1",
      agent_id: null,
      status: "pending",
      amount_cents: 500000,
      fee_cents: 0,
      currency: "usd",
    });
  });

  it("credits ONLY the agency ledger (no agent pot, no pool table)", async () => {
    const res = await POST(makeRequest());
    expect(res.status).toBe(200);
    expect(markCompletedMock).toHaveBeenCalledWith("pay-1", "pi_agency_9", expect.anything());
    expect(walletCreateMock).toHaveBeenCalledTimes(1);
    const [args] = walletCreateMock.mock.calls[0] as [Record<string, unknown>];
    expect(args.agent_id).toBeUndefined();
    expect(args.agency_id).toBe("agency-1");
    expect(args.amount_cents).toBe(500000);
    expect(args.idempotency_key).toBe("stripe_cs_agency_9");
    // Client decision: no automatic Retreaver pause/unpause runs after
    // top-ups — campaigns stay exactly as a human left them.
    expect(syncMock).not.toHaveBeenCalled();
  });

  it("ignores redelivery of a completed payment (no double credit)", async () => {
    findBySessionIdMock.mockResolvedValue({
      id: "pay-1",
      agency_id: "agency-1",
      agent_id: null,
      status: "completed",
      amount_cents: 500000,
      currency: "usd",
    });
    const res = await POST(makeRequest());
    expect(res.status).toBe(200);
    expect(markCompletedMock).not.toHaveBeenCalled();
    expect(walletCreateMock).not.toHaveBeenCalled();
  });

  it("heals orphan sessions (Sept-22 $1 hole): missing row is rebuilt from metadata", async () => {
    findBySessionIdMock.mockResolvedValue(null);
    fakeEvent.data.object.metadata = { type: "agency_wallet_topup", agency_id: "agency-1", credit_cents: "500000", fee_cents: "0" };
    const createMock = vi.mocked((await import("@/server/repositories/payments")).payments.create);
    createMock.mockResolvedValue({
      id: "pay-healed",
      agency_id: "agency-1",
      agent_id: null,
      status: "pending",
      amount_cents: 500000,
      fee_cents: 0,
      currency: "usd",
    } as never);
    const res = await POST(makeRequest());
    expect(res.status).toBe(200);
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({ stripe_session_id: "cs_agency_9", amount_cents: 500000 }),
    );
    expect(walletCreateMock).toHaveBeenCalledTimes(1);
    fakeEvent.data.object.metadata = { type: "agency_wallet_topup", agency_id: "agency-1" };
  });

  it("404s unknown sessions with unusable metadata", async () => {
    findBySessionIdMock.mockResolvedValue(null);
    fakeEvent.data.object.metadata = { type: "mystery" } as never;
    const res = await POST(makeRequest());
    expect(res.status).toBe(404);
    expect(walletCreateMock).not.toHaveBeenCalled();
    fakeEvent.data.object.metadata = { type: "agency_wallet_topup", agency_id: "agency-1" };
  });

  it("credits the NET amount — the 3% fee is never minted (Phase 4)", async () => {
    // New-shape row: user asked for 25000 credit, Stripe charged 25750 gross.
    findBySessionIdMock.mockResolvedValue({
      id: "pay-fee",
      agency_id: "agency-1",
      agent_id: null,
      status: "pending",
      amount_cents: 25000,
      fee_cents: 750,
      currency: "usd",
    });
    const res = await POST(makeRequest());
    expect(res.status).toBe(200);
    const [args] = walletCreateMock.mock.calls[0] as [Record<string, unknown>];
    expect(args.amount_cents).toBe(25000);
  });
});
