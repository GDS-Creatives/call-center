import { describe, it, expect, vi, beforeEach } from "vitest";
import { EventEmitter } from "node:events";

const constructions: Array<{ connectionString: string; schema: string }> = [];
let starts = 0;
let failNextStart = false;

vi.mock("pg-boss", () => ({
  PgBoss: class extends EventEmitter {
    opts: unknown;
    constructor(opts: unknown) {
      super();
      constructions.push(opts as { connectionString: string; schema: string });
      this.opts = opts;
    }
    async start() {
      starts++;
      if (failNextStart) {
        failNextStart = false;
        throw new Error("connect failed");
      }
    }
    async send() {}
  },
}));

beforeEach(async () => {
  vi.resetModules();
  constructions.length = 0;
  starts = 0;
  failNextStart = false;
  process.env.DATABASE_URL = "postgres://test/db";
});

describe("sharedBoss (Phase 1.1)", () => {
  it("starts once and shares one client across queues", async () => {
    const { sharedBoss } = await import("./boss");
    const { enqueueRouteCall } = await import("./route-queue");
    const { enqueueFinalizeCall } = await import("./finalize-queue");

    await enqueueRouteCall("call-1");
    await enqueueFinalizeCall("call-1");
    await enqueueRouteCall("call-2");

    expect(constructions.length).toBe(1);
    expect(starts).toBe(1);
  });

  it("retries start after a failure instead of caching rejection", async () => {
    const { sharedBoss } = await import("./boss");
    failNextStart = true;
    await expect(sharedBoss()).rejects.toThrow("connect failed");
    const boss = await sharedBoss();
    expect(boss).toBeTruthy();
    expect(starts).toBe(2);
  });

  it("fails fast without DATABASE_URL", async () => {
    delete process.env.DATABASE_URL;
    const { sharedBoss } = await import("./boss");
    await expect(sharedBoss()).rejects.toThrow("DATABASE_URL");
  });
});

describe("pg-boss error guard", () => {
  it("keeps the process alive when pg-boss emits 'error'", async () => {
    const { sharedBoss } = await import("./boss");
    const boss = await sharedBoss();

    // Node treats an unhandled 'error' event as fatal — it throws and tears
    // the process down. A dropped Postgres connection must not take the whole
    // app with it.
    expect(() => boss.emit("error", new Error("Connection terminated unexpectedly"))).not.toThrow();
  });

  it("logs the failure so a persistent DB problem stays visible", async () => {
    const { attachBossErrorGuard } = await import("./boss");
    const target = new EventEmitter();
    const logged: string[] = [];
    attachBossErrorGuard(target, (message) => logged.push(message));

    target.emit("error", new Error("timeout exceeded when trying to connect"));

    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("boss_error");
    expect(logged[0]).toContain("timeout exceeded when trying to connect");
  });

  it("keeps the pg-boss error detail (pg-boss emits a plain object)", async () => {
    const { describeBossError } = await import("./boss");

    // pg-boss emits `{ message, stack, queue, worker }` — not an Error.
    expect(describeBossError({ message: "Connection terminated unexpectedly", queue: "expire-rtb-reservations" }))
      .toContain("Connection terminated unexpectedly");
    expect(describeBossError({ message: "boom", queue: "expire-rtb-reservations" })).not.toContain("[object Object]");
  });
});
