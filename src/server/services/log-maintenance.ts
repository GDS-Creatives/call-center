import { createHash } from "node:crypto";
import { pool, query, queryOne } from "@/server/db";
import { notifications } from "@/server/repositories/notifications";
import { systemSettings } from "@/server/repositories/system-settings";

/**
 * Phase E5 — log retention, partition maintenance and the storage guard.
 *
 * THE RULE
 * --------
 * Access and webhook evidence is kept for 180 days by default, configurable in
 * `app.system_settings` under `logs.retention_days`. The daily worker:
 *
 *   1. CREATES the missing monthly partitions for `app.access_logs` and
 *      `app.webhook_events` — the current month plus a few ahead, so a new
 *      month never has to create its own partition under load. Each created
 *      partition also gets the statement-level TRUNCATE guard, because
 *      PostgreSQL clones ROW triggers to a new partition but NOT statement
 *      triggers (the E1 review finding; migration 0081/0082 apply the same
 *      guard from the catalog for the partitions they create).
 *   2. DROPS the partitions that are ENTIRELY older than the retention window.
 *      Dropping a partition is a metadata operation, not a million-row delete.
 *   3. PURGES the ONE partition that straddles the cut-off (the "boundary
 *      partition") through the migration-0098 SECURITY DEFINER function. The
 *      function is the only DML path allowed to delete evidence rows, and it
 *      deletes only rows strictly older than the cut-off, only while it has
 *      announced itself to the row guard with a transaction-local setting
 *      (the same pattern migration 0088 uses for the wallet re-stitch).
 *   4. READS `pg_total_relation_size` for the log tables (via
 *      `pg_partition_tree`, so every leaf partition's heap + indexes + TOAST
 *      are counted) and emits an outbox alert at 70% of a configured budget
 *      (`app.system_settings`, key `logs.storage_budget_bytes`).
 *
 * WHY A CONFIGURED BUDGET IS THE DENOMINATOR
 * ------------------------------------------
 * PostgreSQL does not expose the host's free disk space. There is therefore
 * NO denominator unless an administrator configures one. Without a budget the
 * monitor reports an explicit "not configured" state (`budget_configured:
 * false`, `percentage: null`) and NEVER emits an alert: a percentage invented
 * from nothing would cry wolf or hide a full disk.
 *
 * EVERY STEP IS IDEMPOTENT
 * ------------------------
 * Partition creation is `if not exists`; the guard install only fires when
 * the trigger is missing; a partition is dropped only once; the boundary
 * purge deletes only rows older than the cut-off; the storage alert carries a
 * deterministic id derived from the UTC day, so a repeated run writes nothing
 * twice. An advisory lock serialises overlapping worker instances (the same
 * try-lock pattern as `runCallMaintenance`).
 */

export const LOG_EVIDENCE_TABLES = ["access_logs", "webhook_events"] as const;
export type LogEvidenceTable = (typeof LOG_EVIDENCE_TABLES)[number];

/** The `app.system_settings` keys this module owns. */
export const LOG_RETENTION_SETTING_KEY = "logs.retention_days";
export const LOG_STORAGE_BUDGET_SETTING_KEY = "logs.storage_budget_bytes";

/** The retention default and its accepted integer range (days). */
export const DEFAULT_LOG_RETENTION_DAYS = 180;
export const MIN_LOG_RETENTION_DAYS = 1;
export const MAX_LOG_RETENTION_DAYS = 3650;

/**
 * How many months after the current one the worker creates ahead of now.
 * The migrations seed the current month + the next three; the worker keeps
 * that window filled forever.
 */
export const LOG_PARTITION_LOOKAHEAD_MONTHS = 3;

/** The storage alert threshold — 70% of the configured budget. */
export const LOG_STORAGE_ALERT_THRESHOLD_PERCENT = 70;
export const LOG_STORAGE_ALERT_TOPIC = "logs.storage_alert";

/**
 * The outbox addressee sentinel for the platform-only storage alert.
 *
 * `app.outbox` rows without a personal addressee are shown to every agency
 * viewer (`findForViewer`). "platform-admin" matches no user id, so only a
 * platform admin (who sees every outbox row) is shown this notice — the same
 * trick the funding sweep uses when it has no real addressee.
 */
export const LOG_STORAGE_ALERT_ADDRESSEE = "platform-admin";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Advisory-lock key that serialises the maintenance sweep across worker
 * instances (pg-boss does not coordinate scheduled jobs across instances).
 * An arbitrary stable int8 key ("logsM").
 */
const LOG_MAINTENANCE_LOCK_KEY = 0x6c6f6773_4d;

/** Per-table guard objects, mirroring migrations 0081 and 0082 exactly. */
interface PartitionGuard {
  /** Anchored regex for the table's monthly partitions (never a LIKE — `_` is a wildcard). */
  pattern: string;
  /** The statement-level TRUNCATE trigger name on the parent/partitions. */
  trigger: string;
  /** The TRUNCATE guard function the trigger executes. */
  fn: string;
}

const PARTITION_GUARDS: Record<LogEvidenceTable, PartitionGuard> = {
  access_logs: {
    pattern: "^access_logs_[0-9]{4}_[0-9]{2}$",
    trigger: "access_logs_no_truncate_trg",
    fn: "app.access_logs_no_truncate()",
  },
  webhook_events: {
    pattern: "^webhook_events_[0-9]{4}_[0-9]{2}$",
    trigger: "webhook_events_no_truncate_trg",
    fn: "app.webhook_events_no_truncate()",
  },
};

/** The SECURITY DEFINER purge functions installed by migration 0098. */
export const LOG_PURGE_FUNCTIONS: Record<LogEvidenceTable, string> = {
  access_logs: "app.purge_access_logs_before",
  webhook_events: "app.purge_webhook_events_before",
};

/* ------------------------------------------------------------------------- */
/* Partition arithmetic — UTC months, matching the migrations' DO blocks.     */
/* ------------------------------------------------------------------------- */

export interface LogPartitionWindow {
  table: LogEvidenceTable;
  /** e.g. `access_logs_2027_01` */
  name: string;
  /** Lower bound (inclusive), ISO-8601 UTC. */
  start: string;
  /** Upper bound (exclusive), ISO-8601 UTC. */
  end: string;
}

export function monthStartUtc(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

export function addUtcMonths(month: Date, offset: number): Date {
  return new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + offset, 1));
}

export function logPartitionName(table: LogEvidenceTable, month: Date): string {
  const start = monthStartUtc(month);
  return `${table}_${start.getUTCFullYear()}_${String(start.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function logPartitionWindow(table: LogEvidenceTable, month: Date): LogPartitionWindow {
  const start = monthStartUtc(month);
  const end = addUtcMonths(start, 1);
  return {
    table,
    name: logPartitionName(table, start),
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

/**
 * Parse a partition's month from its relname. Returns null for anything that
 * is not exactly `<table>_YYYY_MM` with a real month — the same anchored
 * shape the catalog regex uses, so an index or a future naming change is
 * never mistaken for a partition.
 */
export function parseLogPartitionName(
  table: LogEvidenceTable,
  relname: string,
): LogPartitionWindow | null {
  const match = new RegExp(`^${table}_(\\d{4})_(\\d{2})$`).exec(relname);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || month < 1 || month > 12) return null;
  return logPartitionWindow(table, new Date(Date.UTC(year, month - 1, 1)));
}

/** `create table if not exists … partition of … for values from (…) to (…)`. */
export function createLogPartitionSql(window: LogPartitionWindow): string {
  return (
    `create table if not exists app.${window.name} ` +
    `partition of app.${window.table} ` +
    `for values from ('${window.start}') to ('${window.end}')`
  );
}

/**
 * The statement-level TRUNCATE guard for ONE partition. PostgreSQL clones ROW
 * triggers to a new partition but NOT statement triggers, so a partition
 * without this would let `TRUNCATE app.access_logs_2027_01` bypass the guard
 * (the E1 review finding). Idempotent: drop-if-exists then create.
 */
export function logPartitionGuardSqls(table: LogEvidenceTable, partition: string): string[] {
  if (parseLogPartitionName(table, partition) === null) {
    throw new Error(`Refusing to guard an unrecognised ${table} partition name: ${partition}`);
  }
  const guard = PARTITION_GUARDS[table];
  return [
    `drop trigger if exists ${guard.trigger} on app.${partition}`,
    `create trigger ${guard.trigger} before truncate on app.${partition} ` +
      `for each statement execute function ${guard.fn}`,
  ];
}

/** `drop table if exists app.<partition>` — the metadata-only retention drop. */
export function dropLogPartitionSql(table: LogEvidenceTable, partition: string): string {
  if (parseLogPartitionName(table, partition) === null) {
    throw new Error(`Refusing to drop an unrecognised ${table} partition name: ${partition}`);
  }
  return `drop table if exists app.${partition}`;
}

export interface LogPartitionClassification {
  /** Entirely older than the cut-off: drop the whole partition. */
  drop: LogPartitionWindow[];
  /** Straddles the cut-off: purge rows older than the cut-off, keep the partition. */
  boundary: LogPartitionWindow[];
  /** Entirely inside the window: untouched. */
  keep: LogPartitionWindow[];
}

/**
 * Classify partitions against the retention cut-off.
 *
 *   end <= cut-off           -> DROP     (no row in it is inside the window)
 *   start < cut-off < end    -> BOUNDARY (purge rows with created_at < cut-off)
 *   otherwise                -> KEEP
 *
 * A partition starting exactly at the cut-off has no row older than it, and a
 * partition ending exactly at the cut-off is entirely older — so `<=` on the
 * drop test and strict inequalities on the boundary test are exact.
 */
export function classifyLogPartitions(
  partitions: LogPartitionWindow[],
  cutoff: Date,
): LogPartitionClassification {
  const cutoffMs = cutoff.getTime();
  const result: LogPartitionClassification = { drop: [], boundary: [], keep: [] };
  for (const partition of partitions) {
    const start = Date.parse(partition.start);
    const end = Date.parse(partition.end);
    if (end <= cutoffMs) result.drop.push(partition);
    else if (start < cutoffMs && cutoffMs < end) result.boundary.push(partition);
    else result.keep.push(partition);
  }
  return result;
}

/* ------------------------------------------------------------------------- */
/* Settings: retention days and the storage budget.                           */
/* ------------------------------------------------------------------------- */

export interface LogRetentionResolution {
  days: number;
  source: "configured" | "default";
}

/**
 * Validate `logs.retention_days`. A sane integer in [1, 3650] is accepted;
 * ANYTHING else — missing, non-numeric, fractional, < 1, absurdly large —
 * falls back to the 180-day default rather than silently keeping evidence
 * forever or deleting it immediately.
 */
export function resolveRetentionDays(raw: unknown): LogRetentionResolution {
  let value: number | null = null;
  if (typeof raw === "number") value = raw;
  else if (typeof raw === "string" && raw.trim() !== "") value = Number(raw);
  if (
    value !== null &&
    Number.isInteger(value) &&
    value >= MIN_LOG_RETENTION_DAYS &&
    value <= MAX_LOG_RETENTION_DAYS
  ) {
    return { days: value, source: "configured" };
  }
  return { days: DEFAULT_LOG_RETENTION_DAYS, source: "default" };
}

export function parseRetentionDays(raw: unknown): number {
  return resolveRetentionDays(raw).days;
}

/**
 * Validate `logs.storage_budget_bytes`: a positive safe integer number of
 * bytes (or a numeric string). Anything else means "not configured" — there
 * is no denominator, so the monitor reports that honestly and never alerts.
 */
export function parseStorageBudgetBytes(raw: unknown): number | null {
  let value: number | null = null;
  if (typeof raw === "number") value = raw;
  else if (typeof raw === "string" && raw.trim() !== "") value = Number(raw);
  if (value === null || !Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}

/* ------------------------------------------------------------------------- */
/* Storage status (the API route and the worker both read this one builder).  */
/* ------------------------------------------------------------------------- */

export interface LogStorageTableSize {
  table: LogEvidenceTable;
  bytes: number;
}

export interface LogStorageStatus {
  tables: LogStorageTableSize[];
  total_bytes: number;
  /** The configured budget, or null when none is configured. */
  budget_bytes: number | null;
  budget_configured: boolean;
  /** Used percentage of the budget, or null when no budget is configured. */
  percentage: number | null;
  threshold_percent: number;
  /** True only when a budget IS configured and usage is at/above 70%. */
  alert: boolean;
  retention_days: number;
  retention_source: "configured" | "default";
  checked_at: string;
}

export function evaluateLogStorageBudget(
  totalBytes: number,
  budgetBytes: number | null,
): { percentage: number | null; alert: boolean } {
  if (budgetBytes === null || budgetBytes <= 0) return { percentage: null, alert: false };
  const percentage = Math.round((totalBytes / budgetBytes) * 1000) / 10;
  // Cross-multiplied so the 70% boundary is exact (no floating-point edge).
  const alert = totalBytes * 100 >= budgetBytes * LOG_STORAGE_ALERT_THRESHOLD_PERCENT;
  return { percentage, alert };
}

function coerceBytes(raw: unknown): number {
  const value = typeof raw === "string" ? Number(raw) : raw;
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : 0;
}

export function buildLogStorageStatus(input: {
  sizes: Partial<Record<LogEvidenceTable, number | string>>;
  budgetRaw: unknown;
  retentionRaw: unknown;
  checkedAt?: Date;
}): LogStorageStatus {
  const tables: LogStorageTableSize[] = LOG_EVIDENCE_TABLES.map((table) => ({
    table,
    bytes: coerceBytes(input.sizes[table]),
  }));
  const totalBytes = tables.reduce((sum, entry) => sum + entry.bytes, 0);
  const budgetBytes = parseStorageBudgetBytes(input.budgetRaw);
  const { percentage, alert } = evaluateLogStorageBudget(totalBytes, budgetBytes);
  const retention = resolveRetentionDays(input.retentionRaw);
  return {
    tables,
    total_bytes: totalBytes,
    budget_bytes: budgetBytes,
    budget_configured: budgetBytes !== null,
    percentage,
    threshold_percent: LOG_STORAGE_ALERT_THRESHOLD_PERCENT,
    alert,
    retention_days: retention.days,
    retention_source: retention.source,
    checked_at: (input.checkedAt ?? new Date()).toISOString(),
  };
}

/**
 * The size query. `pg_partition_tree` walks each partitioned log table
 * (including every partition, whatever its name) and `pg_total_relation_size`
 * counts each leaf partition's heap + indexes + TOAST. Summing the leaves is
 * the total the log evidence actually occupies.
 */
export const LOG_STORAGE_SIZE_SQL = `select t.name as table_name,
       coalesce(sum(pg_total_relation_size(p.relid)), 0)::bigint as total_bytes
  from (values ('access_logs'), ('webhook_events')) as t(name)
  cross join lateral pg_partition_tree(('app.' || t.name)::regclass) as p
 where p.isleaf
 group by t.name
 order by t.name`;

interface LogStorageSizeRow {
  table_name: string;
  total_bytes: string | number;
}

async function readLogStorageStatus(checkedAt?: Date): Promise<LogStorageStatus> {
  const [sizeRows, budgetRaw, retentionRaw] = await Promise.all([
    query<LogStorageSizeRow>(LOG_STORAGE_SIZE_SQL),
    systemSettings.get(LOG_STORAGE_BUDGET_SETTING_KEY),
    systemSettings.get(LOG_RETENTION_SETTING_KEY),
  ]);
  const sizes: Partial<Record<LogEvidenceTable, number>> = {};
  for (const row of sizeRows) {
    if (row.table_name === "access_logs" || row.table_name === "webhook_events") {
      sizes[row.table_name] = Number(row.total_bytes ?? 0);
    }
  }
  return buildLogStorageStatus({ sizes, budgetRaw, retentionRaw, checkedAt });
}

/** Read-only storage status for the admin log centre's storage panel. */
export async function getLogStorageStatus(): Promise<LogStorageStatus> {
  return readLogStorageStatus();
}

/* ------------------------------------------------------------------------- */
/* The outbox alert at 70% of the configured budget.                         */
/* ------------------------------------------------------------------------- */

/**
 * Deterministic UUID for one day's storage alert. The id is derived from the
 * UTC day, so a repeated run on the same day is a no-op (`ON CONFLICT (id) DO
 * NOTHING`), while a still-full store raises a fresh notice the next day.
 */
export function logStorageAlertId(dayUtc: string): string {
  const hex = createHash("sha256")
    .update(`logs-storage-alert:${dayUtc}`)
    .digest("hex")
    .slice(0, 32)
    .split("");
  // RFC 4122 version 5 + variant bits, so the id is a well-formed UUID.
  hex[12] = "5";
  hex[16] = ["8", "9", "a", "b"][parseInt(hex[16], 16) % 4];
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 ? String(Math.round(value)) : value.toFixed(value >= 10 ? 1 : 2);
  return `${rounded} ${units[unit]}`;
}

/**
 * Write the storage alert ONCE for the given UTC day. No budget, no alert:
 * the function returns false when the status is not over a configured budget.
 */
export async function emitLogStorageAlert(
  status: LogStorageStatus,
  dayUtc: string,
): Promise<boolean> {
  if (!status.alert || status.budget_bytes === null || status.percentage === null) return false;
  try {
    const row = await notifications.createOnce({
      id: logStorageAlertId(dayUtc),
      topic: LOG_STORAGE_ALERT_TOPIC,
      agencyId: null,
      payload: {
        total_bytes: status.total_bytes,
        budget_bytes: status.budget_bytes,
        percentage: status.percentage,
        threshold_percent: status.threshold_percent,
        retention_days: status.retention_days,
        message:
          `Log evidence storage is at ${status.percentage}% of its configured budget ` +
          `(${formatBytes(status.total_bytes)} of ${formatBytes(status.budget_bytes)}). ` +
          `Retention is ${status.retention_days} days.`,
        href: "/dashboard/admin/logs",
        userId: LOG_STORAGE_ALERT_ADDRESSEE,
      },
    });
    return row != null;
  } catch (error) {
    console.warn("[log-maintenance] storage alert write failed:", String(error).slice(0, 200));
    return false;
  }
}

/* ------------------------------------------------------------------------- */
/* The daily maintenance run.                                                 */
/* ------------------------------------------------------------------------- */

export interface LogPurgeCounts {
  access_logs: number;
  webhook_events: number;
}

export interface LogMaintenanceResult {
  /** True when another worker instance held the advisory lock. */
  skipped: boolean;
  retention_days: number;
  retention_source: "configured" | "default";
  cutoff: string | null;
  /** Partition names created by this run. */
  created: string[];
  /** Partition names (new or pre-existing) that received the TRUNCATE guard. */
  guarded: string[];
  /** Partition names dropped because they were entirely older than the cut-off. */
  dropped: string[];
  /** The boundary partition(s) purged through the SECURITY DEFINER function. */
  boundary: string[];
  purged: LogPurgeCounts;
  storage: LogStorageStatus | null;
  alert_sent: boolean;
}

interface PartitionCatalogRow {
  relname: string;
  has_truncate_guard: boolean;
}

/**
 * The catalog read. Lists the table's partitions with an anchored regex (NOT
 * a LIKE, whose `_` wildcard also matches the partition indexes) and reports
 * whether each partition carries the statement-level TRUNCATE guard.
 */
export const LOG_PARTITION_CATALOG_SQL = `select c.relname,
       exists (
         select 1
           from pg_trigger t
          where t.tgrelid = c.oid
            and t.tgname = $2::text
            and not t.tgisinternal
       ) as has_truncate_guard
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'app'
   and c.relispartition
   and c.relname ~ $1::text
 order by c.relname`;

async function listLogPartitions(table: LogEvidenceTable): Promise<PartitionCatalogRow[]> {
  const guard = PARTITION_GUARDS[table];
  return query<PartitionCatalogRow>(LOG_PARTITION_CATALOG_SQL, [guard.pattern, guard.trigger]);
}

/** The database's own transaction time — the ONE clock the cut-off is derived from. */
async function readDatabaseNow(): Promise<Date> {
  const row = await queryOne<{ now: Date | string }>("SELECT now() AS now");
  const value = row?.now;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  const parsed = new Date(String(value ?? ""));
  if (Number.isNaN(parsed.getTime())) throw new Error("Database time could not be read");
  return parsed;
}

async function maintainLogs(nowOverride?: Date): Promise<LogMaintenanceResult> {
  const now = nowOverride ?? (await readDatabaseNow());
  const retentionRaw = await systemSettings.get(LOG_RETENTION_SETTING_KEY);
  const retention = resolveRetentionDays(retentionRaw);
  const cutoff = new Date(now.getTime() - retention.days * DAY_MS);

  const created: string[] = [];
  const guarded: string[] = [];
  const dropped: string[] = [];
  const boundary: string[] = [];
  const purged: LogPurgeCounts = { access_logs: 0, webhook_events: 0 };

  const lookaheadWindows = (table: LogEvidenceTable): LogPartitionWindow[] => {
    const month = monthStartUtc(now);
    const windows: LogPartitionWindow[] = [];
    for (let offset = 0; offset <= LOG_PARTITION_LOOKAHEAD_MONTHS; offset += 1) {
      windows.push(logPartitionWindow(table, addUtcMonths(month, offset)));
    }
    return windows;
  };

  for (const table of LOG_EVIDENCE_TABLES) {
    // 1. CREATE the missing monthly partitions ahead of now (idempotent).
    const existing = await listLogPartitions(table);
    const existingNames = new Set(existing.map((row) => row.relname));
    const windows = lookaheadWindows(table);
    const createdHere = new Set<string>();
    for (const window of windows) {
      if (existingNames.has(window.name)) continue;
      await query(createLogPartitionSql(window));
      created.push(window.name);
      createdHere.add(window.name);
    }

    // 2. GUARD every partition: the newly created ones (PostgreSQL clones ROW
    //    triggers to them, not the statement TRUNCATE trigger) and any
    //    existing partition whose guard is missing.
    const needGuard = new Set<string>(createdHere);
    for (const row of existing) {
      if (row.has_truncate_guard !== true) needGuard.add(row.relname);
    }
    for (const partition of [...needGuard].sort()) {
      if (parseLogPartitionName(table, partition) === null) continue;
      for (const sql of logPartitionGuardSqls(table, partition)) {
        await query(sql);
      }
      guarded.push(partition);
    }

    // 3. CLASSIFY the existing partitions against the cut-off.
    const parsedPartitions: LogPartitionWindow[] = [];
    for (const row of existing) {
      const parsed = parseLogPartitionName(table, row.relname);
      if (parsed) parsedPartitions.push(parsed);
    }
    const classes = classifyLogPartitions(parsedPartitions, cutoff);

    // 4. DROP the partitions entirely older than the retention window.
    for (const window of classes.drop) {
      await query(dropLogPartitionSql(table, window.name));
      dropped.push(window.name);
    }

    // 5. PURGE the boundary partition's rows older than the cut-off through
    //    the migration-0098 SECURITY DEFINER function. After the drops above,
    //    the boundary partition is the ONLY remaining partition that can hold
    //    rows older than the cut-off; the row guard still refuses any row at
    //    or after the cut-off.
    if (classes.boundary.length > 0) {
      for (const window of classes.boundary) boundary.push(window.name);
      const rows = await query<{ deleted: string | number }>(
        `select ${LOG_PURGE_FUNCTIONS[table]}($1::timestamptz) as deleted`,
        [cutoff.toISOString()],
      );
      purged[table] = Number(rows[0]?.deleted ?? 0) || 0;
    }
  }

  // 6. STORAGE monitor + the 70% outbox alert (no budget = no denominator =
  //    no alert; the status reports budget_configured: false honestly).
  const storage = await readLogStorageStatus(now);
  const alertSent = await emitLogStorageAlert(storage, now.toISOString().slice(0, 10));

  return {
    skipped: false,
    retention_days: retention.days,
    retention_source: retention.source,
    cutoff: cutoff.toISOString(),
    created,
    guarded,
    dropped,
    boundary,
    purged,
    storage,
    alert_sent: alertSent,
  };
}

/**
 * The daily log maintenance run.
 *
 * Serialised across worker instances with a Postgres advisory lock (try-lock
 * -> skip if another instance holds it), the same pattern as
 * `runCallMaintenance`. Every step is idempotent, so a skipped or repeated
 * run is harmless.
 */
export async function runLogMaintenance(
  options: { now?: Date } = {},
): Promise<LogMaintenanceResult> {
  const skipped = (): LogMaintenanceResult => ({
    skipped: true,
    retention_days: DEFAULT_LOG_RETENTION_DAYS,
    retention_source: "default",
    cutoff: null,
    created: [],
    guarded: [],
    dropped: [],
    boundary: [],
    purged: { access_logs: 0, webhook_events: 0 },
    storage: null,
    alert_sent: false,
  });

  const client = await pool.connect();
  try {
    const lock = await client.query<{ ok: boolean }>(
      "SELECT pg_try_advisory_lock($1) AS ok",
      [LOG_MAINTENANCE_LOCK_KEY],
    );
    if (lock.rows[0]?.ok !== true) {
      return skipped();
    }
    try {
      return await maintainLogs(options.now);
    } finally {
      await client
        .query("SELECT pg_advisory_unlock($1)", [LOG_MAINTENANCE_LOCK_KEY])
        .catch(() => undefined);
    }
  } finally {
    client.release();
  }
}
