import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The E2 acceptance test on the Stripe route.
 *
 * The client's acceptance is: **a bad Stripe signature produces a row with
 * `status = 'error'` and the route still returns 401.** That has two halves
 * and both are proved here:
 *
 *   1. THE ROW IS WRITTEN BEFORE THE 401 GOES BACK. The route awaits the
 *      evidence write before it returns, so the row exists when Stripe is
 *      told "no". The test holds the write open and proves the response has
 *      NOT been sent yet.
 *   2. THE BUSINESS SEMANTICS DO NOT MOVE. The 401, the 200 and the money
 *      are exactly what they were before the evidence was added.
 */

/** The shape the writer is called with. */
interface DeliveryFacts {
  source: string;
  errored: boolean;
  actedOn: boolean;
  verified: boolean;
  providerEventId: string | null;
  eventType: string | null;
  responseCode: number;
  rawBody: string;
  relatedType: string | null;
  relatedId: string | null;
}

const recordWebhookDeliveryMock = vi.hoisted(() =>
  vi.fn(async (_input: DeliveryFacts) => ({ status: "ok", deliveryCount: 1 })),
);

vi.mock("@/server/services/webhook-log", () => ({
  recordWebhookDelivery: recordWebhookDeliveryMock,
}));

const constructEventMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/stripe", () => ({
  getStripe: vi.fn(async () => ({
    webhooks: { constructEvent: constructEventMock },
    charges: { retrieve: vi.fn(async () => null) },
  })),
  getWebhookSecret: vi.fn(async () => "whsec_test"),
  invalidateStripeCache: vi.fn(),
}));

const findOrCreateTopupPaymentMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/services/payment-credit", () => ({
  creditTopupPayment: vi.fn(async () => ({ credited: true })),
  findOrCreateTopupPayment: findOrCreateTopupPaymentMock,
  reversePaymentCredit: vi.fn(),
}));

vi.mock("@/server/repositories/payments", () => ({
  payments: {
    findBySessionId: vi.fn(async () => ({ id: "pay-1", agency_id: null, agent_id: null, amount_cents: 5000, status: "completed" })),
    findByPaymentIntentId: vi.fn(async () => null),
    markCompleted: vi.fn(),
    markRefunded: vi.fn(),
    setLivemode: vi.fn(),
    create: vi.fn(),
  },
}));

vi.mock("@/server/repositories", () => ({
  walletEntries: { create: vi.fn() },
  agentSubscriptions: { findActiveByAgent: vi.fn(async () => null), findByAgent: vi.fn(async () => []), update: vi.fn(), create: vi.fn() },
}));

vi.mock("@/server/db", () => ({
  query: vi.fn(async () => []),
  queryOne: vi.fn(async () => null),
  transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) =>
    fn({ query: vi.fn(async () => ({ rows: [] })) }),
  ),
}));

process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";

const { POST } = await import("@/app/api/webhooks/stripe/route");

function stripeRequest(body = '{"id":"evt_1"}', withSignature = true): Request {
  return new Request("http://localhost/api/webhooks/stripe", {
    method: "POST",
    headers: withSignature ? { "stripe-signature": "sig" } : {},
    body,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  recordWebhookDeliveryMock.mockImplementation(async () => ({ status: "ok", deliveryCount: 1 }));
  findOrCreateTopupPaymentMock.mockResolvedValue({
    payment: { id: "pay-1", agency_id: null, agent_id: null, amount_cents: 5000 },
    kind: "agent",
  });
});

describe("stripe webhook — the delivery evidence", () => {
  it("records a BAD SIGNATURE as an error delivery and still returns 401", async () => {
    constructEventMock.mockImplementation(() => {
      throw new Error("bad signature");
    });

    const response = await POST(stripeRequest());

    // The business semantics DO NOT MOVE.
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Invalid signature" });

    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);
    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(facts.source).toBe("stripe");
    expect(facts.errored).toBe(true);
    expect(facts.actedOn).toBe(false);
    // An UNVERIFIED body may never claim an event id.
    expect(facts.verified).toBe(false);
    expect(facts.providerEventId).toBeNull();
    expect(facts.responseCode).toBe(401);
  });

  it("records a MISSING SIGNATURE as an error delivery and still returns 401", async () => {
    const response = await POST(stripeRequest('{"id":"evt_1"}', false));

    expect(response.status).toBe(401);
    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);
    expect(recordWebhookDeliveryMock.mock.calls[0][0].errored).toBe(true);
    expect(recordWebhookDeliveryMock.mock.calls[0][0].verified).toBe(false);
  });

  it("writes the row BEFORE the 401 goes back to Stripe", async () => {
    constructEventMock.mockImplementation(() => {
      throw new Error("bad signature");
    });

    // Hold the evidence write open.
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    recordWebhookDeliveryMock.mockImplementation(async () => {
      await held;
      return { status: "error", deliveryCount: 0 };
    });

    let settled = false;
    const pending = POST(stripeRequest()).then((r) => {
      settled = true;
      return r;
    });

    // Give the route a chance to run: the write is in flight, so the
    // response has NOT been sent yet.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);

    release?.();
    const response = await pending;
    expect(settled).toBe(true);
    expect(response.status).toBe(401);
  });

  it("records a VERIFIED delivery with its event id and the raw body", async () => {
    constructEventMock.mockImplementation(() => ({
      id: "evt_123",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_123",
          payment_intent: "pi_123",
          metadata: { type: "agent_wallet_topup", agent_id: null, agency_id: null },
          amount_total: 5000,
          livemode: true,
        },
      },
    }));

    const response = await POST(stripeRequest('{"id":"evt_123"}'));

    expect(response.status).toBe(200);
    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(facts.errored).toBe(false);
    expect(facts.actedOn).toBe(true);
    expect(facts.verified).toBe(true);
    expect(facts.providerEventId).toBe("evt_123");
    expect(facts.eventType).toBe("checkout.session.completed");
    expect(facts.responseCode).toBe(200);
    // The RAW body is handed over for the hash — not a re-serialised object.
    expect(facts.rawBody).toBe('{"id":"evt_123"}');
    expect(facts.relatedType).toBe("stripe_session");
    expect(facts.relatedId).toBe("cs_123");
  });

  it("marks an event type we have no branch for as NOT acted on", async () => {
    constructEventMock.mockImplementation(() => ({
      id: "evt_456",
      type: "invoice.created",
      data: { object: { id: "in_456" } },
    }));

    const response = await POST(stripeRequest('{"id":"evt_456"}'));

    expect(response.status).toBe(200);
    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    // No branch for this type → the writer will call it "ignored".
    expect(facts.actedOn).toBe(false);
    expect(facts.verified).toBe(true);
  });

  it("never lets the evidence write change what Stripe is told", async () => {
    constructEventMock.mockImplementation(() => ({
      id: "evt_789",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_789",
          payment_intent: "pi_789",
          metadata: {},
          amount_total: 5000,
          livemode: true,
        },
      },
    }));

    // The evidence pipeline is broken.
    recordWebhookDeliveryMock.mockRejectedValue(new Error("database unavailable"));

    const response = await POST(stripeRequest('{"id":"evt_789"}'));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ received: true });
  });

  it("keeps the ORIGINAL 401 when the BODY cannot be read", async () => {
    // Before the evidence writer existed, the body was read INSIDE the same
    // try as the signature check, so an unreadable body produced the
    // "Invalid signature" 401. That behaviour must not move.
    const request = {
      headers: new Headers({ "stripe-signature": "sig" }),
      url: "http://localhost/api/webhooks/stripe",
      text: () => {
        throw new Error("stream error");
      },
    } as unknown as Request;

    const response = await POST(request);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Invalid signature" });

    // And the attempt still leaves a row.
    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);
    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(facts.errored).toBe(true);
    expect(facts.verified).toBe(false);
    expect(facts.responseCode).toBe(401);
    expect(facts.rawBody).toBeNull();
  });

  it("keeps the MISSING-SIGNATURE 401 and does not read the body first", async () => {
    let textRead = false;
    const request = {
      headers: new Headers({}),
      url: "http://localhost/api/webhooks/stripe",
      text: async () => {
        textRead = true;
        return "{}";
      },
    } as unknown as Request;

    const response = await POST(request);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Missing stripe-signature" });
    // The original route checked the signature BEFORE reading the body.
    expect(textRead).toBe(false);
    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);
    expect(recordWebhookDeliveryMock.mock.calls[0][0].errored).toBe(true);
  });

  it("records an ERROR row when the money branch throws, and rethrows", async () => {
    constructEventMock.mockImplementation(() => ({
      id: "evt_boom",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_boom",
          payment_intent: "pi_boom",
          metadata: { type: "agent_wallet_topup" },
          amount_total: 5000,
          livemode: true,
        },
      },
    }));
    findOrCreateTopupPaymentMock.mockRejectedValue(new Error("payment service down"));

    await expect(POST(stripeRequest('{"id":"evt_boom"}'))).rejects.toThrow(
      "payment service down",
    );

    // A delivery that threw must still leave a row — an exception that
    // skipped the writer would be a delivery with NO evidence at all.
    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);
    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(facts.errored).toBe(true);
    expect(facts.responseCode).toBe(500);
    expect(facts.verified).toBe(true);
    expect(facts.providerEventId).toBe("evt_boom");
  });

  it("marks a FAILED REVERSAL as an error, not as ok", async () => {
    constructEventMock.mockImplementation(() => ({
      id: "evt_refund",
      type: "charge.refunded",
      data: {
        object: {
          id: "ch_refund",
          payment_intent: "pi_refund",
          amount: 5000,
          amount_refunded: 5000,
        },
      },
    }));
    // The payment lookup finds a payment, but the reversal throws.
    const paymentsModule = await import("@/server/repositories/payments");
    vi.mocked(paymentsModule.payments.findByPaymentIntentId).mockResolvedValue({
      id: "pay-1",
      agency_id: null,
      agent_id: null,
      amount_cents: 5000,
      status: "completed",
    } as never);
    const creditModule = await import("@/server/services/payment-credit");
    vi.mocked(creditModule.reversePaymentCredit).mockRejectedValue(
      new Error("reversal failed"),
    );

    const response = await POST(stripeRequest('{"id":"evt_refund"}'));

    expect(response.status).toBe(500);
    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    // The route answered 500, so the delivery FAILED. A row marked 'ok'
    // for a failed reversal would be a lie.
    expect(facts.errored).toBe(true);
    expect(facts.responseCode).toBe(500);
  });

  it("marks a 404 'Payment not found' as an ERROR delivery, not as ok", async () => {
    // The route answers Stripe with a 404, so Stripe retries. A row marked
    // 'ok' for a 404 would contradict what the provider was told.
    constructEventMock.mockImplementation(() => ({
      id: "evt_missing",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_missing",
          payment_intent: "pi_missing",
          metadata: { type: "agent_wallet_topup" },
          amount_total: 5000,
          livemode: true,
        },
      },
    }));
    // The payment lookup finds nothing.
    findOrCreateTopupPaymentMock.mockResolvedValue(null);

    const response = await POST(stripeRequest('{"id":"evt_missing"}'));

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "Payment not found" });

    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(facts.errored).toBe(true);
    expect(facts.responseCode).toBe(404);
    expect(facts.verified).toBe(true);
    expect(facts.providerEventId).toBe("evt_missing");
  });
});
