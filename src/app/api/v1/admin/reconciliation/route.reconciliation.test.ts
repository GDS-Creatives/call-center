import { describe, it, expect, vi, beforeEach } from "vitest";

const listReconciliationMock = vi.hoisted(() =>
  vi.fn(async () => ({
    rows: [],
    total: 0,
    summary: { reconciled: 0, not_charged: 0, short: 0, unknown: 0, mismatch: 0, total: 0 },
  })),
);
const reconcilePotsMock = vi.hoisted(() => vi.fn(async () => []));

vi.mock("@/server/services/ledger-reconciliation", () => ({
  listReconciliation: listReconciliationMock,
  reconcilePots: reconcilePotsMock,
}));

vi.mock("@/server/rate-limit", () => ({
  clientIp: () => "203.0.113.9",
  createRateLimiter: () => async () => true,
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
            agencyId: null,
            membership: null,
            isHead: false,
          });
        } catch (e: unknown) {
          const err = e as { message?: string; status?: number; errors?: string[] };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500, err.errors);
        }
      };
    },
  };
});

const { GET } = await import("./route");

function get(url = "http://x/api/v1/admin/reconciliation?page=1&limit=50") {
  return GET(new Request(url, { method: "GET" }), { params: Promise.resolve({}) } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  listReconciliationMock.mockResolvedValue({
    rows: [],
    total: 0,
    summary: { reconciled: 0, not_charged: 0, short: 0, unknown: 0, mismatch: 0, total: 0 },
  } as never);
  reconcilePotsMock.mockResolvedValue([] as never);
});

describe("GET /api/v1/admin/reconciliation", () => {
  it("returns the calls, the pots and the summary", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toHaveProperty("calls");
    expect(body.data).toHaveProperty("pots");
    expect(body.data).toHaveProperty("summary");
  });

  it("passes the agency and agent filters through", async () => {
    await get(
      "http://x/api/v1/admin/reconciliation?agency_id=11111111-1111-4111-8111-111111111111&agent_id=22222222-2222-4222-8222-222222222222",
    );
    expect(listReconciliationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        agencyId: "11111111-1111-4111-8111-111111111111",
        agentId: "22222222-2222-4222-8222-222222222222",
      }),
    );
  });

  it("400s a filter that is not a uuid, and never reaches the service", async () => {
    const res = await get("http://x/api/v1/admin/reconciliation?agency_id=agency-1");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain("agency_id");
    expect(body.message).toContain("uuid");
    expect(listReconciliationMock).not.toHaveBeenCalled();
    expect(reconcilePotsMock).not.toHaveBeenCalled();
  });

  it("400s an agent filter that is not a uuid", async () => {
    const res = await get("http://x/api/v1/admin/reconciliation?agent_id=not-a-uuid");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain("agent_id");
    expect(listReconciliationMock).not.toHaveBeenCalled();
  });
});
