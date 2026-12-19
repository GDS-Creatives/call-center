import { Pool, PoolClient } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 20 });

pool.on("error", (err) => {
  console.error("Unexpected database pool error:", err);
});

export async function query<T>(
  text: string,
  params?: unknown[],
  client?: PoolClient,
): Promise<T[]> {
  const result = client
    ? await client.query(text, params)
    : await pool.query(text, params);
  return result.rows as T[];
}

export async function queryOne<T>(
  text: string,
  params?: unknown[],
  client?: PoolClient,
): Promise<T | null> {
  const rows = await query<T>(text, params, client);
  return rows[0] ?? null;
}

export async function transaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Read-only REPEATABLE READ transaction.
 *
 * Agent 360 derives risk signals from several evidence readers (access
 * retention, webhook deliveries). Those counts must all come from ONE database
 * snapshot, so the risk read runs inside one REPEATABLE READ READ ONLY
 * transaction. The canonical aggregate readers accept this `PoolClient`.
 *
 * The transaction can never commit a write: the database enforces READ ONLY.
 */
export async function readOnlyRepeatableReadTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let releaseError: Error | null = null;
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      // A failed rollback can leave a poisoned client: release it WITH the
      // error so node-postgres destroys the connection instead of reusing it.
      releaseError =
        rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
    }
    throw error;
  } finally {
    if (releaseError) client.release(releaseError);
    else client.release();
  }
}

/**
 * The database's own transaction time (`now()`), the ONE `as_of` the Agent 360
 * risk rules receive. It is deliberately not the browser clock and not a
 * process clock.
 */
export async function currentDatabaseTime(client: PoolClient): Promise<Date> {
  const row = await queryOne<{ now: Date | string }>("SELECT now() AS now", [], client);
  const value = row?.now;
  if (value instanceof Date) return value;
  const parsed = new Date(String(value ?? ""));
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("Database time could not be read");
  }
  return parsed;
}

export { pool };
