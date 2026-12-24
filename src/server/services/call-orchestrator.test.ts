import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mockProvider } from "@/domain/telephony";

const {
  updateStateMock, findByIdMock, findByProviderCallIdMock, createMock, cancelMock, enqueueRecordingMock, claimStateMock,
  findAvailableMock, campaignFindByIdMock, findLiveAgentIdsMock, findByE164Mock, findByCampaignMock, updateMock, speakMock,
} = vi.hoisted(() => ({
  updateStateMock: vi.fn(),
  findByIdMock: vi.fn(),
  findByProviderCallIdMock: vi.fn(),
  createMock: vi.fn(),
  cancelMock: vi.fn(),
  enqueueRecordingMock: vi.fn(),
  claimStateMock: vi.fn(),
  updateMock: vi.fn(),
  speakMock: vi.fn(async () => undefined),
  findAvailableMock: vi.fn().mockResolvedValue([]),
  campaignFindByIdMock: vi.fn().mockResolvedValue(null),
  findLiveAgentIdsMock: vi.fn().mockResolvedValue(null),
  findByE164Mock: vi.fn().mockResolvedValue(null),
  findByCampaignMock: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/server/db", () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [] }) },
  query: vi.fn().mockResolvedValue([]),
  queryOne: vi.fn().mockResolvedValue(null),
  transaction: vi.fn(async (fn: (client: any) => Promise<unknown>) =>
    fn({ query: vi.fn(async () => ({ rows: [{ balance: 100000 }] })) })),
}));

vi.mock("@/server/telephony-registry", () => ({
  getTelephonyProvider: vi.fn(() => ({ ...mockProvider, cancel: cancelMock, speak: speakMock })),
}));

vi.mock("@/server/services/recording-store", () => ({
  enqueueRecordingStore: enqueueRecordingMock,
}));

vi.mock("@/server/services/finalize-queue", () => ({
  enqueueFinalizeCall: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/server/repositories", () => ({
  calls: {
    findById: findByIdMock,
    findByProviderCallId: findByProviderCallIdMock,
    create: createMock,
    updateState: updateStateMock,
    update: updateMock,
    claimState: claimStateMock,
  },
  agents: {
    findById: vi.fn().mockResolvedValue(null),
    findAvailable: findAvailableMock,
    update: vi.fn(),
  },
  campaigns: { findById: campaignFindByIdMock },
  bidOverrides: { findLatest: vi.fn().mockResolvedValue(null) },
  agentCampaignSelections: {
    findLiveAgentIds: findLiveAgentIdsMock,
    getLiveCampaignIds: vi.fn().mockResolvedValue([]),
    isLive: vi.fn().mockResolvedValue(false),
    setLive: vi.fn(),
  },
  phoneNumbers: { findByE164: findByE164Mock, findByCampaign: findByCampaignMock },
  memberships: {},
  recordings: { findByCallId: vi.fn().mockResolvedValue(null), create: vi.fn() },
  dispositions: { findByCallId: vi.fn().mockResolvedValue(null) },
  dispositionPayouts: { findByAgency: vi.fn().mockResolvedValue([]) },
  agentSubscriptions: { findActiveByAgent: vi.fn(), incrementCallsUsed: vi.fn() },
  walletEntries: { lockPot: vi.fn(async () => undefined) },
  campaignAssignments: {
    hasAssignments: vi.fn().mockResolvedValue(false),
    findAgencyIds: vi.fn().mockResolvedValue([]),
    findAgentIds: vi.fn().mockResolvedValue([]),
    findAgentAgencyIds: vi.fn().mockResolvedValue([]),
  },
}));

const { processProviderEvent, routeCall, handleNoAnswer, hangupCall } = await import("@/server/services/call-orchestrator");

function makeCall(overrides: Record<string, unknown> = {}) {
  return {
    id: "call-1",
    agency_id: "agency-1",
    campaign_id: "campaign-1",
    agent_id: null,
    provider: "mock",
    provider_call_id: "caller-leg-1",
    provider_agent_call_id: null,
    state: "ringing",
    from_hash: null,
    started_at: "2026-01-01T00:00:00Z",
    connected_at: null,
    ended_at: null,
    routing_snapshot: {},
    qualification_snapshot: {},
    ...overrides,
  };
}

/** A routable agent (approved, available, has a WebRTC endpoint). */
function liveAgent(id: string) {
  return {
    id,
    agency_id: "agency-1",
    membership_id: `mem-${id}`,
    approval_status: "approved",
    availability: "available",
    priority: 1,
    states: [],
    zip_prefixes: [],
    licenses: [],
    skills: [],
    endpoint_types: ["webrtc"],
    last_assigned_at: null,
    forwarding_number: null,
    npn: null,
    display_code: null,
    is_busy: false,
  };
}

function agentLegEvent(type: "inbound" | "ringing" | "connected" | "ended", callId: string, providerCallId: string) {
  return {
    provider: "mock",
    eventId: `evt-${Date.now()}-${Math.random()}`,
    type,
    providerCallId,
    occurredAt: "2026-01-01T00:00:05Z",
    raw: {},
    callId,
    agentId: "agent-1",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  updateStateMock.mockImplementation((id: string, state: string, _agencyId: string, extra: Record<string, unknown> = {}) =>
    Promise.resolve(makeCall({ ...extra, state })),
  );
  // Claims succeed by default (return the claimed row); individual tests
  // override with null to simulate a lost claim (duplicate/overlapping actor).
  claimStateMock.mockImplementation((id: string, from: string, to: string, _agencyId: string, extra: Record<string, unknown> = {}) =>
    Promise.resolve(makeCall({ ...extra, state: to })),
  );
});

describe("processProviderEvent — recording_ready", () => {
  function recordingEvent(overrides: Record<string, unknown> = {}) {
    return {
      provider: "mock",
      eventId: "evt-rec",
      type: "recording_ready" as const,
      providerCallId: "caller-leg-1",
      occurredAt: "2026-01-01T00:00:20Z",
      raw: { data: { payload: { recording_id: "rec-1" } } },
      ...overrides,
    };
  }

  it("enqueues recording storage for the caller leg (v2 raw nesting)", async () => {
    findByProviderCallIdMock.mockResolvedValue(makeCall());

    await processProviderEvent(recordingEvent());

    expect(enqueueRecordingMock).toHaveBeenCalledWith({
      callId: "call-1",
      agencyId: "agency-1",
      provider: "mock",
      recordingId: "rec-1",
      providerCallId: "caller-leg-1",
    });
  });

  it("ignores agent-leg recording events (callId present)", async () => {
    findByIdMock.mockResolvedValue(makeCall());

    await processProviderEvent(recordingEvent({ callId: "call-1", agentId: "agent-1", providerCallId: "agent-leg-1" }));

    expect(enqueueRecordingMock).not.toHaveBeenCalled();
  });

  it("does nothing when the raw payload has no recording_id", async () => {
    findByProviderCallIdMock.mockResolvedValue(makeCall());

    await processProviderEvent(recordingEvent({ raw: { data: { payload: {} } } }));

    expect(enqueueRecordingMock).not.toHaveBeenCalled();
  });

  it("does not fail the webhook when the queue is unavailable", async () => {
    findByProviderCallIdMock.mockResolvedValue(makeCall());
    enqueueRecordingMock.mockRejectedValue(new Error("queue down"));

    const result = await processProviderEvent(recordingEvent());

    expect(result).toBeTruthy();
  });
});

describe("processProviderEvent — agent leg handling", () => {
  it("marks the call missed and cancels the caller leg when the agent leg hangs up while ringing", async () => {
    // processProviderEvent loads (ringing, agent-1), handleNoAnswer loads again
    // (ringing, agent-1), then the inline failover routeCall loads (routing).
    findByIdMock
      .mockResolvedValueOnce(makeCall({ agent_id: "agent-1" }))
      .mockResolvedValueOnce(makeCall({ agent_id: "agent-1" }))
      .mockResolvedValueOnce(makeCall({ state: "routing" }));

    const result = await processProviderEvent(agentLegEvent("ended", "call-1", "agent-leg-1"));

    // Best-effort re-route found no candidates → missed via the ringing→missed claim.
    expect(claimStateMock).toHaveBeenCalledWith("call-1", "ringing", "missed", "agency-1", expect.anything(), expect.anything());
    expect(cancelMock).toHaveBeenCalledWith({ providerAttemptId: "caller-leg-1" });
    expect(createMock).not.toHaveBeenCalled();
    expect(result).toBeTruthy();
  });

  it("marks the call missed and cancels the caller leg when the CALLER hangs up while ringing", async () => {
    findByProviderCallIdMock.mockResolvedValue(makeCall());

    await processProviderEvent({
      provider: "mock", eventId: "evt-caller-hangup", type: "ended",
      providerCallId: "caller-leg-1", occurredAt: "2026-01-01T00:00:05Z", raw: {},
    });

    expect(updateStateMock).toHaveBeenCalledWith("call-1", "missed", "agency-1", expect.any(Object), expect.anything());
    expect(cancelMock).toHaveBeenCalledWith({ providerAttemptId: "caller-leg-1" });
  });

  it("stamps agent_answered_at (no state change) when the AGENT leg answers while ringing", async () => {
    findByIdMock.mockResolvedValue(makeCall({ agent_id: "agent-1", provider_agent_call_id: "agent-leg-1" }));

    const result = await processProviderEvent(agentLegEvent("connected", "call-1", "agent-leg-1"));

    expect(updateStateMock).not.toHaveBeenCalled();
    expect(updateMock).toHaveBeenCalledWith(
      "call-1",
      { routing_snapshot: expect.objectContaining({ agent_answered_at: "2026-01-01T00:00:05Z" }) },
      "agency-1",
      expect.anything(),
    );
    expect(result).toBeTruthy();
  });

  it("ignores caller-leg connected echoes while ringing (no stamp)", async () => {
    findByIdMock.mockResolvedValue(makeCall({ agent_id: "agent-1", provider_agent_call_id: "agent-leg-1" }));

    const result = await processProviderEvent(agentLegEvent("connected", "call-1", "caller-leg-1"));

    expect(updateStateMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
    expect(result).toBeTruthy();
  });

  it("replays the holding message when failing over to the next agent", async () => {
    // Agent leg hangs up while ringing with attempts left: failover re-dials,
    // and the caller (waiting through a second cycle) hears the message again.
    findByIdMock
      .mockResolvedValueOnce(makeCall({ agent_id: "agent-1" }))
      .mockResolvedValueOnce(makeCall({ agent_id: "agent-1" }))
      .mockResolvedValueOnce(makeCall({ state: "routing" }));
    speakMock.mockClear();

    await processProviderEvent(agentLegEvent("ended", "call-1", "agent-leg-1"));

    expect(speakMock).toHaveBeenCalledWith(
      expect.objectContaining({ callId: "caller-leg-1", text: expect.stringContaining("continue to hold") }),
    );
  });

  it("leaves a ringing call alone on audio-lifecycle echoes (speak.started normalizes to ringing)", async () => {
    findByIdMock.mockResolvedValue(makeCall({ agent_id: "agent-1", provider_agent_call_id: "agent-leg-1" }));

    const result = await processProviderEvent(agentLegEvent("ringing", "call-1", "agent-leg-1"));

    expect(cancelMock).not.toHaveBeenCalled();
    expect(updateStateMock).not.toHaveBeenCalled();
    expect(claimStateMock).not.toHaveBeenCalled();
    expect(result).toBeTruthy();
  });

  it("ends the call normally when the agent leg hangs up while connected", async () => {
    findByIdMock.mockResolvedValue(makeCall({ state: "connected", connected_at: "2026-01-01T00:00:10Z" }));
    findByProviderCallIdMock.mockResolvedValue(null);
    claimStateMock.mockResolvedValue(makeCall({ state: "ended", ended_at: "2026-01-01T00:00:10Z" }));

    const result = await processProviderEvent(agentLegEvent("ended", "call-1", "agent-leg-1"));

    expect(claimStateMock).toHaveBeenCalledWith("call-1", "connected", "ended", "agency-1", expect.any(Object), expect.anything());
    // Surviving legs are hung up best-effort so no dead air / runaway recording.
    expect(cancelMock).toHaveBeenCalledWith({ providerAttemptId: "caller-leg-1" });
    expect(result).toBeTruthy();
  });

  it("ends (not wedges) a call when the customer hangs up mid-bridge", async () => {
    findByProviderCallIdMock.mockResolvedValue(
      makeCall({ state: "connecting", provider_agent_call_id: "agent-leg-1" }),
    );
    // The claim RETURNING * preserves the leg ids (unlike the default mock).
    claimStateMock.mockResolvedValueOnce(
      makeCall({ state: "ended", provider_agent_call_id: "agent-leg-1", ended_at: "2026-01-01T00:00:08Z" }),
    );

    const result = await processProviderEvent({
      provider: "mock", eventId: "evt-hangup-bridge", type: "ended",
      providerCallId: "caller-leg-1", occurredAt: "2026-01-01T00:00:08Z", raw: {},
    });

    expect(claimStateMock).toHaveBeenCalledWith("call-1", "connecting", "ended", "agency-1", expect.any(Object), expect.anything());
    expect(cancelMock).toHaveBeenCalledWith({ providerAttemptId: "agent-leg-1" });
    expect(cancelMock).toHaveBeenCalledWith({ providerAttemptId: "caller-leg-1" });
    expect(result).toBeTruthy();
  });

  it("stores the recording even when recording.save arrives after hangup", async () => {
    findByProviderCallIdMock.mockResolvedValue(makeCall({ state: "ended", ended_at: "2026-01-01T00:00:10Z" }));

    await processProviderEvent({
      provider: "mock", eventId: "evt-rec-late", type: "recording_ready",
      providerCallId: "caller-leg-1", occurredAt: "2026-01-01T00:00:25Z",
      raw: { data: { payload: { recording_id: "rec-late" } } },
    });

    expect(enqueueRecordingMock).toHaveBeenCalledWith(expect.objectContaining({
      callId: "call-1",
      recordingId: "rec-late",
    }));
  });

  it("hangupCall works from the bridge window (accepted/connecting), not just connected", async () => {
    findByIdMock.mockResolvedValue(
      makeCall({ state: "connecting", provider_agent_call_id: "agent-leg-1", agent_id: null }),
    );

    const result = await hangupCall("call-1");

    expect(cancelMock).toHaveBeenCalledWith({ providerAttemptId: "agent-leg-1" });
    expect(cancelMock).toHaveBeenCalledWith({ providerAttemptId: "caller-leg-1" });
    expect(updateStateMock).toHaveBeenCalledWith("call-1", "ended", "agency-1", expect.any(Object));
    expect(result).toBeTruthy();
  });

  it("does nothing when an agent-leg event arrives for an already-terminal call (second leg)", async () => {
    findByIdMock.mockResolvedValue(makeCall({ state: "ended", ended_at: "2026-01-01T00:00:10Z" }));

    const result = await processProviderEvent(agentLegEvent("ended", "call-1", "agent-leg-1"));

    expect(updateStateMock).not.toHaveBeenCalled();
    expect(cancelMock).not.toHaveBeenCalled();
    expect(result).toBeTruthy();
  });

  it("never creates a call for an outbound leg call.initiated echo", async () => {
    findByIdMock.mockResolvedValue(null);

    const result = await processProviderEvent(agentLegEvent("inbound", "call-1", "agent-leg-1"));

    expect(createMock).not.toHaveBeenCalled();
    expect(result).toBeNull();
  });

  it("survives a missing escrow column (deploy ahead of migration 0068)", async () => {
    findByProviderCallIdMock.mockResolvedValue(null);
    findByE164Mock.mockResolvedValue({
      id: "n1", agency_id: "agency-1", campaign_id: "campaign-1",
      provider: "telnyx", e164: "+15559876543", status: "active",
    });
    createMock.mockResolvedValue(makeCall({ provider_call_id: "caller-leg-9" }));
    findByIdMock.mockResolvedValue(makeCall({ provider_call_id: "caller-leg-9", state: "routing" }));
    const skew = new Error('column "caller_number_encrypted" of relation "calls" does not exist');
    (skew as { code?: string }).code = "42703";
    updateStateMock.mockRejectedValueOnce(skew);

    const result = await processProviderEvent({
      provider: "mock", eventId: "evt-skew", type: "inbound",
      providerCallId: "caller-leg-9", occurredAt: "2026-01-01T00:00:00Z",
      from: "+15551234567", to: "+15559876543", raw: {},
    });

    // Retried without the escrow field instead of dropping the call.
    const noEscrowCall = updateStateMock.mock.calls.find(
      (c) => (c[1] as string) === "received" && !("caller_number_encrypted" in ((c[3] ?? {}) as object)),
    );
    expect(noEscrowCall).toBeTruthy();
    expect(result).toBeTruthy();
  });

  it("still creates calls for genuine inbound events (regression)", async () => {    findByProviderCallIdMock.mockResolvedValue(null);
    findByE164Mock.mockResolvedValue({
      id: "n1", agency_id: "agency-1", campaign_id: "campaign-1",
      provider: "telnyx", e164: "+15559876543", status: "active",
    });
    createMock.mockResolvedValue(makeCall({ provider_call_id: "caller-leg-9" }));
    // The inline routeCall re-loads the call — it must still be in 'routing'.
    findByIdMock.mockResolvedValue(makeCall({ provider_call_id: "caller-leg-9", state: "routing" }));

    await processProviderEvent({
      provider: "mock", eventId: "evt-inbound", type: "inbound",
      providerCallId: "caller-leg-9", occurredAt: "2026-01-01T00:00:00Z",
      from: "+15551234567", to: "+15559876543", raw: {},
    });

    expect(createMock).toHaveBeenCalledTimes(1);
    // No eligible agents → the ringing→missed claim records the outcome.
    expect(claimStateMock).toHaveBeenCalledWith("call-1", "ringing", "missed", "agency-1", expect.anything(), expect.anything());
    expect(cancelMock).toHaveBeenCalledWith({ providerAttemptId: "caller-leg-9" });
  });

  it("plays a holding message into the answered caller leg (no dead silence)", async () => {
    findByProviderCallIdMock.mockResolvedValue(null);
    findByE164Mock.mockResolvedValue({
      id: "n1", agency_id: "agency-1", campaign_id: "campaign-1",
      provider: "telnyx", e164: "+15559876543", status: "active",
    });
    createMock.mockResolvedValue(makeCall({ provider_call_id: "caller-leg-9" }));
    findByIdMock.mockResolvedValue(makeCall({ provider_call_id: "caller-leg-9", state: "routing" }));

    await processProviderEvent({
      provider: "mock", eventId: "evt-inbound-hold", type: "inbound",
      providerCallId: "caller-leg-9", occurredAt: "2026-01-01T00:00:00Z",
      from: "+15551234567", to: "+15559876543", raw: {},
    });
    // Fire-and-forget chain — flush microtasks so the speak call lands.
    await new Promise((r) => setTimeout(r, 0));

    expect(speakMock).toHaveBeenCalledWith(
      expect.objectContaining({ callId: "caller-leg-9", text: expect.stringContaining("hold") }),
    );
  });

  it("fails closed on unknown DID — no call row, no fallback routing (Phase 0.2)", async () => {
    findByProviderCallIdMock.mockResolvedValue(null);
    findByE164Mock.mockResolvedValue(null);

    await expect(processProviderEvent({
      provider: "mock", eventId: "evt-unknown-did", type: "inbound",
      providerCallId: "caller-leg-unknown", occurredAt: "2026-01-01T00:00:00Z",
      from: "+15551234567", to: "+19999999999", raw: {},
    })).rejects.toThrow("Unknown or unassigned DID");

    // No call row was created for the unknown DID — the webhook layer turns
    // the throw into a 400 so nothing is ever billed to a random agency.
    expect(createMock).not.toHaveBeenCalled();
    // The already-answered caller leg is hung up first — no dangling silence.
    expect(cancelMock).toHaveBeenCalledWith({ providerAttemptId: "caller-leg-unknown" });
  });
});

describe("routeCall — idempotency under duplicate/redelivered jobs", () => {
  it("does not dial when the call is not in routing state (duplicate job)", async () => {
    findByIdMock.mockResolvedValue(makeCall({ state: "ringing" }));

    const result = await routeCall("call-1");

    expect(claimStateMock).not.toHaveBeenCalled();
    expect(cancelMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({ selected: null, claimed: false });
  });

  it("does not dial when the routing→ringing claim is lost to a concurrent actor", async () => {
    findByIdMock.mockResolvedValue(makeCall({ state: "routing" }));
    claimStateMock.mockResolvedValueOnce(null);

    const result = await routeCall("call-1");

    expect(claimStateMock).toHaveBeenCalledTimes(1);
    expect(cancelMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({ selected: null, claimed: false });
  });

  it("claims routing→ringing before dialing (ring_started_at set on the claim)", async () => {
    findByIdMock.mockResolvedValue(makeCall({ state: "routing" }));
    // No candidates → no dial, but the guard claim must have happened.
    await routeCall("call-1");

    expect(claimStateMock).toHaveBeenCalledWith(
      "call-1", "routing", "ringing", "agency-1",
      expect.objectContaining({ ring_started_at: expect.any(String) }),
      undefined,
    );
  });
});

describe("routeCall — failure after claim releases the claim for retry", () => {
  it("releases ringing→routing when a post-claim lookup fails before any agent leg dialed", async () => {
    findByIdMock
      .mockResolvedValueOnce(makeCall({ state: "routing" }))
      .mockResolvedValueOnce(makeCall({ state: "ringing", agent_id: null, provider_agent_call_id: null }));
    findAvailableMock.mockRejectedValueOnce(new Error("db hiccup"));

    await expect(routeCall("call-1")).rejects.toThrow("db hiccup");

    expect(claimStateMock).toHaveBeenCalledWith(
      "call-1", "ringing", "routing", "agency-1", { ring_started_at: null }, undefined,
    );
  });

  it("does NOT release the claim if an agent leg was already dialed (never double-dial)", async () => {
    const prevSip = process.env.TELNYX_WEBRTC_SIP_USER;
    process.env.TELNYX_WEBRTC_SIP_USER = "qa-sip";
    try {
      const { query: dbQuery } = await import("@/server/db");
      vi.mocked(dbQuery).mockImplementation(async (sql: string, params?: unknown[]) => {
        if (sql.includes("wallet_cents")) {
          const ids = (params?.[0] as string[]) ?? [];
          return ids.map((id) => ({ id, wallet_cents: "100000", has_sub: false, agency_postpaid: false }));
        }
        return [];
      });
      findByIdMock
        .mockResolvedValueOnce(makeCall({ state: "routing" }))
        .mockResolvedValueOnce(makeCall({ state: "ringing", agent_id: null, provider_agent_call_id: null }));
      campaignFindByIdMock.mockResolvedValueOnce({
        id: "campaign-1",
        price_cents: 100,
        routing_strategy: "priority",
        allowed_endpoints: ["webrtc"],
        target_states: [],
        required_license: null,
        required_skills: [],
      });
      findAvailableMock.mockResolvedValueOnce([liveAgent("agent-1")]);
      findByCampaignMock.mockResolvedValueOnce({ e164: "+15551230000" });
      // 1st claim (routing→ringing) succeeds via default impl; attach claim rejects.
      claimStateMock
        .mockImplementationOnce((_id: string, _from: string, _to: string, _agency: string, extra: Record<string, unknown> = {}) =>
          Promise.resolve(makeCall({ ...extra, state: "ringing" })))
        .mockRejectedValueOnce(new Error("attach write failed"));

      await expect(routeCall("call-1")).rejects.toThrow("attach write failed");

      const states = (claimStateMock.mock.calls as unknown[][]).map((c) => [c[1], c[2]]);
      expect(states).toEqual([["routing", "ringing"], ["ringing", "ringing"]]);
      expect(states.some(([from, to]) => from === "ringing" && to === "routing")).toBe(false);
    } finally {
      if (prevSip === undefined) delete process.env.TELNYX_WEBRTC_SIP_USER;
      else process.env.TELNYX_WEBRTC_SIP_USER = prevSip;
    }
  });
});

describe("routeCall — live-for-campaign gate (P1.2)", () => {
  beforeEach(async () => {
    // The routing gate now uses the SAME price rule as the charge
    // (`buffer-charge.ts` → `walletPriceCents`), so an UNPRICED campaign
    // costs the legacy flat $1 and the agents must actually be funded to
    // ring it. These tests are about the live-for-campaign gate, so every
    // candidate gets a funded wallet.
    const { query: dbQuery } = await import("@/server/db");
    vi.mocked(dbQuery).mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("wallet_cents")) {
        const ids = (params?.[0] as string[]) ?? [];
        return ids.map((id) => ({
          id,
          wallet_cents: "100000",
          has_sub: false,
          agency_postpaid: false,
        }));
      }
      return [];
    });
  });

  function liveCampaign() {
    return {
      id: "campaign-1",
      // A REAL price. The routing gate and the charge now share one price
      // rule (`walletPriceCents`), so a campaign with no price costs the
      // legacy flat $1 — it is not free.
      price_cents: 100,
      routing_strategy: "priority",
      allowed_endpoints: ["webrtc", "pstn"],
      target_states: [],
      required_license: null,
      required_skills: [],
    };
  }

  it("only rings agents live for the campaign, never cross-campaign fill", async () => {
    findByIdMock.mockResolvedValue(makeCall({ state: "routing" }));
    campaignFindByIdMock.mockResolvedValue(liveCampaign());
    findAvailableMock.mockResolvedValue([liveAgent("agent-cold"), liveAgent("agent-live")]);
    findLiveAgentIdsMock.mockResolvedValue(["agent-live"]);

    const result = await routeCall("call-1");

    expect(findLiveAgentIdsMock).toHaveBeenCalledWith("campaign-1", undefined);
    // agent-cold is available but not live -> must never be selected
    expect(result.selected).toBe("agent-live");
  });

  it("misses the call when nobody is live for the campaign", async () => {
    findByIdMock.mockResolvedValue(makeCall({ state: "routing" }));
    campaignFindByIdMock.mockResolvedValue(liveCampaign());
    findAvailableMock.mockResolvedValue([liveAgent("agent-1")]);
    // someone selected this campaign before, but nobody is live now
    findLiveAgentIdsMock.mockResolvedValue([]);

    const result = await routeCall("call-1");

    expect(result.selected).toBeNull();
    expect(cancelMock).toHaveBeenCalledWith({ providerAttemptId: "caller-leg-1" });
  });

  it("treats never-selected campaigns as open (legacy fallback)", async () => {
    findByIdMock.mockResolvedValue(makeCall({ state: "routing" }));
    campaignFindByIdMock.mockResolvedValue(liveCampaign());
    findAvailableMock.mockResolvedValue([liveAgent("agent-1")]);
    findLiveAgentIdsMock.mockResolvedValue(null);

    const result = await routeCall("call-1");

    expect(result.selected).toBe("agent-1");
  });

  it("never routes exclusive campaigns openly (assignment required)", async () => {
    findByIdMock.mockResolvedValue(makeCall({ state: "routing" }));
    campaignFindByIdMock.mockResolvedValue({ ...liveCampaign(), is_exclusive: true, visibility: "exclusive" });
    findAvailableMock.mockResolvedValue([liveAgent("agent-1")]);
    findLiveAgentIdsMock.mockResolvedValue(null);

    const result = await routeCall("call-1");

    expect(result.selected).toBeNull();
    expect(cancelMock).toHaveBeenCalledWith({ providerAttemptId: "caller-leg-1" });
  });

  it("fetches candidates platform-wide when nothing is assigned (open routing)", async () => {
    findByIdMock.mockResolvedValue(makeCall({ state: "routing" }));
    campaignFindByIdMock.mockResolvedValue(liveCampaign());
    findAvailableMock.mockResolvedValue([liveAgent("agent-1")]);
    findLiveAgentIdsMock.mockResolvedValue(null);

    await routeCall("call-1");

    expect(findAvailableMock).toHaveBeenCalledWith(undefined);
  });

  it("scopes candidates to assigned agencies when assignments exist", async () => {
    const { campaignAssignments } = await import("@/server/repositories");
    vi.mocked(campaignAssignments.hasAssignments).mockResolvedValueOnce(true);
    vi.mocked(campaignAssignments.findAgencyIds).mockResolvedValueOnce(["agency-9"]);
    vi.mocked(campaignAssignments.findAgentIds).mockResolvedValueOnce([]);
    findByIdMock.mockResolvedValue(makeCall({ state: "routing" }));
    campaignFindByIdMock.mockResolvedValue(liveCampaign());
    findAvailableMock.mockResolvedValue([liveAgent("agent-1")]);
    findLiveAgentIdsMock.mockResolvedValue(null);

    await routeCall("call-1");

    expect(findAvailableMock).toHaveBeenCalledWith(["agency-1", "agency-9"]);
  });

  it("widens the scope to assigned agents' agencies for agent-only assignments", async () => {
    // Regression: an agent-only assignment scoped findAvailable to the bare
    // owner agency (platform holds zero agents) → candidates=0 → instant miss.
    const { campaignAssignments } = await import("@/server/repositories");
    vi.mocked(campaignAssignments.hasAssignments).mockResolvedValueOnce(true);
    vi.mocked(campaignAssignments.findAgencyIds).mockResolvedValueOnce([]);
    vi.mocked(campaignAssignments.findAgentIds).mockResolvedValueOnce(["agent-9"]);
    vi.mocked(campaignAssignments.findAgentAgencyIds).mockResolvedValueOnce(["agency-9"]);
    findByIdMock.mockResolvedValue(makeCall({ state: "routing" }));
    campaignFindByIdMock.mockResolvedValue(liveCampaign());
    findAvailableMock.mockResolvedValue([liveAgent("agent-9")]);
    findLiveAgentIdsMock.mockResolvedValue(null);

    await routeCall("call-1");

    expect(campaignAssignments.findAgentAgencyIds).toHaveBeenCalledWith("campaign-1", undefined);
    expect(findAvailableMock).toHaveBeenCalledWith(["agency-1", "agency-9"]);
  });

  it("funds routing eligibility from the agent's single pot (Phase D2)", async () => {    findByIdMock.mockResolvedValue(makeCall({ state: "routing" }));    campaignFindByIdMock.mockResolvedValue(liveCampaign());
    findAvailableMock.mockResolvedValue([liveAgent("agent-1")]);
    findLiveAgentIdsMock.mockResolvedValue(null);

    await routeCall("call-1");

    const { query: dbQuery } = await import("@/server/db");
    const walletQueries = (dbQuery as ReturnType<typeof vi.fn>).mock.calls.filter(
      (call: unknown[]) => typeof call[0] === "string" && (call[0] as string).includes("wallet_cents"),
    );
    expect(walletQueries.length).toBeGreaterThan(0);
    for (const call of walletQueries as Array<[string]>) {
      expect(call[0]).toContain("app.wallet_entries");
      expect(call[0]).not.toContain("agency_wallet_allocations");
    }
  });
});

// ---------------------------------------------------------------------------
// Phase C7 — routing and charging must agree about the price.
// ---------------------------------------------------------------------------

describe("routeCall — the wallet gate uses the CHARGE's price rule (Phase C7)", () => {
  async function routeWithWallet(walletCents: number, campaignPrice: number | null) {
    const { query: dbQuery } = await import("@/server/db");
    vi.mocked(dbQuery).mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("wallet_cents")) {
        const ids = (params?.[0] as string[]) ?? [];
        return ids.map((id) => ({
          id,
          wallet_cents: String(walletCents),
          has_sub: false,
          agency_postpaid: false,
        }));
      }
      return [];
    });
    findByIdMock.mockResolvedValue(makeCall({ state: "routing" }));
    campaignFindByIdMock.mockResolvedValue({
      id: "campaign-1",
      price_cents: campaignPrice,
      routing_strategy: "priority",
      allowed_endpoints: ["webrtc", "pstn"],
      target_states: [],
      required_license: null,
      required_skills: [],
    });
    findAvailableMock.mockResolvedValue([liveAgent("agent-1")]);
    findLiveAgentIdsMock.mockResolvedValue(null);
    return routeCall("call-1");
  }

  it("does NOT route an agent with 10 cents to an UNPRICED campaign", async () => {
    // THE DIVERGENCE: routing fell back to 10 cents for an unpriced
    // campaign while the charge falls back to 100 cents. The agent was
    // routed, handled the call, and the reveal was then BLOCKED because
    // the wallet could not cover the $1 the charge took. Routing and
    // charging now share ONE rule (`walletPriceCents`).
    const result = await routeWithWallet(10, null);
    expect(result.selected).toBeNull();
  });

  it("routes an agent who can cover the legacy flat amount for an UNPRICED campaign", async () => {
    const result = await routeWithWallet(100, null);
    expect(result.selected).toBe("agent-1");
  });

  it("does NOT route an agent with 10 cents to a ZERO-priced campaign", async () => {
    // A zero price is not "free" — the charge rules treat it as unpriced.
    const result = await routeWithWallet(10, 0);
    expect(result.selected).toBeNull();
  });

  it("routes an agent who can cover the campaign's real price", async () => {
    const result = await routeWithWallet(3500, 3500);
    expect(result.selected).toBe("agent-1");
  });

  it("does NOT route an agent who is one cent short", async () => {
    const result = await routeWithWallet(3499, 3500);
    expect(result.selected).toBeNull();
  });
});

describe("handleNoAnswer — failover claims", () => {
  it("returns null when the ringing→routing claim is lost (overlapping failovers)", async () => {
    findByIdMock.mockResolvedValue(makeCall({ state: "ringing", agent_id: "agent-1" }));
    claimStateMock.mockResolvedValueOnce(null);

    const result = await handleNoAnswer("call-1", "timeout");

    expect(result).toBeNull();
    expect(cancelMock).not.toHaveBeenCalled();
    expect(claimStateMock).toHaveBeenCalledWith("call-1", "ringing", "routing", "agency-1", expect.anything(), undefined);
  });

  it("marks the call missed via the ringing→missed claim once attempts are exhausted", async () => {
    findByIdMock.mockResolvedValue(makeCall({
      state: "ringing",
      agent_id: "agent-1",
      routing_snapshot: { triedAgentIds: ["a"] },
    }));

    const result = await handleNoAnswer("call-1", "timeout");

    expect(result).toEqual({ rerouted: false, attempts: 2, reason: "timeout" });
    expect(cancelMock).toHaveBeenCalledWith({ providerAttemptId: "caller-leg-1" });
    expect(claimStateMock).toHaveBeenCalledWith(
      "call-1", "ringing", "missed", "agency-1",
      expect.objectContaining({ ended_at: expect.any(String), routing_snapshot: expect.objectContaining({ triedAgentIds: ["a", "agent-1"] }) }),
      undefined,
    );
  });
});

describe("routeCall — D8 funding-lock fail-open", () => {
  const originalFundingLockEnforcement = process.env.FUNDING_LOCK_ENFORCEMENT;
  let warnSpy: ReturnType<typeof vi.spyOn> | undefined;

  function eligibleRows(ids: string[]) {
    return ids.map((id) => ({
      id,
      wallet_cents: "100000",
      has_sub: false,
      agency_postpaid: false,
      funding_locked: false,
    }));
  }

  beforeEach(async () => {
    process.env.FUNDING_LOCK_ENFORCEMENT = "false";
    findByIdMock.mockResolvedValue(makeCall({ state: "routing" }));
    campaignFindByIdMock.mockResolvedValue({
      id: "campaign-1",
      price_cents: 100,
      routing_strategy: "priority",
      allowed_endpoints: ["webrtc"],
      target_states: [],
      required_license: null,
      required_skills: [],
    });
    findAvailableMock.mockResolvedValue([liveAgent("agent-1")]);
    findLiveAgentIdsMock.mockResolvedValue(null);

    const { query: dbQuery } = await import("@/server/db");
    vi.mocked(dbQuery).mockReset();
    vi.mocked(dbQuery).mockImplementation(async (sql: string, params?: unknown[]) => {
      if (!sql.includes("wallet_cents")) return [];
      const ids = (params?.[0] as string[]) ?? [];
      return eligibleRows(ids);
    });
  });

  afterEach(() => {
    if (originalFundingLockEnforcement === undefined) {
      delete process.env.FUNDING_LOCK_ENFORCEMENT;
    } else {
      process.env.FUNDING_LOCK_ENFORCEMENT = originalFundingLockEnforcement;
    }
    warnSpy?.mockRestore();
    warnSpy = undefined;
  });

  it("does not build the D8 lock SQL when enforcement is off", async () => {
    const { query: dbQuery } = await import("@/server/db");

    const result = await routeCall("call-1");

    expect(result.selected).toBe("agent-1");
    const eligibilityQueries = (dbQuery as ReturnType<typeof vi.fn>).mock.calls.filter(
      (call: unknown[]) => typeof call[0] === "string" && (call[0] as string).includes("wallet_cents"),
    );
    expect(eligibilityQueries).toHaveLength(1);
    expect(eligibilityQueries[0][0]).not.toContain("app.agent_last_funding_at");
  });

  it("builds the D8 lock SQL when enforcement is on", async () => {
    process.env.FUNDING_LOCK_ENFORCEMENT = "true";
    const { query: dbQuery } = await import("@/server/db");

    const result = await routeCall("call-1");

    expect(result.selected).toBe("agent-1");
    const eligibilityQueries = (dbQuery as ReturnType<typeof vi.fn>).mock.calls.filter(
      (call: unknown[]) => typeof call[0] === "string" && (call[0] as string).includes("wallet_cents"),
    );
    expect(eligibilityQueries).toHaveLength(1);
    expect(eligibilityQueries[0][0]).toContain("app.agent_last_funding_at");
  });

  it("retries without the lock after any non-migration D8 read error", async () => {
    process.env.FUNDING_LOCK_ENFORCEMENT = "true";
    const { query: dbQuery } = await import("@/server/db");
    let failedLockedQuery = false;
    vi.mocked(dbQuery).mockImplementation(async (sql: string, params?: unknown[]) => {
      if (!sql.includes("wallet_cents")) return [];
      if (sql.includes("app.agent_last_funding_at") && !failedLockedQuery) {
        failedLockedQuery = true;
        const error = new Error("connection terminated");
        (error as { code?: string }).code = "08006";
        throw error;
      }
      const ids = (params?.[0] as string[]) ?? [];
      return eligibleRows(ids);
    });
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const client = { query: vi.fn() } as any;

    const result = await routeCall("call-1", { client });

    // The fallback is fail-open: the candidate is not treated as locked.
    expect(result.selected).toBe("agent-1");
    const eligibilityQueries = (dbQuery as ReturnType<typeof vi.fn>).mock.calls.filter(
      (call: unknown[]) => typeof call[0] === "string" && (call[0] as string).includes("wallet_cents"),
    ) as Array<[string, unknown[], unknown]>;
    expect(eligibilityQueries).toHaveLength(2);
    expect(eligibilityQueries[0][0]).toContain("app.agent_last_funding_at");
    expect(eligibilityQueries[1][0]).not.toContain("app.agent_last_funding_at");
    // The retry keeps the same arguments and the same database client.
    expect(eligibilityQueries[1][1]).toEqual(eligibilityQueries[0][1]);
    expect(eligibilityQueries[1][2]).toBe(eligibilityQueries[0][2]);
    expect(eligibilityQueries[1][2]).toBe(client);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("funding lock"));
  });

  it("keeps the migration-skew retry for SQLSTATE 42883", async () => {
    process.env.FUNDING_LOCK_ENFORCEMENT = "true";
    const { query: dbQuery } = await import("@/server/db");
    let failedLockedQuery = false;
    vi.mocked(dbQuery).mockImplementation(async (sql: string, params?: unknown[]) => {
      if (!sql.includes("wallet_cents")) return [];
      if (sql.includes("app.agent_last_funding_at") && !failedLockedQuery) {
        failedLockedQuery = true;
        const error = new Error("function app.agent_last_funding_at does not exist");
        (error as { code?: string }).code = "42883";
        throw error;
      }
      const ids = (params?.[0] as string[]) ?? [];
      return eligibleRows(ids);
    });
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const result = await routeCall("call-1");

    expect(result.selected).toBe("agent-1");
    const eligibilityQueries = (dbQuery as ReturnType<typeof vi.fn>).mock.calls.filter(
      (call: unknown[]) => typeof call[0] === "string" && (call[0] as string).includes("wallet_cents"),
    );
    expect(eligibilityQueries).toHaveLength(2);
    expect(eligibilityQueries[0][0]).toContain("app.agent_last_funding_at");
    expect(eligibilityQueries[1][0]).not.toContain("app.agent_last_funding_at");
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("migration 0092"));
  });
});