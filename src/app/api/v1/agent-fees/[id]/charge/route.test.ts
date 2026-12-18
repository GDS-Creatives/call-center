import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const findByIdForAgencyMock = vi.hoisted(() => vi.fn(async () => null as unknown));
const findByIdMock = vi.hoisted(() => vi.fn(async () => null as unknown));
const chargeAgentFeeMock = vi.hoisted(() => vi.fn(async () => null as unknown));

vi.mock("@/server/repositories", () => ({
  agentFees: {
    findByIdForAgency: findByIdForAgencyMock,
    findById: findByIdMock,
  },
}));

vi.mock("@/server/services/fee-autocharge", () => ({
  chargeAgentFee: chargeAgentFeeMock,
}));

let currentContext: Record<string, unknown> = {};

vi.mock("@/server/api-utils", () => ({
  apiHandler: (handler: (req: Request, ctx: unknown) => Promise<Response>) =>
    async (req: Request, ctx: unknown) => {
      try {
        return await handler(req, { ...(ctx as object), ...currentContext });
      } catch (error) {
        const err = error as { message?: string; status?: number };
        return NextResponse.json(
          { success: false, message: err.message ?? "Internal server error" },
          { status: err.status ?? 500 },
        );
      }
    },
  ok: (data: unknown, message = "Success") =>
    NextResponse.json({ success: true, message, data }, { status: 200 }),
  fail: (message: string, status = 400) =>
    NextResponse.json({ success: false, message }, { status }),
}));

const { POST } = await import("./route");

const fee = {
  id: "fee-1",
  agent_id: "agent-1",
  agency_id: "agency-1",
  amount_cents: 5000,
  status: "pending",
};

function chargeResult(over: Record<string, unknown> = {}) {
  return {
    outcome: "charged",
    reason: "The fee was charged from the agent wallet.",
    feeId: "fee-1",
    agencyId: "agency-1",
    agentId: "agent-1",
    amountCents: 5000,
    ...over,
  };
}

const ctx = { params: Promise.resolve({ id: "fee-1" }) } as never;

function request(headers: Record<string, string> = {}) {
  return new Request("http://x/api/v1/agent-fees/fee-1/charge", {
    method: "POST",
    headers,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  currentContext = {
    user: { id: "admin-1", email: "admin@example.com", name: "Admin", role: "admin" },
    agencyId: "agency-1",
    membership: { id: "membership-1", agency_id: "agency-1", role: "admin" },
    isHead: false,
  };
  process.env.TRUSTED_PROXY_HEADER = "x-forwarded-for";
  findByIdForAgencyMock.mockResolvedValue(fee);
  findByIdMock.mockResolvedValue(fee);
  chargeAgentFeeMock.mockResolvedValue(chargeResult());
});

afterEach(() => {
  delete process.env.TRUSTED_PROXY_HEADER;
});

describe("POST /api/v1/agent-fees/[id]/charge", () => {
  it("returns a controlled 503 and changes nothing when fee charging is disabled", async () => {
    chargeAgentFeeMock.mockResolvedValue(
      chargeResult({ outcome: "fee_charging_disabled", reason: "Fee charging is not enabled." }),
    );

    const response = await POST(request(), ctx);
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.message).toBe("Fee charging is not enabled.");
    // The route has no status-only or invoice-paid fallback.
    expect(findByIdForAgencyMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the agency scope and passes canonical actor evidence to the service", async () => {
    await POST(request({ "x-forwarded-for": "203.0.113.9", "user-agent": "vitest" }), ctx);

    expect(findByIdForAgencyMock).toHaveBeenCalledWith("fee-1", "agency-1");
    expect(chargeAgentFeeMock).toHaveBeenCalledWith({
      feeId: "fee-1",
      source: "manual",
      actor: {
        userId: "admin-1",
        ip: "203.0.113.9",
        ipSource: "x-forwarded-for",
        ipTrusted: true,
        userAgent: "vitest",
      },
    });
  });

  it("refuses a caller with neither agency scope nor platform-admin role", async () => {
    currentContext = {
      user: { id: "agent-1", email: "agent@example.com", name: "Agent", role: "agent" },
      agencyId: null,
      membership: null,
      isHead: false,
    };

    const response = await POST(request(), ctx);

    expect(response.status).toBe(403);
    expect(chargeAgentFeeMock).not.toHaveBeenCalled();
  });

  it("allows a platform administrator without agency scope", async () => {
    currentContext = {
      user: { id: "platform-1", email: "platform@example.com", name: "Platform", role: "admin" },
      agencyId: null,
      membership: null,
      isHead: false,
    };

    const response = await POST(request(), ctx);

    expect(response.status).toBe(200);
    expect(findByIdMock).toHaveBeenCalledWith("fee-1");
    expect(findByIdForAgencyMock).not.toHaveBeenCalled();
  });

  it("returns 404 for a fee outside the caller's scope and never calls the writer", async () => {
    findByIdForAgencyMock.mockResolvedValue(null);
    const response = await POST(request(), ctx);

    expect(response.status).toBe(404);
    expect(chargeAgentFeeMock).not.toHaveBeenCalled();
  });

  it("maps a terminal/inconsistent fee to 409", async () => {
    chargeAgentFeeMock.mockResolvedValue(
      chargeResult({ outcome: "inconsistent_state", reason: "The fee is not pending." }),
    );
    const response = await POST(request(), ctx);

    expect(response.status).toBe(409);
  });

  it("maps missing consent to 409 and returns the server reason", async () => {
    chargeAgentFeeMock.mockResolvedValue(
      chargeResult({
        outcome: "consent_required",
        reason: "The agent has not granted auto-charge consent.",
      }),
    );
    const response = await POST(request(), ctx);
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.message).toBe("The agent has not granted auto-charge consent.");
  });

  it("maps insufficient funds to 409 and returns required and available cents", async () => {
    chargeAgentFeeMock.mockResolvedValue(
      chargeResult({
        outcome: "insufficient_funds",
        reason: "The agent wallet has 100 cents available; the fee requires 5000 cents.",
        requiredCents: 5000,
        availableCents: 100,
      }),
    );
    const response = await POST(request(), ctx);
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.message).toContain("100 cents available");
    expect(body.data).toMatchObject({ required_cents: 5000, available_cents: 100 });
  });

  it.each([
    ["not_pending", 409],
    ["policy_not_active", 503],
    ["revoked", 409],
    ["agency_changed", 409],
  ] as const)("maps the %s outcome to HTTP %s", async (outcome, status) => {
    chargeAgentFeeMock.mockResolvedValue(
      chargeResult({ outcome, reason: `server reason for ${outcome}` }),
    );

    const response = await POST(request(), ctx);
    const body = await response.json();

    expect(response.status).toBe(status);
    expect(body.message).toBe(`server reason for ${outcome}`);
  });

  it("returns 200 for a successful canonical charge", async () => {
    const response = await POST(request(), ctx);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({ outcome: "charged", feeId: "fee-1" });
  });

  it("returns 200 for a repeated request while the canonical service remains idempotent", async () => {
    chargeAgentFeeMock
      .mockResolvedValueOnce(chargeResult())
      .mockResolvedValueOnce(
        chargeResult({ outcome: "already_charged", reason: "This fee has already been charged." }),
      );

    const first = await POST(request(), ctx);
    const second = await POST(request(), ctx);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect((await second.json()).data.outcome).toBe("already_charged");
  });
});
