import { beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ role: "admin" }));
const queryMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (
      handler: (req: Request, ctx: Record<string, unknown>) => Promise<Response>,
      options: { resource?: "wallet"; action?: "manage" } = {},
    ) => async (req: Request, ctx: Record<string, unknown>) => {
      try {
        if (options.resource && options.action) {
          actual.requirePermission(authState.role, options.resource, options.action);
        }
        return await handler(req, {
          ...ctx,
          user: { id: "user-1", name: "Test User", role: authState.role },
          agencyId: null,
          membership: null,
          isHead: false,
        });
      } catch (error) {
        const err = error as { message?: string; status?: number; errors?: string[] };
        return actual.fail(err.message ?? "Internal server error", err.status ?? 500, err.errors);
      }
    },
  };
});

const { GET: listGet } = await import("./route");
const { GET: exportGet } = await import("./export/route");

const ledgerRows = [
  {
    id: "entry-1",
    type: "top_up",
    amount_cents: 25000,
    currency: "USD",
    call_id: "",
    agent_id: "agent-1",
    agency_id: "agency-1",
    provider_reference: "ref-1",
    idempotency_key: "key-1",
    created_at: "2026-12-15T10:00:00.000Z",
    running_balance: 25000,
    agent_code: "AG-0001",
    agent_name: "Jane Doe",
    agency_name: "Agency One",
  },
  {
    id: "entry-2",
    type: "charge",
    amount_cents: -500,
    currency: "USD",
    call_id: "call-1",
    agent_id: "agent-1",
    agency_id: "agency-1",
    provider_reference: "ref-2",
    idempotency_key: "key-2",
    created_at: "2026-12-15T11:00:00.000Z",
    running_balance: 24500,
    agent_code: "AG-0001",
    agent_name: "Jane Doe",
    agency_name: "Agency One",
  },
];

function listRequest(url = "http://x/api/v1/admin/finance?view=ledger") {
  return listGet(new Request(url, { method: "GET" }), { params: Promise.resolve({}) } as never);
}

function exportRequest(url = "http://x/api/v1/admin/finance/export?view=ledger") {
  return exportGet(new Request(url, { method: "GET" }), { params: Promise.resolve({}) } as never);
}

beforeEach(() => {
  authState.role = "admin";
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes("COUNT(*)")) return [{ count: String(ledgerRows.length) }];
    return ledgerRows;
  });
});

describe("GET /api/v1/admin/finance", () => {
  it("rejects a missing view and names the valid views", async () => {
    const response = await listRequest("http://x/api/v1/admin/finance");
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.message).toContain("ledger, invoices, fees, payments");
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("rejects an unknown view", async () => {
    const response = await listRequest("http://x/api/v1/admin/finance?view=unknown");
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.message).toContain("ledger, invoices, fees, payments");
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("refuses an agent before any platform money query runs", async () => {
    authState.role = "agent";
    const response = await listRequest();
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.message).toContain("wallet:manage");
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("returns the mocked rows with pagination", async () => {
    const response = await listRequest();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(2);
    expect(body.pagination).toEqual({ page: 1, limit: 25, total: 2, totalPages: 1 });
  });
});

describe("GET /api/v1/admin/finance/export", () => {
  it("refuses an agent before any platform money query runs", async () => {
    // The export route carries its own `wallet:manage` guard; the list
    // route's test does not prove it, and the export spans more money.
    authState.role = "agent";
    const response = await exportRequest();
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.message).toContain("wallet:manage");
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("rejects an unsupported format with the established wording", async () => {
    const response = await exportRequest("http://x/api/v1/admin/finance/export?view=ledger&format=json");
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.message).toBe('Unsupported export format "json". Use format=csv or format=xlsx');
  });

  it("returns a CSV with the ledger header, every mocked row, and an attachment filename", async () => {
    const response = await exportRequest();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="ledger-export-\d+\.csv"$/,
    );

    const lines = (await response.text()).split("\r\n");
    expect(lines[0]).toBe(
      "Date,Agent,Agency,Type,Direction,Amount,Amount (cents),Currency,Balance After,Balance After (cents),Call ID,Reference,Idempotency Key,Entry ID",
    );
    expect(lines).toHaveLength(ledgerRows.length + 1);
  });

  it("applies the same filters in the export SQL", async () => {
    const response = await exportRequest(
      "http://x/api/v1/admin/finance/export?view=payments&mode=test",
    );
    expect(response.status).toBe(200);
    const call = queryMock.mock.calls.find(([sql]) => String(sql).includes("FROM app.payments"));
    expect(call).toBeDefined();
    expect(String(call?.[0])).toContain("cs_live_%");
    expect(String(call?.[0])).toContain("cs_test_%");
    expect(String(call?.[0])).toContain("= false");
    expect(call?.[1]).toEqual([expect.any(Number)]);
  });

  it("tells the admin when the export was cut at the cap", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("COUNT(*)")) return [{ count: String(ledgerRows.length) }];
      return Array.from({ length: 5001 }, (_, index) => ({
        ...ledgerRows[0],
        id: `entry-${index}`,
      }));
    });

    const response = await exportRequest();
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Export-Truncated")).toBe("true");
  });

  it("does not claim truncation when everything fitted", async () => {
    const response = await exportRequest();
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Export-Truncated")).toBeNull();
  });

  it("rejects a status the database cannot hold", async () => {
    const response = await exportRequest(
      "http://x/api/v1/admin/finance/export?view=payments&status=complete",
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.message).toContain("pending, completed, failed, refunded");
    expect(queryMock).not.toHaveBeenCalled();
  });
});
