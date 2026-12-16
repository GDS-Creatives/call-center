import { describe, it, expect, vi, beforeEach } from "vitest";

const listRecentMock = vi.hoisted(() =>
  vi.fn(async () => ({ rows: [], total: 0 })),
);

vi.mock("@/server/services/admin-credits", () => ({
  listRecentAdjustments: listRecentMock,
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

function get(url = "http://x/api/v1/admin/credits/export?format=csv") {
  return GET(new Request(url, { method: "GET" }), { params: Promise.resolve({}) } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  listRecentMock.mockResolvedValue({ rows: [], total: 0 } as never);
});

describe("GET /api/v1/admin/credits/export", () => {
  it("exports the trail as CSV", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(listRecentMock).toHaveBeenCalled();
  });

  it("passes the agency and agent filters through", async () => {
    await get(
      "http://x/api/v1/admin/credits/export?format=csv&agency_id=11111111-1111-4111-8111-111111111111&agent_id=22222222-2222-4222-8222-222222222222",
    );
    expect(listRecentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        agencyId: "11111111-1111-4111-8111-111111111111",
        agentId: "22222222-2222-4222-8222-222222222222",
      }),
    );
  });

  it("400s a filter that is not a uuid, and never reaches the service", async () => {
    const res = await get("http://x/api/v1/admin/credits/export?format=csv&agency_id=agency-1");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain("agency_id");
    expect(body.message).toContain("uuid");
    expect(listRecentMock).not.toHaveBeenCalled();
  });

  it("400s an agent filter that is not a uuid", async () => {
    const res = await get("http://x/api/v1/admin/credits/export?format=csv&agent_id=not-a-uuid");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain("agent_id");
    expect(listRecentMock).not.toHaveBeenCalled();
  });

  it("400s an unsupported format", async () => {
    const res = await get("http://x/api/v1/admin/credits/export?format=pdf");
    expect(res.status).toBe(400);
    expect(listRecentMock).not.toHaveBeenCalled();
  });
});
