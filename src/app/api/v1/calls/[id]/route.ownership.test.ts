import { describe, it, expect, vi, beforeEach } from "vitest";

const findByIdMock = vi.hoisted(() => vi.fn());
const eventsMock = vi.hoisted(() => vi.fn(async () => []));
const findAgentMock = vi.hoisted(() => vi.fn(async () => ({ id: "agent-own" })));
const updateMock = vi.hoisted(() => vi.fn(async (id: string) => ({ id })));
const claimStateMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/repositories", () => ({
  calls: { findById: findByIdMock, update: updateMock, claimState: claimStateMock },
  callEvents: { findByCallId: eventsMock },
  agents: { findByMembershipId: findAgentMock },
}));

let ctxIsHead = false;

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (handler: (req: Request, ctx: unknown) => Promise<Response>) => {
      return async (req: Request, ctx: unknown) => {
        try {
          return await handler(req, {
            ...(ctx as object),
            user: { id: "u-1", role: "agent" },
            agencyId: "agency-1",
            membership: { id: "m-1", agency_id: "agency-1", role: "agent" },
            isHead: ctxIsHead,
          });
        } catch (e: unknown) {
          const err = e as { message?: string; status?: number; errors?: string[] };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500, err.errors);
        }
      };
    },
  };
});

const { PATCH } = await import("./route");

function patch(id: string, body: unknown) {
  return PATCH(
    new Request(`http://x/api/v1/calls/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) } as never,
  );
}

/** The call the agent owns — the one they are allowed to touch. */
const OWN_CALL = { id: "call-1", agent_id: "agent-own", agency_id: "agency-1", state: "ringing" };

beforeEach(() => {
  vi.clearAllMocks();
  ctxIsHead = false;
  findAgentMock.mockResolvedValue({ id: "agent-own" } as never);
  claimStateMock.mockResolvedValue({ id: "call-1", state: "missed" });
});

describe("PATCH /calls/[id] ownership (review: agency-wide IDOR)", () => {
  it("404s a plain agent forcing a teammate's call state", async () => {
    findByIdMock.mockResolvedValue({ id: "call-1", agent_id: "agent-victim", agency_id: "agency-1", state: "ringing" });
    const res = await patch("call-1", { state: "missed" });
    expect(res.status).toBe(404);
    expect(claimStateMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("404s a plain agent patching a teammate's call without state change", async () => {
    findByIdMock.mockResolvedValue({ id: "call-1", agent_id: "agent-victim", agency_id: "agency-1", state: "ended" });
    const res = await patch("call-1", { notes: "x" });
    expect(res.status).toBe(404);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("allows the owning agent's update through", async () => {
    findByIdMock.mockResolvedValue(OWN_CALL);
    const res = await patch("call-1", { state: "missed" });
    expect(res.status).toBe(200);
    expect(claimStateMock).toHaveBeenCalled();
  });

  it("heads bypass ownership", async () => {
    ctxIsHead = true;
    findByIdMock.mockResolvedValue({ id: "call-1", agent_id: "agent-victim", agency_id: "agency-1", state: "ringing" });
    const res = await patch("call-1", { state: "missed" });
    expect(res.status).toBe(200);
    expect(claimStateMock).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// PHASE C7 — the money-critical fields are NOT agent-writable.
//
// `agent_id`, `connected_at` and `ended_at` are what the buffer charge
// TRUSTS: `agent_id` says whose pot is debited, `connected_at` says when the
// buffer started and `ended_at` says how long the call ran. An agent that
// could write them could backdate a call (revealing the caller ID before the
// real buffer elapsed), shorten it (suppressing the legitimate charge) or
// move the charge onto another agent's pot.
// ---------------------------------------------------------------------------

describe("PATCH /calls/[id] — the money-critical fields are rejected", () => {
  const FORBIDDEN: Array<[string, unknown]> = [
    ["agent_id", "agent-victim"],
    ["connected_at", "2026-12-14T00:00:00.000Z"],
    ["ended_at", "2026-12-14T00:00:01.000Z"],
  ];

  for (const [field, value] of FORBIDDEN) {
    it(`422s a plain agent writing ${field} — and the call row is unchanged`, async () => {
      findByIdMock.mockResolvedValue(OWN_CALL);

      const res = await patch("call-1", { [field]: value });
      const body = await res.json();

      expect(res.status).toBe(422);
      // The rejection is EXPLICIT: the message names the offending field.
      expect(String(body.message)).toContain(field);
      expect(JSON.stringify(body.errors ?? [])).toContain(field);
      // The row was NOT touched — not by the claim, not by a raw update.
      expect(claimStateMock).not.toHaveBeenCalled();
      expect(updateMock).not.toHaveBeenCalled();
    });

    it(`422s a plain agent smuggling ${field} alongside a state change`, async () => {
      findByIdMock.mockResolvedValue(OWN_CALL);

      const res = await patch("call-1", { state: "missed", [field]: value });

      expect(res.status).toBe(422);
      expect(claimStateMock).not.toHaveBeenCalled();
      expect(updateMock).not.toHaveBeenCalled();
    });
  }

  it("422s an unknown field too (the schema is strict, not stripping)", async () => {
    findByIdMock.mockResolvedValue(OWN_CALL);

    const res = await patch("call-1", { notes: "x" });

    expect(res.status).toBe(422);
    expect(claimStateMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("still accepts the one writable field", async () => {
    findByIdMock.mockResolvedValue(OWN_CALL);

    const res = await patch("call-1", { state: "missed" });

    expect(res.status).toBe(200);
    expect(claimStateMock).toHaveBeenCalledWith(
      "call-1",
      "ringing",
      "missed",
      "agency-1",
    );
  });
});
