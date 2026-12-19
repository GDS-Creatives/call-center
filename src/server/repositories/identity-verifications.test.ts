import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(async (_sql: string, _params?: unknown[]) => [] as unknown[]),
  queryOne: vi.fn(async (_sql: string, _params?: unknown[]) => null as unknown),
  transaction: vi.fn(),
}));

vi.mock("@/server/db", () => ({
  query: db.query,
  queryOne: db.queryOne,
  transaction: db.transaction,
}));

const {
  applyAdminDecision,
  applyVerificationDecision,
  findVerificationBySessionId,
  findVerificationForDecision,
  listIdentityComplianceQueue,
} = await import("./identity-verifications");

beforeEach(() => {
  vi.clearAllMocks();
  db.query.mockResolvedValue([]);
  db.queryOne.mockResolvedValue(null);
});

describe("applyVerificationDecision — M3 out-of-order guard in the conditional UPDATE", () => {
  it("guards on the stored decision created_at, terminal/non-terminal status and admin override", async () => {
    db.queryOne.mockResolvedValue({
      id: "verification-1",
      agent_id: "agent-1",
      agency_id: "agency-1",
      status: "declined",
    });

    const updated = await applyVerificationDecision({
      sessionId: "session-abc",
      status: "declined",
      decision: { status: "declined", created_at: 2000 },
      eventCreatedAt: 2000,
    });

    expect(updated).toMatchObject({ id: "verification-1", status: "declined" });
    const [sql, params] = db.queryOne.mock.calls[0] as [string, unknown[]];

    // Newest event wins: a non-terminal update never re-decides a terminal
    // verdict; a terminal verdict is superseded only by a STRICTLY newer
    // terminal event; an open row rejects only a strictly older event.
    expect(sql).toContain("COALESCE(decision->>'admin_override', '') <> 'true'");
    expect(sql).toContain("WHEN status IN ('pending', 'review') THEN");
    expect(sql).toContain("WHEN $2 IN ('approved', 'declined', 'expired')");
    expect(sql).toContain("$4::bigint > (decision->>'created_at')::bigint");
    expect(sql).toContain("$4::bigint >= (CASE WHEN (decision->>'created_at') ~ '^[0-9]+$'");
    expect(sql).toContain("OR decision->>'created_at' IS NULL");

    expect(params).toEqual([
      "session-abc",
      "declined",
      JSON.stringify({ status: "declined", created_at: 2000 }),
      2000,
    ]);
  });

  it("defaults eventCreatedAt to the redacted decision's created_at and normalizes it", async () => {
    await applyVerificationDecision({
      sessionId: "session-abc",
      status: "approved",
      decision: { status: "approved", created_at: 1500 },
    });
    expect((db.queryOne.mock.calls[0] as [string, unknown[]])[1][3]).toBe(1500);

    await applyVerificationDecision({
      sessionId: "session-abc",
      status: "approved",
      decision: { status: "approved" },
    });
    expect((db.queryOne.mock.calls[1] as [string, unknown[]])[1][3]).toBeNull();
  });

  it("returns null when the conditional UPDATE matched no row (ignored event)", async () => {
    db.queryOne.mockResolvedValue(null);
    const updated = await applyVerificationDecision({
      sessionId: "session-abc",
      status: "approved",
      decision: { status: "approved", created_at: 1000 },
      eventCreatedAt: 1000,
    });
    expect(updated).toBeNull();
  });
});

describe("applyAdminDecision — platform-owned admin_override marker", () => {
  it("marks the decision with admin_override so a later provider event cannot rewrite it", async () => {
    const client = {
      query: vi.fn(
        async (_sql: string, _params?: unknown[]) => ({
          rows: [
            { id: "verification-1", agent_id: "agent-1", agency_id: "agency-1", status: "declined" },
          ],
        }),
      ),
    };

    const updated = await applyAdminDecision(client as never, {
      id: "verification-1",
      status: "declined",
    });

    expect(updated?.status).toBe("declined");
    const [sql, params] = client.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain(`'{"admin_override": true}'::jsonb`);
    expect(sql).toContain("AND status IN ('pending', 'review')");
    expect(params).toEqual(["verification-1", "declined"]);
  });

  it("returns null when the row is no longer pending/review (409 path)", async () => {
    const client = { query: vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] })) };
    expect(
      await applyAdminDecision(client as never, { id: "verification-1", status: "approved" }),
    ).toBeNull();
  });
});

describe("listIdentityComplianceQueue — N1 least data touched", () => {
  it("does not select iv.user_id (only the canonical effective owner is read)", async () => {
    await listIdentityComplianceQueue(25);
    const [sql, params] = db.query.mock.calls[0] as [string, unknown[]];
    expect(sql).not.toContain("iv.user_id");
    expect(sql).toContain("COALESCE(m.user_id, a.user_id) AS effective_user_id");
    expect(sql).toContain("WHERE iv.status IN ('pending', 'review')");
    expect(params).toEqual([25]);
  });

  it("bounds the limit to a sane range", async () => {
    await listIdentityComplianceQueue(10_000);
    expect((db.query.mock.calls[0] as [string, unknown[]])[1]).toEqual([500]);
    await listIdentityComplianceQueue(-3);
    expect((db.query.mock.calls[1] as [string, unknown[]])[1]).toEqual([1]);
  });
});

describe("findVerificationForDecision — N2 inside the caller's transaction", () => {
  it("uses the passed transaction client (never the shared pool)", async () => {
    const client = {
      query: vi.fn(async (_sql: string, _params?: unknown[]) => ({
        rows: [
          { id: "verification-1", agent_id: "agent-1", agency_id: "agency-1", status: "review" },
        ],
      })),
    };
    const row = await findVerificationForDecision("verification-1", client as never);
    expect(row?.status).toBe("review");
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining("WHERE id = $1"),
      ["verification-1"],
    );
    expect(db.queryOne).not.toHaveBeenCalled();
  });

  it("falls back to queryOne when no client is passed", async () => {
    db.queryOne.mockResolvedValue({ id: "v", agent_id: null, agency_id: null, status: "pending" });
    const row = await findVerificationForDecision("v");
    expect(row?.status).toBe("pending");
    expect(db.queryOne).toHaveBeenCalledTimes(1);
  });
});

describe("findVerificationBySessionId — ordering metadata for the webhook guard", () => {
  it("normalizes the stored decision created_at (PostgreSQL text) and admin_override", async () => {
    db.queryOne.mockResolvedValue({
      id: "verification-1",
      agent_id: "agent-1",
      agency_id: "agency-1",
      status: "approved",
      decision_created_at: "2000",
      admin_override: null,
    });

    const row = await findVerificationBySessionId("session-abc");
    expect(row).toEqual({
      id: "verification-1",
      agent_id: "agent-1",
      agency_id: "agency-1",
      status: "approved",
      decision_created_at: 2000,
      admin_override: false,
    });
    const [sql] = db.queryOne.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("decision->>'created_at' AS decision_created_at");
    expect(sql).toContain("COALESCE(decision->>'admin_override' = 'true', false) AS admin_override");
  });

  it("returns null for an unknown session", async () => {
    db.queryOne.mockResolvedValue(null);
    expect(await findVerificationBySessionId("missing")).toBeNull();
  });
});
