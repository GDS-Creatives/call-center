import { Pool } from "pg";

/**
 * THE EVIDENCE POOLS.
 *
 * WHY A SEPARATE POOL FOR EVIDENCE AT ALL
 * ---------------------------------------
 * Evidence writes are not product work. A HUNG evidence insert must never
 * hold a connection that product traffic needs: on the shared application
 * pool (`src/server/db.ts`, `max: 20`) twenty concurrent hung writes would
 * hold every product connection until the server's `statement_timeout`
 * (2 minutes) fired, and unrelated API queries would queue behind them. The
 * log centre could take the whole product down.
 *
 * So every evidence pool is deliberately SMALL and deliberately IMPATIENT:
 *
 *   - `max` — evidence is never worth more than a handful of connections.
 *   - `connectionTimeoutMillis` — a connection that cannot be handed out
 *     within a few seconds is a failure, not a queue. (It must be generous
 *     enough to ESTABLISH a fresh connection to a remote PostgreSQL; 2s was
 *     not, and the live gate failed on a slow handshake rather than on a
 *     real defect.)
 *   - `statement_timeout` — the server-side limit for this session. It
 *     OVERRIDES the database's 2-minute default, so a wedged insert dies in
 *     seconds instead of holding a connection for two minutes.
 *   - `query_timeout` — the client-side belt to the server-side braces: if
 *     the socket itself stalls, the client gives up.
 *   - `allowExitOnIdle` — an idle evidence pool must never keep a process
 *     (or a test run) alive.
 *
 * The failure mode is therefore: **the evidence is lost, the product is not.**
 * A dropped access row is a far smaller harm than a dead API.
 */

export interface EvidencePoolOptions {
  /** A short name used in the pool's error log. */
  name: string;
  /** How many connections this evidence pool may hold. */
  max: number;
  /** How long to wait for a connection before giving up. */
  connectTimeoutMs: number;
  /** The server-side statement limit for this pool's sessions. */
  statementTimeoutMs: number;
  /** The client-side query limit for this pool's sessions. */
  queryTimeoutMs: number;
}

/** Build an evidence pool with the given limits. */
export function createEvidencePool(options: EvidencePoolOptions): Pool {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: options.max,
    connectionTimeoutMillis: options.connectTimeoutMs,
    statement_timeout: options.statementTimeoutMs,
    query_timeout: options.queryTimeoutMs,
    idleTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });

  pool.on("error", (error) => {
    // An idle client died (a database restart, a network blip). The pool
    // replaces it; this must never take the process down.
    console.warn(
      `[${options.name}] evidence pool error:`,
      String(error).slice(0, 200),
    );
  });

  return pool;
}
