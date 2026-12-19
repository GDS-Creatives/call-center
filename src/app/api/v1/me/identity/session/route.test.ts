import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findAgentMock = vi.hoisted(() => vi.fn());
const findUserAgentMock = vi.hoisted(() => vi.fn());
const systemGetMock = vi.hoisted(() => vi.fn());
const insertPendingMock = vi.hoisted(() => vi.fn());
const fetchMock = vi.fn();

vi.mock("@/server/repositories", () => ({
  agents: { findByMembershipId: findAgentMock, findByUserId: findUserAgentMock },
}));

vi.mock("@/server/repositories/system-settings", () => ({
  systemSettings: { get: systemGetMock, set: vi.fn() },
}));

vi.mock("@/server/repositories/identity-verifications", () => ({
  insertPendingVerification: insertPendingMock,
}));

let currentContext: Record<string, unknown> = {};

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (handler: (req: Request, ctx: unknown) => Promise<Response>) => {
      return async (req: Request, ctx: unknown) => {
        try {
          return await handler(req, { ...(ctx as object), ...currentContext });
        } catch (e: unknown) {
          const err = e as { message?: string; status?: number };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500);
        }
      };
    },
  };
});

const { POST } = await import("./route");
const { _resetRateLimiterState } = await import("@/server/rate-limit");

const ORIGINAL_ENV = { ...process.env };
const ctx = { params: Promise.resolve({}) } as never;

function request(body?: unknown) {
  return new Request("http://x/api/v1/me/identity/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  process.env.REDIS_URL = "";
  delete process.env.TRUSTED_PROXY_HEADER;
  delete process.env.IDENTITY_VERIFICATION_ENABLED;
  delete process.env.DIDIT_API_KEY;
  delete process.env.DIDIT_WORKFLOW_ID;
  delete process.env.DIDIT_WEBHOOK_SECRET;
  _resetRateLimiterState();
  currentContext = {
    user: { id: "user-1", email: "agent@example.com", name: "Agent", role: "agent" },
    agencyId: "agency-1",
    membership: { id: "membership-1", agency_id: "agency-1", role: "agent" },
    isHead: false,
  };
  findAgentMock.mockResolvedValue({
    id: "agent-self",
    agency_id: "agency-1",
    membership_id: "membership-1",
    user_id: "user-1",
    approval_status: "approved",
  });
  findUserAgentMock.mockResolvedValue(null);
  systemGetMock.mockResolvedValue({ enabled: true });
  insertPendingMock.mockResolvedValue({ id: "verification-1" });
  fetchMock.mockResolvedValue(
    new Response(
      JSON.stringify({
        session_id: "session-abc",
        url: "https://verify.didit.me/session/abc",
        status: "Not Started",
      }),
      { status: 201, headers: { "Content-Type": "application/json" } },
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  process.env = { ...ORIGINAL_ENV };
  _resetRateLimiterState();
});

describe("POST /api/v1/me/identity/session", () => {
  it("OFF → 404 with zero DB reads, zero rate-limit spend and zero Didit traffic", async () => {
    // 12 requests (> the 10-per-window limiter) must all stay 404: the flag
    // is checked before any rate-limit token, settings read or agent lookup.
    for (let i = 0; i < 12; i += 1) {
      const response = await POST(request(), ctx);
      expect(response.status).toBe(404);
    }
    expect(findAgentMock).not.toHaveBeenCalled();
    expect(findUserAgentMock).not.toHaveBeenCalled();
    expect(systemGetMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(insertPendingMock).not.toHaveBeenCalled();
  });

  it("deployment flag ON but the stored toggle OFF → 404 with zero agent reads, zero rate-limit spend and zero Didit traffic", async () => {
    process.env.IDENTITY_VERIFICATION_ENABLED = "true";
    process.env.DIDIT_API_KEY = "didit-key-1234";
    process.env.DIDIT_WORKFLOW_ID = "wf-123";
    systemGetMock.mockResolvedValue(null);
    for (let i = 0; i < 12; i += 1) {
      const response = await POST(request(), ctx);
      expect(response.status).toBe(404);
    }
    expect(findAgentMock).not.toHaveBeenCalled();
    expect(findUserAgentMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(insertPendingMock).not.toHaveBeenCalled();
  });

  it("a settings read failure → 503 before any rate-limit spend, agent read or Didit traffic", async () => {
    process.env.IDENTITY_VERIFICATION_ENABLED = "true";
    systemGetMock.mockRejectedValue(new Error("settings db down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await POST(request(), ctx);
    expect(response.status).toBe(503);
    expect(findAgentMock).not.toHaveBeenCalled();
    expect(findUserAgentMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(insertPendingMock).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("enabled but not configured (no API key / workflow id) → 503 with zero Didit traffic", async () => {
    process.env.IDENTITY_VERIFICATION_ENABLED = "1";
    const response = await POST(request(), ctx);
    expect(response.status).toBe(503);
    expect((await response.json()).message).toContain("not configured");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(insertPendingMock).not.toHaveBeenCalled();
  });

  it("returns Didit's redirect url, stores the pending row, and never exposes the API key", async () => {
    process.env.IDENTITY_VERIFICATION_ENABLED = "true";
    process.env.DIDIT_API_KEY = "didit-super-secret-key";
    process.env.DIDIT_WORKFLOW_ID = "wf-123";

    const response = await POST(request(), ctx);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.data).toEqual({ url: "https://verify.didit.me/session/abc" });
    const raw = JSON.stringify(body);
    expect(raw).not.toContain("didit-super-secret-key");
    expect(raw).not.toContain("wf-123");
    expect(raw).not.toContain("session-abc");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://verification.didit.me/v3/session/");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("didit-super-secret-key");
    const sent = JSON.parse(String(init.body)) as Record<string, string>;
    expect(sent.workflow_id).toBe("wf-123");
    expect(sent.vendor_data).toBe("user-1");
    expect(sent.callback).toContain("/dashboard/identity");

    expect(insertPendingMock).toHaveBeenCalledWith({
      userId: "user-1",
      agentId: "agent-self",
      agencyId: "agency-1",
      sessionId: "session-abc",
      workflowId: "wf-123",
      ip: null,
    });
  });

  it("is self-only: a body naming another agent is ignored and the session uses the signed-in agent", async () => {
    process.env.IDENTITY_VERIFICATION_ENABLED = "true";
    process.env.DIDIT_API_KEY = "didit-key";
    process.env.DIDIT_WORKFLOW_ID = "wf-123";

    const response = await POST(request({ agent_id: "other-agent", user_id: "other-user" }), ctx);
    expect(response.status).toBe(200);
    expect(insertPendingMock).toHaveBeenCalledTimes(1);
    const inserted = insertPendingMock.mock.calls[0][0] as Record<string, unknown>;
    expect(inserted.agentId).toBe("agent-self");
    expect(inserted.userId).toBe("user-1");
    expect(inserted).not.toHaveProperty("other-agent");
  });

  it("returns 403 when the signed-in user has no agent profile", async () => {
    process.env.IDENTITY_VERIFICATION_ENABLED = "true";
    findAgentMock.mockResolvedValue(null);
    findUserAgentMock.mockResolvedValue(null);
    const response = await POST(request(), ctx);
    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps a Didit failure to 502 without leaking the provider body or the key", async () => {
    process.env.IDENTITY_VERIFICATION_ENABLED = "true";
    process.env.DIDIT_API_KEY = "didit-key-secret";
    process.env.DIDIT_WORKFLOW_ID = "wf-123";
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ detail: "vendor_data victim@example.com blocked" }), { status: 400 }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await POST(request(), ctx);
    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body.message).not.toContain("victim@example.com");
    expect(JSON.stringify(body)).not.toContain("didit-key-secret");
    expect(insertPendingMock).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
