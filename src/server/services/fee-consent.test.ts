import { describe, it, expect, vi, beforeEach } from "vitest";

const appendConsentEventMock = vi.hoisted(() =>
  vi.fn(async (input: Record<string, unknown>) => ({
    id: "event-1",
    sequence: "1",
    agency_id: input.agencyId ?? null,
    agent_id: input.agentId,
    user_id: input.userId ?? null,
    consented: input.consented,
    policy_version: input.policyVersion,
    consent_text: input.consentText,
    policy_url: input.policyUrl,
    ip_address: input.ipAddress ?? null,
    ip_source: input.ipSource ?? null,
    ip_trusted: input.ipTrusted,
    user_agent: input.userAgent ?? null,
    device_fingerprint: input.deviceFingerprint ?? null,
    created_at: "2026-12-15T10:00:00.000Z",
  })),
);

const findCurrentConsentMock = vi.hoisted(() =>
  vi.fn(async (_agentId: string, _policyVersion: string) => null as unknown),
);

// The CMS privacy section: `content` is free-form jsonb, so the mock is
// typed loosely — a fixture may publish a body without a version, and the
// section may not exist at all.
const findCmsSectionMock = vi.hoisted(() =>
  vi.fn(async (_slug: string): Promise<Record<string, unknown> | null> => ({
    id: "cms-1",
    slug: "privacy",
    title: "Privacy Policy",
    content: { body: "We do not sell your data.", policy_version: "2026-12-15" },
    active: true,
    updated_by: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  })),
);

vi.mock("@/server/repositories/fee-consents", () => ({
  appendConsentEvent: appendConsentEventMock,
  findCurrentConsent: findCurrentConsentMock,
}));

vi.mock("@/server/repositories/cms-sections", () => ({
  cmsSections: { findBySlug: findCmsSectionMock },
}));

// The client has NOT approved the revised policy yet (ask B1), so the real
// constants fail closed. The tests approve it explicitly to exercise the
// machinery on both sides of the gate.
vi.mock("@/domain/fee-consent", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/domain/fee-consent")>();
  return {
    ...actual,
    FEE_CONSENT_POLICY_APPROVED: true,
    FEE_CONSENT_POLICY_VERSION: "2026-12-15",
    FEE_CONSENT_TEXT:
      "I agree that Coverage Calls may automatically charge my subscription and other fees when they become due. I have read and agree to the Privacy Policy (version 2026-12-15).",
  };
});

const {
  deviceFingerprint,
  evaluateFeeConsentPolicy,
  FeeConsentUnavailableError,
  feeConsentPolicyState,
  recordFeeConsent,
  resolveCurrentFeeConsent,
} = await import("./fee-consent");

const evidence = {
  ip: "203.0.113.9",
  ipSource: "x-forwarded-for" as const,
  ipTrusted: true,
  userAgent: "Mozilla/5.0 (vitest)",
  deviceFingerprint: "fingerprint-1234",
};

beforeEach(() => {
  vi.clearAllMocks();
  appendConsentEventMock.mockImplementation(async (input: Record<string, unknown>) => ({
    id: "event-1",
    sequence: "1",
    agency_id: input.agencyId ?? null,
    agent_id: input.agentId,
    user_id: input.userId ?? null,
    consented: input.consented,
    policy_version: input.policyVersion,
    consent_text: input.consentText,
    policy_url: input.policyUrl,
    ip_address: input.ipAddress ?? null,
    ip_source: input.ipSource ?? null,
    ip_trusted: input.ipTrusted,
    user_agent: input.userAgent ?? null,
    device_fingerprint: input.deviceFingerprint ?? null,
    created_at: "2026-12-15T10:00:00.000Z",
  }));
  findCurrentConsentMock.mockResolvedValue(null);
  findCmsSectionMock.mockResolvedValue({
    id: "cms-1",
    slug: "privacy",
    title: "Privacy Policy",
    content: { body: "We do not sell your data.", policy_version: "2026-12-15" },
    active: true,
    updated_by: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  });
});

describe("recordFeeConsent", () => {
  it("records the captured IP, source, trust, user agent, fingerprint, version and text", async () => {
    await recordFeeConsent({
      agentId: "agent-1",
      agencyId: "agency-1",
      userId: "user-1",
      consented: true,
      evidence,
    });

    expect(appendConsentEventMock).toHaveBeenCalledTimes(1);
    expect(appendConsentEventMock).toHaveBeenCalledWith({
      agencyId: "agency-1",
      agentId: "agent-1",
      userId: "user-1",
      consented: true,
      policyVersion: "2026-12-15",
      consentText:
        "I agree that Coverage Calls may automatically charge my subscription and other fees when they become due. I have read and agree to the Privacy Policy (version 2026-12-15).",
      policyUrl: "/privacy",
      ipAddress: "203.0.113.9",
      ipSource: "x-forwarded-for",
      ipTrusted: true,
      userAgent: "Mozilla/5.0 (vitest)",
      deviceFingerprint: "fingerprint-1234",
    });
  });

  it("appends a revocation instead of editing the earlier grant", async () => {
    await recordFeeConsent({
      agentId: "agent-1",
      agencyId: "agency-1",
      userId: "user-1",
      consented: true,
      evidence,
    });
    await recordFeeConsent({
      agentId: "agent-1",
      agencyId: "agency-1",
      userId: "user-1",
      consented: false,
      evidence,
    });

    expect(appendConsentEventMock).toHaveBeenCalledTimes(2);
    expect(appendConsentEventMock.mock.calls[0][0]).toMatchObject({ consented: true });
    expect(appendConsentEventMock.mock.calls[1][0]).toMatchObject({ consented: false });
    // The repository exposes no update and no delete: a revocation is an
    // append, never a mutation of the grant.
    expect(findCurrentConsentMock).not.toHaveBeenCalled();
  });

  it("refuses to record consent while the policy is not published", async () => {
    findCmsSectionMock.mockResolvedValue({
      id: "cms-1",
      slug: "privacy",
      title: "Privacy Policy",
      content: { body: "" },
      active: false,
      updated_by: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    });

    await expect(
      recordFeeConsent({
        agentId: "agent-1",
        agencyId: "agency-1",
        userId: "user-1",
        consented: true,
        evidence,
      }),
    ).rejects.toBeInstanceOf(FeeConsentUnavailableError);
    expect(appendConsentEventMock).not.toHaveBeenCalled();
  });

  it("refuses to record consent when the published version does not match", async () => {
    findCmsSectionMock.mockResolvedValue({
      id: "cms-1",
      slug: "privacy",
      title: "Privacy Policy",
      content: { body: "We do not sell your data.", policy_version: "2026-01-01" },
      active: true,
      updated_by: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    });

    const state = await feeConsentPolicyState();
    expect(state.active).toBe(false);
    expect(state.reason).toMatch(/does not match/i);

    await expect(
      recordFeeConsent({
        agentId: "agent-1",
        agencyId: "agency-1",
        userId: "user-1",
        consented: true,
        evidence,
      }),
    ).rejects.toBeInstanceOf(FeeConsentUnavailableError);
    expect(appendConsentEventMock).not.toHaveBeenCalled();
  });
});

describe("transaction-client-aware policy and consent reads", () => {
  it("reads the CMS publication and current consent on the caller's transaction client", async () => {
    const client = { query: vi.fn() };
    const policy = await feeConsentPolicyState(client as never);
    await resolveCurrentFeeConsent("agent-1", { client: client as never });

    expect(policy.active).toBe(true);
    expect(findCmsSectionMock).toHaveBeenCalledWith("privacy", client);
    expect(findCurrentConsentMock).toHaveBeenCalledWith("agent-1", "2026-12-15", client);
  });
});

describe("resolveCurrentFeeConsent", () => {
  it("never allows a charge without a valid consent", async () => {
    findCurrentConsentMock.mockResolvedValue(null);

    const resolution = await resolveCurrentFeeConsent("agent-1");

    expect(resolution.consented).toBe(false);
    expect(resolution.mayCharge).toBe(false);
    expect(resolution.reason).toBe("no_event");
    // The current consent is looked up AT THE CURRENT POLICY VERSION.
    expect(findCurrentConsentMock).toHaveBeenCalledWith("agent-1", "2026-12-15");
  });

  it("treats consent given under an older policy version as invalid", async () => {
    // The repository only returns events at the requested version, so an
    // older-version consent is invisible to the current resolution.
    findCurrentConsentMock.mockResolvedValue(null);

    const resolution = await resolveCurrentFeeConsent("agent-1");

    expect(resolution.event).toBeNull();
    expect(resolution.consented).toBe(false);
    expect(resolution.mayCharge).toBe(false);
    expect(findCurrentConsentMock).not.toHaveBeenCalledWith("agent-1", "2026-01-01");
  });

  it("allows a charge only when the latest event at the current version granted consent", async () => {
    findCurrentConsentMock.mockResolvedValue({
      id: "event-1",
      sequence: "7",
      agency_id: "agency-1",
      agent_id: "agent-1",
      user_id: "user-1",
      consented: true,
      policy_version: "2026-12-15",
      consent_text: "text",
      policy_url: "/privacy",
      ip_address: "203.0.113.9",
      ip_source: "x-forwarded-for",
      ip_trusted: true,
      user_agent: "vitest",
      device_fingerprint: "fingerprint-1234",
      created_at: "2026-12-15T10:00:00.000Z",
    });

    const resolution = await resolveCurrentFeeConsent("agent-1");

    expect(resolution.consented).toBe(true);
    expect(resolution.mayCharge).toBe(true);
    expect(resolution.reason).toBe("granted");
  });

  it("reports a revocation as no consent", async () => {
    findCurrentConsentMock.mockResolvedValue({
      id: "event-2",
      sequence: "8",
      agency_id: "agency-1",
      agent_id: "agent-1",
      user_id: "user-1",
      consented: false,
      policy_version: "2026-12-15",
      consent_text: "text",
      policy_url: "/privacy",
      ip_address: "203.0.113.9",
      ip_source: "x-forwarded-for",
      ip_trusted: true,
      user_agent: "vitest",
      device_fingerprint: "fingerprint-1234",
      created_at: "2026-12-15T11:00:00.000Z",
    });

    const resolution = await resolveCurrentFeeConsent("agent-1");

    expect(resolution.consented).toBe(false);
    expect(resolution.mayCharge).toBe(false);
    expect(resolution.reason).toBe("revoked");
  });

  it("fails closed when the policy is not active, even with a granted event", async () => {
    findCurrentConsentMock.mockResolvedValue({
      id: "event-1",
      sequence: "7",
      agency_id: "agency-1",
      agent_id: "agent-1",
      user_id: "user-1",
      consented: true,
      policy_version: "2026-12-15",
      consent_text: "text",
      policy_url: "/privacy",
      ip_address: "203.0.113.9",
      ip_source: "x-forwarded-for",
      ip_trusted: true,
      user_agent: "vitest",
      device_fingerprint: "fingerprint-1234",
      created_at: "2026-12-15T10:00:00.000Z",
    });
    findCmsSectionMock.mockResolvedValue(null);

    const resolution = await resolveCurrentFeeConsent("agent-1");

    expect(resolution.mayCharge).toBe(false);
    expect(resolution.reason).toBe("policy_not_active");
  });
});

describe("CMS publication regression: evaluateFeeConsentPolicy", () => {
  const approved = { approved: true, approvedVersion: "2026-12-15" };

  it("accepts an active, non-empty page that publishes the approved version", () => {
    expect(
      evaluateFeeConsentPolicy(
        { active: true, body: "Policy", published_version: "2026-12-15" },
        approved,
      ),
    ).toEqual({ active: true, reason: null });
  });

  it("rejects a page that is missing, inactive, empty or unversioned", () => {
    expect(evaluateFeeConsentPolicy(null, approved).active).toBe(false);
    expect(
      evaluateFeeConsentPolicy({ active: false, body: "Policy", published_version: "2026-12-15" }, approved).active,
    ).toBe(false);
    expect(
      evaluateFeeConsentPolicy({ active: true, body: "   ", published_version: "2026-12-15" }, approved).active,
    ).toBe(false);
    expect(
      evaluateFeeConsentPolicy({ active: true, body: "Policy", published_version: null }, approved).active,
    ).toBe(false);
  });

  it("rejects everything while the client has not approved the policy", () => {
    const verdict = evaluateFeeConsentPolicy(
      { active: true, body: "Policy", published_version: "2026-12-15" },
      { approved: false, approvedVersion: "2026-12-15" },
    );
    expect(verdict.active).toBe(false);
    expect(verdict.reason).toMatch(/not been approved/i);
  });
});

describe("deviceFingerprint", () => {
  it("is stable for the same browser and differs for another", () => {
    const a = new Headers({ "user-agent": "Mozilla/5.0", "accept-language": "en-US" });
    const b = new Headers({ "user-agent": "Mozilla/5.0", "accept-language": "en-US" });
    const c = new Headers({ "user-agent": "Mozilla/5.0 (Windows NT 10.0)", "accept-language": "en-GB" });

    expect(deviceFingerprint(a)).toBe(deviceFingerprint(b));
    expect(deviceFingerprint(a)).not.toBe(deviceFingerprint(c));
    expect(deviceFingerprint(a)).toMatch(/^[0-9a-f]{32}$/);
  });
});
