import { describe, it, expect, vi, beforeEach } from "vitest";

const findCallMock = vi.hoisted(() => vi.fn());
const findAgentMock = vi.hoisted(() => vi.fn());
const rejectCallMock = vi.hoisted(() => vi.fn(async () => ({ id: "call-1", state: "routing" })));

vi.mock("@/server/repositories", () => ({
  calls: { findById: findCallMock },
  agents: { findById: findAgentMock },
}));

vi.mock("@/server/services/call-orchestrator", () => ({
  rejectCall: rejectCallMock,
}));

type TestCtx = {
  user: { id: string; role: string };
  membership: { id: string; role?: string } | null;
  agencyId?: string | null;
};

let testCtx: TestCtx;

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (handler: (req: Request, ctx: unknown) => Promise<Response>) => {
      return async (req: Request, ctx: unknown) => {
        try {
          return await handler(req, { ...(ctx as object), ...testCtx });
        } catch (e: unknown) {
          const err = e as { message?: string; status?: number };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500);
        }
      };
    },
  };
});

const { POST } = await import("./route");

function post(id = "call-1") {
  return POST(new Request(`http://x/api/v1/calls/${id}/reject`, { method: "POST" }), {
    params: Promise.resolve({ id }),
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  testCtx = {
    user: { id: "u-1", role: "agent" },
    membership: { id: "m-1", role: "agent" },
    agencyId: "agency-1",
  };
  findCallMock.mockResolvedValue({ id: "call-1", agent_id: "agent-1", agency_id: "agency-1", state: "ringing" });
  findAgentMock.mockResolvedValue({ id: "agent-1", membership_id: "m-1" });
});

describe("POST /api/v1/calls/[id]/reject", () => {
  it("lets the assigned agent reject their own call", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(rejectCallMock).toHaveBeenCalledWith("call-1");
  });

  it("403s another agent's call", async () => {
    findAgentMock.mockResolvedValue({ id: "agent-1", membership_id: "m-other" });
    const res = await post();
    expect(res.status).toBe(403);
    expect(rejectCallMock).not.toHaveBeenCalled();
  });

  it("403s a membership-less agent", async () => {
    testCtx.membership = null;
    const res = await post();
    expect(res.status).toBe(403);
    expect(rejectCallMock).not.toHaveBeenCalled();
  });

  it("lets a platform admin reject a call without an agency membership", async () => {
    testCtx = { user: { id: "admin-1", role: "admin" }, membership: null, agencyId: null };
    const res = await post();
    expect(res.status).toBe(200);
    expect(rejectCallMock).toHaveBeenCalledWith("call-1");
  });

  it("404s an unknown call", async () => {
    findCallMock.mockResolvedValue(null);
    const res = await post("missing");
    expect(res.status).toBe(404);
    expect(rejectCallMock).not.toHaveBeenCalled();
  });
});
