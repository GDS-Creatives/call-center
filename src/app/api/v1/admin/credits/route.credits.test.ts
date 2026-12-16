import { describe, it, expect, vi, beforeEach } from "vitest";

const applySingleMock = vi.hoisted(() =>
  vi.fn(async () => ({
    entryId: "entry-1",
    amountCents: 5000,
    balanceAfter: 12450,
    label: "Jane Doe (AG-0002)",
    displayCode: "AG-0002",
    idempotencyKey: "manual_1",
  })),
);
const importCsvMock = vi.hoisted(() =>
  vi.fn(async () => ({
    batchId: "b1",
    contentFingerprint: "f1",
    applied: 2,
    skipped: 0,
    lines: [],
    errors: [],
  })),
);
const listRecentMock = vi.hoisted(() =>
  vi.fn(async () => ({ rows: [], total: 0 })),
);

vi.mock("@/server/services/admin-credits", () => ({
  applySingleAdjustment: applySingleMock,
  importCreditCsv: importCsvMock,
  listRecentAdjustments: listRecentMock,
}));

vi.mock("@/server/rate-limit", () => ({
  clientIp: (req: Request) =>
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown",
  clientIpSource: (req: Request) =>
    req.headers.get("x-forwarded-for") ? "x-forwarded-for" : "unknown",
  clientIpDetails: (req: Request) => ({
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown",
    source: req.headers.get("x-forwarded-for") ? ("x-forwarded-for" as const) : ("unknown" as const),
    trusted: Boolean(req.headers.get("x-forwarded-for")),
  }),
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

const { GET, POST } = await import("./route");

function get(url = "http://x/api/v1/admin/credits?page=1&limit=50") {
  return GET(new Request(url, { method: "GET" }), { params: Promise.resolve({}) } as never);
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://x/api/v1/admin/credits", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) } as never,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  applySingleMock.mockResolvedValue({
    entryId: "entry-1",
    amountCents: 5000,
    balanceAfter: 12450,
    label: "Jane Doe (AG-0002)",
    displayCode: "AG-0002",
    idempotencyKey: "manual_1",
  } as never);
  importCsvMock.mockResolvedValue({
    batchId: "b1",
    contentFingerprint: "f1",
    applied: 2,
    skipped: 0,
    lines: [],
    errors: [],
  } as never);
  listRecentMock.mockResolvedValue({ rows: [], total: 0 } as never);
});

describe("GET /api/v1/admin/credits", () => {
  it("returns the trail", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(listRecentMock).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, limit: 50 }),
    );
  });

  it("passes the agency and agent filters through", async () => {
    await get(
      "http://x/api/v1/admin/credits?agency_id=11111111-1111-4111-8111-111111111111&agent_id=22222222-2222-4222-8222-222222222222",
    );
    expect(listRecentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        agencyId: "11111111-1111-4111-8111-111111111111",
        agentId: "22222222-2222-4222-8222-222222222222",
      }),
    );
  });

  it("400s a filter that is not a uuid, and never reaches the service", async () => {
    const res = await get("http://x/api/v1/admin/credits?agency_id=agency-1");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain("agency_id");
    expect(body.message).toContain("uuid");
    expect(listRecentMock).not.toHaveBeenCalled();
  });

  it("400s an agent filter that is not a uuid", async () => {
    const res = await get("http://x/api/v1/admin/credits?agent_id=not-a-uuid");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain("agent_id");
    expect(listRecentMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/admin/credits", () => {
  it("credits the wallet with the admin's IP stamped on the trail", async () => {
    const res = await post(
      { kind: "agent", target: "AG-0002", amount_cents: 5000, direction: "credit", reason: "Goodwill" },
      { "x-forwarded-for": "203.0.113.9, 10.0.0.1" },
    );
    expect(res.status).toBe(200);
    expect(applySingleMock).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "agent",
        target: "AG-0002",
        amountCents: 5000,
        reason: "Goodwill",
      }),
      expect.objectContaining({ ip: "203.0.113.9" }),
    );
  });

  it("passes the trusted-proxy verdict on to the service", async () => {
    await post(
      { kind: "agent", target: "AG-0002", amount_cents: 5000, direction: "credit" },
      { "x-forwarded-for": "203.0.113.9" },
    );
    expect(applySingleMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        ip: "203.0.113.9",
        ipSource: "x-forwarded-for",
        ipTrusted: true,
      }),
    );
  });

  it("records an untrusted IP as untrusted", async () => {
    await post({ kind: "agent", target: "AG-0002", amount_cents: 5000, direction: "credit" });
    expect(applySingleMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ ip: "unknown", ipTrusted: false }),
    );
  });

  it("sends a DEBIT as a negative amount", async () => {
    await post({ kind: "agent", target: "AG-0002", amount_cents: 5000, direction: "debit" });
    expect(applySingleMock).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: -5000 }),
      expect.anything(),
    );
  });

  it("forwards the client's idempotency key so a double-click cannot double-credit", async () => {
    await post({
      kind: "agent",
      target: "AG-0002",
      amount_cents: 5000,
      direction: "credit",
      idempotency_key: "manual_client_1",
    });
    expect(applySingleMock).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: "manual_client_1" }),
      expect.anything(),
    );
  });

  it("422s a zero or negative amount", async () => {
    const zero = await post({ kind: "agent", target: "AG-0002", amount_cents: 0, direction: "credit" });
    expect(zero.status).toBe(422);
    const negative = await post({ kind: "agent", target: "AG-0002", amount_cents: -100, direction: "credit" });
    expect(negative.status).toBe(422);
    expect(applySingleMock).not.toHaveBeenCalled();
  });

  it("422s an unknown kind", async () => {
    const res = await post({ kind: "wallet", target: "AG-0002", amount_cents: 100, direction: "credit" });
    expect(res.status).toBe(422);
    expect(applySingleMock).not.toHaveBeenCalled();
  });

  it("422s a missing target", async () => {
    const res = await post({ kind: "agent", amount_cents: 100, direction: "credit" });
    expect(res.status).toBe(422);
    expect(applySingleMock).not.toHaveBeenCalled();
  });

  it("surfaces the server's overdraft refusal verbatim", async () => {
    applySingleMock.mockRejectedValue(
      Object.assign(new Error("A debit of $50.00 would overdraw Jane Doe (AG-0002) (balance $10.00)."), {
        status: 400,
      }),
    );
    const res = await post({ kind: "agent", target: "AG-0002", amount_cents: 5000, direction: "debit" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain("overdraw");
  });
});
