import { describe, it, expect, vi, beforeEach } from "vitest";

const queryMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => [] as unknown[]),
);
const queryOneMock = vi.hoisted(() => vi.fn(async () => null as unknown));
const transactionMock = vi.hoisted(() =>
  vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({ query: vi.fn() })),
);
const lockPotMock = vi.hoisted(() => vi.fn(async () => undefined));
const sumByAgencyMock = vi.hoisted(() => vi.fn(async () => 0));
const sumByAgentMock = vi.hoisted(() => vi.fn(async () => 0));
const insertParamsMock = vi.hoisted(() => ({ current: null as unknown[] | null }));

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: queryOneMock,
  transaction: transactionMock,
}));

vi.mock("@/server/repositories", () => ({
  walletEntries: {
    findMany: vi.fn(async () => ({ rows: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } })),
    create: vi.fn(),
    lockPot: lockPotMock,
    sumByAgency: sumByAgencyMock,
    sumByAgent: sumByAgentMock,
  },
  agents: { findByMembershipId: vi.fn(async () => ({ id: "agent-own" })) },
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
            agencyId: "agency-1",
            membership: { id: "membership-1", agency_id: "agency-1", role: "admin" },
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
  insertParamsMock.current = null;
  queryOneMock.mockImplementation(async () => null);
  queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes("SELECT idempotency_key FROM app.wallet_entries")) return [];
    if (sql.includes("INSERT INTO app.wallet_entries")) {
      insertParamsMock.current = params ?? null;
      const keys = (params?.[5] as string[]) ?? [];
      return keys.map((key, i) => ({ id: `entry-${i}`, idempotency_key: key }));
    }
    if (sql.includes("running_balance::text AS running_balance")) {
      const ids = (params?.[0] as string[]) ?? [];
      const insertParams = insertParamsMock.current ?? [];
      const currencies = (insertParams[7] as string[]) ?? [];
      const callIds = (insertParams[8] as Array<string | null>) ?? [];
      const types = (insertParams[6] as string[]) ?? [];
      return ids.map((id, i) => ({
        id,
        running_balance: "500",
        agency_id: "agency-1",
        agent_id: null,
        type: types[i] ?? "manual_adjustment",
        amount_cents: "500",
        currency: currencies[i] ?? "USD",
        call_id: callIds[i] ?? null,
        provider_reference: "wallet-entries-api",
        idempotency_key: (insertParams[5] as string[])[i],
        created_at: "2026-12-14T00:00:00.000Z",
      }));
    }
    return [];
  });
});

describe("POST /api/v1/wallet/entries field preservation", () => {
  it("stores a non-USD currency through the audited service", async () => {
    const res = await post({ ...validEntry, currency: "EUR" });

    expect(res.status).toBe(200);
    expect(insertParamsMock.current?.[7]).toEqual(["EUR"]);
    const body = await res.json();
    expect(body.data.currency).toBe("EUR");
  });

  it("stores the call id through the audited service", async () => {
    const callId = "11111111-1111-4111-8111-111111111111";
    const res = await post({ ...validEntry, call_id: callId });

    expect(res.status).toBe(200);
    expect(insertParamsMock.current?.[8]).toEqual([callId]);
    const body = await res.json();
    expect(body.data.call_id).toBe(callId);
  });

  it("accepts and stores transfer ledger entries", async () => {
    const res = await post({ ...validEntry, type: "transfer" });

    expect(res.status).toBe(200);
    expect(insertParamsMock.current?.[6]).toEqual(["transfer"]);
    const body = await res.json();
    expect(body.data.type).toBe("transfer");
  });

  it("accepts and stores disposition_payout ledger entries", async () => {
    const res = await post({ ...validEntry, type: "disposition_payout" });

    expect(res.status).toBe(200);
    expect(insertParamsMock.current?.[6]).toEqual(["disposition_payout"]);
    const body = await res.json();
    expect(body.data.type).toBe("disposition_payout");
  });
});
