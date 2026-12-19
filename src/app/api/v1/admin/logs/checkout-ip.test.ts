import { beforeEach, describe, expect, it, vi } from "vitest";

const paymentsCreateMock = vi.hoisted(() => vi.fn());
const ipDetailsMock = vi.hoisted(() => vi.fn());
const stripeSessionCreateMock = vi.hoisted(() => vi.fn());
const findAgentMock = vi.hoisted(() => vi.fn());
const findPlanMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/repositories/payments", () => ({
  payments: { create: paymentsCreateMock },
}));

vi.mock("@/server/repositories", () => ({
  agents: { findByMembershipId: findAgentMock },
  agentPlans: { findById: findPlanMock },
}));

vi.mock("@/server/rate-limit", () => ({
  clientIpDetails: ipDetailsMock,
}));

vi.mock("@/server/stripe", () => ({
  getStripe: async () => ({
    checkout: {
      sessions: {
        create: stripeSessionCreateMock,
        expire: vi.fn(),
      },
    },
  }),
}));

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (
      handler: (req: Request, ctx: Record<string, unknown>) => Promise<Response>,
    ) => async (req: Request, ctx: Record<string, unknown>) => {
      try {
        return await handler(req, {
          ...ctx,
          user: { id: "user-1", name: "Test User", role: "agent" },
          agencyId: "00000000-0000-4000-8000-000000000002",
          membership: {
            id: "00000000-0000-4000-8000-000000000003",
            agency_id: "00000000-0000-4000-8000-000000000002",
            role: "agent",
          },
          isHead: false,
        });
      } catch (error) {
        const err = error as { message?: string; status?: number };
        return actual.fail(err.message ?? "Internal server error", err.status ?? 500);
      }
    },
  };
});

const { POST: agencyCheckout } = await import("../../wallet/create-checkout/route");
const { POST: agentCheckout } = await import("../../wallet/agent/create-checkout/route");
const { POST: subscriptionCheckout } = await import("../../agent-subscriptions/create-checkout/route");

function post(
  route: (req: Request, ctx: never) => Promise<Response>,
  url: string,
  body: unknown,
): Promise<Response> {
  return route(
    new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) } as never,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  ipDetailsMock.mockReturnValue({
    ip: "203.0.113.10",
    source: "x-forwarded-for",
    trusted: true,
  });
  let stripeId = 0;
  stripeSessionCreateMock.mockImplementation(async () => {
    stripeId += 1;
    return { id: `cs_test_${stripeId}`, url: "https://pay.test", livemode: true };
  });
  findAgentMock.mockResolvedValue({
    id: "00000000-0000-4000-8000-000000000001",
  });
  findPlanMock.mockResolvedValue({
    id: "00000000-0000-4000-8000-000000000004",
    active: true,
    price_cents: 5000,
    name: "Pro",
  });
  paymentsCreateMock.mockResolvedValue({ id: "payment-1" });
});

describe("checkout customer-IP capture", () => {
  it("captures the resolver result in all three checkout routes", async () => {
    const agency = await post(
      agencyCheckout,
      "http://x/api/v1/wallet/create-checkout",
      { amount_cents: 1000 },
    );
    const agent = await post(
      agentCheckout,
      "http://x/api/v1/wallet/agent/create-checkout",
      { amount_cents: 2000 },
    );
    const subscription = await post(
      subscriptionCheckout,
      "http://x/api/v1/agent-subscriptions/create-checkout",
      { plan_id: "00000000-0000-4000-8000-000000000004" },
    );

    expect(agency.status).toBe(200);
    expect(agent.status).toBe(200);
    expect(subscription.status).toBe(200);
    expect(ipDetailsMock).toHaveBeenCalledTimes(3);
    expect(paymentsCreateMock).toHaveBeenCalledTimes(3);
    for (const call of paymentsCreateMock.mock.calls) {
      expect(call[0]).toMatchObject({
        ip_address: "203.0.113.10",
        ip_source: "x-forwarded-for",
        ip_trusted: true,
      });
    }
  });

  it("never persists a NULL checkout address as trusted in any checkout route", async () => {
    // An invalid configured proxy header still identifies the attempted
    // source, but it produces no address and therefore cannot be trusted.
    ipDetailsMock.mockReturnValue({
      ip: "unknown",
      source: "x-forwarded-for",
      trusted: false,
    });

    const agency = await post(
      agencyCheckout,
      "http://x/api/v1/wallet/create-checkout",
      { amount_cents: 1000 },
    );
    const agent = await post(
      agentCheckout,
      "http://x/api/v1/wallet/agent/create-checkout",
      { amount_cents: 2000 },
    );
    const subscription = await post(
      subscriptionCheckout,
      "http://x/api/v1/agent-subscriptions/create-checkout",
      { plan_id: "00000000-0000-4000-8000-000000000004" },
    );

    expect(agency.status).toBe(200);
    expect(agent.status).toBe(200);
    expect(subscription.status).toBe(200);
    expect(paymentsCreateMock).toHaveBeenCalledTimes(3);
    for (const call of paymentsCreateMock.mock.calls) {
      expect(call[0]).toMatchObject({
        ip_address: null,
        ip_source: "x-forwarded-for",
        ip_trusted: false,
      });
    }
  });
});
