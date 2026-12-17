// Replay the Phase D money migrations against a FRESH pool shape.
//
// Why this script exists
// ----------------------
// The live database applied migration 0079 in its EARLIER (pre-hardening)
// revision, so the shipped 0079 file has never been run as written — and a
// fresh/staging database would run it against a pool shape that has never
// existed in production (two allocations in one enabled pool, one agent
// funded by two agencies, an over-allocated pool, a disabled pool).
//
// This script replays the whole chain the way a fresh database would meet
// it, and checks the money at every step:
//
//   1. the 0078-era trigger set (the broken AFTER ROW forward-fix + the
//      permissive guard) — this is the state of a database at 0079's time,
//   2. migration 0079 RUN VERBATIM (same statement splitter the migration
//      runner uses),
//   3. the money: conservation per agency and in total, every agent credit
//      paid for by an agency debit, the disabled pool's money still with
//      the agency, over-allocations capped at the pool balance,
//   4. the landmine: the backfill's multi-row inserts corrupted the running
//      balances under the 0078-era triggers (this is what 0088 exists for),
//   5. migration 0087's AFTER STATEMENT re-stitch (the shipped function and
//      trigger), which stops it happening again,
//   6. migration 0088's repair block RUN VERBATIM (extracted from the
//      migration file), which fixes the rows that were already written —
//      run UNDER the tightened guard, because that is the case the repair
//      used to fail on,
//   7. migration 0091's BEFORE TRUNCATE guard (the shipped file, verbatim),
//      which closes the last storage-level hole in the append-only ledger,
//   8. the final state: every running balance correct, money conserved, and
//      a further multi-row batch still correct under the tightened guard.
//
// It also proves the corrected 0079 refuses a reserved allocation key, takes
// its multi-pot locks in the global order, and writes every expected
// allocation credit/debit pair individually.
//
// DETERMINISM
// ------------
// The 0078-era corruption is NOT guaranteed by every fixture shape: with
// only TWO rows in a pot, the double count cancels when the random row ids
// happen to sort the other way round, so the check would fail at random.
// Every pot that is asserted to be corrupted therefore gets THREE rows
// from ONE statement — with three rows, at least one pair is always in
// ascending key order, so the corruption is unconditional.
//
// SAFETY: the replay itself runs inside ONE transaction that is ROLLED BACK at
// the end. The two-connection concurrency probe uses its own two bounded
// transactions and rolls both back. The live database is not changed.
//
// PRECONDITION: the database must already carry migrations 0078 + 0086 (the
// replay re-installs the 0078-era TRIGGERS itself, but it reuses the shipped
// trigger FUNCTIONS - `app.wallet_entries_running_balance_after_insert()` and
// `app.wallet_pot_lock()`). It is therefore a check for a database that has
// the D1/D2 schema, not a way to build one. It is deliberately NOT wired
// into CI: `verify:money` asserts live money facts (balances, totals) that
// only hold on the development database, and a CI database would have to be
// seeded to match before either suite could mean anything.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Pool } = require("pg");
const { splitStatements } = require(path.resolve(process.cwd(), "scripts/lib/split-statements.cjs"));

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let failures = 0;
function check(name, ok, detail) {
  const mark = ok ? "PASS" : "FAIL";
  if (!ok) failures++;
  console.log(`  [${mark}] ${name}${detail ? ` — ${detail}` : ""}`);
}

const readMigration = (file) =>
  fs.readFileSync(path.resolve(process.cwd(), "supabase/migrations", file), "utf8");

/**
 * Pull a marked block out of a migration file. `endMark === null` means
 * "to the end of the file". The SQL is taken VERBATIM — nothing is
 * re-written — so the checks exercise the shipped text.
 */
function block(sql, startMark, endMark) {
  const a = sql.indexOf(startMark);
  if (a === -1) throw new Error(`marker not found: ${startMark}`);
  if (endMark === null) return sql.slice(a).trim();
  const b = sql.indexOf(endMark, a);
  if (b === -1) throw new Error(`marker not found: ${endMark}`);
  return sql.slice(a, b).trim();
}

const client = await pool.connect();
try {
  // SESSION GUARDS. `idle_in_transaction_session_timeout` makes the SERVER
  // kill the backend if this client goes idle mid-transaction — a crashed
  // or killed client would otherwise leave the transaction open on the
  // server, holding ACCESS EXCLUSIVE locks on app.wallet_entries and the
  // suite advisory lock (which blocks every other money check AND the live
  // app's workers). This is not theoretical: a probe whose client was
  // killed mid-transaction left exactly that behind on the live database.
  // `statement_timeout` makes a stuck statement fail the gate instead of
  // hanging forever.
  await client.query("SET idle_in_transaction_session_timeout = '60s'");
  await client.query("SET statement_timeout = '10min'");
  await client.query("BEGIN");
  // The suite swaps triggers, so two instances must not race each other.
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["verify:money:suite"]);

  // -------------------------------------------------------------------------
  // Clean slate for the pool artefacts. The ledger's pool-migration rows are
  // removed (the no-delete trigger is disabled for this) and the archives are
  // emptied, so the replay sees exactly what a fresh database would show it.
  // -------------------------------------------------------------------------
  await client.query("ALTER TABLE app.wallet_entries DISABLE TRIGGER wallet_entries_no_delete_trg");
  await client.query("DELETE FROM app.wallet_entries WHERE provider_reference = 'pool-migration'");
  await client.query("DELETE FROM app.agency_wallets_archive");
  await client.query("DELETE FROM app.agency_wallet_allocations_archive");

  // The pool tables, exactly as migration 0046 created them.
  await client.query(
    `create table if not exists app.agency_wallets (
       agency_id uuid primary key references app.agencies(id) on delete cascade,
       balance_cents integer not null default 0 check (balance_cents >= 0),
       enabled boolean not null default false,
       updated_at timestamptz not null default now())`,
  );
  await client.query(
    `create table if not exists app.agency_wallet_allocations (
       id uuid primary key default gen_random_uuid(),
       agency_id uuid not null references app.agencies(id) on delete cascade,
       agent_id uuid not null references app.agents(id) on delete cascade,
       allocated_cents integer not null default 0 check (allocated_cents >= 0),
       updated_at timestamptz not null default now(),
       unique (agency_id, agent_id))`,
  );

  // -------------------------------------------------------------------------
  // DETERMINISTIC ROW IDS.
  //
  // The pot order is `(created_at, id)` and `created_at` is `now()` — the
  // TRANSACTION timestamp, so every row written by the replay shares one
  // timestamp and the tie-break is the row id. With `gen_random_uuid()` the
  // key order is random, and the 0078-era double count does NOT fire on
  // every key order (it can cancel out), so a corruption assertion built on
  // random ids is a coin flip.
  //
  // The id default is therefore replaced with a MONOTONIC sequence for the
  // duration of the replay, so the key order IS the insertion order. That is
  // the worst case for the AFTER ROW forward-fix — the row that fires first
  // adds its amount to every later row — and it makes the corruption
  // unconditional instead of probabilistic. The default is restored (the
  // whole transaction is rolled back anyway).
  // -------------------------------------------------------------------------
  await client.query(`create sequence if not exists app.replay_wallet_id_seq`);
  await client.query(`select setval('app.replay_wallet_id_seq', 1, false)`);
  await client.query(
    `alter table app.wallet_entries alter column id set default
       ('00000000-0000-4000-8000-' || lpad(nextval('app.replay_wallet_id_seq')::text, 12, '0'))::uuid`,
  );

  // -------------------------------------------------------------------------
  // The fixture — shapes a fresh/staging database could have.
  // -------------------------------------------------------------------------
  const mkAgency = async (tag) => {
    const r = await client.query(
      `insert into app.agencies (name, slug) values ($1, $2) returning id`,
      [`replay_${tag}`, `replay_${tag}_${Math.random().toString(36).slice(2, 10)}`],
    );
    return r.rows[0].id;
  };
  const mkAgent = async (agencyId) => {
    const r = await client.query(
      `insert into app.agents (agency_id, approval_status) values ($1, 'approved') returning id`,
      [agencyId],
    );
    return r.rows[0].id;
  };
  const mkPool = (agencyId, cents, enabled) =>
    client.query(
      `insert into app.agency_wallets (agency_id, balance_cents, enabled) values ($1, $2, $3)`,
      [agencyId, cents, enabled],
    );
  const mkAllocation = async (agencyId, agentId, cents) => {
    const r = await client.query(
      `insert into app.agency_wallet_allocations (agency_id, agent_id, allocated_cents)
       values ($1, $2, $3)
       returning id`,
      [agencyId, agentId, cents],
    );
    return r.rows[0].id;
  };

  // Agency 1: ONE enabled pool row, THREE allocations in it. The three
  // agency DEBITS land in ONE agency pot in ONE statement — the shape that
  // corrupts the running balances.
  const a1 = await mkAgency("a1");
  const a1x = [await mkAgent(a1), await mkAgent(a1), await mkAgent(a1)];
  await mkPool(a1, 60000, true);
  const a1Allocations = [];
  for (const agent of a1x) a1Allocations.push(await mkAllocation(a1, agent, 20000));

  // Agency 2: an enabled pool with no allocations (all the money stays).
  const a2 = await mkAgency("a2");
  await mkPool(a2, 50000, true);

  // Agency 3: a DISABLED pool with an allocation — the money must stay with
  // the agency (a disabled pool never counted toward a spendable balance).
  const a3 = await mkAgency("a3");
  const a3x = await mkAgent(a3);
  await mkPool(a3, 40000, false);
  await mkAllocation(a3, a3x, 15000);

  // Agencies 4, 5 and 6 fund the SAME agent. Three credits land in ONE
  // agent pot in ONE statement — the other corrupting shape.
  const a4 = await mkAgency("a4");
  const a5 = await mkAgency("a5");
  const a6 = await mkAgency("a6");
  const shared = await mkAgent(a4);
  await mkPool(a4, 25000, true);
  await mkPool(a5, 35000, true);
  await mkPool(a6, 45000, true);
  await mkAllocation(a4, shared, 10000);
  await mkAllocation(a5, shared, 20000);
  await mkAllocation(a6, shared, 30000);

  // Agency 7: an OVER-ALLOCATED pool (allocations > balance) — capped.
  const a7 = await mkAgency("a7");
  const a7x1 = await mkAgent(a7);
  const a7x2 = await mkAgent(a7);
  await mkPool(a7, 10000, true);
  await mkAllocation(a7, a7x1, 8000);
  await mkAllocation(a7, a7x2, 9000);

  // -------------------------------------------------------------------------
  // 0. Concurrency: the migration's multi-pot lock order cannot deadlock a
  //    conflicting application operation.
  //
  //    Connection A holds the exact global lock plan the corrected 0079
  //    takes: agency-funds locks (sorted), then AGENCY pot locks (sorted),
  //    then AGENT pot locks (sorted). Connection B performs the same kind of
  //    application operation in the same order. B must BLOCK on A's first
  //    lock, not deadlock, and must proceed after A releases. The lock and
  //    statement timeouts make a failure bounded — the test can never hang.
  // -------------------------------------------------------------------------
  console.log("\n=== replay: 0079's global lock order ===");
  {
    const lockA = await pool.connect();
    const lockB = await pool.connect();
    let aOpen = false;
    let bOpen = false;
    try {
      for (const c of [lockA, lockB]) {
        await c.query("SET idle_in_transaction_session_timeout = '60s'");
        await c.query("SET statement_timeout = '10min'");
      }

      const agencies = [a1, a4].sort();
      const agents = [
        { agencyId: a1, agentId: a1x[0] },
        { agencyId: a4, agentId: shared },
      ].sort((x, y) => (x.agentId < y.agentId ? -1 : x.agentId > y.agentId ? 1 : 0));

      const acquireGlobalPlan = async (c) => {
        for (const agencyId of agencies) {
          await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`agency-funds:${agencyId}`]);
        }
        for (const agencyId of agencies) {
          await c.query("select app.wallet_pot_lock($1, $2)", [agencyId, null]);
        }
        for (const target of agents) {
          await c.query("select app.wallet_pot_lock($1, $2)", [target.agencyId, target.agentId]);
        }
      };

      await lockA.query("BEGIN");
      aOpen = true;
      await acquireGlobalPlan(lockA);

      await lockB.query("BEGIN");
      bOpen = true;
      // These timeouts are deliberately GENEROUS. The check below is about
      // the lock ORDER — B must block on the migration's first global lock
      // and then proceed once it is released. A 3-second `lock_timeout` made
      // the check a race: on a loaded machine the observation loop plus the
      // release could take longer than the timeout, and PostgreSQL then
      // cancelled B's wait with "canceling statement due to lock timeout" —
      // a FLAKE that failed the gate without any money defect. The wait is
      // still bounded (the loop gives up after 2 seconds and the timeouts
      // below still stop a genuine deadlock), so the gate cannot hang.
      await lockB.query("SET LOCAL lock_timeout = '30s'");
      await lockB.query("SET LOCAL statement_timeout = '60s'");
      const bPid = (await lockB.query("select pg_backend_pid() as pid")).rows[0].pid;

      let bSettled = false;
      let bError = null;
      const bWork = (async () => {
        try {
          await acquireGlobalPlan(lockB);
          bSettled = true;
        } catch (e) {
          bError = e;
        }
      })();

      // Do not infer "blocked" from a timer alone. Wait until PostgreSQL
      // itself reports that B has an ungranted ADVISORY lock, then release A.
      let bWaitingOnAdvisory = false;
      for (let attempt = 0; attempt < 80; attempt++) {
        const waiting = await client.query(
          `select exists (
             select 1
               from pg_locks
              where pid = $1
                and locktype = 'advisory'
                and not granted
           ) as waiting`,
          [bPid],
        );
        if (waiting.rows[0].waiting) {
          bWaitingOnAdvisory = true;
          break;
        }
        if (bSettled || bError) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      check("a conflicting connection BLOCKS on the migration's first global lock",
        bWaitingOnAdvisory && !bSettled && bError === null,
        bError ? bError.message.slice(0, 160) : "PostgreSQL advisory-lock wait observed");

      await lockA.query("ROLLBACK");
      aOpen = false;
      await bWork;
      check("the conflicting connection PROCEEDS after the migration releases (no deadlock)",
        bSettled && bError === null,
        bError ? bError.message.slice(0, 160) : "lock plan acquired");

      await lockB.query("ROLLBACK");
      bOpen = false;
    } finally {
      let destroyA = false;
      let destroyB = false;
      if (aOpen) {
        try { await lockA.query("ROLLBACK"); } catch { destroyA = true; }
      }
      if (bOpen) {
        try { await lockB.query("ROLLBACK"); } catch { destroyB = true; }
      }
      lockA.release(destroyA);
      lockB.release(destroyB);
    }
  }

  // -------------------------------------------------------------------------
  // 1. The 0078-era trigger set — the state of a database at 0079's time.
  // -------------------------------------------------------------------------
  console.log("\n=== replay: 0078-era trigger set ===");
  await client.query(
    `create or replace function app.replay_permissive_guard()
       returns trigger language plpgsql as $$ begin return new; end; $$`,
  );
  await client.query(`drop trigger if exists wallet_entries_append_only_trg on app.wallet_entries`);
  await client.query(
    `create trigger wallet_entries_append_only_trg before update on app.wallet_entries
       for each row execute function app.replay_permissive_guard()`,
  );
  await client.query(`drop trigger if exists wallet_entries_restitch_after_statement_trg on app.wallet_entries`);
  await client.query(`drop trigger if exists wallet_entries_running_balance_after_insert_trg on app.wallet_entries`);
  await client.query(
    `create trigger wallet_entries_running_balance_after_insert_trg
       after insert on app.wallet_entries for each row
       execute function app.wallet_entries_running_balance_after_insert()`,
  );
  check("the 0078-era trigger set is installed", true);

  // -------------------------------------------------------------------------
  // 2. Migration 0079, VERBATIM.
  // -------------------------------------------------------------------------
  console.log("\n=== replay: migration 0079 (verbatim) ===");
  const m79 = readMigration("0079_single_pot_wallet.sql");

  // A reserved idempotency key must make the migration REFUSE, not silently
  // skip the allocation's credit and debit. The reserved row lives inside a
  // SAVEPOINT, so rolling the failed migration back also removes the row and
  // leaves the successful replay below with a clean fixture.
  await client.query("SAVEPOINT reserved_key_collision_test");
  const reservedKey = `pool_backfill_agent_${a1Allocations[0]}`;
  let collisionRefused = false;
  let collisionError = "";
  try {
    await client.query(
      `insert into app.wallet_entries
         (agency_id, agent_id, type, amount_cents, currency, idempotency_key, provider_reference)
       values ($1, $2, 'manual_adjustment', 1, 'USD', $3, 'reserved-key-test')`,
      [a1, a1x[0], reservedKey],
    );
    for (const stmt of splitStatements(m79)) await client.query(stmt);
  } catch (e) {
    const errorText = `${e.detail || ""} ${e.message || ""}`;
    collisionRefused = e.code === "23505" && errorText.includes(reservedKey);
    collisionError = `${e.code || "error"}: ${errorText.slice(0, 200)}`;
  }
  await client.query("ROLLBACK TO SAVEPOINT reserved_key_collision_test");
  await client.query("RELEASE SAVEPOINT reserved_key_collision_test");
  check("0079 REFUSES a reserved allocation idempotency key (no silent omission)",
    collisionRefused,
    collisionError || "migration unexpectedly succeeded");

  let ran79 = true, err79 = "";
  try {
    for (const stmt of splitStatements(m79)) await client.query(stmt);
  } catch (e) {
    ran79 = false;
    err79 = e.message;
  }
  check("migration 0079 runs end to end on a fresh pool", ran79, err79.slice(0, 200));
  if (!ran79) throw new Error(`0079 failed: ${err79}`);

  // -------------------------------------------------------------------------
  // 3. The money.
  // -------------------------------------------------------------------------
  console.log("\n=== replay: the money after 0079 ===");
  const credits = await client.query(
    `select agency_id, sum(amount_cents)::bigint as cents
       from app.wallet_entries
      where provider_reference = 'pool-migration' and agent_id is null
        and idempotency_key like 'pool_backfill_agency_%'
      group by agency_id`,
  );
  const creditMap = new Map(credits.rows.map((r) => [r.agency_id, Number(r.cents)]));
  check("agency 1 received its whole pool (60000)", creditMap.get(a1) === 60000, String(creditMap.get(a1)));
  check("agency 2 received its whole pool (50000)", creditMap.get(a2) === 50000, String(creditMap.get(a2)));
  check("agency 3 (DISABLED pool) kept its money (40000)", creditMap.get(a3) === 40000, String(creditMap.get(a3)));
  check("agency 4 received its whole pool (25000)", creditMap.get(a4) === 25000, String(creditMap.get(a4)));
  check("agency 5 received its whole pool (35000)", creditMap.get(a5) === 35000, String(creditMap.get(a5)));
  check("agency 6 received its whole pool (45000)", creditMap.get(a6) === 45000, String(creditMap.get(a6)));
  check("agency 7 received its whole pool (10000)", creditMap.get(a7) === 10000, String(creditMap.get(a7)));

  const agentCredits = await client.query(
    `select agency_id, agent_id, amount_cents::bigint as cents
       from app.wallet_entries
      where provider_reference = 'pool-migration' and agent_id is not null
        and idempotency_key like 'pool_backfill_agent_%'`,
  );
  const agentCredit = new Map(agentCredits.rows.map((r) => [`${r.agency_id}:${r.agent_id}`, Number(r.cents)]));
  check("agency 1's three agents were credited 20000 each",
    a1x.every((agent) => agentCredit.get(`${a1}:${agent}`) === 20000),
    a1x.map((agent) => String(agentCredit.get(`${a1}:${agent}`))).join(" "));
  check("the DISABLED pool's agent got NOTHING (the money stays with the agency)",
    !agentCredit.has(`${a3}:${a3x}`), String(agentCredit.get(`${a3}:${a3x}`) ?? "0"));
  check("the shared agent was credited from agency 4 (10000)", agentCredit.get(`${a4}:${shared}`) === 10000, String(agentCredit.get(`${a4}:${shared}`)));
  check("the shared agent was ALSO credited from agency 5 (20000)", agentCredit.get(`${a5}:${shared}`) === 20000, String(agentCredit.get(`${a5}:${shared}`)));
  check("the shared agent was ALSO credited from agency 6 (30000)", agentCredit.get(`${a6}:${shared}`) === 30000, String(agentCredit.get(`${a6}:${shared}`)));
  const overRows = agentCredits.rows.filter((r) => r.agency_id === a7);
  const overTotal = overRows.reduce((s, r) => s + Number(r.cents), 0);
  const overAllocations = { [a7x1]: 8000, [a7x2]: 9000 };
  check("the over-allocated pool credited exactly the pool balance (10000)", overTotal === 10000, String(overTotal));
  check("no credit exceeded its own allocation",
    overRows.every((r) => Number(r.cents) <= overAllocations[r.agent_id]),
    overRows.map((r) => `${r.cents}<=${overAllocations[r.agent_id]}`).join(" "));

  // The migration's proof is per allocation, not aggregate-only. Recompute
  // every expected allocation independently and require exactly one matching
  // agent credit plus one matching agency debit for each positive allocation
  // (and neither row for a zero-cent capped allocation).
  const perAllocation = await client.query(
    `with pools as (
       select agency_id, sum(balance_cents)::bigint as balance_cents
         from app.agency_wallets_archive
        where enabled = true and migration = '0079'
        group by agency_id
     ), ranked as (
       select awa.allocation_id as id,
              awa.agency_id,
              awa.agent_id,
              awa.allocated_cents,
              p.balance_cents,
              sum(awa.allocated_cents) over (
                partition by awa.agency_id
                order by awa.updated_at, awa.allocation_id
                rows unbounded preceding
              ) as cum_allocated
         from app.agency_wallet_allocations_archive awa
         join pools p on p.agency_id = awa.agency_id
        where awa.migration = '0079'
     ), share as (
       select id,
              agency_id,
              agent_id,
              least(
                greatest(allocated_cents, 0),
                greatest(balance_cents - (cum_allocated - allocated_cents), 0)
              ) as credit_cents
         from ranked
     ), actual as (
       select s.*,
              (select count(*) from app.wallet_entries w
                where w.idempotency_key = 'pool_backfill_agent_' || s.id::text) as credit_rows,
              (select count(*) from app.wallet_entries w
                where w.idempotency_key = 'pool_backfill_agent_' || s.id::text
                  and w.agency_id = s.agency_id
                  and w.agent_id = s.agent_id
                  and w.amount_cents = s.credit_cents) as exact_credit_rows,
              (select count(*) from app.wallet_entries w
                where w.idempotency_key = 'pool_backfill_transfer_' || s.id::text) as debit_rows,
              (select count(*) from app.wallet_entries w
                where w.idempotency_key = 'pool_backfill_transfer_' || s.id::text
                  and w.agency_id = s.agency_id
                  and w.agent_id is null
                  and w.amount_cents = -s.credit_cents) as exact_debit_rows
         from share s
     )
     select count(*)::int as bad
       from actual
      where credit_rows <> (case when credit_cents > 0 then 1 else 0 end)
         or exact_credit_rows <> (case when credit_cents > 0 then 1 else 0 end)
         or debit_rows <> (case when credit_cents > 0 then 1 else 0 end)
         or exact_debit_rows <> (case when credit_cents > 0 then 1 else 0 end)`,
  );
  check("EVERY expected allocation has exactly its credit and agency debit",
    perAllocation.rows[0].bad === 0,
    `${perAllocation.rows[0].bad} incomplete allocations`);

  const paid = await client.query(
    `select
       (select coalesce(sum(amount_cents),0) from app.wallet_entries
         where provider_reference = 'pool-migration' and agent_id is not null) as credits,
       (select coalesce(sum(amount_cents),0) from app.wallet_entries
         where provider_reference = 'pool-migration' and agent_id is null
           and idempotency_key like 'pool_backfill_transfer_%') as debits`,
  );
  check("every agent credit is paid for by an agency debit",
    Number(paid.rows[0].credits) + Number(paid.rows[0].debits) === 0,
    `credits=${paid.rows[0].credits} debits=${paid.rows[0].debits}`);

  const perAgency = await client.query(
    `select a.agency_id, a.pool_cents, coalesce(l.ledger_cents, 0) as ledger_cents
       from (
         select agency_id, sum(balance_cents)::bigint as pool_cents
           from app.agency_wallets_archive group by agency_id
       ) a
       left join (
         select agency_id, sum(amount_cents)::bigint as ledger_cents
           from app.wallet_entries
          where provider_reference = 'pool-migration' and agent_id is null
            and idempotency_key like 'pool_backfill_agency_%'
          group by agency_id
       ) l on l.agency_id = a.agency_id
      where a.pool_cents <> coalesce(l.ledger_cents, 0)`,
  );
  check("the pool money is conserved PER AGENCY", perAgency.rows.length === 0,
    `${perAgency.rows.length} agencies out of balance`);

  const grand = await client.query(
    `select (select coalesce(sum(balance_cents),0) from app.agency_wallets_archive)::bigint as archive,
            (select coalesce(sum(amount_cents),0) from app.wallet_entries
              where provider_reference = 'pool-migration')::bigint as ledger`,
  );
  check("the pool money is conserved IN TOTAL",
    Number(grand.rows[0].archive) === Number(grand.rows[0].ledger),
    `archive=${grand.rows[0].archive} ledger=${grand.rows[0].ledger}`);

  const poolGone = await client.query(
    `select to_regclass('app.agency_wallets') as w, to_regclass('app.agency_wallet_allocations') as a`,
  );
  check("the pool tables are dropped", poolGone.rows[0].w === null && poolGone.rows[0].a === null);

  // -------------------------------------------------------------------------
  // 4. The landmine: under the 0078-era triggers the backfill corrupted the
  //    running balances. This is what 0088 exists to repair.
  // -------------------------------------------------------------------------
  console.log("\n=== replay: the landmine 0078's triggers left behind ===");
  const mismatchCount = async (whereSql, params) => {
    // The window is computed over EVERY row of the pot and the filter is
    // applied AFTERWARDS — that is the authoritative definition the repair
    // uses. Filtering first would compute the window over a SUBSET of the
    // pot and report a false mismatch whenever a pot holds rows with
    // different provider_reference values.
    const r = await client.query(
      `select count(*)::int as bad from (
         select we.id, we.agency_id, we.agent_id, we.provider_reference, we.running_balance,
                sum(we.amount_cents) over (
                  partition by case when we.agent_id is not null then 'agent:' || we.agent_id::text
                                   else 'agency:' || we.agency_id::text end
                  order by we.created_at, we.id rows unbounded preceding) as expected
           from app.wallet_entries we) t
        where t.running_balance <> t.expected and (${whereSql})`,
      params,
    );
    return r.rows[0].bad;
  };
  const badAgencyPot = await mismatchCount(`agency_id = $1 and agent_id is null`, [a1]);
  check("the backfill corrupted the agency pot (three allocations, one pot)", badAgencyPot > 0,
    `${badAgencyPot} mismatched rows`);
  const badAgentPot = await mismatchCount(`agent_id = $1`, [shared]);
  check("the backfill corrupted the agent pot (one agent, three agencies)", badAgentPot > 0,
    `${badAgentPot} mismatched rows`);

  // -------------------------------------------------------------------------
  // 5. Migration 0087's re-stitch — the shipped function and trigger.
  // -------------------------------------------------------------------------
  console.log("\n=== replay: migration 0087's re-stitch ===");
  const m87 = readMigration("0087_wallet_entries_restitch.sql");
  const restitch87Fn = block(
    m87,
    "create or replace function app.wallet_entries_restitch_after_statement()",
    "drop trigger if exists wallet_entries_running_balance_after_insert_trg",
  );
  await client.query(restitch87Fn);
  await client.query(`drop trigger if exists wallet_entries_running_balance_after_insert_trg on app.wallet_entries`);
  await client.query(`drop trigger if exists wallet_entries_restitch_after_statement_trg on app.wallet_entries`);
  await client.query(
    `create trigger wallet_entries_restitch_after_statement_trg
       after insert on app.wallet_entries referencing new table as new_rows
       for each statement execute function app.wallet_entries_restitch_after_statement()`,
  );
  check("0087's re-stitch is installed", true);

  // A further multi-row batch must now be correct.
  await client.query(
    `insert into app.wallet_entries
       (agency_id, agent_id, type, amount_cents, currency, idempotency_key)
     select $1, null, 'manual_adjustment', v, 'USD', 'replay_again_' || v::text
       from (values (3000),(1000),(2000)) t(v)`,
    [a2],
  );
  const afterRestitch = await mismatchCount(`agency_id = $1 and agent_id is null`, [a2]);
  check("a further multi-row batch is correct under the re-stitch", afterRestitch === 0,
    `${afterRestitch} mismatched rows`);

  // 0087 CANNOT repair the rows 0079 already wrote: its trigger only
  // re-stitches the pots a statement touched, and creating a trigger is not
  // an insert. This is exactly why 0088 exists.
  const stillBadAgency = await mismatchCount(`agency_id = $1 and agent_id is null`, [a1]);
  check("0087 alone does NOT repair the rows 0079 already wrote", stillBadAgency > 0,
    `${stillBadAgency} mismatched rows`);

  // -------------------------------------------------------------------------
  // 6. Migration 0088: the tightened guard + the repair, VERBATIM.
  //    The guard is installed BEFORE the repair here ON PURPOSE — the repair
  //    must work under the tightened guard, which is what it failed to do
  //    before it announced itself with the re-stitch flag.
  // -------------------------------------------------------------------------
  console.log("\n=== replay: migration 0088's guard + repair ===");
  const m88 = readMigration("0088_wallet_repair_and_conservation.sql");
  const restitch88Fn = block(
    m88,
    "create or replace function app.wallet_entries_restitch_after_statement()",
    "-- 5. The append-only guard, tightened.",
  );
  const guardFn = block(
    m88,
    "create or replace function app.wallet_entries_append_only()",
    null,
  );
  const locksSql = block(
    m88,
    "-- 1. Take every pot lock, in a deterministic order, before repairing.",
    "-- 2. Repair every pot's running balance from the authoritative window sum.",
  );
  const repairSql = block(
    m88,
    "-- 2. Repair every pot's running balance from the authoritative window sum.",
    "-- 3. Conservation, per agency and in total.",
  );
  const conservationSql = block(
    m88,
    "-- 3. Conservation, per agency and in total.",
    "-- 4. The re-stitch is the only thing allowed to move `running_balance`.",
  );

  await client.query(restitch88Fn);
  await client.query(guardFn);
  await client.query(`drop trigger if exists wallet_entries_append_only_trg on app.wallet_entries`);
  await client.query(
    `create trigger wallet_entries_append_only_trg before update on app.wallet_entries
       for each row execute function app.wallet_entries_append_only()`,
  );
  check("0088's tightened guard is installed (before the repair — the hard case)", true);

  let locksRan = true, locksErr = "";
  try {
    await client.query(locksSql);
  } catch (e) {
    locksRan = false;
    locksErr = e.message;
  }
  check("0088's pot-lock sweep runs", locksRan, locksErr.slice(0, 160));

  let repairRan = true, repairErr = "";
  try {
    await client.query(repairSql);
  } catch (e) {
    repairRan = false;
    repairErr = e.message;
  }
  check("0088's repair runs UNDER the tightened guard", repairRan, repairErr.slice(0, 200));

  let consRan = true, consErr = "";
  try {
    await client.query(conservationSql);
  } catch (e) {
    consRan = false;
    consErr = e.message;
  }
  check("0088's conservation check passes", consRan, consErr.slice(0, 200));

  // -------------------------------------------------------------------------
  // 7. Migration 0091: the BEFORE TRUNCATE guard, RUN VERBATIM.
  // -------------------------------------------------------------------------
  console.log("\n=== replay: migration 0091's truncate guard ===");
  const m91 = readMigration("0091_wallet_no_truncate.sql");
  let ran91 = true, err91 = "";
  try {
    for (const stmt of splitStatements(m91)) await client.query(stmt);
  } catch (e) {
    ran91 = false;
    err91 = e.message;
  }
  check("migration 0091 runs end to end", ran91, err91.slice(0, 200));
  if (!ran91) throw new Error(`0091 failed: ${err91}`);

  const truncateTrigger = await client.query(
    `select tgname
       from pg_trigger
      where tgrelid = 'app.wallet_entries'::regclass
        and not tgisinternal
        and tgname = 'wallet_entries_no_truncate_trg'`,
  );
  check("the BEFORE TRUNCATE statement trigger is installed",
    truncateTrigger.rows.length === 1);

  await client.query("SAVEPOINT replay_truncate_test");
  let truncateRejected = false;
  try {
    await client.query("truncate app.wallet_entries");
  } catch (e) {
    truncateRejected = /append-only|truncate/i.test(e.message);
  }
  await client.query("ROLLBACK TO SAVEPOINT replay_truncate_test");
  check("TRUNCATE app.wallet_entries is rejected", truncateRejected);

  await client.query("SAVEPOINT replay_truncate_cascade_test");
  let truncateCascadeRejected = false;
  try {
    await client.query("truncate app.wallet_entries cascade");
  } catch (e) {
    truncateCascadeRejected = /append-only|truncate/i.test(e.message);
  }
  await client.query("ROLLBACK TO SAVEPOINT replay_truncate_cascade_test");
  check("TRUNCATE app.wallet_entries CASCADE is rejected", truncateCascadeRejected);

  // -------------------------------------------------------------------------
  // 8. The final state.
  // -------------------------------------------------------------------------
  console.log("\n=== replay: the final state ===");
  const fixedAgency = await mismatchCount(`agency_id = $1 and agent_id is null`, [a1]);
  check("the agency pot the backfill corrupted is now correct", fixedAgency === 0, `${fixedAgency} mismatched rows`);
  const fixedAgent = await mismatchCount(`agent_id = $1`, [shared]);
  check("the agent pot the backfill corrupted is now correct", fixedAgent === 0, `${fixedAgent} mismatched rows`);
  const badAll = await mismatchCount(`provider_reference = 'pool-migration'`, []);
  check("EVERY row the replay wrote has the correct running balance", badAll === 0, `${badAll} mismatched rows`);

  // A further multi-row batch, now under the TIGHTENED guard and the
  // 0088 re-stitch (which announces itself with the flag).
  await client.query(
    `insert into app.wallet_entries
       (agency_id, agent_id, type, amount_cents, currency, idempotency_key)
     select $1, null, 'manual_adjustment', v, 'USD', 'replay_final_' || v::text
       from (values (3000),(1000),(2000)) t(v)`,
    [a2],
  );
  const finalBatch = await mismatchCount(`agency_id = $1 and agent_id is null`, [a2]);
  check("a further multi-row batch is correct under the tightened guard", finalBatch === 0,
    `${finalBatch} mismatched rows`);

  const grandAfter = await client.query(
    `select (select coalesce(sum(balance_cents),0) from app.agency_wallets_archive)::bigint as archive,
            (select coalesce(sum(amount_cents),0) from app.wallet_entries
              where provider_reference = 'pool-migration')::bigint as ledger`,
  );
  check("the pool money is still conserved after the repair",
    Number(grandAfter.rows[0].archive) === Number(grandAfter.rows[0].ledger),
    `archive=${grandAfter.rows[0].archive} ledger=${grandAfter.rows[0].ledger}`);

  console.log(`\n${failures ? `${failures} CHECK(S) FAILED` : "ALL CHECKS PASSED"}`);
  if (failures) process.exitCode = 1;

  await client.query("ROLLBACK");
  console.log("rolled back — live DB untouched");
} catch (e) {
  console.error("REPLAY ERROR:", e.message);
  process.exitCode = 1;
} finally {
  // NEVER return an open transaction to the pool. If the rollback fails
  // (broken or timed-out session) the client is destroyed instead, so the
  // server cannot be left holding this suite's locks.
  try {
    await client.query("ROLLBACK");
    client.release();
  } catch {
    try { client.release(true); } catch { /* already gone */ }
  }
  await pool.end();
}
