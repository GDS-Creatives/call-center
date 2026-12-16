import { describe, it, expect, vi, beforeEach } from "vitest";

const findManyMock = vi.hoisted(() => vi.fn(async () => ({ rows: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } })));
const findAgentMock = vi.hoisted(() => vi.fn(async () => ({ id: "agent-own" })));
const queryMock = vi.hoisted(() => vi.fn(async () => []));

vi.mock("@/server/repositories", () => ({
  calls: { findMany: findManyMock },
  agents: { findByMembershipId: findAgentMock },
}));

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/server/crypto", () => ({
  decryptSecret: vi.fn((s: string) => s.replace(/^enc:/, "")),
}));

let ctxRole = "agent";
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
            user: { id: "u-1", role: ctxRole },
            agencyId: "agency-1",
            membership: { id: "m-1", agency_id: "agency-1", role: "agent" },
            isHead: ctxIsHead,
          });
        } catch (e: unknown) {
          const err = e as { message?: string; status?: number };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500);
        }
      };
    },
  };
});

const { GET } = await import("./route");

function get(qs = "") {
  return GET(
    new Request(`http://x/api/v1/calls${qs}`, { method: "GET" }),
    { params: Promise.resolve({}) } as never,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  ctxRole = "agent";
  ctxIsHead = false;
  findAgentMock.mockResolvedValue({ id: "agent-own" } as never);
});

describe("GET /calls agent isolation", () => {
  it("forces a plain agent to their own calls when agent_id is omitted", async () => {
    const res = await get("?limit=5");
    expect(res.status).toBe(200);
    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ agent_id: "agent-own" }) }),
    );
  });

  it("overrides a forged agent_id with the caller's own agent", async () => {
    const res = await get("?agent_id=agent-victim");
    expect(res.status).toBe(200);
    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ agent_id: "agent-own" }) }),
    );
  });

  it("heads keep the agency-wide view", async () => {
    ctxIsHead = true;
    const res = await get("?limit=5");
    expect(res.status).toBe(200);
    const call0 = findManyMock.mock.calls[0] as unknown as [{ filters: Record<string, unknown> }];
    expect(call0[0].filters.agent_id).toBeUndefined();
  });

  it("admins keep the unfiltered view", async () => {
    ctxRole = "admin";
    const res = await get("?agent_id=agent-any");
    expect(res.status).toBe(200);
    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ agent_id: "agent-any" }) }),
    );
  });

  it("403s a non-head agent with no agent profile", async () => {
    findAgentMock.mockResolvedValue(null as never);
    const res = await get("?limit=5");
    expect(res.status).toBe(403);
  });

  // Platform-agency (00000000) calls belong to no member agency: an extra
  // agency filter hides an agent's OWN assigned calls (empty dashboard).
  it("does not agency-filter plain agents (ownership is the scope)", async () => {
    const res = await get("?limit=5");
    expect(res.status).toBe(200);
    expect(findManyMock).toHaveBeenCalledWith(expect.objectContaining({ agencyId: undefined }));
  });

  it("keeps the agency filter for heads and admins", async () => {
    ctxIsHead = true;
    let res = await get("?limit=5");
    expect(res.status).toBe(200);
    expect(findManyMock).toHaveBeenCalledWith(expect.objectContaining({ agencyId: "agency-1" }));
    ctxIsHead = false;
    ctxRole = "admin";
    res = await get("?limit=5");
    expect(res.status).toBe(200);
    expect(findManyMock).toHaveBeenCalledWith(expect.objectContaining({ agencyId: "agency-1" }));
  });
});

describe("GET /calls caller masking", () => {
  const row = {
    id: "call-1",
    agency_id: "agency-1",
    campaign_id: "camp-1",
    agent_id: "agent-own",
    state: "ended",
    from_hash: "abc123",
    caller_number_encrypted: "enc:+15551234567",
    caller_number_hash: "hmac",
    connected_at: "2026-09-26T10:00:00.000Z",
    ended_at: "2026-09-26T10:00:10.000Z",
    buffer_seconds: 30,
  };

  function withRows(rows: unknown[]) {
    findManyMock.mockResolvedValueOnce({
      rows,
      pagination: { page: 1, limit: 10, total: rows.length, totalPages: 1 },
    } as never);
  }

  it("never hands the caller hash to an agent who cannot see the number yet", async () => {
    withRows([row]);
    const res = await get("?limit=5");
    const body = await res.json();
    expect(body.data[0].caller_revealed).toBe(false);
    expect(body.data[0].caller_number).toBeNull();
    // `from_hash` is an unkeyed SHA-256 of the caller number — reversible by
    // brute force. Handing it over would bypass the post-buffer reveal gate.
    expect(body.data[0].from_hash).toBeNull();
  });

  it("keeps the caller hash for an admin, who may always see the number", async () => {
    ctxRole = "admin";
    withRows([row]);
    const res = await get("?limit=5");
    const body = await res.json();
    expect(body.data[0].caller_revealed).toBe(true);
    expect(body.data[0].caller_number).toBe("+15551234567");
    expect(body.data[0].from_hash).toBe("abc123");
  });

  it("never returns the escrow ciphertext or the search hash", async () => {
    withRows([row]);
    const res = await get("?limit=5");
    const body = await res.json();
    expect(body.data[0].caller_number_encrypted).toBeUndefined();
    expect(body.data[0].caller_number_hash).toBeUndefined();
  });
});
