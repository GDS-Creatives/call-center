import { describe, it, expect, vi, beforeEach } from "vitest";

const findManyMock = vi.hoisted(() => vi.fn(async () => ({ rows: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } })));
const createMock = vi.hoisted(() => vi.fn(async () => ({ id: "e-1" })));
const findAgentMock = vi.hoisted(() => vi.fn(async () => ({ id: "agent-own" })));
const lockPotMock = vi.hoisted(() => vi.fn(async () => undefined));

// Phase D3: the ledger write now goes through the audited service, so the
// money and the admin-IP trail are written in ONE transaction. The service's
// own locking is covered by `admin-credits.test.ts`.
const applyWalletAdjustmentsMock = vi.hoisted(() =>
  vi.fn(async () => [
    {
      idempotencyKey: "adj-1",
      status: "applied" as const,
      entryId: "e-1",
      amountCents: 500,
      balanceAfter: 500,
      reason: null,
      entry: {
        id: "e-1",
        agency_id: "agency-1",
        agent_id: null,
        type: "manual_adjustment",
        amount_cents: 500,
        currency: "USD",
        call_id: null,
        provider_reference: null,
        idempotency_key: "adj-1",
        created_at: "2026-12-14T00:00:00.000Z",
        running_balance: 500,
      },
    },
  ]),
);

vi.mock("@/server/db", () => ({
  transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({ query: vi.fn() })),
  query: vi.fn(async () => []),
  queryOne: vi.fn(async () => null),
}));

vi.mock("@/server/repositories", () => ({
  walletEntries: { findMany: findManyMock, create: createMock, lockPot: lockPotMock },
  agents: { findByMembershipId: findAgentMock },
}));

vi.mock("@/server/services/admin-credits", () => ({
  applyWalletAdjustments: applyWalletAdjustmentsMock,
  LEDGER_TYPES: [
    "top_up",
    "reserve",
    "release",
    "charge",
    "refund",
    "manual_adjustment",
    "payout",
    "disposition_payout",
    "transfer",
  ],
}));

let ctxRole = "agent";
let ctxIsHead = false;

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (handler: (req: Request, ctx: unknown) => Promise<Response>) => {
      return async (req: Request, ctx: unknown) => {
        try {
          return await handler(req, {
            ...(ctx as object),
            user: { id: "u-1", role: ctxRole },
            agencyId: "agency-1",
            membership: { id: "m-1", agency_id: "agency-1", role: "agent" },
            isHead: ctxIsHead,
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

function get() {
  return GET(
    new Request("http://x/api/v1/wallet/entries?page=1&limit=10", { method: "GET" }),
    { params: Promise.resolve({}) } as never,
  );
}

function post(body: unknown) {
  return POST(
    new Request("http://x/api/v1/wallet/entries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) } as never,
  );
}

const validEntry = {
  agency_id: "agency-1",
  type: "manual_adjustment",
  amount_cents: 500,
  currency: "USD",
  idempotency_key: "adj-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  ctxRole = "agent";
  ctxIsHead = false;
  findAgentMock.mockResolvedValue({ id: "agent-own" } as never);
});

describe("wallet entries isolation + schema", () => {
  it("forces plain agents to their own rows on GET", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ filters: { agent_id: "agent-own" } }),
    );
  });

  it("filters a plain agent by agent_id ONLY (one pot can span two agencies)", async () => {
    // Phase D2: the pot is keyed by agent_id. An agent whose rows span two
    // agencies (AG-0022: a $250.00 top-up in one, a $16.00 charge in the
    // other) must still see BOTH rows, or the ledger does not add up to the
    // balance shown above it.
    await get();
    const call = findManyMock.mock.calls[0] as unknown as [{ filters: Record<string, unknown> }];
    expect(call[0].filters.agent_id).toBe("agent-own");
    expect(call[0].filters.agency_id).toBeUndefined();
  });

  it("keeps the agency-wide view for heads and admins", async () => {
    ctxIsHead = true;
    await get();
    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ filters: { agency_id: "agency-1" } }),
    );
    expect(findAgentMock).not.toHaveBeenCalled();
  });

  it("accepts ledger_type entries (top_up/charge/...) instead of 500ing", async () => {
    ctxRole = "admin";
    const res = await post(validEntry);
    expect(res.status).toBe(200);
    expect(applyWalletAdjustmentsMock).toHaveBeenCalledWith(
      [expect.objectContaining({ type: "manual_adjustment", amountCents: 500 })],
      expect.anything(),
      "admin_credits",
    );
  });

  it("422s legacy deposit/withdrawal types", async () => {
    ctxRole = "admin";
    const res = await post({ ...validEntry, type: "deposit" });
    expect(res.status).toBe(422);
    expect(applyWalletAdjustmentsMock).not.toHaveBeenCalled();
  });

  it("writes the money AND the admin-IP trail in one transaction", async () => {
    // Phase D3: this route used to write the ledger row on its own — a
    // second, unaudited way to move money. It now goes through the same
    // service as Admin › Credits, so the trail can never be skipped.
    ctxRole = "admin";
    const res = await post(validEntry);
    expect(res.status).toBe(200);
    const [adjustments, actor] = applyWalletAdjustmentsMock.mock.calls[0] as unknown as [
      Array<{ agencyId: string; agentId: string | null; idempotencyKey: string }>,
      { ip: string; userId: string | null },
    ];
    expect(adjustments[0].agencyId).toBe("agency-1");
    expect(adjustments[0].agentId).toBeNull();
    expect(adjustments[0].idempotencyKey).toBe("adj-1");
    expect(actor.ip).toBeDefined();
  });

  it("409s when the entry was already written (the idempotency key was used)", async () => {
    ctxRole = "admin";
    applyWalletAdjustmentsMock.mockResolvedValueOnce([
      {
        idempotencyKey: "adj-1",
        status: "skipped" as const,
        entryId: null,
        amountCents: 500,
        balanceAfter: null,
        reason: null,
        entry: null,
      } as never,
    ]);
    const res = await post(validEntry);
    expect(res.status).toBe(409);
  });
});
