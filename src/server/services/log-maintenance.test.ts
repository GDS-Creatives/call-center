import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Phase E5 — log retention, partition maintenance and the storage guard.
 *
 * Everything here is mocked: never opens PostgreSQL. The real database
 * behaviour (the row guard, the SECURITY DEFINER purge function, the
 * partition DDL) is exercised by the migration when applied — these tests
 * prove the SERVICE's decisions: which partition is dropped, which is purged,
 * which is untouched, that the partition SQL is idempotent and carries the
 * statement-level TRUNCATE guard, that the storage alert fires at 70% and
 * not below, that an unconfigured budget is an honest "not configured" with
 * no alert, and that invalid retention values fall back to 180 days.
 */

const h = vi.hoisted(() => {
  const state = {
    settings: new Map<string, unknown>(),
    calls: [] as Array<{ sql: string; params: unknown[] }>,
    clientQueryCalls: [] as string[],
    lockOk: true,
    release: vi.fn(),
    connect: vi.fn(),
    query: vi.fn(),
    queryOne: vi.fn(),
    createOnce: vi.fn(),
  };
  return state;
});

vi.mock("@/server/db", () => ({
  pool: { connect: (...args: unknown[]) => h.connect(...args) },
  query: (sql: string, params?: unknown[]) => h.query(sql, params ?? []),
  queryOne: (sql: string, params?: unknown[]) => h.queryOne(sql, params ?? []),
}));

vi.mock("@/server/repositories/system-settings", () => ({
  systemSettings: {
    get: async (key: string) => (h.settings.has(key) ? h.settings.get(key) : null),
  },
}));

vi.mock("@/server/repositories/notifications", () => ({
  notifications: {
    createOnce: (data: unknown) => h.createOnce(data),
  },
}));

import {
  DEFAULT_LOG_RETENTION_DAYS,
  LOG_RETENTION_SETTING_KEY,
  LOG_STORAGE_ALERT_ADDRESSEE,
  LOG_STORAGE_ALERT_THRESHOLD_PERCENT,
  LOG_STORAGE_ALERT_TOPIC,
  LOG_STORAGE_BUDGET_SETTING_KEY,
  LOG_STORAGE_SIZE_SQL,
  addUtcMonths,
  buildLogStorageStatus,
  classifyLogPartitions,
  createLogPartitionSql,
  dropLogPartitionSql,
  emitLogStorageAlert,
  evaluateLogStorageBudget,
  getLogStorageStatus,
  logPartitionGuardSqls,
  logPartitionName,
  logPartitionWindow,
  logStorageAlertId,
  monthStartUtc,
  parseLogPartitionName,
  parseStorageBudgetBytes,
  resolveRetentionDays,
  runLogMaintenance,
} from "./log-maintenance";

const NOW = "2026-12-20T03:00:00.000Z";
const CUTOFF_180 = "2026-06-23T03:00:00.000Z";

interface RunFixture {
  now?: string;
  accessPartitions?: string[];
  webhookPartitions?: string[];
  /** Partition names whose statement-level TRUNCATE guard is missing. */
  unguarded?: string[];
  sizes?: { access_logs: number; webhook_events: number };
  purgeCounts?: { access_logs: number; webhook_events: number };
  lockOk?: boolean;
}

function installDb(fixture: RunFixture = {}) {
  const now = new Date(fixture.now ?? NOW);
  const access = fixture.accessPartitions ?? [];
  const webhooks = fixture.webhookPartitions ?? [];
  const unguarded = new Set(fixture.unguarded ?? []);
  const sizes = fixture.sizes ?? { access_logs: 0, webhook_events: 0 };
  const purged = fixture.purgeCounts ?? { access_logs: 0, webhook_events: 0 };
  h.lockOk = fixture.lockOk ?? true;

  h.queryOne.mockImplementation(async (sql: string) => {
    if (sql.includes("SELECT now() AS now")) return { now };
    return null;
  });

  h.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
    h.calls.push({ sql, params });
    if (sql.includes("c.relispartition")) {
      const pattern = String(params[0] ?? "");
      const names = pattern.includes("access_logs") ? access : webhooks;
      return names.map((name) => ({
        relname: name,
        has_truncate_guard: !unguarded.has(name),
      }));
    }
    if (sql.includes("pg_partition_tree")) {
      return [
        { table_name: "access_logs", total_bytes: String(sizes.access_logs) },
        { table_name: "webhook_events", total_bytes: String(sizes.webhook_events) },
      ];
    }
    if (sql.includes("app.purge_access_logs_before")) {
      return [{ deleted: String(purged.access_logs) }];
    }
    if (sql.includes("app.purge_webhook_events_before")) {
      return [{ deleted: String(purged.webhook_events) }];
    }
    return [];
  });
}

function sqls(): string[] {
  return h.calls.map((call) => call.sql);
}

function callsMatching(needle: string) {
  return h.calls.filter((call) => call.sql.includes(needle));
}

beforeEach(() => {
  vi.clearAllMocks();
  h.settings.clear();
  h.calls.length = 0;
  h.clientQueryCalls.length = 0;
  h.lockOk = true;
  h.connect.mockImplementation(async () => ({
    query: async (sql: string) => {
      h.clientQueryCalls.push(sql);
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: h.lockOk }] };
      return { rows: [] };
    },
    release: h.release,
  }));
  h.createOnce.mockImplementation(async (data: { id: string }) => ({ id: data.id }));
  installDb();
});

/* ------------------------------------------------------------------------- */
/* Pure partition arithmetic                                                  */
/* ------------------------------------------------------------------------- */

describe("log partition arithmetic", () => {
  it("names partitions and UTC month bounds exactly like the migrations", () => {
    const window = logPartitionWindow("access_logs", new Date("2027-01-15T10:00:00.000Z"));
    expect(window.name).toBe("access_logs_2027_01");
    expect(window.start).toBe("2027-01-01T00:00:00.000Z");
    expect(window.end).toBe("2027-02-01T00:00:00.000Z");
    expect(logPartitionName("webhook_events", new Date("2026-12-31T23:59:59.000Z"))).toBe(
      "webhook_events_2026_12",
    );
  });

  it("rolls December into January across the year boundary", () => {
    const january = addUtcMonths(monthStartUtc(new Date("2026-12-20T03:00:00.000Z")), 1);
    expect(january.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(logPartitionName("access_logs", january)).toBe("access_logs_2027_01");
  });

  it("parses only exact <table>_YYYY_MM names and rejects indexes and bad months", () => {
    expect(parseLogPartitionName("access_logs", "access_logs_2026_06")?.start).toBe(
      "2026-06-01T00:00:00.000Z",
    );
    expect(parseLogPartitionName("access_logs", "access_logs_2026_06")?.end).toBe(
      "2026-07-01T00:00:00.000Z",
    );
    expect(parseLogPartitionName("access_logs", "access_logs_2026_13")).toBeNull();
    expect(parseLogPartitionName("access_logs", "access_logs_2026_6")).toBeNull();
    expect(parseLogPartitionName("access_logs", "access_logs_2026_06_agency_id_created_idx")).toBeNull();
    expect(parseLogPartitionName("access_logs", "webhook_events_2026_06")).toBeNull();
    expect(parseLogPartitionName("webhook_events", "access_logs_2026_06")).toBeNull();
  });

  it("builds idempotent DDL with literal UTC bounds", () => {
    const window = logPartitionWindow("access_logs", new Date("2027-01-01T00:00:00.000Z"));
    expect(createLogPartitionSql(window)).toBe(
      "create table if not exists app.access_logs_2027_01 partition of app.access_logs " +
        "for values from ('2027-01-01T00:00:00.000Z') to ('2027-02-01T00:00:00.000Z')",
    );
  });

  it("installs the statement-level TRUNCATE guard on a partition and refuses odd names", () => {
    expect(logPartitionGuardSqls("access_logs", "access_logs_2027_01")).toEqual([
      "drop trigger if exists access_logs_no_truncate_trg on app.access_logs_2027_01",
      "create trigger access_logs_no_truncate_trg before truncate on app.access_logs_2027_01 " +
        "for each statement execute function app.access_logs_no_truncate()",
    ]);
    expect(logPartitionGuardSqls("webhook_events", "webhook_events_2027_01")).toEqual([
      "drop trigger if exists webhook_events_no_truncate_trg on app.webhook_events_2027_01",
      "create trigger webhook_events_no_truncate_trg before truncate on app.webhook_events_2027_01 " +
        "for each statement execute function app.webhook_events_no_truncate()",
    ]);
    expect(() => logPartitionGuardSqls("access_logs", "access_logs_2026_06_idx")).toThrow(
      /unrecognised/,
    );
    expect(() => dropLogPartitionSql("access_logs", "access_logs_2026_06_idx")).toThrow(
      /unrecognised/,
    );
    expect(dropLogPartitionSql("access_logs", "access_logs_2026_05")).toBe(
      "drop table if exists app.access_logs_2026_05",
    );
  });

  it("classifies expired, boundary and kept partitions exactly", () => {
    const windows = [
      logPartitionWindow("access_logs", new Date("2026-05-01T00:00:00.000Z")), // ends 06-01 <= cutoff
      logPartitionWindow("access_logs", new Date("2026-06-01T00:00:00.000Z")), // straddles
      logPartitionWindow("access_logs", new Date("2026-07-01T00:00:00.000Z")), // keep
      logPartitionWindow("access_logs", new Date("2026-12-01T00:00:00.000Z")), // keep
    ];
    const cutoff = new Date(CUTOFF_180);
    const classes = classifyLogPartitions(windows, cutoff);
    expect(classes.drop.map((w) => w.name)).toEqual(["access_logs_2026_05"]);
    expect(classes.boundary.map((w) => w.name)).toEqual(["access_logs_2026_06"]);
    expect(classes.keep.map((w) => w.name)).toEqual([
      "access_logs_2026_07",
      "access_logs_2026_12",
    ]);

    // A partition ending EXACTLY at the cut-off is entirely older -> drop.
    const edge = classifyLogPartitions(
      [logPartitionWindow("access_logs", new Date("2026-05-01T00:00:00.000Z"))],
      new Date("2026-06-01T00:00:00.000Z"),
    );
    expect(edge.drop).toHaveLength(1);
    // A partition starting EXACTLY at the cut-off has no older row -> keep.
    const edgeStart = classifyLogPartitions(
      [logPartitionWindow("access_logs", new Date("2026-06-01T00:00:00.000Z"))],
      new Date("2026-06-01T00:00:00.000Z"),
    );
    expect(edgeStart.drop).toHaveLength(0);
    expect(edgeStart.boundary).toHaveLength(0);
    expect(edgeStart.keep).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------------- */
/* Settings validation                                                        */
/* ------------------------------------------------------------------------- */

describe("retention days setting", () => {
  it("defaults to 180 days and validates a sane integer range", () => {
    for (const bad of [undefined, null, "", 0, -1, -180, 3651, 99999, 1.5, "abc", "12.5", {}, []]) {
      expect(resolveRetentionDays(bad)).toEqual({
        days: DEFAULT_LOG_RETENTION_DAYS,
        source: "default",
      });
    }
    expect(resolveRetentionDays(90)).toEqual({ days: 90, source: "configured" });
    expect(resolveRetentionDays("90")).toEqual({ days: 90, source: "configured" });
    expect(resolveRetentionDays(1)).toEqual({ days: 1, source: "configured" });
    expect(resolveRetentionDays(3650)).toEqual({ days: 3650, source: "configured" });
  });

  it("parses the storage budget and treats a missing/invalid budget as not configured", () => {
    expect(parseStorageBudgetBytes(5_000_000_000)).toBe(5_000_000_000);
    expect(parseStorageBudgetBytes("5000000000")).toBe(5_000_000_000);
    for (const bad of [undefined, null, "", 0, -100, 1.5, "lots", Number.MAX_SAFE_INTEGER + 2, {}]) {
      expect(parseStorageBudgetBytes(bad)).toBeNull();
    }
  });
});

/* ------------------------------------------------------------------------- */
/* The daily run                                                              */
/* ------------------------------------------------------------------------- */

describe("runLogMaintenance", () => {
  it("drops the expired partition, purges the boundary partition and leaves the rest alone", async () => {
    installDb({
      accessPartitions: [
        "access_logs_2026_05",
        "access_logs_2026_06",
        "access_logs_2026_11",
        "access_logs_2026_12",
      ],
      webhookPartitions: [
        "webhook_events_2026_06",
        "webhook_events_2026_07",
        "webhook_events_2026_12",
      ],
      unguarded: ["access_logs_2026_11"],
      purgeCounts: { access_logs: 4, webhook_events: 2 },
    });

    const result = await runLogMaintenance();

    expect(result.skipped).toBe(false);
    expect(result.retention_days).toBe(180);
    expect(result.retention_source).toBe("default");
    expect(result.cutoff).toBe(CUTOFF_180);

    // Only the fully-expired partition was dropped.
    expect(result.dropped).toEqual(["access_logs_2026_05"]);
    const drops = callsMatching("drop table if exists");
    expect(drops.map((call) => call.sql)).toEqual(["drop table if exists app.access_logs_2026_05"]);

    // The boundary partition of each table was purged through the function.
    expect(result.boundary).toEqual(["access_logs_2026_06", "webhook_events_2026_06"]);
    const accessPurge = callsMatching("app.purge_access_logs_before");
    const webhookPurge = callsMatching("app.purge_webhook_events_before");
    expect(accessPurge).toHaveLength(1);
    expect(webhookPurge).toHaveLength(1);
    expect(accessPurge[0].sql).toBe("select app.purge_access_logs_before($1::timestamptz) as deleted");
    expect(accessPurge[0].params).toEqual([CUTOFF_180]);
    expect(webhookPurge[0].params).toEqual([CUTOFF_180]);
    expect(result.purged).toEqual({ access_logs: 4, webhook_events: 2 });

    // Nothing deletes rows directly: the ONLY delete is inside the 0098 function.
    expect(sqls().some((sql) => /^\s*delete\s+from\s+app\./i.test(sql))).toBe(false);

    // Missing partitions were created ahead of now, with exact UTC bounds.
    expect(result.created).toEqual([
      "access_logs_2027_01",
      "access_logs_2027_02",
      "access_logs_2027_03",
      "webhook_events_2027_01",
      "webhook_events_2027_02",
      "webhook_events_2027_03",
    ]);
    expect(sqls()).toContain(
      "create table if not exists app.access_logs_2027_01 partition of app.access_logs " +
        "for values from ('2027-01-01T00:00:00.000Z') to ('2027-02-01T00:00:00.000Z')",
    );
    // Existing partitions are never re-created.
    expect(sqls().some((sql) => sql.includes("create table if not exists app.access_logs_2026_12"))).toBe(false);

    // Every created partition — and the pre-existing unguarded one — gets the
    // statement-level TRUNCATE guard (PostgreSQL clones ROW triggers only).
    expect(result.guarded).toContain("access_logs_2027_01");
    expect(result.guarded).toContain("access_logs_2026_11");
    expect(result.guarded).toContain("webhook_events_2027_01");
    expect(result.guarded).not.toContain("access_logs_2026_12");
    expect(sqls()).toContain(
      "create trigger access_logs_no_truncate_trg before truncate on app.access_logs_2027_01 " +
        "for each statement execute function app.access_logs_no_truncate()",
    );
    expect(sqls()).toContain(
      "drop trigger if exists access_logs_no_truncate_trg on app.access_logs_2027_01",
    );
    expect(sqls()).toContain(
      "create trigger access_logs_no_truncate_trg before truncate on app.access_logs_2026_11 " +
        "for each statement execute function app.access_logs_no_truncate()",
    );
    expect(sqls()).toContain(
      "create trigger webhook_events_no_truncate_trg before truncate on app.webhook_events_2027_01 " +
        "for each statement execute function app.webhook_events_no_truncate()",
    );

    // The advisory lock was taken and released.
    expect(h.clientQueryCalls.some((sql) => sql.includes("pg_try_advisory_lock"))).toBe(true);
    expect(h.clientQueryCalls.some((sql) => sql.includes("pg_advisory_unlock"))).toBe(true);
    expect(h.release).toHaveBeenCalledTimes(1);
  });

  it("purges ONLY the table whose partition straddles the cut-off", async () => {
    // access_logs has no boundary partition (nothing older than the cut-off);
    // only webhook_events straddles it.
    installDb({
      accessPartitions: ["access_logs_2026_07", "access_logs_2026_12"],
      webhookPartitions: ["webhook_events_2026_06", "webhook_events_2026_12"],
    });

    const result = await runLogMaintenance();

    expect(result.boundary).toEqual(["webhook_events_2026_06"]);
    expect(callsMatching("app.purge_access_logs_before")).toHaveLength(0);
    expect(callsMatching("app.purge_webhook_events_before")).toHaveLength(1);
    expect(result.purged).toEqual({ access_logs: 0, webhook_events: 0 });
    expect(callsMatching("drop table if exists")).toHaveLength(0);
  });

  it("uses the configured retention window and falls back when the stored value is invalid", async () => {
    h.settings.set(LOG_RETENTION_SETTING_KEY, 90);
    installDb({ accessPartitions: ["access_logs_2026_12"] });
    const configured = await runLogMaintenance();
    expect(configured.retention_days).toBe(90);
    expect(configured.retention_source).toBe("configured");
    expect(configured.cutoff).toBe(
      new Date(Date.parse(NOW) - 90 * 24 * 60 * 60 * 1000).toISOString(),
    );

    h.settings.set(LOG_RETENTION_SETTING_KEY, 0);
    h.calls.length = 0;
    installDb({ accessPartitions: ["access_logs_2026_12"] });
    const fallenBack = await runLogMaintenance();
    expect(fallenBack.retention_days).toBe(180);
    expect(fallenBack.retention_source).toBe("default");
    expect(fallenBack.cutoff).toBe(CUTOFF_180);
  });

  it("skips the whole run when another worker instance holds the advisory lock", async () => {
    installDb({ lockOk: false, accessPartitions: ["access_logs_2026_05"] });

    const result = await runLogMaintenance();

    expect(result.skipped).toBe(true);
    expect(result.cutoff).toBeNull();
    expect(h.calls).toHaveLength(0);
    expect(h.createOnce).not.toHaveBeenCalled();
    expect(h.clientQueryCalls.some((sql) => sql.includes("pg_advisory_unlock"))).toBe(false);
    expect(h.release).toHaveBeenCalledTimes(1);
  });
});

/* ------------------------------------------------------------------------- */
/* Storage status + the 70% alert                                             */
/* ------------------------------------------------------------------------- */

describe("the storage guard", () => {
  it("fires at exactly 70% and not below", () => {
    expect(LOG_STORAGE_ALERT_THRESHOLD_PERCENT).toBe(70);
    expect(evaluateLogStorageBudget(700, 1000)).toEqual({ percentage: 70, alert: true });
    expect(evaluateLogStorageBudget(699, 1000)).toEqual({ percentage: 69.9, alert: false });
    expect(evaluateLogStorageBudget(1000, 1000)).toEqual({ percentage: 100, alert: true });
    expect(evaluateLogStorageBudget(2_000, 1000)).toEqual({ percentage: 200, alert: true });
  });

  it("is an honest not-configured state without a budget — no percentage, no alert", () => {
    expect(evaluateLogStorageBudget(999_999_999, null)).toEqual({ percentage: null, alert: false });
    const status = buildLogStorageStatus({
      sizes: { access_logs: 500, webhook_events: 500 },
      budgetRaw: null,
      retentionRaw: null,
      checkedAt: new Date(NOW),
    });
    expect(status.budget_configured).toBe(false);
    expect(status.budget_bytes).toBeNull();
    expect(status.percentage).toBeNull();
    expect(status.alert).toBe(false);
    expect(status.total_bytes).toBe(1000);
    expect(status.retention_days).toBe(180);
    expect(status.retention_source).toBe("default");
  });

  it("sums both log tables and reports the configured budget and percentage", () => {
    const status = buildLogStorageStatus({
      sizes: { access_logs: "1024", webhook_events: 2048 },
      budgetRaw: 2000,
      retentionRaw: 90,
      checkedAt: new Date(NOW),
    });
    expect(status.tables).toEqual([
      { table: "access_logs", bytes: 1024 },
      { table: "webhook_events", bytes: 2048 },
    ]);
    expect(status.total_bytes).toBe(3072);
    expect(status.budget_configured).toBe(true);
    expect(status.budget_bytes).toBe(2000);
    expect(status.percentage).toBe(153.6);
    expect(status.alert).toBe(true);
    expect(status.retention_days).toBe(90);
    expect(status.retention_source).toBe("configured");
    expect(status.checked_at).toBe(NOW);
  });

  it("emits ONE outbox alert at 70% with total bytes, budget and percentage in the payload", async () => {
    h.settings.set(LOG_STORAGE_BUDGET_SETTING_KEY, 1000);
    installDb({ sizes: { access_logs: 700, webhook_events: 0 } });

    const result = await runLogMaintenance();

    expect(result.storage?.alert).toBe(true);
    expect(result.storage?.percentage).toBe(70);
    expect(result.alert_sent).toBe(true);
    expect(h.createOnce).toHaveBeenCalledTimes(1);
    const data = h.createOnce.mock.calls[0][0] as {
      id: string;
      topic: string;
      agencyId: string | null;
      payload: Record<string, unknown>;
    };
    expect(data.id).toBe(logStorageAlertId("2026-12-20"));
    expect(data.topic).toBe(LOG_STORAGE_ALERT_TOPIC);
    expect(data.agencyId).toBeNull();
    expect(data.payload.total_bytes).toBe(700);
    expect(data.payload.budget_bytes).toBe(1000);
    expect(data.payload.percentage).toBe(70);
    expect(data.payload.threshold_percent).toBe(70);
    expect(data.payload.userId).toBe(LOG_STORAGE_ALERT_ADDRESSEE);
  });

  it("does NOT alert below 70%", async () => {
    h.settings.set(LOG_STORAGE_BUDGET_SETTING_KEY, 1000);
    installDb({ sizes: { access_logs: 699, webhook_events: 0 } });

    const result = await runLogMaintenance();

    expect(result.storage?.percentage).toBe(69.9);
    expect(result.storage?.alert).toBe(false);
    expect(result.alert_sent).toBe(false);
    expect(h.createOnce).not.toHaveBeenCalled();
  });

  it("does NOT alert when the budget is not configured, however large the store is", async () => {
    installDb({ sizes: { access_logs: 9_000_000_000, webhook_events: 9_000_000_000 } });

    const result = await runLogMaintenance();

    expect(result.storage?.budget_configured).toBe(false);
    expect(result.storage?.percentage).toBeNull();
    expect(result.storage?.alert).toBe(false);
    expect(result.alert_sent).toBe(false);
    expect(h.createOnce).not.toHaveBeenCalled();
  });

  it("emits nothing when the status is not over budget, even if called directly", async () => {
    const status = buildLogStorageStatus({
      sizes: { access_logs: 10, webhook_events: 10 },
      budgetRaw: 1000,
      retentionRaw: 180,
      checkedAt: new Date(NOW),
    });
    expect(await emitLogStorageAlert(status, "2026-12-20")).toBe(false);
    expect(h.createOnce).not.toHaveBeenCalled();
  });

  it("derives a deterministic UUID for the alert id, one per UTC day", () => {
    const id = logStorageAlertId("2026-12-20");
    expect(id).toBe(logStorageAlertId("2026-12-20"));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(logStorageAlertId("2026-12-21")).not.toBe(id);
  });

  it("getLogStorageStatus reads pg_total_relation_size via pg_partition_tree and the settings", async () => {
    h.settings.set(LOG_STORAGE_BUDGET_SETTING_KEY, 10_000);
    h.settings.set(LOG_RETENTION_SETTING_KEY, 90);
    installDb({ sizes: { access_logs: 4096, webhook_events: 8192 } });

    const status = await getLogStorageStatus();

    expect(LOG_STORAGE_SIZE_SQL).toContain("pg_total_relation_size(p.relid)");
    expect(LOG_STORAGE_SIZE_SQL).toContain("pg_partition_tree");
    expect(LOG_STORAGE_SIZE_SQL).toContain("where p.isleaf");
    expect(sqls()).toContain(LOG_STORAGE_SIZE_SQL);
    expect(status.total_bytes).toBe(12288);
    expect(status.percentage).toBe(122.9);
    expect(status.alert).toBe(true);
    expect(status.retention_days).toBe(90);
    expect(status.retention_source).toBe("configured");
    expect(h.createOnce).not.toHaveBeenCalled(); // read-only: never alerts
  });
});

/* ------------------------------------------------------------------------- */
/* Migration 0098 — the database half of the boundary                         */
/* ------------------------------------------------------------------------- */

describe("migration 0098 logs purge", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase", "migrations", "0098_logs_purge_and_partitions.sql"),
    "utf8",
  );

  it("installs one SECURITY DEFINER purge function per log table with a fixed search_path", () => {
    expect(sql).toContain("create or replace function app.purge_access_logs_before(p_before timestamptz)");
    expect(sql).toContain("create or replace function app.purge_webhook_events_before(p_before timestamptz)");
    expect(sql.match(/security definer/g)?.length).toBe(2);
    expect(sql.match(/set search_path = pg_catalog, pg_temp/g)?.length).toBe(2);
    expect(sql).toContain("returns bigint");
  });

  it("announces the purge with transaction-local settings and deletes only rows older than the cut-off", () => {
    expect(sql).toContain("perform set_config('app.logs_purge', 'on', true)");
    expect(sql).toContain("'app.logs_purge_before'");
    expect(sql).toContain("delete from app.access_logs where created_at < p_before");
    expect(sql).toContain("delete from app.webhook_events where created_at < p_before");
    expect(sql).toContain("if p_before is null then");
    expect(sql).toContain("if p_before > now() then");
    // The flag is reset on both the success and the error path.
    expect(sql).toContain("perform set_config('app.logs_purge', 'off', true)");
  });

  it("the row guards accept DELETE only with the flag, the cut-off and an older row — and never UPDATE", () => {
    expect(sql).toContain("create or replace function app.access_logs_append_only()");
    expect(sql).toContain("create or replace function app.webhook_events_append_only()");
    expect(sql).toContain("current_setting('app.logs_purge', true) is distinct from 'on'");
    expect(sql).toContain("if old.created_at >= v_purge_before::timestamptz then");
    expect(sql).toContain("raise exception 'access_logs is append-only: delete is not allowed'");
    expect(sql).toContain("raise exception 'webhook_events is append-only: delete is not allowed'");
    expect(sql).toContain("raise exception 'access_logs is append-only: % is not allowed', tg_op");
    expect(sql).toContain("raise exception 'webhook_events is append-only: % is not allowed', tg_op");
  });

  it("revokes EXECUTE from public/anon/authenticated and never touches the key table", () => {
    expect(sql).toContain(
      "revoke all on function app.purge_access_logs_before(timestamptz) from public, anon, authenticated;",
    );
    expect(sql).toContain(
      "revoke all on function app.purge_webhook_events_before(timestamptz) from public, anon, authenticated;",
    );
    expect(sql).not.toMatch(/(?:delete\s+from|update|insert\s+into)\s+app\.webhook_event_keys/i);
    expect(sql).not.toContain("truncate table");
    expect(sql).not.toContain("drop table");
  });

  it("is the next real migration: 0098 is NOT reserved and 0094/0096 stay reserved", () => {
    const checker = readFileSync(join(process.cwd(), "scripts", "check-migrations.cjs"), "utf8");
    expect(checker).not.toContain('"0098"');
    expect(checker).toContain('"0094"');
    expect(checker).not.toContain('"0095"'); // G4 landed 0095 on 2026-12-25
    expect(checker).toContain('"0096"');
  });
});
