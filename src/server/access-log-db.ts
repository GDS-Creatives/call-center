import type { Pool } from "pg";
import { createEvidencePool } from "@/server/evidence-db";

/**
 * THE DEDICATED ACCESS-EVIDENCE POOL.
 *
 * The access-evidence write is fire-and-forget: the request that it
 * describes never waits for it. That promise is only true if the write CANNOT
 * take a connection that product traffic needs. See `src/server/evidence-db.ts`
 * for the full reasoning and the limits.
 *
 * `max: 3` — access evidence runs on EVERY request, so it is the highest
 * volume evidence write in the product. It is still never worth more than
 * three connections: if the pool is exhausted, the write waits for a free
 * connection, then fails.
 */
const ACCESS_LOG_POOL_MAX = 3;
const ACCESS_LOG_CONNECT_TIMEOUT_MS = 5_000;
const ACCESS_LOG_STATEMENT_TIMEOUT_MS = 3_000;
const ACCESS_LOG_QUERY_TIMEOUT_MS = 4_000;

let pool: Pool | null = null;

/**
 * The evidence pool, created on first use.
 *
 * It is lazy so that importing this module (in a test, or in a build that
 * never writes evidence) opens no connection at all.
 */
export function accessLogPool(): Pool {
  if (!pool) {
    pool = createEvidencePool({
      name: "access-log",
      max: ACCESS_LOG_POOL_MAX,
      connectTimeoutMs: ACCESS_LOG_CONNECT_TIMEOUT_MS,
      statementTimeoutMs: ACCESS_LOG_STATEMENT_TIMEOUT_MS,
      queryTimeoutMs: ACCESS_LOG_QUERY_TIMEOUT_MS,
    });
  }
  return pool;
}

/** The pool's configuration, exposed so the isolation can be asserted. */
export const ACCESS_LOG_POOL_LIMITS = {
  max: ACCESS_LOG_POOL_MAX,
  connectionTimeoutMillis: ACCESS_LOG_CONNECT_TIMEOUT_MS,
  statement_timeout: ACCESS_LOG_STATEMENT_TIMEOUT_MS,
  query_timeout: ACCESS_LOG_QUERY_TIMEOUT_MS,
} as const;

/** Close the evidence pool (tests and graceful shutdown). */
export async function closeAccessLogPool(): Promise<void> {
  if (!pool) return;
  const closing = pool;
  pool = null;
  await closing.end().catch(() => undefined);
}
