import { beforeEach, describe, expect, it, vi } from "vitest";

interface MockClient {
  query: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
}

const poolState = vi.hoisted(() => ({
  client: null as MockClient | null,
  connectCalls: 0,
}));

vi.mock("pg", () => {
  class Pool {
    on = vi.fn();
    connect = vi.fn(async () => {
      poolState.connectCalls += 1;
      return poolState.client;
    });
    query = vi.fn(async () => ({ rows: [] }));
    end = vi.fn(async () => undefined);
  }
  return { Pool };
});

const { readOnlyRepeatableReadTransaction, currentDatabaseTime } = await import("./db");

function makeClient(): MockClient {
  return {
    query: vi.fn(async () => ({ rows: [] })),
    release: vi.fn(),
  };
}

beforeEach(() => {
  poolState.connectCalls = 0;
  poolState.client = makeClient();
});

describe("readOnlyRepeatableReadTransaction", () => {
  it("opens a REPEATABLE READ READ ONLY transaction, commits and releases the client", async () => {
    const client = poolState.client as MockClient;
    const seen: unknown[] = [];
    const result = await readOnlyRepeatableReadTransaction(async (passed) => {
      seen.push(passed);
      return "done";
    });

    expect(result).toBe("done");
    expect(poolState.connectCalls).toBe(1);
    expect(seen).toEqual([client]);
    expect(client.query.mock.calls).toEqual([
      ["BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"],
      ["COMMIT"],
    ]);
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release.mock.calls[0]).toEqual([]);
  });

  it("rolls back and rethrows when the callback fails, releasing the client cleanly", async () => {
    const client = poolState.client as MockClient;
    const boom = new Error("risk read failed");

    await expect(
      readOnlyRepeatableReadTransaction(async () => {
        throw boom;
      }),
    ).rejects.toBe(boom);

    expect(client.query.mock.calls).toEqual([
      ["BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"],
      ["ROLLBACK"],
    ]);
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release.mock.calls[0]).toEqual([]);
  });

  it("rolls back when COMMIT fails and rethrows the commit error", async () => {
    const client = poolState.client as MockClient;
    const commitError = new Error("commit failed");
    client.query.mockImplementation(async (sql: string) => {
      if (sql === "COMMIT") throw commitError;
      return { rows: [] };
    });

    await expect(readOnlyRepeatableReadTransaction(async () => "ok")).rejects.toBe(commitError);

    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      "COMMIT",
      "ROLLBACK",
    ]);
    expect(client.release.mock.calls[0]).toEqual([]);
  });

  it("releases a poisoned client WITH the rollback error when the rollback itself fails", async () => {
    const client = poolState.client as MockClient;
    const callbackError = new Error("callback failed");
    const rollbackError = new Error("rollback failed");
    client.query.mockImplementation(async (sql: string) => {
      if (sql === "ROLLBACK") throw rollbackError;
      return { rows: [] };
    });

    await expect(
      readOnlyRepeatableReadTransaction(async () => {
        throw callbackError;
      }),
    ).rejects.toBe(callbackError);

    expect(client.release).toHaveBeenCalledTimes(1);
    const released = client.release.mock.calls[0][0];
    expect(released).toBeInstanceOf(Error);
    expect((released as Error).message).toBe("rollback failed");
  });

  it("wraps a non-Error rollback rejection in an Error for the poisoned release", async () => {
    const client = poolState.client as MockClient;
    client.query.mockImplementation(async (sql: string) => {
      if (sql === "ROLLBACK") throw "not an error object";
      return { rows: [] };
    });

    await expect(
      readOnlyRepeatableReadTransaction(async () => {
        throw new Error("callback failed");
      }),
    ).rejects.toThrow("callback failed");

    const released = client.release.mock.calls[0][0];
    expect(released).toBeInstanceOf(Error);
    expect((released as Error).message).toBe("not an error object");
  });
});

describe("currentDatabaseTime", () => {
  it("returns a Date value parsed by the driver as-is", async () => {
    const client = poolState.client as MockClient;
    const now = new Date("2026-12-19T12:00:00.000Z");
    client.query.mockResolvedValue({ rows: [{ now }] });

    const result = await currentDatabaseTime(client as never);

    expect(result).toBe(now);
    expect(client.query).toHaveBeenCalledWith("SELECT now() AS now", []);
  });

  it("parses a string timestamp from the database", async () => {
    const client = poolState.client as MockClient;
    client.query.mockResolvedValue({ rows: [{ now: "2026-12-19T15:47:41.012Z" }] });

    const result = await currentDatabaseTime(client as never);

    expect(result).toBeInstanceOf(Date);
    expect(result.toISOString()).toBe("2026-12-19T15:47:41.012Z");
  });

  it("throws when the database returns no row", async () => {
    const client = poolState.client as MockClient;
    client.query.mockResolvedValue({ rows: [] });

    await expect(currentDatabaseTime(client as never)).rejects.toThrow(
      "Database time could not be read",
    );
  });

  it("throws when the database returns an unparseable value", async () => {
    const client = poolState.client as MockClient;
    client.query.mockResolvedValue({ rows: [{ now: "not-a-timestamp" }] });

    await expect(currentDatabaseTime(client as never)).rejects.toThrow(
      "Database time could not be read",
    );
  });
});
