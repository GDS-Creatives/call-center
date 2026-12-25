import { beforeEach, describe, expect, it, vi } from "vitest";

const AGENT_ID = "00000000-0000-4000-8000-000000000001";
const AGENCY_ID = "00000000-0000-4000-8000-000000000002";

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
const currentDatabaseTimeMock = vi.hoisted(() => vi.fn());
const repeatableReadMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/db", () => ({
  query: vi.fn(),
  queryOne: vi.fn(),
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

const { getAgent360 } = await import("./agent-360");
const { AGENT_360_EMPTY_STATES, feeConsentReasonCopy, identityCopyFor } = await import(
  "@/domain/agent-360"
);

const AGENT_ROW = {
  id: AGENT_ID,
  agency_id: AGENCY_ID,
  membership_id: "membership-1",
  user_id: null,
  approval_status: "approved",
  availability: "available",
  priority: 3,
  states: [],
  zip_prefixes: [],
  licenses: [],
  skills: [],
  endpoint_types: ["webrtc"],
  last_assigned_at: null,
  forwarding_number: null,
  npn: null,
  display_code: "AG-0001",
  presence_seen_at: null,
  user_name: "Test Agent",
  user_email: "agent@example.com",
  effective_user_id: "user-1",
  deleted_at: null,
};

function consentResolution(overrides: Record<string, unknown> = {}) {
  return {
    event: null,
    mayCharge: false,
    consented: false,
    policyVersion: "2026-12-01",
    policy: {
      active: true,
      version: "2026-12-01",
      text: "consent text",
      url: "https://example.test/privacy",
      published_version: "2026-12-01",
      reason: null,
    },
    reason: "no_event",
    ...overrides,
  };
}

function consentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "consent-1",
    sequence: "1",
    agency_id: AGENCY_ID,
    agent_id: AGENT_ID,
    user_id: "user-1",
    consented: true,
    policy_version: "2026-12-01",
    consent_text: "I agree to the exact legal sentence.",
    policy_url: "https://example.test/privacy",
    ip_address: "203.0.113.10",
    ip_source: "x-forwarded-for",
    ip_trusted: true,
    user_agent: "UA/1.0",
    device_fingerprint: "fp-hmac",
    created_at: "2026-12-18T10:00:00.000Z",
    ...overrides,
  };
}

function revealRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "reveal-1",
    created_at: "2026-12-18T11:00:00.000Z",
    call_id: "call-1",
    call_code: "CL-0001",
    campaign_id: "campaign-1",
    campaign_name: "FE",
    viewer_role: "admin",
    viewer_identity: "Admin User",
    ip_address: "203.0.113.11",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  findAgentMock.mockResolvedValue(AGENT_ROW);
  findAgencyMock.mockResolvedValue({ id: AGENCY_ID, name: "Test Agency", display_code: "AC-0001" });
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
  sumEffectiveMock.mockResolvedValue(0);
  listAdminLogsMock.mockResolvedValue({
    rows: [],
    pagination: { page: 1, limit: 25, total: 0, totalPages: 1 },
  });
  listFinanceMock.mockResolvedValue({
    rows: [],
    pagination: { page: 1, limit: 25, total: 0, totalPages: 1 },
  });
  identityMock.mockResolvedValue({
    state: "not_configured",
    reason: "verification_disabled",
    decided_at: null,
  });
  consentMock.mockResolvedValue(consentResolution());
  fingerprintConfiguredMock.mockReturnValue(false);
  currentDatabaseTimeMock.mockResolvedValue(new Date("2026-12-19T12:00:00.000Z"));
  repeatableReadMock.mockImplementation(async (fn: (client: unknown) => Promise<unknown>) =>
    fn({}),
  );
});

describe("Compliance — the G1 identity verdict is consumed, never recomputed", () => {
  it("maps every G1 state one-for-one with its reason and decided_at", async () => {
    const states: Array<[string, string, string | null]> = [
      ["not_configured", "verification_disabled", null],
      ["not_configured", "schema_missing", null],
      ["not_yet_verified", "no_record", null],
      ["pending", "provider_pending", null],
      ["review", "manual_review", null],
      ["approved", "approved", "2026-12-18T09:00:00.000Z"],
      ["declined", "declined", "2026-12-18T09:00:00.000Z"],
      ["expired", "expired", "2026-12-18T09:00:00.000Z"],
      ["unavailable", "read_error", null],
      ["unavailable", "unknown_status", null],
    ];

    for (const [state, reason, decidedAt] of states) {
      identityMock.mockResolvedValueOnce({ state, reason, decided_at: decidedAt });
      const result = await getAgent360(AGENT_ID, new URLSearchParams("tab=compliance"));
      if (result.tab !== "compliance") throw new Error("expected compliance");
      expect(result.identity).toEqual({ state, reason, decided_at: decidedAt });
      expect(Object.keys(result.identity).sort()).toEqual(["decided_at", "reason", "state"]);
    }
    expect(identityMock).toHaveBeenCalledTimes(states.length);
  });

  it("presents flag-off as not configured even though the seam would preserve nothing as a verdict", async () => {
    identityMock.mockResolvedValue({
      state: "not_configured",
      reason: "verification_disabled",
      decided_at: null,
    });
    const result = await getAgent360(AGENT_ID, new URLSearchParams("tab=compliance"));
    if (result.tab !== "compliance") throw new Error("expected compliance");
    expect(result.identity.state).toBe("not_configured");
    const copy = identityCopyFor(result.identity);
    expect(copy.title).toBe("Identity verification is not configured");
    expect(copy.detail).toBe("No identity check is active.");
  });

  it("presents a missing row as not yet verified — never declined", async () => {
    identityMock.mockResolvedValue({
      state: "not_yet_verified",
      reason: "no_record",
      decided_at: null,
    });
    const result = await getAgent360(AGENT_ID, new URLSearchParams("tab=compliance"));
    if (result.tab !== "compliance") throw new Error("expected compliance");
    expect(identityCopyFor(result.identity).title).toBe("Not yet verified");
    expect(identityCopyFor(result.identity).title).not.toContain("declined");
  });

  it("presents a read error or unknown status as temporarily unavailable — never 'not configured'", async () => {
    for (const reason of ["read_error", "unknown_status"]) {
      identityMock.mockResolvedValueOnce({
        state: "unavailable",
        reason,
        decided_at: null,
      });
      const result = await getAgent360(AGENT_ID, new URLSearchParams("tab=compliance"));
      if (result.tab !== "compliance") throw new Error("expected compliance");
      expect(identityCopyFor(result.identity).title).toBe(
        "Identity verification status is temporarily unavailable",
      );
      expect(result.identity.state).not.toBe("not_configured");
    }
  });

  it("exposes no identity artifact or PII fields and calls the seam exactly once", async () => {
    identityMock.mockResolvedValue({
      state: "approved",
      reason: "approved",
      decided_at: "2026-12-18T09:00:00.000Z",
      decision: { document: "passport-scan", face: "image" },
      session_id: "didit-session",
      workflow_id: "didit-workflow",
      ip: "198.51.100.1",
    });

    const result = await getAgent360(AGENT_ID, new URLSearchParams("tab=compliance"));
    expect(identityMock).toHaveBeenCalledTimes(1);
    expect(identityMock).toHaveBeenCalledWith(AGENT_ID);
    if (result.tab !== "compliance") throw new Error("expected compliance");
    expect(Object.keys(result.identity).sort()).toEqual(["decided_at", "reason", "state"]);
    const serialised = JSON.stringify(result.identity);
    for (const forbidden of [
      "decision",
      "document",
      "passport-scan",
      "session_id",
      "didit-session",
      "workflow_id",
      "didit-workflow",
      "198.51.100.1",
    ]) {
      expect(serialised).not.toContain(forbidden);
    }
  });
});

describe("Compliance — fee-consent evidence", () => {
  it("uses the canonical current-consent resolver and never recomputes current consent", async () => {
    consentMock.mockResolvedValue(
      consentResolution({
        event: consentRow({ id: "consent-current", consented: true, policy_version: "2026-12-01" }),
        mayCharge: true,
        consented: true,
        reason: "granted",
      }),
    );
    feeHistoryMock.mockResolvedValue([
      consentRow({ id: "consent-2", sequence: "2", consented: true, policy_version: "2026-12-01" }),
      consentRow({ id: "consent-1", sequence: "1", consented: false, policy_version: "2026-01-01" }),
    ]);

    const result = await getAgent360(AGENT_ID, new URLSearchParams("tab=compliance"));

    expect(consentMock).toHaveBeenCalledTimes(1);
    expect(consentMock).toHaveBeenCalledWith(AGENT_ID);
    if (result.tab !== "compliance") throw new Error("expected compliance");
    expect(result.fee_consent.current).toMatchObject({
      mayCharge: true,
      consented: true,
      reason: "granted",
      policy_version: "2026-12-01",
    });
    expect(result.fee_consent.current.policy).toMatchObject({
      active: true,
      version: "2026-12-01",
      url: "https://example.test/privacy",
    });
    // The older-policy event stays in history and never becomes current consent.
    expect(result.fee_consent.history.map((row) => row.id)).toEqual(["consent-2", "consent-1"]);
    expect(result.fee_consent.history[1].policy_version).toBe("2026-01-01");
    expect(result.fee_consent.current.event?.id).toBe("consent-current");
  });

  it("keeps the visible history fields and omits the legal consent text", async () => {
    feeHistoryMock.mockResolvedValue([consentRow()]);
    const result = await getAgent360(AGENT_ID, new URLSearchParams("tab=compliance"));
    if (result.tab !== "compliance") throw new Error("expected compliance");
    const row = result.fee_consent.history[0];
    expect(row).toEqual({
      id: "consent-1",
      created_at: "2026-12-18T10:00:00.000Z",
      consented: true,
      policy_version: "2026-12-01",
      policy_url: "https://example.test/privacy",
      ip: "203.0.113.10",
      ip_source: "x-forwarded-for",
      ip_trusted: true,
      user_agent: "UA/1.0",
      device_fingerprint: "fp-hmac",
    });
    expect(row).not.toHaveProperty("consent_text");
    expect(JSON.stringify(result.fee_consent)).not.toContain(
      "I agree to the exact legal sentence.",
    );
  });

  it("treats no consent event as empty evidence, never as a decline", async () => {
    consentMock.mockResolvedValue(consentResolution({ reason: "no_event", event: null }));
    const result = await getAgent360(AGENT_ID, new URLSearchParams("tab=compliance"));
    if (result.tab !== "compliance") throw new Error("expected compliance");
    expect(result.fee_consent.current.event).toBeNull();
    expect(result.fee_consent.current.reason).toBe("no_event");
    expect(feeConsentReasonCopy("no_event")).toContain("No fee-consent evidence recorded");
    expect(AGENT_360_EMPTY_STATES.feeConsent).toBe("No fee-consent evidence recorded");
    expect(feeConsentReasonCopy("no_event").toLowerCase()).not.toContain("declined");
  });

  it("reports an inactive policy honestly", async () => {
    const base = consentResolution();
    consentMock.mockResolvedValue({
      ...base,
      reason: "policy_not_active",
      mayCharge: false,
      policy: { ...base.policy, active: false, reason: "not approved" },
    });
    const result = await getAgent360(AGENT_ID, new URLSearchParams("tab=compliance"));
    if (result.tab !== "compliance") throw new Error("expected compliance");
    expect(result.fee_consent.current.mayCharge).toBe(false);
    expect(result.fee_consent.current.reason).toBe("policy_not_active");
    expect(result.fee_consent.current.policy.active).toBe(false);
    expect(result.fee_consent.current.policy.reason).toBe("not approved");
  });
});

describe("Compliance — caller-reveal evidence", () => {
  it("projects only the visible reveal fields and never a caller identifier", async () => {
    callerRevealsMock.mockResolvedValue([revealRow()]);

    const result = await getAgent360(AGENT_ID, new URLSearchParams("tab=compliance"));
    if (result.tab !== "compliance") throw new Error("expected compliance");
    expect(result.caller_reveals).toEqual([
      {
        id: "reveal-1",
        created_at: "2026-12-18T11:00:00.000Z",
        call_id: "call-1",
        call_code: "CL-0001",
        campaign_id: "campaign-1",
        campaign_name: "FE",
        viewer_role: "admin",
        viewer_identity: "Admin User",
        ip_address: "203.0.113.11",
      },
    ]);
    const serialised = JSON.stringify(result.caller_reveals);
    for (const forbidden of [
      "caller_number",
      "caller_number_encrypted",
      "caller_number_hash",
      "caller_number_last4",
      "from_hash",
      "to_number",
      "caller_state",
      "routing_snapshot",
      "qualification_snapshot",
    ]) {
      expect(serialised).not.toContain(forbidden);
    }
  });

  it("bounds both evidence readers by the validated limit and scopes them to the subject", async () => {
    await getAgent360(AGENT_ID, new URLSearchParams("tab=compliance&limit=200"));
    expect(feeHistoryMock).toHaveBeenCalledWith(AGENT_ID, 200, undefined, 0);
    expect(callerRevealsMock).toHaveBeenCalledWith(AGENT_ID, 200, undefined, 0);
    expect(feeHistoryCountMock).toHaveBeenCalledWith(AGENT_ID);
    expect(callerRevealsCountMock).toHaveBeenCalledWith(AGENT_ID);
  });

  it("pages both streams by the validated page and returns honest totals", async () => {
    feeHistoryMock.mockResolvedValue([consentRow({ id: "consent-page-2", sequence: "6" })]);
    feeHistoryCountMock.mockResolvedValue(45);
    callerRevealsMock.mockResolvedValue([revealRow({ id: "reveal-page-2" })]);
    callerRevealsCountMock.mockResolvedValue(120);

    const result = await getAgent360(
      AGENT_ID,
      new URLSearchParams("tab=compliance&page=3&limit=20"),
    );

    expect(feeHistoryMock).toHaveBeenCalledWith(AGENT_ID, 20, undefined, 40);
    expect(callerRevealsMock).toHaveBeenCalledWith(AGENT_ID, 20, undefined, 40);
    if (result.tab !== "compliance") throw new Error("expected compliance");
    expect(result.fee_consent.pagination).toEqual({ page: 3, limit: 20, total: 45, totalPages: 3 });
    expect(result.caller_reveals_pagination).toEqual({ page: 3, limit: 20, total: 120, totalPages: 6 });
    expect(result.fee_consent.history.map((row) => row.id)).toEqual(["consent-page-2"]);
    expect(result.caller_reveals.map((row) => row.id)).toEqual(["reveal-page-2"]);
  });
});
