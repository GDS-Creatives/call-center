import { Pool } from "pg";

/**
 * The DEDICATED access-evidence pool.
 *
 * WHY A SEPARATE POOL
 * -------------------
 * The evidence write is fire-and-forget: the request that it describes never
 * waits for it. That promise is only true if the write CANNOT take a
 * connection that product traffic needs. On the shared application pool
 * (`src/server/db.ts`, `max: 20`) a HUNG insert occupies a connection until
 * the server's `statement_timeout` (2 minutes) fires — so twenty concurrent
 * hung audit writes would hold every product connection for two minutes and
 * unrelated API queries would queue behind them. The log centre would take
 * the whole product down.
 *
 * So the evidence pool is deliberately small and deliberately impatient:
 *
 *   - `max: 3` — evidence is never worth more than three connections. If the
 *     pool is exhausted, the write waits for a free connection, then fails.
 *   - `connectionTimeoutMillis: 5000` — a connection that cannot be handed
 *     out within five seconds is a failure, not a queue. (It was 2000, which
 *     was too tight to ESTABLISH a fresh connection to a remote PostgreSQL:
 *     the live gate then failed on a slow handshake rather than on a real
 *     defect. Five seconds is still seconds — not the live database's
 *     two-minute `statement_timeout` — and the pool is still tiny.)
 *   - `statement_timeout: 3000` — the server-side limit for this session.
 *     It OVERRIDES the database's 2-minute default, so a wedged insert dies
 *     in three seconds instead of holding a connection for two minutes.
 *   - `query_timeout: 4000` — the client-side belt to the server-side
 *     braces: if the socket itself stalls, the client gives up.
 *   - `allowExitOnIdle: true` — an idle evidence pool must never keep a
 *     process (or a test run) alive.
 *
 * The failure mode is therefore: **the evidence is lost, the product is not.**
 * A dropped access row is a far smaller harm than a dead API.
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
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: ACCESS_LOG_POOL_MAX,
      connectionTimeoutMillis: ACCESS_LOG_CONNECT_TIMEOUT_MS,
      statement_timeout: ACCESS_LOG_STATEMENT_TIMEOUT_MS,
      query_timeout: ACCESS_LOG_QUERY_TIMEOUT_MS,
      idleTimeoutMillis: 10_000,
      allowExitOnIdle: true,
    });
    pool.on("error", (error) => {
      // An idle client died (a database restart, a network blip). The pool
      // replaces it; this must never take the process down.
      console.warn("[access-log] evidence pool error:", String(error).slice(0, 200));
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
