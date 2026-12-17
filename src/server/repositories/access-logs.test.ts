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

import { appendAccessLog } from "./access-logs";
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
