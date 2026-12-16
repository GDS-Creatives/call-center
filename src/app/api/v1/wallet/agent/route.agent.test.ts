import { describe, it, expect, vi, beforeEach } from "vitest";

const findAgentMock = vi.hoisted(() =>
  vi.fn(async () => ({
    id: "agent-real",
    agency_id: "agency-real",
    display_code: "AG-0042",
  })),
);
const walletCreateMock = vi.hoisted(() => vi.fn(async () => ({ id: "untracked-entry" })));
const applyWalletAdjustmentsMock = vi.hoisted(() =>
  vi.fn(async () => [
    {
      idempotencyKey: "agent_topup_agent-real_key",
      status: "applied" as const,
      entryId: "audited-entry",
      amountCents: 5000,
      balanceAfter: 5000,
      reason: "Manual wallet top-up",
      entry: {
        id: "audited-entry",
        agency_id: "agency-real",
        agent_id: "agent-real",
        type: "top_up",
        amount_cents: 5000,
        currency: "USD",
        call_id: null,
        provider_reference: "wallet-agent-api",
        idempotency_key: "agent_topup_agent-real_key",
        created_at: "2026-12-14T00:00:00.000Z",
        running_balance: 5000,
      },
    },
  ]),
);

vi.mock("@/server/repositories", () => ({
  walletEntries: {
    create: walletCreateMock,
    sumByAgent: vi.fn(async () => 0),
    runningBalanceByAgent: vi.fn(async () => 0),
  },
  agents: { findByMembershipId: findAgentMock },
}));

vi.mock("@/server/rate-limit", () => ({
  clientIpDetails: () => ({
    ip: "203.0.113.9",
    source: "x-forwarded-for" as const,
    trusted: true,
  }),
}));

vi.mock("@/server/services/admin-credits", () => ({
  applyWalletAdjustments: applyWalletAdjustmentsMock,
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
            user: { id: "admin-1", name: "Admin", role: "admin" },
            agencyId: "agency-from-context",
            membership: { id: "membership-1", agency_id: "agency-from-context", role: "agent" },
            isHead: false,
          });
        } catch (e: unknown) {
          const err = e as { message?: string; status?: number };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500);
        }
      };
    },
  };
});

const { POST } = await import("./route");

function post(body: unknown) {
  return POST(
    new Request("http://x/api/v1/wallet/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) } as never,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  findAgentMock.mockResolvedValue({
    id: "agent-real",
    agency_id: "agency-real",
    display_code: "AG-0042",
  } as never);
  applyWalletAdjustmentsMock.mockResolvedValue([
    {
      idempotencyKey: "agent_topup_agent-real_key",
      status: "applied" as const,
      entryId: "audited-entry",
      amountCents: 5000,
      balanceAfter: 5000,
      reason: "Manual wallet top-up",
      entry: {
        id: "audited-entry",
        agency_id: "agency-real",
        agent_id: "agent-real",
        type: "top_up",
        amount_cents: 5000,
        currency: "USD",
        call_id: null,
        provider_reference: "wallet-agent-api",
        idempotency_key: "agent_topup_agent-real_key",
        created_at: "2026-12-14T00:00:00.000Z",
        running_balance: 5000,
      },
    },
  ] as never);
});

describe("POST /api/v1/wallet/agent", () => {
  it("delegates the top-up to the audited service using the agent's real agency", async () => {
    const res = await post({ amount_cents: 5000, notes: "Manual correction" });

    expect(res.status).toBe(200);
    expect(walletCreateMock).not.toHaveBeenCalled();
    expect(applyWalletAdjustmentsMock).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          kind: "agent",
          agencyId: "agency-real",
          agentId: "agent-real",
          amountCents: 5000,
          type: "top_up",
          currency: "USD",
        }),
      ],
      expect.objectContaining({
        userId: "admin-1",
        ip: "203.0.113.9",
        ipSource: "x-forwarded-for",
        ipTrusted: true,
      }),
      "wallet_agent_topup",
    );
  });

  it("refuses an agent with no real agency instead of booking a default pot", async () => {
    findAgentMock.mockResolvedValue({
      id: "agent-real",
      agency_id: null,
      display_code: "AG-0042",
    } as never);

    const res = await post({ amount_cents: 5000 });

    expect(res.status).toBe(409);
    expect(applyWalletAdjustmentsMock).not.toHaveBeenCalled();
    expect(walletCreateMock).not.toHaveBeenCalled();
  });
});
