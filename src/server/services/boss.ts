import { PgBoss } from "pg-boss";

/**
 * Single shared pg-boss client for the Next server process.
 *
 * Phase 1.1: the webhook hot path must not pay a `boss.start()` round trip
 * per call. start() opens connections and is only idempotent — not free.
 * This module starts once and reuses the promise across route-queue,
 * finalize-queue, and recording-store. A failed start clears the cache so
 * the next enqueue retries instead of caching a rejection forever.
 *
 * (The standalone worker in src/worker keeps its own client with
 * useListenNotify + poll tuning — different process, different needs.)
 */
let bossPromise: Promise<PgBoss> | null = null;

/** Minimal surface we need from pg-boss to install the guard. */
export interface BossErrorTarget {
  on?(event: "error", listener: (error: unknown) => void): unknown;
}

/**
 * pg-boss emits `error` whenever the Postgres connection drops (idle timeout,
 * pooler reset, network blip). Node treats an unhandled `error` event on an
 * EventEmitter as FATAL — it throws and tears the whole process down. That
 * turns a flaky database connection into a full app outage: the Next server
 * dies mid-request, the worker stops routing calls, and nothing restarts them.
 *
 * Installing a listener keeps the process alive and lets pg-boss's own pool
 * reconnect on the next poll. The event is still logged so a persistent
 * connection problem stays visible.
 */
export function attachBossErrorGuard(
  boss: BossErrorTarget,
  log: (message: string) => void = (message) => console.error(message),
): void {
  // The guard must never be the thing that crashes the process — a boss-like
  // object without `on` is simply left alone.
  if (typeof boss?.on !== "function") return;
  boss.on("error", (error: unknown) => {
    log(JSON.stringify({ event: "boss_error", error: describeBossError(error) }));
  });
}

/**
 * pg-boss emits a plain object (`{ message, stack, queue, worker }`), not an
 * Error instance — `String(error)` would log "[object Object]" and hide the
 * actual cause.
 */
export function describeBossError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const record = error as { message?: unknown; error?: unknown; queue?: unknown };
    const message = record.message ?? record.error;
    if (typeof message === "string" && message) return message;
    const queue = typeof record.queue === "string" ? ` (queue: ${record.queue})` : "";
    return `${JSON.stringify(error)}${queue}`;
  }
  return String(error);
}

export function sharedBoss(): Promise<PgBoss> {
  if (!bossPromise) {
    bossPromise = (async () => {
      const connectionString = process.env.DATABASE_URL;
      if (!connectionString) throw new Error("DATABASE_URL is required for job queue");
      const boss = new PgBoss({ connectionString, schema: "jobs" });
      attachBossErrorGuard(boss);
      await boss.start();
      return boss;
    })();
    bossPromise.catch(() => {
      bossPromise = null;
    });
  }
  return bossPromise;
}
