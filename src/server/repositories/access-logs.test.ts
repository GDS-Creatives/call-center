import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The access-evidence write must NEVER touch the shared product pool.
 *
 * The write is fire-and-forget, so the request it describes never waits for
 * it. That promise is only true if a HUNG insert cannot hold a connection
 * that product traffic needs: on the shared pool (`src/server/db.ts`,
 * `max: 20`) twenty concurrent hung audit writes would hold every product
 * connection until the server's 2-minute `statement_timeout` fired.
 *
 * These tests pin the isolation: the repository goes through the DEDICATED
 * evidence pool, and that pool is small and time-bounded.
 */

const poolQueryMock = vi.hoisted(() => vi.fn());
const sharedQueryMock = vi.hoisted(() => vi.fn());
const sharedQueryOneMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/access-log-db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/access-log-db")>();
  return {
    ...actual,
    accessLogPool: () => ({ query: poolQueryMock }),
  };
});

vi.mock("@/server/db", () => ({
  query: sharedQueryMock,
  queryOne: sharedQueryOneMock,
  transaction: vi.fn(),
}));

import {
  ACCESS_LOG_RESOLVED_AGENCY_SQL,
  appendAccessLog,
  accessLogs,
  buildAccessLogCountQuery,
  buildAccessLogReadQuery,
  buildAccessLogWhere,
} from "./access-logs";
import { ACCESS_LOG_POOL_LIMITS } from "@/server/access-log-db";

beforeEach(() => {
  vi.clearAllMocks();
  poolQueryMock.mockResolvedValue({
    rows: [
      {
        id: "access-1",
        created_at: "2026-12-17T10:00:00.000Z",
        user_id: null,
        membership_id: null,
        agent_id: null,
        agency_id: null,
        session_id: null,
        event: "request",
        method: "GET",
        path: "/api/v1/example",
        status: 200,
        duration_ms: 12,
        ip: "203.0.113.9",
        ip_source: "x-forwarded-for",
        ip_trusted: true,
        user_agent: null,
        device_fingerprint: null,
        request_id: "req-1",
      },
    ],
  });
});

describe("the access-evidence write path", () => {
  it("writes through the DEDICATED evidence pool, never the shared product pool", async () => {
    await appendAccessLog({
      userId: null,
      membershipId: null,
      agentId: null,
      agencyId: null,
      sessionId: null,
      event: "request",
      method: "GET",
      path: "/api/v1/example",
      status: 200,
      durationMs: 12,
      ip: "203.0.113.9",
      ipSource: "x-forwarded-for",
      ipTrusted: true,
      userAgent: null,
      deviceFingerprint: null,
      requestId: "req-1",
    });

    expect(poolQueryMock).toHaveBeenCalledTimes(1);
    expect(sharedQueryMock).not.toHaveBeenCalled();
    expect(sharedQueryOneMock).not.toHaveBeenCalled();
  });

  it("keeps the evidence pool small and time-bounded", () => {
    // A hung insert must die in seconds, not hold a connection for the
    // server's 2-minute statement_timeout.
    expect(ACCESS_LOG_POOL_LIMITS.max).toBeLessThanOrEqual(4);
    expect(ACCESS_LOG_POOL_LIMITS.connectionTimeoutMillis).toBeLessThanOrEqual(5_000);
    expect(ACCESS_LOG_POOL_LIMITS.statement_timeout).toBeLessThanOrEqual(10_000);
    expect(ACCESS_LOG_POOL_LIMITS.query_timeout).toBeLessThanOrEqual(15_000);
  });

  it("exposes an unresolved address as the explicit value 'unknown'", async () => {
    poolQueryMock.mockResolvedValue({
      rows: [{ ...poolQueryMock.mock.results[0]?.value?.rows?.[0], ip: null }],
    });

    const row = await appendAccessLog({
      userId: null,
      membershipId: null,
      agentId: null,
      agencyId: null,
      sessionId: null,
      event: "request",
      method: "GET",
      path: "/api/v1/example",
      status: null,
      durationMs: null,
      ip: null,
      ipSource: "unknown",
      ipTrusted: false,
      userAgent: null,
      deviceFingerprint: null,
      requestId: "req-1",
    });

    expect(row.ip).toBe("unknown");
  });
});

/**
 * The read path RESOLVES the actor.
 *
 * The writer never invents an agent id (`accessActorFromContext` stores
 * `agentId: null`), so a filter on `l.agent_id` alone could never match an
 * API row, and every API row showed no agent. The resolution is the recorded
 * membership first, then the recorded user, and it is AMBIGUITY-SAFE: a user
 * who owns more than one agent stays unattributed rather than guessed.
 */
describe("the access-evidence read path", () => {
  it("filters on the RESOLVED agent, not on the column the writer leaves null", () => {
    const where = buildAccessLogWhere({ agent_id: "agent-1" });

    expect(where.sql).toContain("COALESCE(am.id, au.id, l.agent_id::text)");
    expect(where.sql).not.toContain("l.agent_id = ");
    expect(where.params).toEqual(["agent-1"]);
  });

  it("resolves the agent from the membership, then the user, and never guesses", async () => {
    sharedQueryMock.mockResolvedValue({ rows: [] });

    await accessLogs.findMany({ agent_id: "agent-1" }, { page: 1, limit: 25 });

    const [sql] = sharedQueryMock.mock.calls[0] as unknown as [string];
    // The membership path is the primary resolution.
    expect(sql).toContain("a.membership_id = l.membership_id");
    // The user path is the login-evidence fallback and only applies when the
    // row carries NO membership.
    expect(sql).toContain("l.membership_id IS NULL");
    expect(sql).toContain("a.user_id::text = l.user_id");
    // Both paths are ambiguity-safe: exactly one match or no match at all.
    expect(sql.match(/HAVING count\(\*\) = 1/g)).toHaveLength(2);
    // The canonical owner rule: the membership owns the login, the agent's own
    // user is the fallback.
    expect(sql).toContain("COALESCE(m.user_id::text, am.user_id, au.user_id, l.user_id)");
  });

  it("uses ONE canonical resolved-agency expression in the filter, projection and agency join", () => {
    const where = buildAccessLogWhere({ agency_id: "agency-1" });
    const built = buildAccessLogReadQuery(
      { agency_id: "agency-1" },
      { page: 1, limit: 25 },
    );

    // The Account filter finds the SAME account the row projects. These are
    // deliberately the same exported SQL string, so they cannot drift.
    expect(where.sql).toBe(`WHERE ${ACCESS_LOG_RESOLVED_AGENCY_SQL} = $1`);
    expect(where.params).toEqual(["agency-1"]);
    expect(built.sql).toContain(
      `${ACCESS_LOG_RESOLVED_AGENCY_SQL}::text AS agency_id`,
    );
    expect(built.sql).toContain(`ag.id = ${ACCESS_LOG_RESOLVED_AGENCY_SQL}`);

    // One projection + one agency join + one WHERE predicate.
    expect(built.sql.split(ACCESS_LOG_RESOLVED_AGENCY_SQL)).toHaveLength(4);

    // The list count is the same filter over the same joins.
    const count = buildAccessLogCountQuery({ agency_id: "agency-1" });
    expect(count.sql).toContain(`${ACCESS_LOG_RESOLVED_AGENCY_SQL} = $1`);
    expect(count.params).toEqual(["agency-1"]);
  });

  it("resolves a membership-owned row to its account while keeping the recorded account authoritative", () => {
    const built = buildAccessLogReadQuery({}, { page: 1, limit: 25 });

    // The recorded agency wins. Only when it is absent do the membership,
    // membership-owned agent and login-user branches resolve the account.
    expect(ACCESS_LOG_RESOLVED_AGENCY_SQL).toBe(
      "COALESCE(l.agency_id, m.agency_id, am.agency_id, au.agency_id)",
    );
    expect(built.sql).toContain("a.membership_id = l.membership_id");
    expect(built.sql).toContain("min(a.agency_id::text)::uuid AS agency_id");
    expect(built.sql).toContain("LEFT JOIN app.memberships m ON m.id = l.membership_id");
  });

  it("resolves a login-only user row to its account", () => {
    const built = buildAccessLogReadQuery({}, { page: 1, limit: 25 });

    expect(built.sql).toContain("WHERE l.membership_id IS NULL");
    expect(built.sql).toContain("m2.user_id::text = l.user_id");
    expect(built.sql).toContain("min(c.agency_id)::uuid AS agency_id");
  });

  it("leaves an ambiguous membership or user resolution unattributed", () => {
    const built = buildAccessLogReadQuery({}, { page: 1, limit: 25 });

    // Both LATERAL branches use the same exactly-one guard as the agent
    // resolution. More than one candidate produces no branch row, so both the
    // agent and its account stay NULL instead of being guessed.
    expect(built.sql.match(/HAVING count\(\*\) = 1/g)).toHaveLength(2);
  });

  it("projects the resolved agent id and name, not the raw nullable column", async () => {
    sharedQueryMock.mockResolvedValue({ rows: [] });

    await accessLogs.findMany({}, { page: 1, limit: 25 });

    const rowQuery = sharedQueryMock.mock.calls
      .map((call) => (call as unknown as [string])[0])
      .find((sql) => sql.includes("SELECT l.id::text"));
    expect(rowQuery).toBeDefined();
    expect(rowQuery).toContain("COALESCE(am.id, au.id, l.agent_id::text) AS agent_id");
    expect(rowQuery).toContain("COALESCE(u.name, '') AS agent_name");
    expect(rowQuery).not.toContain("COALESCE(u.name, u2.name, '') AS agent_name");
  });
});
