import { beforeEach, describe, expect, it, vi } from "vitest";

const AGENT_ID = "00000000-0000-4000-8000-000000000001";
const authState = vi.hoisted(() => ({ role: "admin", isHead: false }));
const getAgent360Mock = vi.hoisted(() => vi.fn());
const capturedOptions = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock("@/server/services/agent-360", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/agent-360")>();
  return {
    ...actual,
    getAgent360: getAgent360Mock,
  };
});

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (
      handler: (req: Request, ctx: Record<string, unknown>) => Promise<Response>,
      options: { resource?: "agents"; action?: "manage"; allowHead?: boolean } = {},
    ) => {
      capturedOptions.push(options as Record<string, unknown>);
      return async (req: Request, ctx: Record<string, unknown>) => {
        try {
          if (options.resource && options.action) {
            actual.requirePermission(authState.role, options.resource, options.action);
          }
          return await handler(req, {
            ...ctx,
            user: {
              id: "user-1",
              name: "Admin",
              email: "admin@example.com",
              role: authState.role,
            },
            agencyId: "agency-1",
            membership: { id: "membership-1", agency_id: "agency-1", role: authState.role },
            isHead: authState.isHead,
          });
        } catch (error) {
          const err = error as { message?: string; status?: number; errors?: string[] };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500, err.errors);
        }
      };
    },
  };
});

const { Agent360QueryError } = await import("@/server/services/agent-360");
const { NotFoundError } = await import("@/server/errors");
const { GET } = await import("./route");

function request(search = "", id = AGENT_ID) {
  return GET(
    new Request(`http://x/api/v1/admin/agents/${id}/360${search}`, { method: "GET" }),
    { params: Promise.resolve({ id }) } as never,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  authState.role = "admin";
  authState.isHead = false;
  getAgent360Mock.mockResolvedValue({
    tab: "overview",
    subject: { id: AGENT_ID, display_code: "AG-0001" },
    identity: { state: "approved", reason: "approved", decided_at: null },
    balance_cents: 25000,
    call_count: 3,
    last_access: null,
    risk: [],
  });
});

describe("GET /api/v1/admin/agents/[id]/360 — permission and scope", () => {
  it("requires agents:manage with NO head elevation", () => {
    expect(capturedOptions[0]).toEqual({ resource: "agents", action: "manage" });
    expect(capturedOptions[0]).not.toHaveProperty("allowHead");
  });

  it("returns the service payload for a platform admin", async () => {
    const response = await request("?tab=overview");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.data.tab).toBe("overview");
    expect(Object.keys(body.data.identity).sort()).toEqual(["decided_at", "reason", "state"]);
    expect(getAgent360Mock).toHaveBeenCalledTimes(1);
    const [id, params] = getAgent360Mock.mock.calls[0];
    expect(id).toBe(AGENT_ID);
    expect(params.get("tab")).toBe("overview");
  });

  it("refuses an ordinary agent before any evidence reader runs", async () => {
    authState.role = "agent";
    const response = await request();
    expect(response.status).toBe(403);
    expect((await response.json()).message).toContain("agents:manage");
    expect(getAgent360Mock).not.toHaveBeenCalled();
  });

  it("does not elevate an agency head", async () => {
    authState.role = "agent";
    authState.isHead = true;
    const response = await request();
    expect(response.status).toBe(403);
    expect(getAgent360Mock).not.toHaveBeenCalled();
  });

  it("refuses a publisher", async () => {
    authState.role = "publisher";
    const response = await request();
    expect(response.status).toBe(403);
    expect(getAgent360Mock).not.toHaveBeenCalled();
  });

  it("maps an invalid UUID / invalid query to a 400 and an unknown agent to a 404", async () => {
    getAgent360Mock.mockRejectedValueOnce(
      new Agent360QueryError("Invalid agent id: id must be a uuid"),
    );
    const invalid = await request("", "not-a-uuid");
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).message).toContain("uuid");

    getAgent360Mock.mockRejectedValueOnce(new NotFoundError("Agent not found"));
    const missing = await request("", "00000000-0000-4000-8000-000000000099");
    expect(missing.status).toBe(404);
  });

  it("forwards the path id and query to the service (the query is parsed by the service)", async () => {
    await request("?tab=calls&type=ended&page=2");
    const [id, params] = getAgent360Mock.mock.calls[0];
    expect(id).toBe(AGENT_ID);
    expect(params.get("tab")).toBe("calls");
    expect(params.get("type")).toBe("ended");
    expect(params.get("page")).toBe("2");
  });

  it("marks the evidence response Cache-Control: no-store", async () => {
    const response = await request("?tab=overview");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
