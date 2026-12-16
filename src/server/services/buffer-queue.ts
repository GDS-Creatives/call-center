import { sharedBoss } from "@/server/services/boss";
import { queryOne } from "@/server/db";
import type { PoolClient } from "pg";

/**
 * C7 — the buffer-crossing queue.
 *
 * The client's contract (docs/client/CLIENT_DECISIONS_2026-12-10.md §2):
 *
 *   "the 19 dollars will only be deducted from the wallet after the 30
 *    seconds crossed and the caller ID will be revealed"
 *
 * So the event has to happen **at the buffer crossing**, whether or not
 * anybody is looking at the screen. The job is scheduled with a DELAY of the
 * campaign's `buffer_seconds` from the moment the call connects, which is
 * the event itself — no polling, no scan.
 *
 * The work is idempotent (`ensureBufferCharge`), so a retry, a duplicated
 * worker, or a redelivered webhook can never charge twice. The worker's
 * periodic sweep is the SAFETY NET for a call whose job was never enqueued
 * (the queue was down at the moment the call connected).
 *
 * Uses the shared start-once boss (boss.ts) — the same one the finalize
 * queue uses.
 */

/** The queue name — must match the worker's `boss.work(...)` registration. */
export const BUFFER_CHARGE_QUEUE = "charge-buffer";

/** The default campaign buffer when the campaign has none (seconds). */
const DEFAULT_BUFFER_SECONDS = 30;

/**
 * Schedule the buffer-crossing charge for one call.
 *
 * The delay is measured from `connected_at` (the moment the call connected),
 * NOT from now — a webhook that arrives late still charges at the right
 * moment, and a webhook that arrives after the buffer already elapsed is
 * charged immediately (delay 0).
 *
 * The DELAY is APPROXIMATE: it is computed from the application server's
 * clock, which can drift from the database's. That is safe, because the
 * charge itself is decided by the DATABASE's clock (`buffer-boundary.ts`):
 * a job that fires early finds the buffer not yet elapsed, does nothing and
 * is re-enqueued; a job that fires late settles the same crossing. The money
 * can therefore never move before the database says the buffer elapsed.
 *
 * `client` lets the caller read the call inside its own transaction, so the
 * `connected_at` it just wrote is visible here. The JOB itself runs on the
 * worker's own connection, long after that transaction committed.
 */
export async function enqueueBufferCharge(
  callId: string,
  opts: { client?: PoolClient } = {},
): Promise<void> {
  const row = await queryOne<{
    buffer_seconds: number | null;
    connected_at: string | null;
  }>(
    `SELECT camp.buffer_seconds::int AS buffer_seconds,
            c.connected_at
       FROM app.calls c
       JOIN app.campaigns camp ON camp.id = c.campaign_id
      WHERE c.id = $1
        AND c.deleted_at IS NULL`,
    [callId],
    opts.client,
  );

  // No connected_at means the call never connected — nothing to charge.
  if (!row?.connected_at) return;

  // An EXPLICIT zero is a real buffer ("no buffer — reveal as soon as the
  // call connects"), not a missing value. Only a NULL falls back to the
  // default: treating 0 as "missing" delayed a zero-buffer campaign's charge
  // by 30 seconds, which is a contract violation for a campaign that asks
  // for no buffer at all.
  const bufferSeconds =
    row.buffer_seconds != null ? row.buffer_seconds : DEFAULT_BUFFER_SECONDS;
  const dueAtMs = new Date(row.connected_at).getTime() + bufferSeconds * 1000;
  const delay = Math.max(0, Math.ceil((dueAtMs - Date.now()) / 1000));

  const boss = await sharedBoss();
  await boss.sendAfter(
    BUFFER_CHARGE_QUEUE,
    { callId },
    { retryLimit: 3, retryDelay: 10 },
    delay,
  );
}
