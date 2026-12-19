import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.hoisted(() => vi.fn());
const queryOneMock = vi.hoisted(() => vi.fn());
const agentsFindByMembershipMock = vi.hoisted(() => vi.fn());
const agentsFindByUserIdMock = vi.hoisted(() => vi.fn());
const publishersFindByUserIdMock = vi.hoisted(() => vi.fn());
const callsFindManyFilteredMock = vi.hoisted(() => vi.fn());
const exportFinanceRowsMock = vi.hoisted(() => vi.fn());
const listReconciliationMock = vi.hoisted(() => vi.fn());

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
  publishers: {
    findByUserId: publishersFindByUserIdMock,
  },
}));

vi.mock("@/server/repositories/calls", () => ({
  calls: {
    findManyFiltered: callsFindManyFilteredMock,
  },
}));

vi.mock("@/server/services/admin-finance", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/admin-finance")>();
  return {
    ...actual,
    exportFinanceRows: exportFinanceRowsMock,
  };
});

vi.mock("@/server/services/ledger-reconciliation", () => ({
  listReconciliation: listReconciliationMock,
}));

const {
  ReportQueryError,
  ReportScopeError,
  applyReportFilters,
  canViewReports,
  getLegacySeries,
  getReport,
  getReportExport,
  getSummaryReport,
  parseReportFilters,
  parseReportSearch,
  resolveReportRange,
  resolveReportScope,
} = await import("./reports");
const { toCsv } = await import("@/lib/csv");
type ReportScope = import("./reports").ReportScope;
type ReportFilters = import("@/domain/reports").ReportFilters;

const AGENCY_A = "10000000-0000-4000-8000-000000000001";
const AGENCY_B = "10000000-0000-4000-8000-000000000002";
const AGENT_A = "20000000-0000-4000-8000-000000000001";
const AGENT_B = "20000000-0000-4000-8000-000000000002";
const PUBLISHER_A = "30000000-0000-4000-8000-000000000001";
const PUBLISHER_B = "30000000-0000-4000-8000-000000000002";
const USER_A = "40000000-0000-4000-8000-000000000001";
const MEMBERSHIP_A = "50000000-0000-4000-8000-000000000001";
const AS_OF = new Date("2026-12-20T00:00:00.000Z");

const PLATFORM: ReportScope = {
  kind: "platform",
  agencyId: null,
  agentId: null,
  publisherId: null,
};
const AGENT_SCOPE: ReportScope = {
  kind: "agent",
  agencyId: AGENCY_A,
  agentId: AGENT_A,
  publisherId: null,
};
const HEAD_SCOPE: ReportScope = {
  kind: "agency",
  agencyId: AGENCY_A,
  agentId: null,
  publisherId: null,
};
const PUBLISHER_SCOPE: ReportScope = {
  kind: "publisher",
  agencyId: null,
  agentId: null,
  publisherId: PUBLISHER_A,
};

const DEFAULT_FILTERS: ReportFilters = { days: 30 };

const CALL_SUMMARY_ROW = {
  total_calls: 10,
  connected_calls: 6,
  missed_calls: 2,
  failed_calls: 2,
  avg_duration_seconds: 45,
  duration_calls: 6,
};

const CALLS_DAILY = [
  {
    date: "2026-12-19",
    calls: 4,
    connected: 3,
    missed: 1,
    failed: 0,
    duration_calls: 3,
    avg_duration_seconds: 40,
  },
  {
    date: "2026-12-20",
    calls: 6,
    connected: 3,
    missed: 1,
    failed: 2,
    duration_calls: 3,
    avg_duration_seconds: 50,
  },
];

const REVENUE_DAILY = [
  { date: "2026-12-19", revenue_cents: "12000", count: 2 },
  { date: "2026-12-20", revenue_cents: "345", count: 1 },
];

const FINANCE_ROWS = [
  {
    id: "70000000-0000-4000-8000-000000000001",
    call_id: "60000000-0000-4000-8000-000000000001",
    agency_id: AGENCY_A,
    total_cents: "12000",
    currency: "USD",
    status: "paid",
    created_at: "2026-12-19T10:00:00.000Z",
    agency_name: "Agency A",
    agency_code: "AC-0001",
    agent_code: "CC-0001",
    agent_name: "Agent A",
  },
  {
    id: "70000000-0000-4000-8000-000000000002",
    call_id: "60000000-0000-4000-8000-000000000002",
    agency_id: AGENCY_A,
    total_cents: "345",
    currency: "USD",
    status: "paid",
    created_at: "2026-12-20T11:00:00.000Z",
    agency_name: "Agency A",
    agency_code: "AC-0001",
    agent_code: "CC-0001",
    agent_name: "Agent A",
  },
];

const AGENT_A_METRIC = {
  agent_id: AGENT_A,
  agent_name: "Agent A",
  agent_code: "CC-0001",
  calls: 6,
  connected: 4,
  missed: 1,
  failed: 1,
  avg_duration_seconds: 42,
};
const AGENT_B_METRIC = {
  agent_id: AGENT_B,
  agent_name: "Agent B",
  agent_code: "CC-0002",
  calls: 4,
  connected: 2,
  missed: 1,
  failed: 1,
  avg_duration_seconds: 51,
};

const PUBLISHER_METRIC_A = {
  publisher_id: PUBLISHER_A,
  publisher_name: "Pub A",
  publisher_code: "PB-0001",
  calls: 4,
  qualified_calls: 3,
  payout_cents: "5000",
};
const PUBLISHER_METRIC_B = {
  publisher_id: PUBLISHER_B,
  publisher_name: "Pub B",
  publisher_code: "PB-0002",
  calls: 6,
  qualified_calls: 5,
  payout_cents: "7000",
};

const LEGACY_COUNTS_ROW = {
  active_campaigns: 3,
  agents_online: 2,
  total_leads: 9,
};

const BASE_CALL_ROWS = [
  {
    id: "60000000-0000-4000-8000-000000000001",
    agency_id: AGENCY_A,
    campaign_id: "80000000-0000-4000-8000-000000000001",
    agent_id: AGENT_A,
    provider: "telnyx",
    provider_call_id: "p-1",
    provider_agent_call_id: null,
    state: "ended",
    from_hash: "unkeyed-hash-a",
    caller_number_encrypted: "enc:secret-a",
    caller_number_hash: "hmac-secret-a",
    caller_number_last4: "4242",
    to_number: "+15550000001",
    caller_state: "CA",
    ring_started_at: null,
    retreaver_call_id: null,
    started_at: "2026-12-19T10:00:00.000Z",
    connected_at: "2026-12-19T10:00:05.000Z",
    ended_at: "2026-12-19T10:00:47.000Z",
    routing_snapshot: {},
    qualification_snapshot: {},
    display_code: "CL-0001",
    campaign_name: "FE Campaign",
    agent_name: "Agent A",
    account_name: "Agency A",
    publisher_id: null,
    publisher_name: "Pub A",
    disposition_outcome: "sold",
    annual_premium_cents: 1200,
    converted: true,
    buffer_crossed: true,
    buffer_seconds: 30,
    connected_seconds: 42,
  },
  {
    id: "60000000-0000-4000-8000-000000000002",
    agency_id: AGENCY_A,
    campaign_id: "80000000-0000-4000-8000-000000000001",
    agent_id: AGENT_B,
    provider: "telnyx",
    provider_call_id: "p-2",
    provider_agent_call_id: null,
    state: "missed",
    from_hash: "unkeyed-hash-b",
    caller_number_encrypted: "enc:secret-b",
    caller_number_hash: "hmac-secret-b",
    caller_number_last4: "9999",
    to_number: "+15550000002",
    caller_state: "TX",
    ring_started_at: null,
    retreaver_call_id: null,
    started_at: "2026-12-20T10:00:00.000Z",
    connected_at: null,
    ended_at: null,
    routing_snapshot: {},
    qualification_snapshot: {},
    display_code: "CL-0002",
    campaign_name: "Medicare Campaign",
    agent_name: "Agent B",
    account_name: "Agency A",
    publisher_id: null,
    publisher_name: "Pub B",
    disposition_outcome: null,
    annual_premium_cents: null,
    converted: false,
    buffer_crossed: false,
    buffer_seconds: 30,
    connected_seconds: 0,
  },
];

let callRowsFixture: Array<Record<string, unknown>> = [...BASE_CALL_ROWS];

function findSqlCall(
  mock: ReturnType<typeof vi.fn>,
  marker: string,
): { sql: string; params: unknown[] } {
  const found = mock.mock.calls.find(([sql]) => String(sql).includes(marker));
  if (!found) throw new Error(`No SQL call contained marker: ${marker}`);
  return { sql: String(found[0]), params: (found[1] as unknown[] | undefined) ?? [] };
}

function installDefaultMocks() {
  callRowsFixture = [...BASE_CALL_ROWS];

  callsFindManyFilteredMock.mockImplementation(
    async (params: {
      scope?: { viewer?: string; agencyId?: string; agentId?: string };
      filters?: { agentId?: string; publisher?: string };
      literalLimit?: number;
    }) => {
      let rows = [...callRowsFixture];
      const scope = params.scope;
      if (scope?.viewer === "agent") {
        rows = rows.filter((row) => row.agent_id === scope.agentId);
      } else if (scope?.viewer === "head") {
        rows = rows.filter((row) => row.agency_id === scope.agencyId);
      }
      if (params.filters?.agentId) {
        rows = rows.filter((row) => row.agent_id === params.filters?.agentId);
      }
      if (params.filters?.publisher === PUBLISHER_A) {
        rows = rows.filter((row) => row.publisher_name === "Pub A");
      } else if (params.filters?.publisher === PUBLISHER_B) {
        rows = rows.filter((row) => row.publisher_name === "Pub B");
      }
      return {
        rows,
        pagination: {
          page: 1,
          limit: params.literalLimit ?? rows.length,
          total: rows.length,
          totalPages: 1,
        },
      };
    },
  );

  exportFinanceRowsMock.mockResolvedValue({ rows: FINANCE_ROWS, truncated: false });

  listReconciliationMock.mockResolvedValue({
    rows: [],
    total: 0,
    summary: { reconciled: 0, not_charged: 0, short: 0, unknown: 0, mismatch: 0, total: 0 },
  });

  queryOneMock.mockImplementation(async (sql: string) => {
    if (sql.includes("AS connected_calls")) return CALL_SUMMARY_ROW;
    if (sql.includes("AS total_cents") && sql.includes("AS invoice_count")) {
      return { total_cents: "12345", invoice_count: 3 };
    }
    if (
      sql.includes("FROM app.retreaver_calls r") &&
      sql.includes("WHERE r.publisher_id = $1") &&
      !sql.includes("GROUP BY")
    ) {
      return {
        calls: 4,
        qualified_calls: 3,
        payout_cents: "5000",
        publisher_total_calls: 4,
        publisher_connected_calls: 3,
        publisher_payout_cents: "5000",
      };
    }
    if (sql.includes("AS active_campaigns")) return LEGACY_COUNTS_ROW;
    return null;
  });

  queryMock.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("to_char(DATE(COALESCE(c.started_at, c.ended_at))")) {
      return CALLS_DAILY;
    }
    if (sql.includes("COALESCE(SUM(i.total_cents), 0)::bigint AS revenue_cents")) {
      return REVENUE_DAILY;
    }
    if (sql.includes("AS agent_id") && sql.includes("COALESCE(a.display_code")) {
      if (params.includes(AGENT_A) && !params.includes(AGENT_B)) return [AGENT_A_METRIC];
      if (params.includes(AGENT_B) && !params.includes(AGENT_A)) return [AGENT_B_METRIC];
      return [AGENT_A_METRIC, AGENT_B_METRIC];
    }
    if (sql.includes("FROM app.retreaver_calls r") && sql.includes("GROUP BY DATE(r.created_at)")) {
      const publisherId = params[0];
      if (publisherId === PUBLISHER_B) {
        return [
          {
            date: "2026-12-20",
            calls: 6,
            qualified_calls: 5,
            payout_cents: "7000",
          },
        ];
      }
      return [
        { date: "2026-12-19", calls: 2, qualified_calls: 2, payout_cents: "3000" },
        { date: "2026-12-20", calls: 2, qualified_calls: 1, payout_cents: "2000" },
      ];
    }
    if (
      sql.includes("FROM app.retreaver_calls r") &&
      sql.includes("LEFT JOIN app.publishers p")
    ) {
      if (params.includes(PUBLISHER_A) && !params.includes(PUBLISHER_B)) {
        return [PUBLISHER_METRIC_A];
      }
      if (params.includes(PUBLISHER_B) && !params.includes(PUBLISHER_A)) {
        return [PUBLISHER_METRIC_B];
      }
      return [PUBLISHER_METRIC_A, PUBLISHER_METRIC_B];
    }
    if (
      sql.includes("FROM app.retreaver_calls r") &&
      sql.includes("LEFT JOIN app.campaigns c ON c.id = r.campaign_id")
    ) {
      const publisherId = params[0];
      return [
        {
          id: publisherId === PUBLISHER_B ? "call-b" : "call-a",
          uuid: publisherId === PUBLISHER_B ? "uuid-b" : "uuid-a",
          created_at: "2026-12-20T09:00:00.000Z",
          campaign_name: publisherId === PUBLISHER_B ? "Pub B Campaign" : "Public A Campaign",
          status: "finished",
          connected: true,
          payout_cents: publisherId === PUBLISHER_B ? "7000" : "5000",
        },
      ];
    }
    return [];
  });
}

function filters(overrides: Partial<ReportFilters> = {}): ReportFilters {
  return { ...DEFAULT_FILTERS, ...overrides };
}

beforeEach(() => {
  vi.clearAllMocks();
  agentsFindByMembershipMock.mockReset();
  agentsFindByUserIdMock.mockReset();
  publishersFindByUserIdMock.mockReset();
  agentsFindByMembershipMock.mockResolvedValue(null);
  agentsFindByUserIdMock.mockResolvedValue(null);
  publishersFindByUserIdMock.mockResolvedValue(null);
  installDefaultMocks();
});

describe("parseReportSearch / parseReportFilters", () => {
  it("parses the tab, the range and the validated filters", () => {
    const parsed = parseReportSearch(
      new URLSearchParams(`tab=revenue&days=7&agency_id=${AGENCY_A}&agent_id=${AGENT_A}`),
    );
    expect(parsed.tab).toBe("revenue");
    expect(parsed.filters).toEqual({
      days: 7,
      agency_id: AGENCY_A,
      agent_id: AGENT_A,
    });
  });

  it("defaults to the overview tab and a 30-day range", () => {
    const parsed = parseReportSearch(new URLSearchParams(""));
    expect(parsed.tab).toBe("overview");
    expect(parsed.filters).toEqual({ days: 30 });
  });

  it("rejects an unknown tab, a bad range and a non-uuid filter", () => {
    expect(() => parseReportSearch(new URLSearchParams("tab=unknown"))).toThrow(
      ReportQueryError,
    );
    expect(() => parseReportSearch(new URLSearchParams("tab=calls&days=abc"))).toThrow(
      /Invalid days/,
    );
    expect(() => parseReportSearch(new URLSearchParams("tab=calls&days=0"))).toThrow(
      /Invalid days/,
    );
    expect(() => parseReportFilters(new URLSearchParams("agency_id=not-a-uuid"))).toThrow(
      /agency_id must be a uuid/,
    );
  });
});

describe("scope resolution and the scope rules", () => {
  it("resolves a platform admin to the platform scope", async () => {
    const scope = await resolveReportScope({ user: { id: USER_A, role: "admin" } });
    expect(scope).toEqual(PLATFORM);
  });

  it("resolves an ordinary agent to their OWN agent id (never the agency)", async () => {
    agentsFindByMembershipMock.mockResolvedValue({ id: AGENT_A, agency_id: AGENCY_A });
    const scope = await resolveReportScope({
      user: { id: USER_A, role: "agent" },
      agencyId: AGENCY_A,
      membership: { id: MEMBERSHIP_A, agency_id: AGENCY_A, role: "agent" },
      isHead: false,
    });
    expect(scope).toEqual({
      kind: "agent",
      agencyId: AGENCY_A,
      agentId: AGENT_A,
      publisherId: null,
    });
    expect(agentsFindByMembershipMock).toHaveBeenCalledWith(MEMBERSHIP_A);
  });

  it("falls back to the pending agents.user_id owner when there is no membership", async () => {
    agentsFindByUserIdMock.mockResolvedValue({ id: AGENT_B, agency_id: AGENCY_B });
    const scope = await resolveReportScope({
      user: { id: USER_A, role: "agent" },
      agencyId: null,
      membership: null,
      isHead: false,
    });
    expect(scope.kind).toBe("agent");
    expect(scope.agentId).toBe(AGENT_B);
    expect(agentsFindByUserIdMock).toHaveBeenCalledWith(USER_A);
  });

  it("resolves an agency head to their own agency only", async () => {
    const scope = await resolveReportScope({
      user: { id: USER_A, role: "agent" },
      agencyId: AGENCY_A,
      membership: { id: MEMBERSHIP_A, agency_id: AGENCY_A, role: "agent" },
      isHead: true,
    });
    expect(scope).toEqual(HEAD_SCOPE);
  });

  it("resolves a publisher to their own publisher id", async () => {
    publishersFindByUserIdMock.mockResolvedValue({ id: PUBLISHER_A });
    const scope = await resolveReportScope({ user: { id: USER_A, role: "publisher" } });
    expect(scope).toEqual(PUBLISHER_SCOPE);
  });

  it("refuses a missing agent profile, a missing publisher profile and an unknown role", async () => {
    agentsFindByMembershipMock.mockResolvedValue(null);
    await expect(
      resolveReportScope({
        user: { id: USER_A, role: "agent" },
        membership: { id: MEMBERSHIP_A, agency_id: AGENCY_A, role: "agent" },
      }),
    ).rejects.toMatchObject({ status: 403 });
    publishersFindByUserIdMock.mockResolvedValue(null);
    await expect(
      resolveReportScope({ user: { id: USER_A, role: "publisher" } }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      resolveReportScope({ user: { id: USER_A, role: "unknown" } }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("allows the reports page guard for admin, agent and publisher only", () => {
    expect(canViewReports({ user: { role: "admin" } })).toBe(true);
    expect(canViewReports({ user: { role: "agent" } })).toBe(true);
    expect(canViewReports({ user: { role: "publisher" } })).toBe(true);
    expect(canViewReports({ user: { role: "other" } })).toBe(false);
    expect(canViewReports({ user: null })).toBe(false);
  });

  it("refuses a filter outside the caller's scope instead of silently ignoring it", () => {
    expect(() =>
      applyReportFilters(AGENT_SCOPE, { ...DEFAULT_FILTERS, agent_id: AGENT_B }),
    ).toThrow(ReportScopeError);
    expect(() =>
      applyReportFilters(AGENT_SCOPE, { ...DEFAULT_FILTERS, agency_id: AGENCY_B }),
    ).toThrow(ReportScopeError);
    expect(() =>
      applyReportFilters(HEAD_SCOPE, { ...DEFAULT_FILTERS, agency_id: AGENCY_B }),
    ).toThrow(ReportScopeError);
    expect(() =>
      applyReportFilters(PUBLISHER_SCOPE, { ...DEFAULT_FILTERS, agency_id: AGENCY_A }),
    ).toThrow(ReportScopeError);
    expect(() =>
      applyReportFilters(PUBLISHER_SCOPE, { ...DEFAULT_FILTERS, publisher_id: PUBLISHER_B }),
    ).toThrow(ReportScopeError);
    expect(applyReportFilters(PUBLISHER_SCOPE, { ...DEFAULT_FILTERS, publisher_id: PUBLISHER_A }))
      .toEqual(PUBLISHER_SCOPE);
    expect(applyReportFilters(PLATFORM, { ...DEFAULT_FILTERS, agency_id: AGENCY_B }))
      .toEqual({ ...PLATFORM, agencyId: AGENCY_B });
  });
});

describe("the export is the SAME service call as the tab table", () => {
  it("returns equal rows, columns and numbers for every tab through list and export paths", async () => {
    for (const tab of ["overview", "calls", "revenue", "agents", "publishers"] as const) {
      const report = await getReport({
        tab,
        scope: PLATFORM,
        filters: DEFAULT_FILTERS,
        asOf: AS_OF,
      });
      const exported = await getReportExport({
        tab,
        scope: PLATFORM,
        filters: DEFAULT_FILTERS,
        asOf: AS_OF,
      });
      expect(exported.rows).toEqual(report.rows);
      expect(exported.columns).toEqual(report.columns);
      expect(exported.truncated).toBe(report.truncated);
      expect(exported.tab).toBe(tab);
      expect(report.rows.length).toBeGreaterThan(0);
    }
  });

  it("keeps the overview numbers equal to the summed daily rows", async () => {
    const report = await getReport({
      tab: "overview",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(report.summary.total_calls).toBe(10);
    expect(report.summary.connected_calls).toBe(6);
    expect(report.summary.conversion_rate).toBe(60);
    expect(report.summary.avg_duration_seconds).toBe(45);
    expect(report.summary.total_revenue_cents).toBe(12345);
    const rowCalls = report.rows.reduce((sum, row) => sum + Number(row.calls), 0);
    const rowRevenue = report.rows.reduce((sum, row) => sum + Number(row.revenue_cents), 0);
    expect(rowCalls).toBe(report.summary.total_calls);
    expect(rowRevenue).toBe(report.summary.total_revenue_cents);
  });
});

describe("admin export is not empty and the range is honoured", () => {
  it("queries platform-wide (no agency_id = NULL filter) and exports the admin's rows", async () => {
    const exported = await getReportExport({
      tab: "calls",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(exported.rows.length).toBe(2);
    const call = callsFindManyFilteredMock.mock.calls[0][0] as {
      scope: { viewer: string; agencyId?: string };
    };
    expect(call.scope).toEqual({ viewer: "admin" });
    expect(call.scope).not.toHaveProperty("agencyId");
    expect(exported.rows.map((row) => row.agent)).toEqual(["Agent A", "Agent B"]);
    const csv = toCsv(exported.rows, exported.columns);
    expect(csv).toContain("CL-0001");
    expect(csv).toContain("CL-0002");
  });

  it("honours days=7 vs days=90 in every loader and in the export", async () => {
    await getReportExport({
      tab: "revenue",
      scope: PLATFORM,
      filters: { days: 7 },
      asOf: AS_OF,
    });
    expect(exportFinanceRowsMock.mock.calls[0][0]).toMatchObject({
      view: "invoices",
      status: "paid",
    });
    const shortFilters = exportFinanceRowsMock.mock.calls[0][0] as { from: Date; to: Date };
    expect(shortFilters.from.toISOString()).toBe("2026-12-13T00:00:00.000Z");
    expect(shortFilters.to.toISOString()).toBe("2026-12-20T00:00:00.000Z");

    await getReport({
      tab: "calls",
      scope: PLATFORM,
      filters: { days: 7 },
      asOf: AS_OF,
    });
    const shortCall = findSqlCall(queryOneMock, "AS connected_calls");
    expect(shortCall.params.slice(0, 2)).toEqual([
      "2026-12-13T00:00:00.000Z",
      "2026-12-20T00:00:00.000Z",
    ]);

    exportFinanceRowsMock.mockClear();
    queryOneMock.mockClear();
    await getReportExport({
      tab: "revenue",
      scope: PLATFORM,
      filters: { days: 90 },
      asOf: AS_OF,
    });
    const longFilters = exportFinanceRowsMock.mock.calls[0][0] as { from: Date; to: Date };
    expect(longFilters.from.toISOString()).toBe("2026-09-21T00:00:00.000Z");
    expect(longFilters.to.toISOString()).toBe("2026-12-20T00:00:00.000Z");

    await getReport({
      tab: "calls",
      scope: PLATFORM,
      filters: { days: 90 },
      asOf: AS_OF,
    });
    const longCall = findSqlCall(queryOneMock, "AS connected_calls");
    expect(longCall.params.slice(0, 2)).toEqual([
      "2026-09-21T00:00:00.000Z",
      "2026-12-20T00:00:00.000Z",
    ]);
  });

  it("resolves the range once with resolveReportRange", () => {
    const seven = resolveReportRange({ days: 7 }, AS_OF);
    expect(seven.from.toISOString()).toBe("2026-12-13T00:00:00.000Z");
    expect(seven.to.toISOString()).toBe("2026-12-20T00:00:00.000Z");
  });

  it("reads revenue from the canonical admin-finance PAID invoice query", async () => {
    const report = await getReport({
      tab: "revenue",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(exportFinanceRowsMock).toHaveBeenCalledTimes(1);
    expect(exportFinanceRowsMock.mock.calls[0][0]).toMatchObject({
      view: "invoices",
      status: "paid",
    });
    const where = findSqlCall(queryOneMock, "AS total_cents");
    expect(where.sql).toContain("i.status =");
    expect(where.params).toContain("paid");
    expect(report.summary.total_revenue_cents).toBe(12345);
    expect(report.rows.every((row) => row.status === "paid")).toBe(true);
    expect(report.rows[0].amount).toBe("$120.00");
  });
});

describe("scope enforcement through the report service", () => {
  it("gives an ordinary agent ONLY their own calls", async () => {
    agentsFindByMembershipMock.mockResolvedValue({ id: AGENT_A, agency_id: AGENCY_A });
    const scope = await resolveReportScope({
      user: { id: USER_A, role: "agent" },
      agencyId: AGENCY_A,
      membership: { id: MEMBERSHIP_A, agency_id: AGENCY_A, role: "agent" },
      isHead: false,
    });

    const exported = await getReportExport({
      tab: "calls",
      scope,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });

    expect(callsFindManyFilteredMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: { viewer: "agent", agencyId: AGENCY_A, agentId: AGENT_A },
        literalLimit: 5000,
      }),
    );
    expect(exported.rows.length).toBe(1);
    expect(exported.rows.every((row) => row.agent_id === AGENT_A)).toBe(true);
    expect(exported.rows.every((row) => row.agent === "Agent A")).toBe(true);

    // The SQL metrics carry the forced agent + agency bind parameters.
    const summarySql = findSqlCall(queryOneMock, "AS connected_calls");
    expect(summarySql.sql).toContain("c.agent_id = $");
    expect(summarySql.sql).toContain("c.agency_id = $");
    expect(summarySql.params).toContain(AGENT_A);
    expect(summarySql.params).toContain(AGENCY_A);
  });

  it("gives an agency head ONLY their own agency", async () => {
    const exported = await getReportExport({
      tab: "calls",
      scope: HEAD_SCOPE,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(callsFindManyFilteredMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: { viewer: "head", agencyId: AGENCY_A },
      }),
    );
    expect(exported.rows.every((row) => row.agency_id === AGENCY_A)).toBe(true);

    queryMock.mockClear();
    await getReport({
      tab: "agents",
      scope: HEAD_SCOPE,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    const agentSql = findSqlCall(queryMock, "COALESCE(a.display_code");
    expect(agentSql.sql).toContain("c.agency_id = $");
    expect(agentSql.sql).not.toContain("c.agent_id = $");
    expect(agentSql.params).toContain(AGENCY_A);
  });

  it("gives a publisher ONLY their own calls and payouts", async () => {
    const callsReport = await getReport({
      tab: "calls",
      scope: PUBLISHER_SCOPE,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    const publisherCallsSql = findSqlCall(queryMock, "LEFT JOIN app.campaigns c ON c.id = r.campaign_id");
    expect(publisherCallsSql.sql).toContain("r.publisher_id = $1");
    expect(publisherCallsSql.params[0]).toBe(PUBLISHER_A);
    expect(callsReport.rows.length).toBe(1);
    expect(callsReport.rows[0].payout_cents).toBe(5000);
    expect(callsReport.summary.total_calls).toBe(4);
    expect(callsReport.summary.connected_calls).toBe(3);

    queryMock.mockClear();
    const payoutsReport = await getReport({
      tab: "publishers",
      scope: PUBLISHER_SCOPE,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    const payoutSql = findSqlCall(queryMock, "LEFT JOIN app.publishers p");
    expect(payoutSql.sql).toContain("r.publisher_id = $");
    expect(payoutSql.params).toContain(PUBLISHER_A);
    expect(payoutSql.params).not.toContain(PUBLISHER_B);
    expect(payoutsReport.rows.length).toBe(1);
    expect(payoutsReport.rows[0].publisher_id).toBe(PUBLISHER_A);
    expect(payoutsReport.rows[0].payout_cents).toBe(5000);

    const overview = await getReport({
      tab: "overview",
      scope: PUBLISHER_SCOPE,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(overview.summary.payout_cents).toBe(5000);
    expect(overview.summary.total_revenue_cents).toBe(5000);
    expect(overview.summary.settlement).toBeNull();

    const agentsTab = await getReport({
      tab: "agents",
      scope: PUBLISHER_SCOPE,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(agentsTab.rows).toEqual([]);
    expect(agentsTab.notice).toMatch(/publisher/i);
  });

  it("refuses an agent asking for a teammate's calls", async () => {
    await expect(
      getReport({
        tab: "calls",
        scope: AGENT_SCOPE,
        filters: { ...DEFAULT_FILTERS, agent_id: AGENT_B },
        asOf: AS_OF,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(callsFindManyFilteredMock).not.toHaveBeenCalled();
  });
});

describe("the 5,000-row cap and truncation signal", () => {
  it("slices a >5,000-row source at 5,000 and marks the result truncated", async () => {
    const manyRows = Array.from({ length: 5001 }, (_, index) => ({
      ...BASE_CALL_ROWS[0],
      id: `call-${index}`,
      display_code: `CL-${index}`,
    }));
    callsFindManyFilteredMock.mockResolvedValue({
      rows: manyRows,
      pagination: { page: 1, limit: 5000, total: 5001, totalPages: 2 },
    });
    const report = await getReport({
      tab: "calls",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(report.rows.length).toBe(5000);
    expect(report.truncated).toBe(true);

    const exported = await getReportExport({
      tab: "calls",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(exported.rows.length).toBe(5000);
    expect(exported.truncated).toBe(true);
  });

  it("propagates the canonical finance export's truncation flag", async () => {
    exportFinanceRowsMock.mockResolvedValue({ rows: FINANCE_ROWS, truncated: true });
    const exported = await getReportExport({
      tab: "revenue",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(exported.truncated).toBe(true);
  });

  it("does not claim truncation when every row fitted", async () => {
    const exported = await getReportExport({
      tab: "calls",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(exported.truncated).toBe(false);
  });
});

describe("CSV formula safety and PII projection", () => {
  it("neutralises a spreadsheet formula in exported text cells", async () => {
    callRowsFixture = [
      {
        ...BASE_CALL_ROWS[0],
        campaign_name: '=HYPERLINK("https://bad.example","click")',
        agent_name: "+1+cmd|'/c calc'!A0",
      },
      ...BASE_CALL_ROWS.slice(1),
    ];
    const exported = await getReportExport({
      tab: "calls",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    const csv = toCsv(exported.rows, exported.columns);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("'+1+cmd");
    expect(csv).not.toMatch(/\r?\n=/);
  });

  it("never projects caller PII into the Calls report rows", async () => {
    const report = await getReport({
      tab: "calls",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    const serialized = JSON.stringify(report.rows);
    expect(serialized).not.toContain("secret-a");
    expect(serialized).not.toContain("4242");
    expect(serialized).not.toContain("unkeyed-hash-a");
    expect(serialized).not.toContain("+15550000001");
    for (const row of report.rows) {
      expect(row).not.toHaveProperty("caller_number_encrypted");
      expect(row).not.toHaveProperty("caller_number_hash");
      expect(row).not.toHaveProperty("from_hash");
      expect(row).not.toHaveProperty("to_number");
    }
  });
});

describe("settlement comes from the D7 judge, never recomputed", () => {
  it("reports the judge's verdict counts and scopes the judge call", async () => {
    listReconciliationMock.mockResolvedValue({
      rows: [{ call_id: "c-1" }, { call_id: "c-2" }],
      total: 2,
      summary: { reconciled: 1, not_charged: 0, short: 0, unknown: 0, mismatch: 1, total: 2 },
    });
    const report = await getReport({
      tab: "overview",
      scope: HEAD_SCOPE,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(listReconciliationMock).toHaveBeenCalledWith(
      expect.objectContaining({ agencyId: AGENCY_A, limit: 200, page: 1 }),
    );
    expect(report.summary.settlement).toEqual({
      reconciled: 1,
      not_charged: 0,
      short: 0,
      unknown: 0,
      mismatch: 1,
      total: 2,
      truncated: false,
    });

    // No report query recomputes a charge from the ledger or the buffer price.
    const everySql = [
      ...queryMock.mock.calls.map(([sql]) => String(sql)),
      ...queryOneMock.mock.calls.map(([sql]) => String(sql)),
    ].join("\n");
    expect(everySql).not.toContain("wallet_entries");
    expect(everySql).not.toContain("buffer_charge_cents");
  });
});

describe("legacy metric routes share the same definitions", () => {
  it("scopes the legacy summary to the agent's own calls", async () => {
    const summary = await getSummaryReport({
      scope: AGENT_SCOPE,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(summary).toEqual({
      total_calls: 10,
      total_revenue_cents: 12345,
      active_campaigns: 3,
      agents_online: 2,
      total_leads: 9,
    });
    const callSql = findSqlCall(queryOneMock, "AS connected_calls");
    expect(callSql.sql).toContain("c.agent_id = $");
    expect(callSql.params).toContain(AGENT_A);
    const legacySql = findSqlCall(queryOneMock, "AS active_campaigns");
    expect(legacySql.params).toContain(AGENT_A);
  });

  it("derives the legacy series from the canonical loaders", async () => {
    const volume = await getLegacySeries({
      metric: "calls-volume",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(volume).toEqual([
      { date: "2026-12-19", count: 4, connected: 3, missed: 1, failed: 0 },
      { date: "2026-12-20", count: 6, connected: 3, missed: 1, failed: 2 },
    ]);

    const conversion = await getLegacySeries({
      metric: "conversion",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(conversion[0]).toEqual({
      date: "2026-12-19",
      total: 4,
      connected: 3,
      conversion_rate: 75,
    });

    const duration = await getLegacySeries({
      metric: "duration",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(duration[0]).toEqual({ date: "2026-12-19", avg_seconds: 40, total_calls: 3 });

    const revenue = await getLegacySeries({
      metric: "revenue",
      scope: PLATFORM,
      filters: DEFAULT_FILTERS,
      asOf: AS_OF,
    });
    expect(revenue).toEqual([
      { date: "2026-12-19", revenue_cents: 12000, count: 2 },
      { date: "2026-12-20", revenue_cents: 345, count: 1 },
    ]);
  });
});
