import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ role: "agent" }));
const findByMembershipMock = vi.hoisted(() => vi.fn(async () => ({ id: "agent-self" })));
const findAgentForSaleMock = vi.hoisted(() =>
  vi.fn(async () => ({ id: "agent-self", agency_id: "agency-1", name: "John Smith", showcase_opt_in: false })),
);
const recordClosedSaleMock = vi.hoisted(() =>
  vi.fn(async () => ({
    sale: { id: "sale-1" },
    announcement: { first_name: "John", policy_type: "FE", carrier: "AP", announcement: "John closed an FE policy with AP" },
  })),
);
const queryMock = vi.hoisted(() => vi.fn(async () => []));
const queryOneMock = vi.hoisted(() => vi.fn());
const transactionMock = vi.hoisted(() =>
  vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({ fake: true })),
);

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: queryOneMock,
  transaction: transactionMock,
}));

vi.mock("@/server/repositories", () => ({
  agents: { findByMembershipId: findByMembershipMock },
}));

vi.mock("@/server/services/closed-sales", () => ({
  findAgentForClosedSale: findAgentForSaleMock,
  recordClosedSale: recordClosedSaleMock,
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
            user: { id: "user-1", role: state.role },
            membership: { id: "m-1" },
            agencyId: "agency-1",
          });
        } catch (e: unknown) {
          const err = e as { message?: string; status?: number };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500);
        }
      };
    },
  };
});

const { POST } = await import("./route");

function post(body: unknown = { policy_type: "FE", carrier: "AP" }) {
  return POST(
    new Request("http://x/api/v1/leads/lead-1/closed-sale", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "lead-1" }) },
  );
}

beforeEach(() => {
  state.role = "agent";
  vi.clearAllMocks();
  queryMock.mockResolvedValue([]);
  transactionMock.mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn({ fake: true }));
});

describe("POST /api/v1/leads/[id]/closed-sale", () => {
  it("rejects an agent recording a sale for someone else's lead", async () => {
    queryOneMock.mockResolvedValueOnce({ id: "lead-1", agency_id: "agency-1", assigned_agent_id: "agent-other" });
    const res = await post();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.message).toMatch(/your own lead/i);
    expect(transactionMock).not.toHaveBeenCalled();
    expect(recordClosedSaleMock).not.toHaveBeenCalled();
  });

  it("lets an agent record their own lead, marks it converted, and returns no timestamp", async () => {
    queryOneMock
      .mockResolvedValueOnce({ id: "lead-1", agency_id: "agency-1", assigned_agent_id: "agent-self" })
      .mockResolvedValueOnce(null);
    const res = await post();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual({ id: "sale-1", announcement: "John closed an FE policy with AP" });
    expect(Object.keys(body.data).sort()).toEqual(["announcement", "id"]);
    expect(JSON.stringify(body)).not.toMatch(/recorded_at|occurred_at|created_at|timestamp/);

    expect(transactionMock).toHaveBeenCalledTimes(1);
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE app.leads"),
      ["lead-1"],
      { fake: true },
    );
    expect(recordClosedSaleMock).toHaveBeenCalledWith(
      expect.objectContaining({
        agencyId: "agency-1",
        agentId: "agent-self",
        agentName: "John Smith",
        leadId: "lead-1",
        source: "agent_recorded",
        policyType: "FE",
        carrier: "AP",
      }),
      { fake: true },
    );
  });

  it("requires the lead to be assigned before an admin changes its status to closed", async () => {
    state.role = "admin";
    queryOneMock.mockResolvedValueOnce({ id: "lead-1", agency_id: "agency-1", assigned_agent_id: null });
    const res = await post();
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.message).toMatch(/assign the lead/i);
    expect(recordClosedSaleMock).not.toHaveBeenCalled();
  });

  it("admin lead-status path records source lead_status", async () => {
    state.role = "admin";
    queryOneMock
      .mockResolvedValueOnce({ id: "lead-1", agency_id: "agency-1", assigned_agent_id: "agent-self" })
      .mockResolvedValueOnce(null);
    const res = await post();
    expect(res.status).toBe(200);
    expect(recordClosedSaleMock).toHaveBeenCalledWith(
      expect.objectContaining({ source: "lead_status", leadId: "lead-1" }),
      { fake: true },
    );
  });

  it("rejects a second closed sale for the same lead", async () => {
    queryOneMock
      .mockResolvedValueOnce({ id: "lead-1", agency_id: "agency-1", assigned_agent_id: "agent-self" })
      .mockResolvedValueOnce({ id: "existing-sale" });
    const res = await post();
    expect(res.status).toBe(409);
    expect(recordClosedSaleMock).not.toHaveBeenCalled();
  });

  it("rejects free-text fields in the payload", async () => {
    const res = await post({ policy_type: "FE", carrier: "AP", notes: "anything" });
    expect(res.status).toBe(422);
  });
});
