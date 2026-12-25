import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const AGENT_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_AGENT_ID = "00000000-0000-4000-8000-000000000009";
const AGENCY_ID = "00000000-0000-4000-8000-000000000002";
const AS_OF = new Date("2026-12-19T12:00:00.000Z");
const FAKE_CLIENT = { fakeClient: true };

const findAgentMock = vi.hoisted(() => vi.fn());
const findAgencyMock = vi.hoisted(() => vi.fn());
const accessFindManyMock = vi.hoisted(() => vi.fn());
const priorIpsMock = vi.hoisted(() => vi.fn());
const loginSuccessesMock = vi.hoisted(() => vi.fn());
const loginFailuresMock = vi.hoisted(() => vi.fn());
const fingerprintGroupsMock = vi.hoisted(() => vi.fn());
const webhookErrorGroupsMock = vi.hoisted(() => vi.fn());
const feeHistoryMock = vi.hoisted(() => vi.fn());
const feeHistoryCountMock = vi.hoisted(() => vi.fn());
const callerRevealsMock = vi.hoisted(() => vi.fn());
const callerRevealsCountMock = vi.hoisted(() => vi.fn());
const sumEffectiveMock = vi.hoisted(() => vi.fn());
const listAdminLogsMock = vi.hoisted(() => vi.fn());
const exportAdminLogsMock = vi.hoisted(() => vi.fn());
const listFinanceMock = vi.hoisted(() => vi.fn());
const exportFinanceRowsMock = vi.hoisted(() => vi.fn());
const identityMock = vi.hoisted(() => vi.fn());
const consentMock = vi.hoisted(() => vi.fn());
const fingerprintConfiguredMock = vi.hoisted(() => vi.fn());
const dbQueryMock = vi.hoisted(() => vi.fn());
const dbQueryOneMock = vi.hoisted(() => vi.fn());
const currentDatabaseTimeMock = vi.hoisted(() => vi.fn());
const repeatableReadMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/db", () => ({
  query: dbQueryMock,
  queryOne: dbQueryOneMock,
  transaction: vi.fn(),
  pool: {},
  readOnlyRepeatableReadTransaction: repeatableReadMock,
  currentDatabaseTime: currentDatabaseTimeMock,
}));

vi.mock("@/server/repositories/agents", () => ({
  agents: { findByIdWithUser: findAgentMock },
}));

vi.mock("@/server/repositories/agencies", () => ({
  agencies: { findById: findAgencyMock },
}));

vi.mock("@/server/repositories/access-logs", () => ({
  accessLogs: { findMany: accessFindManyMock },
  findPriorLoginIpsForAgent: priorIpsMock,
  findLoginSuccessesForAgent: loginSuccessesMock,
  findLoginFailuresForIps: loginFailuresMock,
  findFingerprintGroupsForAgent: fingerprintGroupsMock,
  appendAccessLog: vi.fn(),
}));

vi.mock("@/server/repositories/webhook-events", () => ({
  webhookEvents: { findMany: vi.fn(), findManyForExport: vi.fn() },
  findErrorGroupsForAgent: webhookErrorGroupsMock,
}));

vi.mock("@/server/repositories/fee-consents", () => ({
  findHistoryForAgent: feeHistoryMock,
  countHistoryForAgent: feeHistoryCountMock,
}));

vi.mock("@/server/repositories/audit-logs", () => ({
  findCallerRevealEvidenceForAgent: callerRevealsMock,
  countCallerRevealEvidenceForAgent: callerRevealsCountMock,
}));

vi.mock("@/server/repositories/wallet-entries", () => ({
  walletEntries: { sumEffectiveByAgent: sumEffectiveMock },
}));

vi.mock("@/server/services/access-log", () => ({
  ACCESS_EVENTS: [
    "request",
    "login_success",
    "login_failure",
    "logout",
    "session_revoked",
    "password_reset",
    "signup",
  ],
  deviceFingerprintConfigured: fingerprintConfiguredMock,
}));

vi.mock("@/server/services/admin-logs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/admin-logs")>();
  return {
    ...actual,
    listAdminLogs: listAdminLogsMock,
    exportAdminLogs: exportAdminLogsMock,
  };
});

vi.mock("@/server/services/admin-finance", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/admin-finance")>();
  return {
    ...actual,
    listFinance: listFinanceMock,
    exportFinanceRows: exportFinanceRowsMock,
  };
});

vi.mock("@/server/services/identity-verification", () => ({
  readIdentityVerificationForAgent: identityMock,
}));

vi.mock("@/server/services/fee-consent", () => ({
  resolveCurrentFeeConsent: consentMock,
}));

const {
  Agent360QueryError,
  exportAgent360,
  getAgent360,
  loadRiskSignals,
  parseAgent360Query,
  projectIdentityRead,
  resolveAgent360Subject,
} = await import("./agent-360");
const { NotFoundError } = await import("@/server/errors");
const { EXPORT_COLUMNS } = await import("@/server/services/admin-finance");

const AGENT_ROW = {
  id: AGENT_ID,
  agency_id: AGENCY_ID,
  membership_id: "membership-1",
  user_id: null,
  approval_status: "approved",
  availability: "available",
  priority: 7,
  states: ["TX"],
  zip_prefixes: [],
  licenses: [],
  skills: [],
  endpoint_types: ["webrtc"],
  last_assigned_at: null,
  forwarding_number: null,
  npn: null,
  display_code: "AG-0001",
  presence_seen_at: null,
  created_at: "2026-10-01T00:00:00.000Z",
  user_name: "Test Agent",
  user_email: "agent@example.com",
  effective_user_id: "user-1",
  deleted_at: null,
};

const AGENCY_ROW = {
  id: AGENCY_ID,
  name: "Test Agency",
  display_code: "AC-0001",
};

function query(search: string): URLSearchParams {
  return new URLSearchParams(search);
}

function makeParams(entries: Record<string, string>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(entries)) params.set(key, value);
  return params;
}

beforeEach(() => {
  vi.clearAllMocks();
  findAgentMock.mockResolvedValue(AGENT_ROW);
  findAgencyMock.mockResolvedValue(AGENCY_ROW);
  accessFindManyMock.mockResolvedValue({ rows: [], total: 0 });
  priorIpsMock.mockResolvedValue([]);
  loginSuccessesMock.mockResolvedValue([]);
  loginFailuresMock.mockResolvedValue([]);
  fingerprintGroupsMock.mockResolvedValue([]);
  webhookErrorGroupsMock.mockResolvedValue([]);
  feeHistoryMock.mockResolvedValue([]);
  feeHistoryCountMock.mockResolvedValue(0);
  callerRevealsMock.mockResolvedValue([]);
  callerRevealsCountMock.mockResolvedValue(0);
  sumEffectiveMock.mockResolvedValue(25000);
  listAdminLogsMock.mockResolvedValue({
    rows: [],
    pagination: { page: 1, limit: 25, total: 0, totalPages: 1 },
  });
  exportAdminLogsMock.mockResolvedValue({
    rows: [],
    columns: [{ key: "date", label: "Date" }],
    truncated: false,
  });
  listFinanceMock.mockResolvedValue({
    rows: [],
    pagination: { page: 1, limit: 25, total: 0, totalPages: 1 },
  });
  exportFinanceRowsMock.mockResolvedValue({ rows: [], truncated: false });
  identityMock.mockResolvedValue({
    state: "not_configured",
    reason: "verification_disabled",
    decided_at: null,
  });
  consentMock.mockResolvedValue({
    event: null,
    mayCharge: false,
    consented: false,
    policyVersion: "2026-12-01",
    policy: {
      active: false,
      version: "2026-12-01",
      text: "consent text",
      url: "https://example.test/privacy",
      published_version: null,
      reason: "not approved",
    },
    reason: "policy_not_active",
  });
  fingerprintConfiguredMock.mockReturnValue(false);
  currentDatabaseTimeMock.mockResolvedValue(AS_OF);
  repeatableReadMock.mockImplementation(async (fn: (client: unknown) => Promise<unknown>) =>
    fn(FAKE_CLIENT),
  );
  dbQueryMock.mockResolvedValue([]);
  dbQueryOneMock.mockResolvedValue(null);
});

describe("subject resolution — the path id is the only subject selector", () => {
  it("rejects a non-UUID id with a 400 before any reader runs", async () => {
    await expect(resolveAgent360Subject("not-a-uuid")).rejects.toBeInstanceOf(Agent360QueryError);
    expect(findAgentMock).not.toHaveBeenCalled();
  });

  it("resolves the agent through the canonical repository with NO agency scope", async () => {
    const subject = await resolveAgent360Subject(AGENT_ID);
    expect(findAgentMock).toHaveBeenCalledWith(AGENT_ID, undefined);
    expect(subject).toMatchObject({
      id: AGENT_ID,
      display_code: "AG-0001",
      name: "Test Agent",
      email: "agent@example.com",
      agency_id: AGENCY_ID,
      agency_name: "Test Agency",
      agency_code: "AC-0001",
      approval_status: "approved",
      availability: "available",
    });
  });

  it("treats an unknown agent as 404", async () => {
    findAgentMock.mockResolvedValue(null);
    await expect(resolveAgent360Subject(AGENT_ID)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("treats a soft-deleted agent as 404", async () => {
    findAgentMock.mockResolvedValue({ ...AGENT_ROW, deleted_at: "2026-12-18T00:00:00.000Z" });
    await expect(resolveAgent360Subject(AGENT_ID)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("filter contract — canonical parsing and rejected caller scope", () => {
  it("rejects a caller-supplied agent_id instead of silently ignoring it", async () => {
    await expect(
      getAgent360(AGENT_ID, query(`agent_id=${OTHER_AGENT_ID}`)),
    ).rejects.toThrow(/agent_id is not accepted/);
    expect(listAdminLogsMock).not.toHaveBeenCalled();
  });

  it("rejects a caller-supplied agency_id", async () => {
    await expect(
      getAgent360(AGENT_ID, query(`agency_id=${AGENCY_ID}`)),
    ).rejects.toThrow(/agency_id is not accepted/);
    expect(listAdminLogsMock).not.toHaveBeenCalled();
  });

  it("rejects an unknown tab and lists the valid tabs", async () => {
    await expect(getAgent360(AGENT_ID, query("tab=bogus"))).rejects.toThrow(
      /Valid tabs: overview, calls, payments, access-logs, webhooks, compliance/,
    );
  });

  it("defaults a missing tab to overview", () => {
    const parsed = parseAgent360Query(query(""), AGENT_ID);
    expect(parsed.tab).toBe("overview");
    expect(parsed.page).toBe(1);
    expect(parsed.limit).toBe(25);
  });

  it("validates page, limit, IP, type and date through the canonical contracts", () => {
    expect(() => parseAgent360Query(query("tab=access-logs&page=0"), AGENT_ID)).toThrow(/page/);
    expect(() => parseAgent360Query(query("tab=access-logs&limit=201"), AGENT_ID)).toThrow(/limit/);
    expect(() => parseAgent360Query(query("tab=access-logs&ip=999.1.1.1"), AGENT_ID)).toThrow(/Invalid ip/);
    expect(() => parseAgent360Query(query("tab=webhooks&type=completed"), AGENT_ID)).toThrow(
      /ok, error, ignored, duplicate/,
    );
    expect(() => parseAgent360Query(query("tab=access-logs&type=nope"), AGENT_ID)).toThrow(
      /Invalid type/,
    );
    expect(() => parseAgent360Query(query("tab=calls&from=2026-12-20&to=2026-12-01"), AGENT_ID)).toThrow(
      /from must not be after to/,
    );
    expect(() => parseAgent360Query(query("tab=access-logs&from=not-a-date"), AGENT_ID)).toThrow();
    // Calls do not store an IP — the canonical E3 message is preserved.
    expect(() => parseAgent360Query(query("tab=calls&ip=203.0.113.10"), AGENT_ID)).toThrow(
      /calls do not store an IP address/,
    );
  });

  it("rejects the canonical finance mode and unknown parameters", () => {
    expect(() => parseAgent360Query(query("tab=payments&mode=all"), AGENT_ID)).toThrow(
      /mode is not supported/,
    );
    expect(() => parseAgent360Query(query("tab=calls&direction=in"), AGENT_ID)).toThrow(
      /Unknown query parameter "direction"/,
    );
    expect(() => parseAgent360Query(query("tab=overview&limitx=1"), AGENT_ID)).toThrow(
      /Unknown query parameter/,
    );
  });

  it("applies a date-only `to` as the full UTC day through the canonical parser", () => {
    const parsed = parseAgent360Query(query("tab=calls&from=2026-12-01&to=2026-12-18"), AGENT_ID);
    if (parsed.tab !== "calls") throw new Error("expected calls tab");
    expect(parsed.adminLogFilters.from).toBe("2026-12-01T00:00:00.000Z");
    expect(parsed.adminLogFilters.to).toBe("2026-12-18T23:59:59.999Z");
  });
});

describe("Calls, Access Logs and Webhooks delegate to the canonical readers with a fixed subject", () => {
  it("delegates Calls to listAdminLogs with the resolved agent and no agency scope", async () => {
    listAdminLogsMock.mockResolvedValue({
      rows: [
        {
          id: "call-1",
          display_code: "CL-0001",
          state: "ended",
          provider: "telnyx",
          campaign_name: "FE",
          publisher_name: "Pub",
          account_name: "Test Agency",
          connected_seconds: 40,
          buffer_crossed: true,
          disposition_outcome: "sold",
          annual_premium_cents: 50000,
          // Forbidden caller identifiers the canonical projection must drop.
          caller_number_encrypted: "enc:v1:secret",
          caller_number_hash: "hmac:v1:secret",
          caller_number_last4: "4242",
          from_hash: "unkeyed-sha256",
          to_number: "+15551234567",
          caller_state: "CA",
          routing_snapshot: { carrier: "x" },
          qualification_snapshot: { qualified: true },
        },
      ],
      pagination: { page: 2, limit: 25, total: 26, totalPages: 2 },
    });

    const result = await getAgent360(
      AGENT_ID,
      query("tab=calls&page=2&limit=25&type=ended"),
    );

    expect(listAdminLogsMock).toHaveBeenCalledTimes(1);
    expect(listAdminLogsMock.mock.calls[0][0]).toEqual({
      tab: "calls",
      page: 2,
      limit: 25,
      type: "ended",
      agent_id: AGENT_ID,
    });
    expect(listAdminLogsMock.mock.calls[0][0]).not.toHaveProperty("agency_id");
    if (result.tab !== "calls") throw new Error("expected calls response");
    expect(result.subject.id).toBe(AGENT_ID);
    expect(result.pagination).toEqual({ page: 2, limit: 25, total: 26, totalPages: 2 });
    const row = result.rows[0];
    for (const forbidden of [
      "caller_number_encrypted",
      "caller_number_hash",
      "caller_number_last4",
      "from_hash",
      "to_number",
      "caller_state",
      "routing_snapshot",
      "qualification_snapshot",
    ]) {
      expect(row).not.toHaveProperty(forbidden);
    }
    expect(JSON.stringify(result)).not.toContain("4242");
    expect(JSON.stringify(result)).not.toContain("15551234567");
    expect(row.annual_premium_cents).toBe(50000);
  });

  it("delegates Access Logs on the E3 access tab and projects only the visible fields", async () => {
    listAdminLogsMock.mockResolvedValue({
      rows: [
        {
          id: "access-1",
          created_at: "2026-12-18T10:00:00.000Z",
          event: "login_success",
          session_id: "session-1",
          method: "POST",
          path: "/api/auth",
          status: 200,
          duration_ms: 12,
          ip: null,
          ip_source: "x-forwarded-for",
          ip_trusted: false,
          user_agent: "UA",
          device_fingerprint: "fp-hmac",
          request_id: "req-1",
          // Not in the tab's visible projection.
          user_id: "user-1",
          membership_id: "membership-1",
          agency_id: AGENCY_ID,
          agent_id: AGENT_ID,
        },
      ],
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    });

    const result = await getAgent360(AGENT_ID, query("tab=access-logs&ip=203.0.113.10"));

    expect(listAdminLogsMock.mock.calls[0][0]).toEqual({
      tab: "access",
      page: 1,
      limit: 25,
      ip: "203.0.113.10",
      agent_id: AGENT_ID,
    });
    if (result.tab !== "access-logs") throw new Error("expected access-logs response");
    expect(result.tab).toBe("access-logs");
    const row = result.rows[0];
    expect(row).toMatchObject({
      id: "access-1",
      event: "login_success",
      session_id: "session-1",
      ip: "unknown",
      ip_trusted: false,
      device_fingerprint: "fp-hmac",
    });
    expect(row).not.toHaveProperty("user_id");
    expect(row).not.toHaveProperty("membership_id");
  });

  it("delegates Webhooks and labels the delivery IP (never a checkout IP), keeping duplicates", async () => {
    listAdminLogsMock.mockResolvedValue({
      rows: [
        {
          id: "wh-1",
          created_at: "2026-12-18T10:00:00.000Z",
          source: "stripe",
          event_type: "checkout.session.completed",
          provider_event_id: "evt_1",
          status: "ok",
          delivery_count: 2,
          request_ip: "198.51.100.20",
          ip_source: "x-forwarded-for",
          ip_trusted: true,
          response_code: 200,
          related_type: "payment",
          related_id: "cs_1",
          payload_hash: "hash-1",
          checkout_ip: "203.0.113.99",
          payload_redacted: { secret: "blob" },
        },
        {
          id: "wh-2",
          created_at: "2026-12-18T10:01:00.000Z",
          source: "stripe",
          event_type: "checkout.session.completed",
          provider_event_id: "evt_1",
          status: "duplicate",
          delivery_count: 2,
          request_ip: "198.51.100.20",
          ip_source: "x-forwarded-for",
          ip_trusted: true,
          response_code: 200,
          related_type: "payment",
          related_id: "cs_1",
          payload_hash: "hash-1",
        },
      ],
      pagination: { page: 1, limit: 25, total: 2, totalPages: 1 },
    });

    const result = await getAgent360(AGENT_ID, query("tab=webhooks&type=ok"));

    expect(listAdminLogsMock.mock.calls[0][0]).toEqual({
      tab: "webhooks",
      page: 1,
      limit: 25,
      type: "ok",
      agent_id: AGENT_ID,
    });
    if (result.tab !== "webhooks") throw new Error("expected webhooks response");
    expect(result.rows).toHaveLength(2);
    expect(result.rows.map((row) => row.status)).toEqual(["ok", "duplicate"]);
    expect(result.rows[0].delivery_ip).toBe("198.51.100.20");
    expect(result.rows[0]).not.toHaveProperty("checkout_ip");
    expect(result.rows[0]).not.toHaveProperty("payload_redacted");
    expect(result.rows[0]).not.toHaveProperty("request_ip");
  });

  it("exports Calls, Access Logs and Webhooks through the same canonical export with the subject forced", async () => {
    exportAdminLogsMock.mockResolvedValue({
      rows: [{ date: "2026-12-18T00:00:00.000Z" }],
      columns: [{ key: "date", label: "Date" }],
      truncated: true,
    });

    const calls = await exportAgent360(AGENT_ID, query("tab=calls&type=ended"));
    expect(exportAdminLogsMock.mock.calls[0][0]).toEqual({
      tab: "calls",
      page: 1,
      limit: 25,
      type: "ended",
      agent_id: AGENT_ID,
    });
    expect(calls).toEqual({
      tab: "calls",
      rows: [{ date: "2026-12-18T00:00:00.000Z" }],
      columns: [{ key: "date", label: "Date" }],
      truncated: true,
    });

    await exportAgent360(AGENT_ID, query("tab=access-logs&ip=203.0.113.10"));
    expect(exportAdminLogsMock.mock.calls[1][0]).toEqual({
      tab: "access",
      page: 1,
      limit: 25,
      ip: "203.0.113.10",
      agent_id: AGENT_ID,
    });
  });
});

describe("Payments — the canonical finance ledger with the subject forced", () => {
  it("delegates the Payments list to listFinance(view: ledger) and the canonical balance reader", async () => {
    listFinanceMock.mockResolvedValue({
      rows: [
        {
          id: "entry-1",
          created_at: "2026-12-18T10:00:00.000Z",
          type: "charge",
          amount_cents: -1600,
          currency: "usd",
          running_balance: 23400,
          call_id: "call-1",
          provider_reference: "ref-1",
          idempotency_key: "idem-1",
          agent_email: "hidden@example.com",
          agency_name: "Test Agency",
        },
      ],
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    });

    const result = await getAgent360(
      AGENT_ID,
      query("tab=payments&type=charge&direction=out"),
    );

    expect(listFinanceMock).toHaveBeenCalledTimes(1);
    const financeFilters = listFinanceMock.mock.calls[0][0];
    expect(financeFilters).toMatchObject({
      view: "ledger",
      agent_id: AGENT_ID,
      page: 1,
      limit: 25,
      type: "charge",
      direction: "out",
    });
    expect(financeFilters).not.toHaveProperty("agency_id");
    expect(sumEffectiveMock).toHaveBeenCalledWith(AGENT_ID);

    if (result.tab !== "payments") throw new Error("expected payments response");
    expect(result.balance_cents).toBe(25000);
    expect(result.rows[0]).toEqual({
      id: "entry-1",
      created_at: "2026-12-18T10:00:00.000Z",
      type: "charge",
      amount_cents: -1600,
      currency: "usd",
      running_balance: 23400,
      call_id: "call-1",
      provider_reference: "ref-1",
      idempotency_key: "idem-1",
    });
    expect(result.rows[0]).not.toHaveProperty("agent_email");
  });

  it("exports Payments through exportFinanceRows + buildFinanceExportRows(ledger)", async () => {
    exportFinanceRowsMock.mockResolvedValue({
      rows: [
        {
          id: "entry-1",
          created_at: "2026-12-18T10:00:00.000Z",
          type: "charge",
          amount_cents: -1600,
          currency: "usd",
          running_balance: 23400,
          call_id: "call-1",
          provider_reference: "ref-1",
          idempotency_key: "idem-1",
          agent_name: "Test Agent",
          agency_name: "Test Agency",
        },
      ],
      truncated: true,
    });

    const result = await exportAgent360(AGENT_ID, query("tab=payments&from=2026-12-01"));

    const financeFilters = exportFinanceRowsMock.mock.calls[0][0];
    expect(financeFilters).toMatchObject({ view: "ledger", agent_id: AGENT_ID });
    expect(financeFilters).not.toHaveProperty("agency_id");
    expect(financeFilters.from).toBeInstanceOf(Date);
    expect(result.tab).toBe("payments");
    expect(result.truncated).toBe(true);
    expect(result.columns).toBe(EXPORT_COLUMNS.ledger);
    expect(result.rows[0]).toMatchObject({
      type: "charge",
      amount_cents: -1600,
      balance_after_cents: 23400,
      entry_id: "entry-1",
    });
  });
});

describe("Overview — canonical reads, the G1 seam and the read-time risk strip", () => {
  it("uses the canonical balance, Calls count and access readers and calls the identity seam once", async () => {
    identityMock.mockResolvedValue({
      state: "approved",
      reason: "approved",
      decided_at: "2026-12-18T09:00:00.000Z",
    });
    listAdminLogsMock.mockResolvedValue({
      rows: [],
      pagination: { page: 1, limit: 1, total: 42, totalPages: 42 },
    });
    accessFindManyMock.mockResolvedValue({
      rows: [
        {
          id: "access-9",
          created_at: "2026-12-18T11:00:00.000Z",
          event: "request",
          method: "GET",
          path: "/dashboard",
          ip: "203.0.113.10",
          ip_trusted: true,
        },
      ],
      total: 1,
    });

    const result = await getAgent360(AGENT_ID, query("tab=overview"));

    expect(identityMock).toHaveBeenCalledTimes(1);
    expect(identityMock).toHaveBeenCalledWith(AGENT_ID);
    expect(sumEffectiveMock).toHaveBeenCalledWith(AGENT_ID);
    expect(listAdminLogsMock).toHaveBeenCalledWith({
      tab: "calls",
      page: 1,
      limit: 1,
      agent_id: AGENT_ID,
    });
    expect(accessFindManyMock).toHaveBeenCalledWith(
      { agent_id: AGENT_ID },
      { page: 1, limit: 1 },
    );
    if (result.tab !== "overview") throw new Error("expected overview response");
    expect(result.balance_cents).toBe(25000);
    expect(result.call_count).toBe(42);
    expect(result.last_access).toEqual({
      id: "access-9",
      created_at: "2026-12-18T11:00:00.000Z",
      event: "request",
      method: "GET",
      path: "/dashboard",
      ip: "203.0.113.10",
      ip_trusted: true,
    });
    expect(result.identity).toEqual({
      state: "approved",
      reason: "approved",
      decided_at: "2026-12-18T09:00:00.000Z",
    });
    expect(result.risk).toHaveLength(5);
  });

  it("derives the five signals from ONE repeatable-read snapshot and one database as_of", async () => {
    priorIpsMock.mockResolvedValue(["203.0.113.1"]);
    loginSuccessesMock.mockResolvedValue([
      { id: "login-1", created_at: "2026-12-18T10:00:00.000Z", ip: "203.0.113.2" },
    ]);
    loginFailuresMock.mockResolvedValue([
      { id: "fail-1", created_at: "2026-12-18T09:50:00.000Z", ip: "203.0.113.2" },
      { id: "fail-2", created_at: "2026-12-18T09:51:00.000Z", ip: "203.0.113.2" },
      { id: "fail-3", created_at: "2026-12-18T09:52:00.000Z", ip: "203.0.113.2" },
    ]);
    fingerprintGroupsMock.mockResolvedValue([
      {
        fingerprint: "fp-1",
        agent_ids: [AGENT_ID, OTHER_AGENT_ID, "00000000-0000-4000-8000-000000000010"],
        last_seen_at: "2026-12-18T11:00:00.000Z",
      },
    ]);
    webhookErrorGroupsMock.mockResolvedValue([
      {
        source: "stripe",
        error_count: 3,
        errors: [
          { id: "wh-1", occurred_at: "2026-12-19T11:00:00.000Z" },
          { id: "wh-2", occurred_at: "2026-12-19T10:00:00.000Z" },
          { id: "wh-3", occurred_at: "2026-12-19T09:00:00.000Z" },
        ],
      },
    ]);
    fingerprintConfiguredMock.mockReturnValue(true);

    const risk = await loadRiskSignals(AGENT_ID);
    const bySignal = Object.fromEntries(risk.map((entry) => [entry.signal, entry]));

    expect(repeatableReadMock).toHaveBeenCalledTimes(1);
    expect(currentDatabaseTimeMock).toHaveBeenCalledWith(FAKE_CLIENT);
    expect(priorIpsMock).toHaveBeenCalledWith(
      AGENT_ID,
      "2026-11-19T12:00:00.000Z",
      FAKE_CLIENT,
    );
    expect(loginSuccessesMock).toHaveBeenCalledWith(
      AGENT_ID,
      { from: "2026-11-19T12:00:00.000Z", to: "2026-12-19T12:00:00.000Z" },
      FAKE_CLIENT,
    );
    expect(loginFailuresMock).toHaveBeenCalledWith(
      ["203.0.113.2"],
      // The failure read starts one AUTH_BURST_WINDOW_MINUTES (15 min) before
      // the 30-day lookback, so a success at the very first instant still sees
      // the preceding 15 minutes of failures.
      { from: "2026-11-19T11:45:00.000Z", to: "2026-12-19T12:00:00.000Z" },
      FAKE_CLIENT,
    );
    expect(fingerprintGroupsMock).toHaveBeenCalledWith(
      AGENT_ID,
      { from: "2026-11-19T12:00:00.000Z", to: "2026-12-19T12:00:00.000Z" },
      FAKE_CLIENT,
    );
    expect(webhookErrorGroupsMock).toHaveBeenCalledWith(
      AGENT_ID,
      { from: "2026-12-18T12:00:00.000Z", to: "2026-12-19T12:00:00.000Z" },
      FAKE_CLIENT,
    );

    expect(bySignal.new_ip.state).toBe("triggered");
    expect(bySignal.new_ip.count).toBe(1);
    expect(bySignal.impossible_travel.state).toBe("unavailable");
    expect(bySignal.impossible_travel.reason).toBe("location_evidence_not_configured");
    expect(bySignal.impossible_travel.count).toBeNull();
    expect(bySignal.shared_device.state).toBe("triggered");
    expect(bySignal.shared_device.count).toBe(3);
    expect(bySignal.authentication_burst.state).toBe("triggered");
    expect(bySignal.authentication_burst.count).toBe(3);
    expect(bySignal.repeated_webhook_failure.state).toBe("triggered");
    expect(bySignal.repeated_webhook_failure.count).toBe(3);
    // Never a stored verdict: the result is plain typed data only.
    for (const entry of risk) {
      expect(Object.keys(entry).sort()).toEqual([
        "count",
        "evidence",
        "reason",
        "signal",
        "state",
        "thresholds",
      ]);
    }
  });

  it("keeps shared-device unavailable when the fingerprint secret is not configured", async () => {
    fingerprintGroupsMock.mockResolvedValue([
      {
        fingerprint: "fp-1",
        agent_ids: [AGENT_ID, OTHER_AGENT_ID, "00000000-0000-4000-8000-000000000010"],
        last_seen_at: "2026-12-18T11:00:00.000Z",
      },
    ]);
    fingerprintConfiguredMock.mockReturnValue(false);

    const risk = await loadRiskSignals(AGENT_ID);
    const shared = risk.find((entry) => entry.signal === "shared_device");
    expect(shared?.state).toBe("unavailable");
    expect(shared?.reason).toBe("device_fingerprint_not_configured");
    expect(shared?.count).toBeNull();
  });

  it("fails the risk group closed as unavailable when the risk read itself fails", async () => {
    priorIpsMock.mockRejectedValue(new Error("snapshot failed"));

    const risk = await loadRiskSignals(AGENT_ID);
    expect(risk).toHaveLength(5);
    for (const entry of risk) {
      expect(entry.state).toBe("unavailable");
      expect(entry.reason).toBe("risk_read_error");
      expect(entry.count).toBeNull();
    }

    // The rest of the Overview remains usable.
    identityMock.mockResolvedValue({
      state: "not_yet_verified",
      reason: "no_record",
      decided_at: null,
    });
    const overview = await getAgent360(AGENT_ID, query("tab=overview"));
    if (overview.tab !== "overview") throw new Error("expected overview");
    expect(overview.balance_cents).toBe(25000);
    expect(overview.identity.state).toBe("not_yet_verified");
    expect(overview.risk.every((entry) => entry.state === "unavailable")).toBe(true);
  });

  it("uses the same identity read for Overview and Compliance and strips extra fields", async () => {
    identityMock.mockResolvedValue({
      state: "approved",
      reason: "approved",
      decided_at: "2026-12-18T09:00:00.000Z",
      // A defensive extra that must never reach the response.
      decision: { document: "secret" },
      session_id: "didit-session-id",
    });

    const overview = await getAgent360(AGENT_ID, query("tab=overview"));
    expect(identityMock).toHaveBeenCalledTimes(1);

    const compliance = await getAgent360(AGENT_ID, query("tab=compliance"));
    expect(identityMock).toHaveBeenCalledTimes(2);

    if (overview.tab !== "overview" || compliance.tab !== "compliance") {
      throw new Error("expected overview + compliance");
    }
    expect(overview.identity).toEqual(compliance.identity);
    expect(Object.keys(overview.identity).sort()).toEqual(["decided_at", "reason", "state"]);
    expect(Object.keys(compliance.identity).sort()).toEqual(["decided_at", "reason", "state"]);
    const serialised = JSON.stringify({ overview, compliance });
    expect(serialised).not.toContain("didit-session-id");
    expect(serialised).not.toContain("secret");
  });

  it("projects an identity read through the three-field allowlist", () => {
    const projected = projectIdentityRead({
      state: "declined",
      reason: "declined",
      decided_at: null,
      document: "never" as unknown as string,
    } as never);
    expect(projected).toEqual({ state: "declined", reason: "declined", decided_at: null });
  });
});

describe("the service contains no direct evidence SQL and no direct G1 table read", () => {
  it("orchestrates canonical readers only", () => {
    const source = fs
      .readFileSync(path.resolve(process.cwd(), "src", "server", "services", "agent-360.ts"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");

    expect(source).not.toMatch(/\bFROM\s+app\./i);
    expect(source).not.toMatch(/\bJOIN\s+app\./i);
    expect(source).not.toMatch(/\bINSERT\s+INTO\b/i);
    expect(source).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(source).not.toMatch(/\bSELECT\s+/);
    expect(source).not.toContain("identity_verifications");
    expect(source).not.toContain("@/server/repositories/identity-verifications");
    expect(source).not.toMatch(/\bqueryOne\s*\(/);
    expect(source).not.toMatch(/\bquery\s*\(/);
    expect(source).not.toMatch(/risk_score|risk_flags|reviewed_flag|risk_snapshots/);
  });
});

describe("Overview and Compliance exports", () => {
  it("exports a one-row Overview containing the summary, identity state and all five signals", async () => {
    identityMock.mockResolvedValue({
      state: "not_configured",
      reason: "verification_disabled",
      decided_at: null,
    });
    listAdminLogsMock.mockResolvedValue({
      rows: [],
      pagination: { page: 1, limit: 1, total: 7, totalPages: 7 },
    });

    const result = await exportAgent360(AGENT_ID, query("tab=overview"));

    expect(result.tab).toBe("overview");
    expect(result.truncated).toBe(false);
    expect(result.rows).toHaveLength(1);
    const row = result.rows[0];
    expect(row.agent_code).toBe("AG-0001");
    expect(row.agency).toBe("Test Agency");
    expect(row.balance_cents).toBe(25000);
    expect(row.call_count).toBe(7);
    expect(row.identity_state).toBe("not_configured");
    expect(row.identity_reason).toBe("verification_disabled");
    expect(row.new_ip_state).toBe("unavailable");
    expect(row.new_ip_reason).toBe("no_trusted_ip");
    expect(row.impossible_travel_state).toBe("unavailable");
    expect(row.impossible_travel_reason).toBe("location_evidence_not_configured");
    expect(row.shared_device_state).toBe("unavailable");
    expect(row.shared_device_reason).toBe("device_fingerprint_not_configured");
    expect(row.authentication_burst_state).toBe("unavailable");
    expect(row.authentication_burst_reason).toBe("no_trusted_ip");
    expect(row.repeated_webhook_failure_state).toBe("not_triggered");
    expect(result.columns.some((column) => column.key === "identity_state")).toBe(true);
  });

  it("caps a large Compliance export at 5,000 total rows and signals truncation", async () => {
    feeHistoryMock.mockResolvedValue(
      Array.from({ length: 5001 }, (_, index) => ({
        id: `consent-${index}`,
        sequence: String(5001 - index),
        agency_id: AGENCY_ID,
        agent_id: AGENT_ID,
        user_id: "user-1",
        consented: index % 2 === 0,
        policy_version: "2026-12-01",
        consent_text: "secret consent text",
        policy_url: "https://example.test/privacy",
        ip_address: "203.0.113.10",
        ip_source: "x-forwarded-for",
        ip_trusted: true,
        user_agent: "UA",
        device_fingerprint: "fp",
        created_at: "2026-12-18T10:00:00.000Z",
      })),
    );

    const result = await exportAgent360(AGENT_ID, query("tab=compliance"));

    expect(result.tab).toBe("compliance");
    expect(result.truncated).toBe(true);
    expect(result.rows).toHaveLength(5000);
    expect(result.rows[0].evidence_type).toBe("identity_verification");
    expect(result.rows[1].evidence_type).toBe("fee_consent_current");
    expect(result.rows[1].may_charge).toBe("false");
    expect(result.rows[1].policy_active).toBe("false");
    expect(result.rows[1].consent_reason).toBe("policy_not_active");
    expect(result.rows[2].evidence_type).toBe("fee_consent");
    expect(result.rows[2].consent).toBe("grant");
    expect(JSON.stringify(result.rows)).not.toContain("secret consent text");
    expect(result.columns.some((column) => column.key === "evidence_type")).toBe(true);
  });

  it("exports the current-consent legal-state summary alongside the evidence rows", async () => {
    consentMock.mockResolvedValue({
      event: {
        id: "consent-current",
        sequence: "9",
        agency_id: AGENCY_ID,
        agent_id: AGENT_ID,
        user_id: "user-1",
        consented: true,
        policy_version: "2026-12-01",
        consent_text: "legal text",
        policy_url: "https://example.test/privacy",
        ip_address: "203.0.113.10",
        ip_source: "x-forwarded-for",
        ip_trusted: true,
        user_agent: "UA",
        device_fingerprint: "fp",
        created_at: "2026-12-18T10:00:00.000Z",
      },
      mayCharge: true,
      consented: true,
      policyVersion: "2026-12-01",
      policy: {
        active: true,
        version: "2026-12-01",
        text: "consent text",
        url: "https://example.test/privacy",
        published_version: "2026-12-01",
        reason: null,
      },
      reason: "granted",
    });

    const result = await exportAgent360(AGENT_ID, query("tab=compliance"));

    const summary = result.rows.find((row) => row.evidence_type === "fee_consent_current");
    expect(summary).toMatchObject({
      may_charge: "true",
      policy_active: "true",
      consent_reason: "granted",
      policy_version: "2026-12-01",
      consent: "may_charge",
      occurred_at: "2026-12-18T10:00:00.000Z",
    });
    expect(summary?.detail).toContain("granted");
    for (const key of ["may_charge", "policy_active", "consent_reason"]) {
      expect(result.columns.some((column) => column.key === key)).toBe(true);
    }
  });

  it("exports Compliance evidence with the discriminator and no caller-number fields", async () => {
    identityMock.mockResolvedValue({
      state: "approved",
      reason: "approved",
      decided_at: "2026-12-18T09:00:00.000Z",
    });
    feeHistoryMock.mockResolvedValue([
      {
        id: "consent-1",
        sequence: "1",
        agency_id: AGENCY_ID,
        agent_id: AGENT_ID,
        user_id: "user-1",
        consented: false,
        policy_version: "2026-12-01",
        consent_text: "secret consent text",
        policy_url: "https://example.test/privacy",
        ip_address: "203.0.113.10",
        ip_source: "x-forwarded-for",
        ip_trusted: true,
        user_agent: "UA",
        device_fingerprint: "fp",
        created_at: "2026-12-18T10:00:00.000Z",
      },
    ]);
    callerRevealsMock.mockResolvedValue([
      {
        id: "reveal-1",
        created_at: "2026-12-18T11:00:00.000Z",
        call_id: "call-1",
        call_code: "CL-0001",
        campaign_id: "campaign-1",
        campaign_name: "FE",
        viewer_role: "admin",
        viewer_identity: "Admin",
        ip_address: "203.0.113.11",
      },
    ]);

    const result = await exportAgent360(AGENT_ID, query("tab=compliance"));

    expect(result.truncated).toBe(false);
    expect(result.rows.map((row) => row.evidence_type)).toEqual([
      "identity_verification",
      "fee_consent_current",
      "fee_consent",
      "caller_reveal",
    ]);
    expect(result.rows[2].consent).toBe("revoke");
    expect(result.rows[3].call_id).toBe("call-1");
    expect(result.rows[3].viewer_role).toBe("admin");
    const serialised = JSON.stringify(result.rows);
    expect(serialised).not.toContain("secret consent text");
    for (const forbidden of [
      "caller_number",
      "caller_number_encrypted",
      "caller_number_hash",
      "caller_number_last4",
      "from_hash",
      "to_number",
      "routing_snapshot",
      "qualification_snapshot",
    ]) {
      expect(serialised).not.toContain(forbidden);
    }
  });
});

describe("Compliance pagination — both streams page with E3-compatible totals", () => {
  it("applies the page offset to both readers and returns totals/totalPages", async () => {
    feeHistoryMock.mockResolvedValue([
      {
        id: "consent-1",
        sequence: "11",
        agency_id: AGENCY_ID,
        agent_id: AGENT_ID,
        user_id: "user-1",
        consented: true,
        policy_version: "2026-12-01",
        consent_text: "legal text",
        policy_url: "https://example.test/privacy",
        ip_address: "203.0.113.10",
        ip_source: "x-forwarded-for",
        ip_trusted: true,
        user_agent: "UA",
        device_fingerprint: "fp",
        created_at: "2026-12-18T10:00:00.000Z",
      },
    ]);
    feeHistoryCountMock.mockResolvedValue(31);
    callerRevealsMock.mockResolvedValue([]);
    callerRevealsCountMock.mockResolvedValue(42);

    const result = await getAgent360(AGENT_ID, query("tab=compliance&page=2&limit=10"));

    expect(feeHistoryMock).toHaveBeenCalledWith(AGENT_ID, 10, undefined, 10);
    expect(callerRevealsMock).toHaveBeenCalledWith(AGENT_ID, 10, undefined, 10);
    expect(feeHistoryCountMock).toHaveBeenCalledWith(AGENT_ID);
    expect(callerRevealsCountMock).toHaveBeenCalledWith(AGENT_ID);
    if (result.tab !== "compliance") throw new Error("expected compliance response");
    expect(result.fee_consent.pagination).toEqual({ page: 2, limit: 10, total: 31, totalPages: 4 });
    expect(result.caller_reveals_pagination).toEqual({ page: 2, limit: 10, total: 42, totalPages: 5 });
    expect(result.fee_consent.history).toHaveLength(1);
    expect(result.caller_reveals).toEqual([]);
  });

  it("returns one page (not zero) when both evidence streams are empty", async () => {
    const result = await getAgent360(AGENT_ID, query("tab=compliance"));
    if (result.tab !== "compliance") throw new Error("expected compliance response");
    expect(result.fee_consent.pagination).toEqual({ page: 1, limit: 25, total: 0, totalPages: 1 });
    expect(result.caller_reveals_pagination).toEqual({ page: 1, limit: 25, total: 0, totalPages: 1 });
  });
});

describe("Calls export parity (§6.2) — safe fields only", () => {
  it("carries every §6.2 visible field in the shared CALL_EXPORT_COLUMNS and row builder", async () => {
    const {
      ADMIN_LOG_EXPORT_COLUMNS,
      buildCallLogExportRows,
      projectCallLogRow,
    } = await import("@/server/services/admin-logs");
    const keys = ADMIN_LOG_EXPORT_COLUMNS.calls.map((column) => column.key);
    for (const key of [
      "date",
      "account",
      "agent",
      "campaign",
      "state",
      "duration_seconds",
      "connected_at",
      "ended_at",
      "call_id",
      "display_code",
      "provider",
      "publisher",
      "buffer_crossed",
      "buffer_seconds",
      "disposition_outcome",
      "annual_premium_cents",
    ]) {
      expect(keys).toContain(key);
    }

    const projected = projectCallLogRow({
      id: "call-1",
      display_code: "CL-0001",
      state: "ended",
      provider: "telnyx",
      campaign_name: "FE",
      publisher_name: "Pub",
      account_name: "Agency",
      agent_name: "Agent",
      started_at: "2026-12-18T00:00:00.000Z",
      connected_at: "2026-12-18T00:00:10.000Z",
      ended_at: "2026-12-18T00:01:00.000Z",
      connected_seconds: 50,
      buffer_crossed: true,
      buffer_seconds: 30,
      disposition_outcome: "sold",
      annual_premium_cents: 50000,
      caller_number_encrypted: "enc:v1:secret",
      caller_number_hash: "hmac:v1:secret",
      caller_number_last4: "4242",
      from_hash: "unkeyed-sha256",
      to_number: "+15551234567",
      caller_state: "CA",
      routing_snapshot: { carrier: "carrier-x" },
      qualification_snapshot: { qualified: true },
    });
    const [row] = buildCallLogExportRows([projected]);
    expect(row).toMatchObject({
      call_id: "call-1",
      display_code: "CL-0001",
      provider: "telnyx",
      publisher: "Pub",
      buffer_crossed: "true",
      buffer_seconds: 30,
      disposition_outcome: "sold",
      annual_premium_cents: 50000,
    });
    // Every column has a cell and every cell has a column.
    expect(Object.keys(row).sort()).toEqual([...keys].sort());
    const serialised = JSON.stringify(row);
    for (const forbidden of [
      "caller_number",
      "4242",
      "15551234567",
      "from_hash",
      "to_number",
      "caller_state",
      "routing_snapshot",
      "qualification_snapshot",
    ]) {
      expect(serialised).not.toContain(forbidden);
    }
  });
});
