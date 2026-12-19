import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.hoisted(() => vi.fn());
const queryOneMock = vi.hoisted(() => vi.fn());
const agentsFindByMembershipMock = vi.hoisted(() => vi.fn());
const agentsFindByUserIdMock = vi.hoisted(() => vi.fn());
const publishersFindByUserIdMock = vi.hoisted(() => vi.fn());
const callsFindManyFilteredMock = vi.hoisted(() => vi.fn());
const exportFinanceRowsMock = vi.hoisted(() => vi.fn());
const listReconciliationMock = vi.hoisted(() => vi.fn());

const authState = vi.hoisted(() => ({
  role: "admin",
  userId: "40000000-0000-4000-8000-000000000001",
  agencyId: null as string | null,
  membership: null as { id: string; agency_id: string; role: string } | null,
  isHead: false,
}));

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: queryOneMock,
}));

vi.mock("@/server/repositories/agents", () => ({
  agents: {
    findByMembershipId: agentsFindByMembershipMock,
    findByUserId: agentsFindByUserIdMock,
  },
}));

vi.mock("@/server/repositories/publishers", () => ({
  publishers: { findByUserId: publishersFindByUserIdMock },
}));

vi.mock("@/server/repositories/calls", () => ({
  calls: { findManyFiltered: callsFindManyFilteredMock },
}));

vi.mock("@/server/services/admin-finance", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/admin-finance")>();
  return { ...actual, exportFinanceRows: exportFinanceRowsMock };
});

vi.mock("@/server/services/ledger-reconciliation", () => ({
  listReconciliation: listReconciliationMock,
}));

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (
      handler: (req: Request, ctx: Record<string, unknown>) => Promise<Response>,
    ) => async (req: Request, ctx: Record<string, unknown>) => {
      try {
        return await handler(req, {
          ...ctx,
          user: { id: authState.userId, name: "Test User", role: authState.role },
          agencyId: authState.agencyId,
          membership: authState.membership,
          isHead: authState.isHead,
        });
      } catch (error) {
        const err = error as { message?: string; status?: number; errors?: string[] };
        return actual.fail(err.message ?? "Internal server error", err.status ?? 500, err.errors);
      }
    },
  };
});

const { GET: reportGet } = await import("@/app/api/v1/reports/report/route");
const { GET: exportGet } = await import("@/app/api/v1/reports/export/route");

const AGENCY_A = "10000000-0000-4000-8000-000000000001";
const AGENCY_B = "10000000-0000-4000-8000-000000000002";
const AGENT_A = "20000000-0000-4000-8000-000000000001";
const AGENT_B = "20000000-0000-4000-8000-000000000002";
const AGENT_C = "20000000-0000-4000-8000-000000000003";
const PUBLISHER_A = "30000000-0000-4000-8000-000000000001";
const MEMBERSHIP_A = "50000000-0000-4000-8000-000000000001";

function callRow(
  id: string,
  code: string,
  agencyId: string,
  agentId: string,
  agentName: string,
  state: string,
) {
  return {
    id,
    agency_id: agencyId,
    campaign_id: "80000000-0000-4000-8000-000000000001",
    agent_id: agentId,
    provider: "telnyx",
    provider_call_id: `provider-${id}`,
    provider_agent_call_id: null,
    state,
    from_hash: "hash",
    caller_number_encrypted: "enc",
    caller_number_hash: "hmac",
    caller_number_last4: "1234",
    to_number: "+15550000000",
    caller_state: "CA",
    ring_started_at: null,
    retreaver_call_id: null,
    started_at: "2026-12-19T10:00:00.000Z",
    connected_at: "2026-12-19T10:00:05.000Z",
    ended_at: "2026-12-19T10:00:45.000Z",
    routing_snapshot: {},
    qualification_snapshot: {},
    display_code: code,
    campaign_name: "Campaign",
    agent_name: agentName,
    account_name: agencyId === AGENCY_A ? "Agency A" : "Agency B",
    publisher_id: null,
    publisher_name: "Pub A",
    disposition_outcome: "sold",
    annual_premium_cents: 1000,
    converted: true,
    buffer_crossed: true,
    buffer_seconds: 30,
    connected_seconds: 40,
  };
}

const CALL_ROWS = [
  callRow("60000000-0000-4000-8000-000000000001", "CL-0001", AGENCY_A, AGENT_A, "Agent A", "ended"),
  callRow("60000000-0000-4000-8000-000000000002", "CL-0002", AGENCY_A, AGENT_B, "Agent B", "missed"),
  callRow("60000000-0000-4000-8000-000000000003", "CL-0003", AGENCY_B, AGENT_C, "Agent C", "ended"),
];

function installMocks() {
  authState.role = "admin";
  authState.userId = "40000000-0000-4000-8000-000000000001";
  authState.agencyId = null;
  authState.membership = null;
  authState.isHead = false;

  agentsFindByMembershipMock.mockResolvedValue(null);
  agentsFindByUserIdMock.mockResolvedValue(null);
  publishersFindByUserIdMock.mockResolvedValue(null);

  callsFindManyFilteredMock.mockImplementation(
    async (params: {
      scope?: { viewer?: string; agencyId?: string; agentId?: string };
      filters?: { agentId?: string };
      literalLimit?: number;
    }) => {
      let rows = [...CALL_ROWS];
      const scope = params.scope;
      if (scope?.viewer === "agent") {
        rows = rows.filter((row) => row.agent_id === scope.agentId);
      } else if (scope?.viewer === "head") {
        rows = rows.filter((row) => row.agency_id === scope.agencyId);
      }
      if (params.filters?.agentId) {
        rows = rows.filter((row) => row.agent_id === params.filters?.agentId);
      }
      return {
        rows,
        pagination: { page: 1, limit: params.literalLimit ?? rows.length, total: rows.length, totalPages: 1 },
      };
    },
  );

  exportFinanceRowsMock.mockResolvedValue({ rows: [], truncated: false });
  listReconciliationMock.mockResolvedValue({
    rows: [],
    total: 0,
    summary: { reconciled: 0, not_charged: 0, short: 0, unknown: 0, mismatch: 0, total: 0 },
  });

  queryOneMock.mockImplementation(async (sql: string) => {
    if (sql.includes("AS connected_calls")) {
      return {
        total_calls: 3,
        connected_calls: 2,
        missed_calls: 1,
        failed_calls: 0,
        avg_duration_seconds: 40,
        duration_calls: 2,
      };
    }
    if (sql.includes("AS total_cents") && sql.includes("AS invoice_count")) {
      return { total_cents: "0", invoice_count: 0 };
    }
    if (sql.includes("FROM app.retreaver_calls r") && sql.includes("WHERE r.publisher_id = $1") && !sql.includes("GROUP BY")) {
      return {
        calls: 1,
        qualified_calls: 1,
        payout_cents: "1500",
        publisher_total_calls: 1,
        publisher_connected_calls: 1,
        publisher_payout_cents: "1500",
      };
    }
    if (sql.includes("AS active_campaigns")) {
      return { active_campaigns: 1, agents_online: 0, total_leads: 0 };
    }
    return null;
  });

  queryMock.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("to_char(DATE(COALESCE(c.started_at, c.ended_at))")) {
      return [{ date: "2026-12-19", calls: 3, connected: 2, missed: 1, failed: 0, duration_calls: 2, avg_duration_seconds: 40 }];
    }
    if (sql.includes("COALESCE(SUM(i.total_cents), 0)::bigint AS revenue_cents")) {
      return [];
    }
    if (sql.includes("AS agent_id") && sql.includes("COALESCE(a.display_code")) {
      return [
        { agent_id: AGENT_A, agent_name: "Agent A", agent_code: "CC-1", calls: 1, connected: 1, missed: 0, failed: 0, avg_duration_seconds: 40 },
      ];
    }
    if (sql.includes("GROUP BY DATE(r.created_at)")) {
      return [{ date: "2026-12-19", calls: 1, qualified_calls: 1, payout_cents: "1500" }];
    }
    if (sql.includes("LEFT JOIN app.publishers p")) {
      if (params.includes(PUBLISHER_A)) {
        return [{
          publisher_id: PUBLISHER_A,
          publisher_name: "Pub A",
          publisher_code: "PB-1",
          calls: 1,
          qualified_calls: 1,
          payout_cents: "1500",
        }];
      }
      return [];
    }
    if (sql.includes("LEFT JOIN app.campaigns c ON c.id = r.campaign_id")) {
      return [{
        id: "60000000-0000-4000-8000-000000000010",
        uuid: "uuid-pub-a",
        created_at: "2026-12-19T09:00:00.000Z",
        campaign_name: "Pub A Campaign",
        status: "finished",
        connected: true,
        payout_cents: "1500",
      }];
    }
    return [];
  });
}

function reportRequest(query: string) {
  return reportGet(
    new Request(`http://x/api/v1/reports/report?${query}`, { method: "GET" }),
    { params: Promise.resolve({}) } as never,
  );
}

function exportRequest(query: string) {
  return exportGet(
    new Request(`http://x/api/v1/reports/export?${query}`, { method: "GET" }),
    { params: Promise.resolve({}) } as never,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  installMocks();
});

describe("reports route scope rules (list AND export)", () => {
  it("gives a platform admin every agency and a non-empty export", async () => {
    const listRes = await reportRequest("tab=calls&days=30");
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.data.rows.map((row: { call_code: string }) => row.call_code)).toEqual([
      "CL-0001",
      "CL-0002",
      "CL-0003",
    ]);

    const exportRes = await exportRequest("tab=calls&days=30&format=csv");
    expect(exportRes.status).toBe(200);
    const csv = await exportRes.text();
    expect(csv).toContain("CL-0001");
    expect(csv).toContain("CL-0002");
    expect(csv).toContain("CL-0003");
  });

  it("gives an ordinary agent ONLY their own calls on both paths, and refuses another agent's id", async () => {
    authState.role = "agent";
    authState.agencyId = AGENCY_A;
    authState.membership = { id: MEMBERSHIP_A, agency_id: AGENCY_A, role: "agent" };
    authState.isHead = false;
    agentsFindByMembershipMock.mockResolvedValue({ id: AGENT_A, agency_id: AGENCY_A });

    const listRes = await reportRequest("tab=calls&days=30");
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.data.rows).toHaveLength(1);
    expect(listBody.data.rows[0]).toMatchObject({ call_code: "CL-0001", agent_id: AGENT_A });

    const exportRes = await exportRequest("tab=calls&days=30&format=csv");
    expect(exportRes.status).toBe(200);
    const csv = await exportRes.text();
    expect(csv).toContain("CL-0001");
    expect(csv).not.toContain("CL-0002");
    expect(csv).not.toContain("CL-0003");

    callsFindManyFilteredMock.mockClear();
    const foreign = await reportRequest(`tab=calls&days=30&agent_id=${AGENT_B}`);
    expect(foreign.status).toBe(403);
    expect(callsFindManyFilteredMock).not.toHaveBeenCalled();
  });

  it("gives an agency head ONLY their own agency on both paths", async () => {
    authState.role = "agent";
    authState.agencyId = AGENCY_A;
    authState.membership = { id: MEMBERSHIP_A, agency_id: AGENCY_A, role: "agent" };
    authState.isHead = true;

    const listRes = await reportRequest("tab=calls&days=30");
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.data.rows.map((row: { call_code: string }) => row.call_code)).toEqual([
      "CL-0001",
      "CL-0002",
    ]);

    const exportRes = await exportRequest("tab=calls&days=30&format=csv");
    const csv = await exportRes.text();
    expect(csv).toContain("CL-0001");
    expect(csv).toContain("CL-0002");
    expect(csv).not.toContain("CL-0003");

    const foreign = await reportRequest(`tab=calls&agency_id=${AGENCY_B}`);
    expect(foreign.status).toBe(403);
  });

  it("gives a publisher ONLY their own calls and payouts on both paths", async () => {
    authState.role = "publisher";
    authState.agencyId = null;
    authState.membership = null;
    authState.isHead = false;
    publishersFindByUserIdMock.mockResolvedValue({ id: PUBLISHER_A });

    const callsRes = await reportRequest("tab=calls&days=30");
    expect(callsRes.status).toBe(200);
    const callsBody = await callsRes.json();
    expect(callsBody.data.rows).toHaveLength(1);
    expect(callsBody.data.rows[0]).toMatchObject({ call_uuid: "uuid-pub-a", payout_cents: 1500 });

    const exportRes = await exportRequest("tab=publishers&days=30&format=csv");
    expect(exportRes.status).toBe(200);
    const csv = await exportRes.text();
    expect(csv).toContain("Pub A");
    expect(csv).toContain("1500");
    expect(csv).not.toContain("Pub B");

    const foreign = await reportRequest(`tab=calls&agency_id=${AGENCY_A}`);
    expect(foreign.status).toBe(403);

    const agentsRes = await reportRequest("tab=agents&days=30");
    const agentsBody = await agentsRes.json();
    expect(agentsBody.data.rows).toEqual([]);
    expect(agentsBody.data.notice).toMatch(/publisher/i);
  });

  it("refuses an unknown role before any report query runs", async () => {
    authState.role = "other";
    const res = await reportRequest("tab=overview");
    expect(res.status).toBe(403);
    expect(callsFindManyFilteredMock).not.toHaveBeenCalled();
  });
});
