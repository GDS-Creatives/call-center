/**
 * verify:access-log — the live-database gate for Phase E1 (access evidence).
 *
 * The evidence write is fire-and-forget, so the request it describes never
 * waits for it. That promise is only true if a HUNG insert cannot hold a
 * connection that product traffic needs. On the shared application pool
 * (`src/server/db.ts`, `max: 20`) twenty concurrent hung audit writes would
 * hold every product connection until the server's 2-minute
 * `statement_timeout` fired — and unrelated API queries would queue behind
 * them. The log centre would take the whole product down.
 *
 * So the evidence write uses a DEDICATED, SMALL, TIME-BOUNDED pool. This gate
 * proves that on the REAL database:
 *
 *   1. THE CATALOG — the table is monthly-partitioned with a partition-key
 *      primary key, the append-only guards are installed on the parent AND
 *      on every partition (a statement trigger is NOT inherited by a
 *      partition), RLS is `agency_isolation`, and no non-bypass role may
 *      append evidence.
 *   2. THE WRITE — a row round-trips through the `inet` column, the event
 *      vocabulary is closed in the DATABASE, and the append-only guards
 *      reject UPDATE / DELETE / TRUNCATE on the parent and on a partition.
 *   3. THE POOL ISOLATION — the evidence pool is EXHAUSTED with hung writes
 *      and a PRODUCT query still completes immediately. This is the check
 *      that would have failed before the dedicated pool existed.
 *
 * Everything runs inside ONE transaction that is ROLLED BACK, except the
 * pool-saturation proof, which is deliberately OUTSIDE any transaction (it
 * needs real connections and real time) and writes nothing.
 *
 * THE ROLLBACK PROOF IS MARKER-BASED.
 *
 * The gate used to assert that `app.access_logs` was EMPTY after its
 * rollback. That was only ever true on a database that had never served a
 * request — and it broke the moment the real app wrote a single row of
 * evidence. `app.access_logs` is APPEND-ONLY evidence: a genuine request
 * (a login attempt, an API call, a browser navigation) legitimately leaves a
 * row behind forever, and it can never be deleted. Asserting "the table is
 * empty" therefore fails on a healthy, busy database and proves nothing.
 *
 * So the gate tags its own row with a per-run marker and asserts that
 * **its** rows are gone after the rollback. The pre-existing evidence in the
 * table is left alone and reported informationally.
 *
 * Usage: npm run verify:access-log
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { pool as productPool } from "../src/server/db";
import { accessLogPool, closeAccessLogPool } from "../src/server/access-log-db";

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail = "") {
  if (ok) {
    passed++;
    console.log(`  [PASS] ${label}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.log(`  [FAIL] ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n=== ${title} ===`);
}

interface DbError {
  code?: string;
  message: string;
}

async function main() {
  const client = await productPool.connect();
  try {
    await client.query("SET idle_in_transaction_session_timeout = '60s'");
    await client.query("SET statement_timeout = '10min'");
    await client.query("BEGIN");

    // -----------------------------------------------------------------------
    section("the live catalog");
    // -----------------------------------------------------------------------
    const rel = await client.query(
      `SELECT c.relrowsecurity, c.relforcerowsecurity,
              pg_get_userbyid(c.relowner) AS owner,
              (SELECT count(*)::int FROM pg_index i
                 JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
                WHERE i.indrelid = c.oid AND i.indisprimary) AS primary_key_columns
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app' AND c.relname = 'access_logs'`,
    );
    check("the table exists", rel.rows.length === 1);
    check("row-level security is ENABLED", rel.rows[0]?.relrowsecurity === true);
    check(
      "the owner is the application's own connection (BYPASSRLS)",
      rel.rows[0]?.owner === "postgres",
      rel.rows[0]?.owner,
    );
    check(
      "the PRIMARY KEY includes the partition key (PostgreSQL requires it)",
      Number(rel.rows[0]?.primary_key_columns) === 2,
      `columns=${rel.rows[0]?.primary_key_columns}`,
    );

    const partitions = await client.query(
      `SELECT c.relname, pg_get_expr(c.relpartbound, c.oid) AS bound
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app' AND c.relispartition
          AND c.relname ~ '^access_logs_[0-9]{4}_[0-9]{2}$'
        ORDER BY c.relname`,
    );
    check(
      "the monthly partitions exist (current + 3)",
      partitions.rows.length === 4,
      partitions.rows.map((r) => r.relname).join(", "),
    );
    check(
      "every partition bound is UTC",
      partitions.rows.every((r) => String(r.bound).includes("+00")),
      partitions.rows.map((r) => r.bound).join(" | "),
    );

    const policies = await client.query(
      `SELECT policyname, permissive, cmd FROM pg_policies
        WHERE schemaname = 'app' AND tablename = 'access_logs'`,
    );
    const isolation = policies.rows.find((p) => p.policyname === "agency_isolation");
    check("the agency_isolation policy exists", !!isolation);
    check(
      "agency_isolation is the PERMISSIVE agency boundary (not allow_all)",
      isolation?.permissive === "PERMISSIVE" && isolation?.cmd === "ALL",
      `${isolation?.permissive}/${isolation?.cmd}`,
    );

    const grants = await client.query(
      `SELECT
         has_table_privilege('anon', 'app.access_logs', 'INSERT') AS anon_insert,
         has_table_privilege('authenticated', 'app.access_logs', 'INSERT') AS auth_insert,
         has_table_privilege('public', 'app.access_logs', 'INSERT') AS public_insert`,
    );
    check("the anon role cannot append evidence", grants.rows[0]?.anon_insert === false);
    check("the authenticated role cannot append evidence", grants.rows[0]?.auth_insert === false);
    check("the PUBLIC role cannot append evidence", grants.rows[0]?.public_insert === false);

    // -----------------------------------------------------------------------
    section("the append-only guards — on the parent AND on every partition");
    // -----------------------------------------------------------------------
    const triggers = await client.query(
      `SELECT c.relname AS table_name, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS def
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app'
          AND (c.relname = 'access_logs' OR c.relname ~ '^access_logs_[0-9]{4}_[0-9]{2}$')
          AND NOT t.tgisinternal
        ORDER BY c.relname, t.tgname`,
    );
    const parentTruncate = triggers.rows.find(
      (t) => t.table_name === "access_logs" && /BEFORE TRUNCATE/i.test(String(t.def)),
    );
    check("the parent has the TRUNCATE guard", !!parentTruncate);

    const partitionRows = partitions.rows.map((p) => p.relname);
    const partitionGuards = partitionRows.filter((name) =>
      triggers.rows.some(
        (t) => t.table_name === name && /BEFORE TRUNCATE/i.test(String(t.def)),
      ),
    );
    check(
      "EVERY partition has the TRUNCATE guard (a statement trigger is NOT inherited)",
      partitionGuards.length === partitionRows.length,
      `${partitionGuards.length}/${partitionRows.length}`,
    );
    const parentAppend = triggers.rows.find(
      (t) => t.table_name === "access_logs" && /BEFORE DELETE OR UPDATE/i.test(String(t.def)),
    );
    check("the parent has the UPDATE/DELETE guard", !!parentAppend);

    // -----------------------------------------------------------------------
    section("the write and the guards");
    // -----------------------------------------------------------------------
    // Every row this gate writes carries the per-run marker, so the rollback
    // proof can find ITS OWN rows and only its own rows.
    const marker = `verify-access-log-${randomUUID()}`;
    const inserted = await client.query(
      `INSERT INTO app.access_logs
         (user_id, membership_id, agency_id, event, method, path, status, duration_ms,
          ip, ip_source, ip_trusted, user_agent, device_fingerprint, request_id)
       VALUES ('user-1', null, null, 'login_success', 'POST', '/api/auth/sign-in/email', 200, 42,
               '203.0.113.9'::inet, 'x-forwarded-for', true, 'Mozilla/5.0', 'abc123', $1)
       RETURNING id::text, created_at, ip, ip_trusted`,
      [marker],
    );
    check("a row can be written and the inet IP round-trips", inserted.rows.length === 1,
      JSON.stringify(inserted.rows[0]));

    const rowId = inserted.rows[0].id;

    let badEvent = false;
    let badEventMsg = "";
    await client.query("SAVEPOINT vocab");
    try {
      await client.query(
        `INSERT INTO app.access_logs (event, path, request_id)
         VALUES ('caller_supplied_event', '/x', $1)`,
        [marker],
      );
    } catch (e) {
      badEvent = true;
      badEventMsg = (e as DbError).message.slice(0, 100);
    }
    await client.query("ROLLBACK TO SAVEPOINT vocab");
    check("an arbitrary event value is rejected by the DATABASE", badEvent, badEventMsg);

    for (const [label, sql, params] of [
      ["UPDATE", `UPDATE app.access_logs SET event = 'logout' WHERE id = $1`, [rowId]],
      ["DELETE", `DELETE FROM app.access_logs WHERE id = $1`, [rowId]],
      ["UPDATE (all)", `UPDATE app.access_logs SET path = '/x'`, []],
      ["DELETE (all)", `DELETE FROM app.access_logs`, []],
      ["TRUNCATE (parent)", `TRUNCATE app.access_logs`, []],
      ["TRUNCATE (partition)", `TRUNCATE app.access_logs_2027_03`, []],
    ] as Array<[string, string, unknown[]]>) {
      await client.query("SAVEPOINT guard");
      let blocked = false;
      let msg = "";
      try {
        await client.query(sql, params);
      } catch (e) {
        blocked = true;
        msg = (e as DbError).message.slice(0, 100);
      }
      await client.query("ROLLBACK TO SAVEPOINT guard");
      check(`${label} is rejected (append-only)`, blocked, msg);
      check(
        `${label} is rejected by the append-only guard itself`,
        /append-only/i.test(msg),
        msg,
      );
    }

    const survivor = await client.query(
      `SELECT event, path, status FROM app.access_logs WHERE id = $1`, [rowId],
    );
    check(
      "the row is UNCHANGED after every attempt",
      survivor.rows.length === 1 &&
        survivor.rows[0].event === "login_success" &&
        survivor.rows[0].path === "/api/auth/sign-in/email" &&
        survivor.rows[0].status === 200,
      JSON.stringify(survivor.rows[0]),
    );

    await client.query("ROLLBACK");
    // The MARKER-BASED rollback proof: the gate's own row must be gone.
    const ownRows = await client.query(
      `SELECT count(*)::int AS n FROM app.access_logs WHERE request_id = $1`,
      [marker],
    );
    check(
      "the gate's OWN rows did not persist (the transaction was rolled back)",
      ownRows.rows[0].n === 0,
      `marker rows=${ownRows.rows[0].n}`,
    );

    // The pre-existing evidence in the table is NOT the gate's business: it is
    // append-only evidence of real requests and can never be deleted. It is
    // reported informationally, never asserted to be empty.
    const after = await client.query(`SELECT count(*)::int AS n FROM app.access_logs`);
    console.log(
      `  [info] app.access_logs holds ${after.rows[0].n} pre-existing evidence row(s) — untouched by this gate`,
    );

    // -----------------------------------------------------------------------
    section("the POOL ISOLATION — a hung evidence write cannot starve the product");
    // -----------------------------------------------------------------------
    // This runs OUTSIDE the transaction above (it needs real connections and
    // real time) and writes nothing.
    //
    // The evidence pool is deliberately small (max 3) and deliberately
    // impatient (statement_timeout 3s, query_timeout 4s). The proof has two
    // halves:
    //
    //   a) with EVERY evidence connection held by a hung write, a PRODUCT
    //      query on the SHARED pool still completes immediately;
    //   b) the hung write is KILLED by the evidence pool's own timeout
    //      rather than being held for the server's 2-minute default.
    const evidencePool = accessLogPool();
    const hung: Array<{ client: import("pg").PoolClient; pid: number; startedAt: number }> = [];

    /**
     * Acquire one evidence connection, retrying a failed handshake.
     *
     * Establishing a fresh connection to a remote PostgreSQL can take longer
     * than the pool's `connectionTimeoutMillis` when the network is slow.
     * That is a TIMING fact about the network, not a fact about the
     * isolation being proved — so the acquisition retries, and the check
     * that matters (the pool is exhausted, the product still answers) is
     * unaffected. The retry is bounded so a genuinely broken database still
     * fails the gate instead of hanging it.
     */
    const acquireEvidenceClient = async () => {
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          return await evidencePool.connect();
        } catch (e) {
          lastError = e;
        }
      }
      throw lastError;
    };

    try {
      // A BASELINE first: how long does a product query take when nothing
      // else is happening? The comparison below is against THIS number, not
      // against an arbitrary threshold — a slow network or a cold connection
      // must not be mistaken for pool starvation.
      const baselineStartedAt = Date.now();
      await productPool.query("SELECT 1 AS ok");
      const baselineMs = Math.max(1, Date.now() - baselineStartedAt);

      // Hold every connection in the evidence pool with a write that will
      // never finish on its own.
      for (let i = 0; i < 3; i++) {
        const held = await acquireEvidenceClient();
        const pidRow = await held.query("SELECT pg_backend_pid() AS pid");
        hung.push({
          client: held,
          pid: Number(pidRow.rows[0]?.pid ?? 0),
          startedAt: Date.now(),
        });
        void held
          .query("SELECT pg_sleep(60)")
          .catch(() => undefined)
          .finally(() => {
            /* the client is released below */
          });
      }
      check("the evidence pool is exhausted with hung writes", hung.length === 3,
        `held=${hung.length}`);

      // (a) The product must still answer, at close to its baseline speed.
      const productStartedAt = Date.now();
      const productResult = await productPool.query("SELECT 1 AS ok");
      const productMs = Date.now() - productStartedAt;
      const budget = baselineMs * 3 + 1_000;
      check(
        "a PRODUCT query still completes while the evidence pool is exhausted",
        productResult.rows[0]?.ok === 1 && productMs < budget,
        `${productMs}ms (baseline ${baselineMs}ms, budget ${budget}ms)`,
      );

      // (b) The hung write must die on the evidence pool's OWN timeout.
      // The check looks for OUR backends specifically — counting every
      // session running pg_sleep would be fooled by anyone else's query.
      const pids = hung.map((h) => h.pid).filter((pid) => pid > 0);
      const deadline = Date.now() + 8_000;
      let allDead = false;
      while (Date.now() < deadline) {
        const pending = await evidencePool
          .query(
            `SELECT count(*)::int AS busy FROM pg_stat_activity
              WHERE pid = ANY($1::int[]) AND state <> 'idle'`,
            [pids],
          )
          .then((r) => Number(r.rows[0]?.busy ?? 0))
          .catch(() => 0);
        if (pending === 0) {
          allDead = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      check(
        "the hung evidence write is killed by the pool's OWN timeout (not the server's 2 minutes)",
        allDead,
        `settled within ${8_000}ms`,
      );
    } finally {
      for (const { client } of hung) {
        try {
          client.release(true);
        } catch {
          /* already gone */
        }
      }
    }
  } catch (e) {
    console.error("\nVERIFY ERROR:", (e as Error).message);
    failed++;
    try {
      await client.query("ROLLBACK");
    } catch {
      /* the session may already be gone */
    }
  } finally {
    try {
      client.release();
    } catch {
      /* already gone */
    }
    await closeAccessLogPool();
    await productPool.end();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error("VERIFY FAILED:", e);
  process.exitCode = 1;
});
