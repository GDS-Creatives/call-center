import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const clientQuery = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] }));
  const client = { query: clientQuery };
  const query = vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => [] as unknown[]);
  const transaction = vi.fn(async (fn: (c: typeof client) => Promise<unknown>) => fn(client));
  return { clientQuery, client, query, transaction };
});

const repo = vi.hoisted(() => ({
  listIdentityComplianceQueue: vi.fn(),
  listSharedIdentityIpGroups: vi.fn(),
  listDeclinedThenRetriedAgentIds: vi.fn(),
  listSharedDeviceUserIds: vi.fn(),
  findVerificationForDecision: vi.fn(),
  applyAdminDecision: vi.fn(),
}));

vi.mock("@/server/db", () => ({
  query: db.query,
  queryOne: vi.fn(),
  transaction: db.transaction,
}));

vi.mock("@/server/repositories/identity-verifications", () => repo);

const {
  IDENTITY_AUDIT_ACTION_APPROVED,
  IDENTITY_AUDIT_ACTION_OVERRIDDEN,
  IdentityComplianceError,
  decideIdentityVerification,
  listIdentityComplianceQueue,
} = await import("./identity-compliance");

type ComplianceErrorLike = { status: number; message: string };

function queueRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "verification-1",
    agent_id: "agent-1",
    agency_id: "agency-1",
    status: "review",
    ip: "203.0.113.9",
    created_at: "2026-12-19T10:00:00.000Z",
    decided_at: null,
    agent_name: "Jane Agent",
    agent_email: "jane@example.com",
    agent_code: "AG-0001",
    agency_name: "Agency One",
    effective_user_id: "user-1",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  repo.listIdentityComplianceQueue.mockResolvedValue([queueRow()]);
  repo.listSharedIdentityIpGroups.mockResolvedValue([]);
  repo.listDeclinedThenRetriedAgentIds.mockResolvedValue([]);
  repo.listSharedDeviceUserIds.mockResolvedValue([]);
  repo.findVerificationForDecision.mockResolvedValue({
    id: "verification-1",
    agent_id: "agent-1",
    agency_id: "agency-1",
    status: "review",
  });
  repo.applyAdminDecision.mockResolvedValue({
    id: "verification-1",
    agent_id: "agent-1",
    agency_id: "agency-1",
    status: "declined",
  });
});

describe("Compliance queue listing — derived fraud signals", () => {
  it("maps the queue rows and surfaces shared-IP, shared-device and declined-then-retried badges", async () => {
    repo.listSharedIdentityIpGroups.mockResolvedValue([{ ip: "203.0.113.9", agents: 3 }]);
    repo.listDeclinedThenRetriedAgentIds.mockResolvedValue(["agent-1"]);
    repo.listSharedDeviceUserIds.mockResolvedValue(["user-1"]);

    const rows = await listIdentityComplianceQueue();

    expect(repo.listSharedIdentityIpGroups).toHaveBeenCalledWith(3);
    expect(repo.listSharedDeviceUserIds).toHaveBeenCalledWith(["user-1"], 3);
    expect(rows).toEqual([
      {
        id: "verification-1",
        agent_id: "agent-1",
        agency_id: "agency-1",
        status: "review",
        ip: "203.0.113.9",
        created_at: "2026-12-19T10:00:00.000Z",
        decided_at: null,
        agent_name: "Jane Agent",
        agent_email: "jane@example.com",
        agent_code: "AG-0001",
        agency_name: "Agency One",
        signals: ["shared_ip", "shared_device", "declined_then_retried"],
      },
    ]);
  });

  it("shows no badge when no signal matches", async () => {
    repo.listIdentityComplianceQueue.mockResolvedValue([
      queueRow({ id: "verification-2", ip: "198.51.100.7", effective_user_id: "user-2", agent_id: "agent-2" }),
    ]);
    repo.listSharedIdentityIpGroups.mockResolvedValue([{ ip: "203.0.113.9", agents: 4 }]);
    const rows = await listIdentityComplianceQueue();
    expect(rows[0].signals).toEqual([]);
  });

  it("still returns the queue when a signal query fails (signals are best-effort badges)", async () => {
    repo.listSharedIdentityIpGroups.mockRejectedValue(new Error("db down"));
    repo.listDeclinedThenRetriedAgentIds.mockRejectedValue(new Error("db down"));
    repo.listSharedDeviceUserIds.mockRejectedValue(new Error("db down"));
    const rows = await listIdentityComplianceQueue();
    expect(rows).toHaveLength(1);
    expect(rows[0].signals).toEqual([]);
  });
});

describe("Compliance queue decisions", () => {
  it("refuses an override without a reason (400) before any write", async () => {
    for (const reason of [undefined, null, "", "   "]) {
      const error = (await decideIdentityVerification({
        id: "verification-1",
        action: "override",
        status: "declined",
        reason,
        actorUserId: "admin-1",
      }).catch((e) => e)) as ComplianceErrorLike;
      expect(error).toBeInstanceOf(IdentityComplianceError);
      expect(error.status).toBe(400);
      expect(error.message).toContain("reason is required");
    }
    expect(repo.findVerificationForDecision).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
  });

  it("refuses an override without a target status", async () => {
    const error = (await decideIdentityVerification({
      id: "verification-1",
      action: "override",
      reason: "verified out of band",
      actorUserId: "admin-1",
    }).catch((e) => e)) as ComplianceErrorLike;
    expect(error.status).toBe(400);
    expect(error.message).toContain("override must choose");
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("refuses a reason longer than 500 characters", async () => {
    const error = (await decideIdentityVerification({
      id: "verification-1",
      action: "override",
      status: "approved",
      reason: "x".repeat(501),
      actorUserId: "admin-1",
    }).catch((e) => e)) as ComplianceErrorLike;
    expect(error.status).toBe(400);
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown verification (read inside the transaction, on its client)", async () => {
    repo.findVerificationForDecision.mockResolvedValue(null);
    const error = (await decideIdentityVerification({
      id: "missing",
      action: "override",
      status: "approved",
      reason: "manual check",
      actorUserId: "admin-1",
    }).catch((e) => e)) as ComplianceErrorLike;
    expect(error.status).toBe(404);
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(repo.findVerificationForDecision).toHaveBeenCalledWith("missing", db.client);
    expect(
      db.query.mock.calls.some((call) => String(call[0]).includes("INSERT INTO app.audit_logs")),
    ).toBe(false);
  });

  it("refuses to rewrite an already decided verification (409) — read inside the transaction", async () => {
    repo.findVerificationForDecision.mockResolvedValue({
      id: "verification-1",
      agent_id: "agent-1",
      agency_id: "agency-1",
      status: "approved",
    });
    const error = (await decideIdentityVerification({
      id: "verification-1",
      action: "override",
      status: "declined",
      reason: "manual check",
      actorUserId: "admin-1",
    }).catch((e) => e)) as ComplianceErrorLike;
    expect(error.status).toBe(409);
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(repo.findVerificationForDecision).toHaveBeenCalledWith("verification-1", db.client);
    expect(repo.applyAdminDecision).not.toHaveBeenCalled();
    expect(
      db.query.mock.calls.some((call) => String(call[0]).includes("INSERT INTO app.audit_logs")),
    ).toBe(false);
  });

  it("writes the override AND its audit row in the same transaction", async () => {
    const result = await decideIdentityVerification({
      id: "verification-1",
      action: "override",
      status: "declined",
      reason: "  Document mismatch confirmed by phone  ",
      actorUserId: "admin-1",
      ip: "198.51.100.7",
      userAgent: "vitest-agent",
    });

    expect(db.transaction).toHaveBeenCalledTimes(1);
    // N2 — the row read runs INSIDE the transaction on the same client.
    expect(repo.findVerificationForDecision).toHaveBeenCalledWith("verification-1", db.client);
    expect(repo.applyAdminDecision).toHaveBeenCalledWith(db.client, {
      id: "verification-1",
      status: "declined",
    });

    const auditCall = db.query.mock.calls.find((call) =>
      String(call[0]).includes("INSERT INTO app.audit_logs"),
    );
    expect(auditCall).toBeTruthy();
    const [sql, params, client] = auditCall as [string, unknown[], unknown];
    expect(sql).toContain("'identity_verification'");
    expect(client).toBe(db.client);
    expect(params[0]).toBe("agency-1"); // agency_id
    expect(params[1]).toBe("admin-1"); // actor_user_id
    expect(params[2]).toBe(IDENTITY_AUDIT_ACTION_OVERRIDDEN);
    expect(params[3]).toBe("verification-1"); // target_id
    expect(params[4]).toBe("198.51.100.7");
    expect(params[5]).toBe("vitest-agent");
    const metadata = JSON.parse(String(params[6]));
    expect(metadata).toEqual({
      reason: "Document mismatch confirmed by phone",
      previous_status: "review",
      new_status: "declined",
      action: "override",
      agent_id: "agent-1",
    });

    expect(result).toEqual({
      id: "verification-1",
      agent_id: "agent-1",
      agency_id: "agency-1",
      previous_status: "review",
      status: "declined",
      action: "override",
      reason: "Document mismatch confirmed by phone",
    });
  });

  it("approves without a reason and still audits the decision", async () => {
    repo.applyAdminDecision.mockResolvedValue({
      id: "verification-1",
      agent_id: "agent-1",
      agency_id: "agency-1",
      status: "approved",
    });
    const result = await decideIdentityVerification({
      id: "verification-1",
      action: "approve",
      actorUserId: "admin-1",
    });
    expect(result.status).toBe("approved");
    expect(result.reason).toBeNull();
    const auditCall = db.query.mock.calls.find((call) =>
      String(call[0]).includes("INSERT INTO app.audit_logs"),
    );
    expect((auditCall as [string, unknown[]] | undefined)?.[1][2]).toBe(IDENTITY_AUDIT_ACTION_APPROVED);
    const metadata = JSON.parse(String((auditCall as [string, unknown[]])[1][6]));
    expect(metadata.reason).toBeNull();
    expect(metadata.action).toBe("approve");
  });

  it("does not write an audit row when the conditional update loses a race", async () => {
    repo.applyAdminDecision.mockResolvedValue(null);
    const error = (await decideIdentityVerification({
      id: "verification-1",
      action: "override",
      status: "approved",
      reason: "manual check",
      actorUserId: "admin-1",
    }).catch((e) => e)) as ComplianceErrorLike;
    expect(error.status).toBe(409);
    expect(
      db.query.mock.calls.some((call) => String(call[0]).includes("INSERT INTO app.audit_logs")),
    ).toBe(false);
  });
});
