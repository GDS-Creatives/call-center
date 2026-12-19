import { beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ role: "admin", isHead: false }));
const listQueueMock = vi.hoisted(() => vi.fn());
const decideMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/services/identity-compliance", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/identity-compliance")>();
  return {
    ...actual,
    listIdentityComplianceQueue: listQueueMock,
    decideIdentityVerification: decideMock,
  };
});

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (
      handler: (req: Request, ctx: Record<string, unknown>) => Promise<Response>,
      options: { resource?: "agents"; action?: "manage" } = {},
    ) => async (req: Request, ctx: Record<string, unknown>) => {
      try {
        if (options.resource && options.action) {
          actual.requirePermission(authState.role, options.resource, options.action);
        }
        return await handler(req, {
          ...ctx,
          user: { id: "admin-1", name: "Admin", role: authState.role },
          agencyId: "agency-1",
          membership: { id: "membership-1", agency_id: "agency-1", role: "member" },
          isHead: authState.isHead,
        });
      } catch (error) {
        const err = error as { message?: string; status?: number; errors?: string[] };
        return actual.fail(err.message ?? "Internal server error", err.status ?? 500, err.errors);
      }
    },
  };
});

const { GET } = await import("./route");
const { POST } = await import("./decisions/route");

const ctx = { params: Promise.resolve({}) } as never;

function decideRequest(body: unknown) {
  return new Request("http://x/api/v1/admin/compliance/decisions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  authState.role = "admin";
  authState.isHead = false;
  listQueueMock.mockResolvedValue([{ id: "verification-1", signals: ["shared_ip"] }]);
  decideMock.mockResolvedValue({
    id: "verification-1",
    action: "override",
    status: "declined",
    reason: "manual check",
  });
});

describe("GET /api/v1/admin/compliance", () => {
  it("refuses an ordinary agent and an agency head before the queue is read", async () => {
    authState.role = "agent";
    authState.isHead = true;
    const response = await GET(new Request("http://x/api/v1/admin/compliance"), ctx);
    expect(response.status).toBe(403);
    expect(listQueueMock).not.toHaveBeenCalled();
  });

  it("returns the queue for a platform admin", async () => {
    const response = await GET(new Request("http://x/api/v1/admin/compliance"), ctx);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toEqual([{ id: "verification-1", signals: ["shared_ip"] }]);
  });
});

describe("POST /api/v1/admin/compliance/decisions", () => {
  it("refuses an agency head", async () => {
    authState.role = "agent";
    authState.isHead = true;
    const response = await POST(
      decideRequest({ id: "11111111-2222-3333-4444-555555555555", action: "approve" }),
      ctx,
    );
    expect(response.status).toBe(403);
    expect(decideMock).not.toHaveBeenCalled();
  });

  it("rejects a non-uuid verification id", async () => {
    const response = await POST(decideRequest({ id: "not-a-uuid", action: "approve" }), ctx);
    expect(response.status).toBe(422);
    expect(decideMock).not.toHaveBeenCalled();
  });

  it("passes an audited override through and returns the service result", async () => {
    const response = await POST(
      decideRequest({
        id: "11111111-2222-3333-4444-555555555555",
        action: "override",
        status: "declined",
        reason: "manual check",
      }),
      ctx,
    );
    expect(response.status).toBe(200);
    expect(decideMock).toHaveBeenCalledWith({
      id: "11111111-2222-3333-4444-555555555555",
      action: "override",
      status: "declined",
      reason: "manual check",
      actorUserId: "admin-1",
      ip: null,
      userAgent: null,
    });
    const body = await response.json();
    expect(body.message).toContain("audited");
  });
});
