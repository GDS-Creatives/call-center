import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const findAgentMock = vi.hoisted(() =>
  vi.fn(async (_membershipId: string) => ({
    id: "agent-self",
    agency_id: "agency-1",
    membership_id: "membership-1",
    user_id: "user-1",
    approval_status: "approved",
    availability: "offline",
    priority: 100,
    states: [],
    zip_prefixes: [],
    licenses: [],
    skills: [],
    endpoint_types: [],
    last_assigned_at: null,
    forwarding_number: null,
    npn: null,
    display_code: "AG-0001",
    presence_seen_at: null,
  })),
);

const findUserAgentMock = vi.hoisted(() => vi.fn(async (_userId: string) => null as unknown));

const policyStateMock = vi.hoisted(() =>
  vi.fn(async () => ({
    active: true,
    version: "2026-12-15",
    text: "I agree that Coverage Calls may automatically charge my subscription and other fees when they become due.",
    url: "/privacy",
    published_version: "2026-12-15",
    reason: null,
  })),
);

const recordConsentMock = vi.hoisted(() =>
  vi.fn(async (input: Record<string, unknown>) => ({
    id: "event-1",
    sequence: "1",
    agency_id: input.agencyId ?? null,
    agent_id: input.agentId,
    user_id: input.userId ?? null,
    consented: input.consented,
    policy_version: "2026-12-15",
    consent_text: "text",
    policy_url: "/privacy",
    ip_address: "203.0.113.9",
    ip_source: "x-forwarded-for",
    ip_trusted: true,
    user_agent: "vitest",
    device_fingerprint: "fingerprint-1234",
    created_at: "2026-12-15T10:00:00.000Z",
  })),
);

const resolveConsentMock = vi.hoisted(() =>
  vi.fn(async (agentId: string, options: { policy?: unknown } = {}) => ({
    event: null,
    mayCharge: false,
    consented: false,
    policyVersion: "2026-12-15",
    policy: options.policy ?? {
      active: true,
      version: "2026-12-15",
      text: "text",
      url: "/privacy",
      published_version: "2026-12-15",
      reason: null,
    },
    reason: "no_event",
    agentId,
  })),
);

vi.mock("@/server/repositories", () => ({
  agents: { findByMembershipId: findAgentMock, findByUserId: findUserAgentMock },
}));

vi.mock("@/server/services/fee-consent", () => ({
  feeConsentPolicyState: policyStateMock,
  recordFeeConsent: recordConsentMock,
  resolveCurrentFeeConsent: resolveConsentMock,
  deviceFingerprint: () => "fingerprint-1234",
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

const { GET, POST } = await import("./route");
const { _resetRateLimiterState } = await import("@/server/rate-limit");

const ctx = { params: Promise.resolve({}) } as never;

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://x/api/v1/me/fee-consent", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function getRequest(query = "", headers: Record<string, string> = {}) {
  return new Request(`http://x/api/v1/me/fee-consent${query}`, { method: "GET", headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  // The memory limiter keeps the test deterministic (no Redis round-trip).
  process.env.REDIS_URL = "";
  delete process.env.TRUSTED_PROXY_HEADER;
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
    availability: "offline",
    priority: 100,
    states: [],
    zip_prefixes: [],
    licenses: [],
    skills: [],
    endpoint_types: [],
    last_assigned_at: null,
    forwarding_number: null,
    npn: null,
    display_code: "AG-0001",
    presence_seen_at: null,
  } as never);
  findUserAgentMock.mockResolvedValue(null);
});

afterEach(() => {
  delete process.env.TRUSTED_PROXY_HEADER;
});

describe("GET /api/v1/me/fee-consent", () => {
  it("returns the current policy and the caller's own consent state", async () => {
    const res = await GET(getRequest(), ctx);
    const body = (await res.json()) as { data?: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(body.data?.policy).toMatchObject({ version: "2026-12-15", url: "/privacy" });
    expect(body.data?.consent).toMatchObject({ consented: false, may_charge: false });
    expect(resolveConsentMock).toHaveBeenCalledWith("agent-self", expect.anything());
  });

  it("never reads another agent's consent, even when the URL names one", async () => {
    const res = await GET(getRequest("?agent_id=00000000-0000-4000-8000-000000000001"), ctx);

    expect(res.status).toBe(200);
    expect(resolveConsentMock).toHaveBeenCalledWith("agent-self", expect.anything());
    expect(resolveConsentMock).not.toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      expect.anything(),
    );
  });

  it("refuses when the caller has no agent profile", async () => {
    findAgentMock.mockResolvedValue(null as never);
    findUserAgentMock.mockResolvedValue(null as never);

    const res = await GET(getRequest(), ctx);

    expect(res.status).toBe(403);
    expect(resolveConsentMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/me/fee-consent", () => {
  it("appends a grant for the caller's own agent", async () => {
    const res = await POST(request({ consented: true }), ctx);
    const body = (await res.json()) as { data?: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(body.data?.consented).toBe(true);
    expect(recordConsentMock).toHaveBeenCalledTimes(1);
    expect(recordConsentMock.mock.calls[0][0]).toMatchObject({
      agentId: "agent-self",
      agencyId: "agency-1",
      userId: "user-1",
      consented: true,
    });
  });

  it("appends a revocation instead of editing the earlier grant", async () => {
    const res = await POST(request({ consented: false }), ctx);

    expect(res.status).toBe(200);
    expect(recordConsentMock.mock.calls[0][0]).toMatchObject({ consented: false });
  });

  it("rejects a body that names another agent", async () => {
    const res = await POST(
      request({ consented: true, agent_id: "00000000-0000-4000-8000-000000000001" }),
      ctx,
    );

    expect(res.status).toBe(422);
    expect(recordConsentMock).not.toHaveBeenCalled();
  });

  it("refuses an agent with no agency — a consent event always belongs to one", async () => {
    findAgentMock.mockResolvedValue({
      id: "agent-self",
      agency_id: null,
      membership_id: "membership-1",
      user_id: "user-1",
      approval_status: "approved",
      availability: "offline",
      priority: 100,
      states: [],
      zip_prefixes: [],
      licenses: [],
      skills: [],
      endpoint_types: [],
      last_assigned_at: null,
      forwarding_number: null,
      npn: null,
      display_code: "AG-0001",
      presence_seen_at: null,
    } as never);

    const res = await POST(request({ consented: true }), ctx);

    expect(res.status).toBe(409);
    expect(recordConsentMock).not.toHaveBeenCalled();
  });

  it("rejects a non-boolean consent", async () => {
    const res = await POST(request({ consented: "yes" }), ctx);

    expect(res.status).toBe(422);
    expect(recordConsentMock).not.toHaveBeenCalled();
  });

  it("fails closed when the policy is not active", async () => {
    recordConsentMock.mockRejectedValueOnce(
      Object.assign(new Error("Auto-charge consent is unavailable: the Privacy Policy page is empty"), {
        status: 503,
      }),
    );

    const res = await POST(request({ consented: true }), ctx);

    expect(res.status).toBe(503);
  });

  it("records the validated IP only when the trusted-proxy contract allows it", async () => {
    process.env.TRUSTED_PROXY_HEADER = "x-forwarded-for";

    const res = await POST(
      request({ consented: true }, { "x-forwarded-for": "203.0.113.9", "user-agent": "vitest" }),
      ctx,
    );

    expect(res.status).toBe(200);
    const evidence = (recordConsentMock.mock.calls[0][0] as { evidence: Record<string, unknown> }).evidence;
    expect(evidence).toMatchObject({
      ip: "203.0.113.9",
      ipSource: "x-forwarded-for",
      ipTrusted: true,
      userAgent: "vitest",
    });
  });

  it("records an untrusted IP as unknown when no proxy contract is configured", async () => {
    const res = await POST(
      request({ consented: true }, { "x-forwarded-for": "203.0.113.9" }),
      ctx,
    );

    expect(res.status).toBe(200);
    const evidence = (recordConsentMock.mock.calls[0][0] as { evidence: Record<string, unknown> }).evidence;
    expect(evidence).toMatchObject({ ip: "unknown", ipSource: "x-forwarded-for", ipTrusted: false });
  });

  it("rate limits the route to 10 requests per 5 minutes per user/IP", async () => {
    let last = 0;
    for (let i = 0; i < 10; i++) {
      const res = await POST(request({ consented: true }), ctx);
      expect(res.status).toBe(200);
      last = res.status;
    }
    expect(last).toBe(200);

    const blocked = await POST(request({ consented: true }), ctx);
    expect(blocked.status).toBe(429);
    expect(recordConsentMock).toHaveBeenCalledTimes(10);
  });
});
