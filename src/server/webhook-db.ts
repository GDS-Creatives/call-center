import type { Pool } from "pg";
import { createEvidencePool } from "@/server/evidence-db";

/**
 * THE DEDICATED WEBHOOK-EVIDENCE POOL.
 *
 * Webhook evidence is a DIFFERENT shape from access evidence:
 *
 *   - Access evidence is fire-and-forget and runs on EVERY request, so its
 *     pool is tiny (3 connections) and a failed write is a warning.
 *   - Webhook evidence is AWAITED — the delivery row must exist before the
 *     provider gets its response, because a provider that gets a 500 will
 *     REDELIVER and a provider that gets a 401 must have left evidence that
 *     the attempt happened. It is also rare (a handful of deliveries an
 *     hour, not a row per request).
 *
 * So this pool is slightly bigger (5 connections — a burst of simultaneous
 * deliveries must not serialise behind one another) and shares the same
 * impatient timeouts. The write is awaited but BOUNDED: a wedged evidence
 * insert dies in three seconds instead of holding a product connection for
 * two minutes, and the provider's response never waits on an unbounded
 * query.
 */
const WEBHOOK_POOL_MAX = 5;
const WEBHOOK_CONNECT_TIMEOUT_MS = 5_000;
const WEBHOOK_STATEMENT_TIMEOUT_MS = 3_000;
const WEBHOOK_QUERY_TIMEOUT_MS = 4_000;

let pool: Pool | null = null;

/** The webhook evidence pool, created on first use. */
export function webhookEvidencePool(): Pool {
  if (!pool) {
    pool = createEvidencePool({
      name: "webhook-log",
      max: WEBHOOK_POOL_MAX,
      connectTimeoutMs: WEBHOOK_CONNECT_TIMEOUT_MS,
      statementTimeoutMs: WEBHOOK_STATEMENT_TIMEOUT_MS,
      queryTimeoutMs: WEBHOOK_QUERY_TIMEOUT_MS,
    });
  }
  return pool;
}

/** The pool's configuration, exposed so the isolation can be asserted. */
export const WEBHOOK_POOL_LIMITS = {
  max: WEBHOOK_POOL_MAX,
  connectionTimeoutMillis: WEBHOOK_CONNECT_TIMEOUT_MS,
  statement_timeout: WEBHOOK_STATEMENT_TIMEOUT_MS,
  query_timeout: WEBHOOK_QUERY_TIMEOUT_MS,
} as const;

/** Close the evidence pool (tests and graceful shutdown). */
export async function closeWebhookEvidencePool(): Promise<void> {
  if (!pool) return;
  const closing = pool;
  pool = null;
  await closing.end().catch(() => undefined);
}
