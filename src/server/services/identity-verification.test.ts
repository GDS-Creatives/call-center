import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findLatestMock = vi.hoisted(() => vi.fn());
const insertPendingMock = vi.hoisted(() => vi.fn());
const readSettingStateMock = vi.hoisted(() => vi.fn());
const getRuntimeMock = vi.hoisted(() => vi.fn());
const createProviderMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/repositories/identity-verifications", () => ({
  findLatestVerificationStatusForAgent: findLatestMock,
  insertPendingVerification: insertPendingMock,
}));

vi.mock("@/server/services/identity-verification-settings", () => ({
  readIdentityVerificationSettingState: readSettingStateMock,
  getIdentityVerificationRuntime: getRuntimeMock,
}));

vi.mock("@/domain/providers/didit", () => ({
  createDiditProvider: createProviderMock,
}));

const {
  IDENTITY_VERIFICATION_BLOCKER,
  readIdentityVerificationForAgent,
  resolveIdentityGoLiveGate,
  startIdentityVerificationSession,
} = await import("./identity-verification");

const ORIGINAL_ENV = { ...process.env };

function setFlag(value: string | undefined) {
  if (value === undefined) delete process.env.IDENTITY_VERIFICATION_ENABLED;
  else process.env.IDENTITY_VERIFICATION_ENABLED = value;
}

beforeEach(() => {
  vi.clearAllMocks();
  setFlag(undefined);
  readSettingStateMock.mockResolvedValue({
    enabled: true,
    require_before_go_live: false,
    workflow_id: null,
    api_key_encrypted: null,
    webhook_secret_encrypted: null,
  });
  getRuntimeMock.mockResolvedValue({
    envEnabled: true,
    settingEnabled: true,
    enabled: true,
    requireBeforeGoLive: false,
    workflowId: "wf-123",
    apiKey: "didit-key",
    webhookSecret: "didit-webhook-secret",
  });
  findLatestMock.mockResolvedValue(null);
  insertPendingMock.mockResolvedValue({ id: "verification-1" });
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("E4 seam — readIdentityVerificationForAgent", () => {
  it("returns not_configured / verification_disabled when the deployment flag is OFF, without reading anything", async () => {
    findLatestMock.mockResolvedValue({ status: "approved", decided_at: "2026-12-19T10:00:00.000Z" });
    const read = await readIdentityVerificationForAgent("agent-1");
    expect(read).toEqual({ state: "not_configured", reason: "verification_disabled", decided_at: null });
    expect(readSettingStateMock).not.toHaveBeenCalled();
    expect(findLatestMock).not.toHaveBeenCalled();
  });

  it("flag OFF wins over a preserved approved row", async () => {
    setFlag("1");
    readSettingStateMock.mockResolvedValue({ enabled: false });
    findLatestMock.mockResolvedValue({ status: "approved", decided_at: "2026-12-19T10:00:00.000Z" });
    const read = await readIdentityVerificationForAgent("agent-1");
    expect(read.state).toBe("not_configured");
    expect(read.reason).toBe("verification_disabled");
    expect(findLatestMock).not.toHaveBeenCalled();
  });

  it("returns not_yet_verified / no_record when no row exists (never declined)", async () => {
    setFlag("true");
    findLatestMock.mockResolvedValue(null);
    expect(await readIdentityVerificationForAgent("agent-1")).toEqual({
      state: "not_yet_verified",
      reason: "no_record",
      decided_at: null,
    });
    expect(findLatestMock).toHaveBeenCalledWith("agent-1");
  });

  it("maps every stored status one-for-one", async () => {
    setFlag("1");
    const cases: Array<[string, string, string]> = [
      ["pending", "pending", "provider_pending"],
      ["review", "review", "manual_review"],
      ["approved", "approved", "approved"],
      ["declined", "declined", "declined"],
      ["expired", "expired", "expired"],
    ];
    for (const [stored, state, reason] of cases) {
      findLatestMock.mockResolvedValueOnce({
        status: stored,
        decided_at: "2026-12-19T10:00:00.000Z",
      });
      const read = await readIdentityVerificationForAgent("agent-1");
      expect(read).toEqual({
        state,
        reason,
        decided_at: "2026-12-19T10:00:00.000Z",
      });
    }
  });

  it("tolerates a missing table as not_configured / schema_missing (no 500, no guessed query)", async () => {
    setFlag("1");
    findLatestMock.mockRejectedValue(Object.assign(new Error("relation does not exist"), { code: "42P01" }));
    expect(await readIdentityVerificationForAgent("agent-1")).toEqual({
      state: "not_configured",
      reason: "schema_missing",
      decided_at: null,
    });
  });

  it("reports an unexpected read failure as unavailable / read_error (not 'not configured')", async () => {
    setFlag("1");
    findLatestMock.mockRejectedValue(new Error("connection terminated"));
    expect(await readIdentityVerificationForAgent("agent-1")).toEqual({
      state: "unavailable",
      reason: "read_error",
      decided_at: null,
    });
  });

  it("reports a settings read failure as unavailable / read_error", async () => {
    setFlag("1");
    readSettingStateMock.mockRejectedValue(new Error("settings unavailable"));
    expect(await readIdentityVerificationForAgent("agent-1")).toEqual({
      state: "unavailable",
      reason: "read_error",
      decided_at: null,
    });
    expect(findLatestMock).not.toHaveBeenCalled();
  });

  it("reports a status outside the closed vocabulary as unavailable / unknown_status", async () => {
    setFlag("1");
    findLatestMock.mockResolvedValue({ status: "in_progress", decided_at: "2026-12-19T10:00:00.000Z" });
    expect(await readIdentityVerificationForAgent("agent-1")).toEqual({
      state: "unavailable",
      reason: "unknown_status",
      decided_at: null,
    });
  });

  it("exposes exactly the three allowlisted fields and no artifact / PII fields", async () => {
    setFlag("1");
    findLatestMock.mockResolvedValue({ status: "approved", decided_at: "2026-12-19T10:00:00.000Z" });
    const read = await readIdentityVerificationForAgent("agent-1");
    expect(Object.keys(read).sort()).toEqual(["decided_at", "reason", "state"]);
    const serialised = JSON.stringify(read);
    for (const forbidden of ["decision", "session_id", "workflow_id", "ip", "document", "image", "email"]) {
      expect(serialised).not.toContain(forbidden);
    }
  });

  it("the seam SELECT reads only status and decided_at (no decision, session, workflow or IP)", () => {
    const repositoryPath = path.resolve(
      process.cwd(),
      "src",
      "server",
      "repositories",
      "identity-verifications.ts",
    );
    const source = fs.readFileSync(repositoryPath, "utf8");
    const start = source.indexOf("export async function findLatestVerificationStatusForAgent");
    expect(start).toBeGreaterThan(-1);
    const end = source.indexOf("export ", start + 10);
    const reader = source.slice(start, end > start ? end : undefined);
    expect(reader).toContain("SELECT status, decided_at");
    for (const forbidden of ["SELECT *", "decision", "session_id", "workflow_id", "ip", "user_id", "agency_id"]) {
      expect(reader).not.toContain(forbidden);
    }
  });
});

describe("G1 go-live gate — resolveIdentityGoLiveGate", () => {
  it("flag OFF → not_required, no blocker, no reads (today's behaviour)", async () => {
    findLatestMock.mockResolvedValue({ status: "declined", decided_at: null });
    expect(await resolveIdentityGoLiveGate("agent-1")).toEqual({
      status: "not_required",
      blocker: null,
    });
    expect(readSettingStateMock).not.toHaveBeenCalled();
    expect(findLatestMock).not.toHaveBeenCalled();
  });

  it("env flag ON but settings toggle OFF → not_required, no blocker", async () => {
    setFlag("1");
    readSettingStateMock.mockResolvedValue({ enabled: false, require_before_go_live: true });
    expect(await resolveIdentityGoLiveGate("agent-1")).toEqual({
      status: "not_required",
      blocker: null,
    });
    expect(findLatestMock).not.toHaveBeenCalled();
  });

  it("ON without require reports the real status but adds no blocker", async () => {
    setFlag("1");
    readSettingStateMock.mockResolvedValue({ enabled: true, require_before_go_live: false });
    findLatestMock.mockResolvedValue({ status: "pending", decided_at: null });
    expect(await resolveIdentityGoLiveGate("agent-1")).toEqual({
      status: "pending",
      blocker: null,
    });
  });

  it("ON + require blocks every non-approved state until approved", async () => {
    setFlag("1");
    readSettingStateMock.mockResolvedValue({ enabled: true, require_before_go_live: true });
    for (const state of [
      ["pending", "pending"],
      ["review", "review"],
      ["declined", "declined"],
      ["expired", "expired"],
    ] as const) {
      findLatestMock.mockResolvedValueOnce({ status: state[0], decided_at: null });
      const gate = await resolveIdentityGoLiveGate("agent-1");
      expect(gate).toEqual({ status: state[1], blocker: IDENTITY_VERIFICATION_BLOCKER });
    }
    findLatestMock.mockResolvedValueOnce(null);
    expect(await resolveIdentityGoLiveGate("agent-1")).toEqual({
      status: "not_yet_verified",
      blocker: IDENTITY_VERIFICATION_BLOCKER,
    });
  });

  it("ON + require allows an approved agent", async () => {
    setFlag("1");
    readSettingStateMock.mockResolvedValue({ enabled: true, require_before_go_live: true });
    findLatestMock.mockResolvedValue({ status: "approved", decided_at: "2026-12-19T10:00:00.000Z" });
    expect(await resolveIdentityGoLiveGate("agent-1")).toEqual({
      status: "approved",
      blocker: null,
    });
  });

  it("a provider read error FAILS OPEN and logs it", async () => {
    setFlag("1");
    readSettingStateMock.mockResolvedValue({ enabled: true, require_before_go_live: true });
    findLatestMock.mockRejectedValue(new Error("connection refused"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const gate = await resolveIdentityGoLiveGate("agent-1");
    expect(gate).toEqual({ status: "unavailable", blocker: null });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("a missing table fails OPEN and logs it", async () => {
    setFlag("1");
    readSettingStateMock.mockResolvedValue({ enabled: true, require_before_go_live: true });
    findLatestMock.mockRejectedValue(Object.assign(new Error("missing table"), { code: "42P01" }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await resolveIdentityGoLiveGate("agent-1")).toEqual({
      status: "not_configured",
      blocker: null,
    });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("an unknown status fails OPEN and logs it", async () => {
    setFlag("1");
    readSettingStateMock.mockResolvedValue({ enabled: true, require_before_go_live: true });
    findLatestMock.mockResolvedValue({ status: "mystery", decided_at: null });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await resolveIdentityGoLiveGate("agent-1")).toEqual({
      status: "unavailable",
      blocker: null,
    });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("a settings read failure fails OPEN and logs it", async () => {
    setFlag("1");
    readSettingStateMock.mockRejectedValue(new Error("db down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await resolveIdentityGoLiveGate("agent-1")).toEqual({
      status: "unavailable",
      blocker: null,
    });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("startIdentityVerificationSession", () => {
  const createSessionMock = vi.fn();

  beforeEach(() => {
    createSessionMock.mockReset();
    createProviderMock.mockReturnValue({
      configured: () => true,
      createSession: createSessionMock,
    });
    createSessionMock.mockResolvedValue({
      sessionId: "session-abc",
      url: "https://verify.didit.me/session/abc",
      status: "Not Started",
      expiresAt: null,
    });
  });

  const input = {
    agentId: "agent-1",
    agencyId: "agency-1",
    userId: "user-1",
    callbackUrl: "https://app.example.com/dashboard/identity",
    ip: "203.0.113.9",
  };

  it("is disabled with zero provider traffic when the env flag is OFF", async () => {
    expect(await startIdentityVerificationSession(input)).toEqual({ status: "disabled" });
    expect(getRuntimeMock).not.toHaveBeenCalled();
    expect(createProviderMock).not.toHaveBeenCalled();
    expect(insertPendingMock).not.toHaveBeenCalled();
  });

  it("is disabled when the stored toggle is OFF", async () => {
    setFlag("1");
    getRuntimeMock.mockResolvedValue({
      envEnabled: true,
      settingEnabled: false,
      enabled: false,
      requireBeforeGoLive: false,
      workflowId: "wf-123",
      apiKey: "key",
      webhookSecret: "sec",
    });
    expect(await startIdentityVerificationSession(input)).toEqual({ status: "disabled" });
    expect(createProviderMock).not.toHaveBeenCalled();
  });

  it("returns not_configured without traffic when the key or workflow id is missing", async () => {
    setFlag("1");
    getRuntimeMock.mockResolvedValue({
      envEnabled: true,
      settingEnabled: true,
      enabled: true,
      requireBeforeGoLive: false,
      workflowId: "wf-123",
      apiKey: null,
      webhookSecret: null,
    });
    expect(await startIdentityVerificationSession(input)).toEqual({ status: "not_configured" });
    expect(createProviderMock).not.toHaveBeenCalled();
    expect(insertPendingMock).not.toHaveBeenCalled();
  });

  it("creates the Didit session and stores the pending row", async () => {
    setFlag("1");
    const outcome = await startIdentityVerificationSession(input);
    expect(createProviderMock).toHaveBeenCalledWith({ apiKey: "didit-key", workflowId: "wf-123" });
    expect(createSessionMock).toHaveBeenCalledWith({
      vendorData: "user-1",
      callback: "https://app.example.com/dashboard/identity",
    });
    expect(insertPendingMock).toHaveBeenCalledWith({
      userId: "user-1",
      agentId: "agent-1",
      agencyId: "agency-1",
      sessionId: "session-abc",
      workflowId: "wf-123",
      ip: "203.0.113.9",
    });
    expect(outcome).toEqual({
      status: "started",
      url: "https://verify.didit.me/session/abc",
      sessionId: "session-abc",
    });
  });

  it("does not store a pending row when the provider fails", async () => {
    setFlag("1");
    createSessionMock.mockRejectedValue(new Error("provider down"));
    await expect(startIdentityVerificationSession(input)).rejects.toThrow("provider down");
    expect(insertPendingMock).not.toHaveBeenCalled();
  });
});
