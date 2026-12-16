import { describe, it, expect, vi, beforeEach } from "vitest";

const findByIdMock = vi.hoisted(() => vi.fn());
const eventsMock = vi.hoisted(() => vi.fn(async () => []));
const campaignMock = vi.hoisted(() => vi.fn());
const queryMock = vi.hoisted(() => vi.fn(async () => []));
const findAgentMock = vi.hoisted(() => vi.fn(async () => ({ id: "agent-1" })));
const ensureBufferChargeMock = vi.hoisted(() => vi.fn(async () => ({ status: "already_decided" })));

vi.mock("@/server/repositories", () => ({
  calls: { findById: findByIdMock },
  callEvents: { findByCallId: eventsMock },
  agents: { findByMembershipId: findAgentMock },
  campaigns: { findById: campaignMock },
}));

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/server/crypto", () => ({
  decryptSecret: vi.fn((s: string) => s.replace(/^enc:/, "")),
}));

vi.mock("@/server/services/buffer-charge", () => ({
  ensureBufferCharge: ensureBufferChargeMock,
}));

/** "admin" | "agent" — admins/heads are privileged and always see the number. */
let ctxRole: "admin" | "agent" = "admin";

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (handler: (req: Request, ctx: unknown) => Promise<Response>) => {
      return (req: Request, ctx: unknown) =>
        handler(req, {
          ...(ctx as object),
          user: { id: "u-admin", role: ctxRole },
          agencyId: ctxRole === "admin" ? null : "agency-1",
          membership: ctxRole === "admin" ? null : { id: "m-1" },
          isHead: false,
        }).catch((e: unknown) => {
          const err = e as { message?: string; status?: number };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500);
        });
    },
  };
});

const { GET } = await import("./route");

function get(id: string) {
  return GET(
    new Request(`http://x/api/v1/calls/${id}`, { method: "GET" }),
    { params: Promise.resolve({ id }) } as never,
  );
}

const call = {
  id: "call-1",
  agency_id: "agency-1",
  campaign_id: "camp-1",
  agent_id: "agent-1",
  state: "ended",
  from_hash: "abc123",
  connected_at: "2026-09-26T10:00:00.000Z",
  ended_at: "2026-09-26T10:02:00.000Z",
  caller_number_encrypted: "enc:+15551234567",
};

beforeEach(() => {
  vi.clearAllMocks();
  ctxRole = "admin";
  findByIdMock.mockResolvedValue(call);
  campaignMock.mockResolvedValue({ id: "camp-1", buffer_seconds: 30 });
});

describe("GET /api/v1/calls/[id] caller reveal", () => {
  it("reveals the number past the buffer and strips the ciphertext", async () => {
    const res = await get("call-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.caller_revealed).toBe(true);
    expect(body.data.caller_number).toBe("+15551234567");
    expect(body.data.caller_number_encrypted).toBeUndefined();
  });

  it("persists an audit row for every reveal and never stores the number in it", async () => {
    await get("call-1");
    const auditCall = queryMock.mock.calls.find((call) =>
      String((call as unknown as [string])[0]).includes("app.audit_logs"),
    );
    expect(auditCall).toBeDefined();
    const [sql, params] = auditCall as unknown as [string, unknown[]];
    expect(sql).toContain("'caller_revealed'");
    const payload = JSON.stringify(params);
    expect(payload).toContain("call-1");
    expect(payload).not.toContain("+15551234567");
    expect(payload).not.toContain("abc123");
  });

  it("stays masked before the buffer", async () => {
    ctxRole = "agent";
    findByIdMock.mockResolvedValue({ ...call, ended_at: "2026-09-26T10:00:10.000Z" });
    const res = await get("call-1");
    const body = await res.json();
    expect(body.data.caller_revealed).toBe(false);
    expect(body.data.caller_number).toBeNull();
    // `from_hash` is an unkeyed SHA-256 of the caller number — it must not
    // reach a viewer who is not entitled to the number, or the reveal gate
    // could be bypassed by reversing the hash.
    expect(body.data.from_hash).toBeNull();
  });

  it("keeps the caller hash only when the number itself was revealed", async () => {
    const res = await get("call-1");
    const body = await res.json();
    expect(body.data.caller_revealed).toBe(true);
    expect(body.data.from_hash).toBe("abc123");
  });

  it("reveals to admins and heads even before the buffer", async () => {
    findByIdMock.mockResolvedValue({ ...call, ended_at: "2026-09-26T10:00:10.000Z" });
    const res = await get("call-1");
    const body = await res.json();
    expect(body.data.caller_revealed).toBe(true);
    expect(body.data.caller_number).toBe("+15551234567");
  });

  it("reveals to the assigned agent once the buffer has crossed", async () => {
    ctxRole = "agent";
    const res = await get("call-1");
    const body = await res.json();
    expect(body.data.caller_revealed).toBe(true);
    expect(body.data.caller_number).toBe("+15551234567");
  });

  it("stays masked for legacy rows without escrow", async () => {
    ctxRole = "agent";
    findByIdMock.mockResolvedValue({ ...call, caller_number_encrypted: null });
    const res = await get("call-1");
    const body = await res.json();
    expect(body.data.caller_revealed).toBe(false);
    expect(body.data.caller_number).toBeNull();
    expect(body.data.from_hash).toBeNull();
  });

  // -------------------------------------------------------------------------
  // Phase C7 — the reveal is the RECEIPT of the atomic reveal+deduction event.
  // -------------------------------------------------------------------------

  it("reveals to the assigned agent when the verdict is 'charged'", async () => {
    ctxRole = "agent";
    findByIdMock.mockResolvedValue({ ...call, caller_reveal_state: "charged" });
    const res = await get("call-1");
    const body = await res.json();
    expect(body.data.caller_revealed).toBe(true);
    expect(body.data.caller_number).toBe("+15551234567");
  });

  it("reveals to the assigned agent when the verdict is 'free' (a plan covered it)", async () => {
    ctxRole = "agent";
    findByIdMock.mockResolvedValue({ ...call, caller_reveal_state: "free" });
    const res = await get("call-1");
    const body = await res.json();
    expect(body.data.caller_revealed).toBe(true);
  });

  it("keeps the number masked when the verdict is 'blocked' (the wallet was short)", async () => {
    ctxRole = "agent";
    findByIdMock.mockResolvedValue({ ...call, caller_reveal_state: "blocked" });
    const res = await get("call-1");
    const body = await res.json();
    expect(body.data.caller_revealed).toBe(false);
    expect(body.data.caller_number).toBeNull();
    expect(body.data.from_hash).toBeNull();
  });

  it("keeps the number masked when the verdict is 'pending'", async () => {
    ctxRole = "agent";
    findByIdMock.mockResolvedValue({ ...call, caller_reveal_state: "pending" });
    const res = await get("call-1");
    const body = await res.json();
    expect(body.data.caller_revealed).toBe(false);
  });

  it("keeps the number masked when the verdict is 'not_crossed'", async () => {
    ctxRole = "agent";
    findByIdMock.mockResolvedValue({ ...call, caller_reveal_state: "not_crossed" });
    const res = await get("call-1");
    const body = await res.json();
    expect(body.data.caller_revealed).toBe(false);
  });

  it("does NOT settle an UNASSIGNED call — that would poison it before the agent is chosen", async () => {
    // An unassigned call is not this agent's call yet. Settling it here let
    // the event write a TERMINAL verdict on a call that had not started —
    // and the call is assigned a moment later, so the agent would never be
    // charged and the number would stay masked for good.
    ctxRole = "agent";
    findByIdMock.mockResolvedValue({ ...call, agent_id: null, caller_reveal_state: "pending" });

    const res = await get("call-1");

    expect(res.status).toBe(200);
    expect(ensureBufferChargeMock).not.toHaveBeenCalled();
  });

  it("settles the call when the agent IS the assigned one", async () => {
    ctxRole = "agent";
    findByIdMock.mockResolvedValue({ ...call, agent_id: "agent-1", caller_reveal_state: "pending" });

    await get("call-1");

    expect(ensureBufferChargeMock).toHaveBeenCalledWith("call-1");
  });
});
