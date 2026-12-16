// Verify the Phase D money migrations (0078 + 0079 + 0086 + 0087 + 0088 + 0091)
// against a live database.
//
// Usage:
//   node scripts/verify-money-migrations.mjs
//
// What it proves:
//   0078  - `running_balance` exists, is maintained by the trigger on insert,
//           is forward-fixed for backdated inserts, matches SUM(amount_cents)
//           for EVERY pot, and the ledger is append-only (no edits, no deletes).
//   0079  - the pool tables are gone, the archive tombstones exist, and the
//           pool money was conserved cent-for-cent into the ledgers, per
//           agency and in total.
//   0086  - the pot advisory lock lives in ONE function shared by the app and
//           the triggers, so they can never drift apart.
//   0087  - a MULTI-ROW insert into one pot still produces a correct running
//           balance on every row (the 0078 AFTER ROW forward-fix double-counted).
//   0088  - the HISTORICAL corruption 0079 could leave behind (two
//           allocations in one agency, one agent funded by two agencies) is
//           real, and 0088's repair block - run verbatim from the migration
//           file - fixes every row it left wrong.
//   0091  - the ledger rejects TRUNCATE (direct and with CASCADE), so the
//           append-only storage guard cannot be bypassed with a statement
//           that does not fire the row-level DELETE trigger.
//
// SAFETY: every write runs inside ONE transaction that is ROLLED BACK at the
// end. The script never changes the live database. It only READS committed
// state for the conservation checks.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });

let failures = 0;
function check(name, ok, detail) {
  const mark = ok ? "PASS" : "FAIL";
  if (!ok) failures++;
  console.log(`  [${mark}] ${name}${detail ? ` — ${detail}` : ""}`);
}

(async () => {
  // -------------------------------------------------------------------------
  // Static state (committed, read-only).
  // -------------------------------------------------------------------------
  console.log("\n=== 0078 — running balance ===");
  const col = await pool.query(
    `select is_nullable, data_type from information_schema.columns
      where table_schema='app' and table_name='wallet_entries' and column_name='running_balance'`,
  );
  check("wallet_entries.running_balance exists", col.rows.length === 1, col.rows[0]?.data_type);
  check("running_balance is NOT NULL", col.rows[0]?.is_nullable === "NO");

  const trig = await pool.query(
    `select tgname from pg_trigger
      where tgrelid = 'app.wallet_entries'::regclass and not tgisinternal`,
  );
  const trigNames = new Set(trig.rows.map((r) => r.tgname));
  for (const t of [
    "wallet_entries_running_balance_before_insert_trg",
    "wallet_entries_restitch_after_statement_trg",
    "wallet_entries_append_only_trg",
    "wallet_entries_no_delete_trg",
    "wallet_entries_no_truncate_trg",
  ]) {
    check(`trigger ${t} exists`, trigNames.has(t));
  }
  // 0078's AFTER ROW forward-fix double-counted on a multi-row insert
  // (every AFTER ROW trigger re-adds its amount to every later row). It was
  // replaced by the AFTER STATEMENT re-stitch in migration 0087.
  check("the AFTER ROW forward-fix trigger is gone",
    !trigNames.has("wallet_entries_running_balance_after_insert_trg"));

  // The pot lock must live in ONE place (migration 0086) so the app and the
  // triggers can never drift apart.
  const lockFn = await pool.query(
    `select pg_get_functiondef(p.oid) as def
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname = 'wallet_pot_lock'`,
  );
  check("app.wallet_pot_lock exists (shared lock key)", lockFn.rows.length === 1);
  const trigUsesHelper = await pool.query(
    `select p.proname, pg_get_functiondef(p.oid) as def
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app'
        and p.proname in ('wallet_entries_running_balance_before_insert','wallet_entries_restitch_after_statement')`,
  );
  check("the running-balance triggers use app.wallet_pot_lock or the statement re-stitch",
    trigUsesHelper.rows.length === 2
      && trigUsesHelper.rows.some((r) => r.def.includes("app.wallet_pot_lock"))
      && trigUsesHelper.rows.some((r) => r.def.includes("new_rows")),
    `${trigUsesHelper.rows.length}/2 triggers`);

  const mismatch = await pool.query(
    `select count(*)::int as n from app.wallet_entries w
       join (
         select id, sum(amount_cents) over (
           partition by case
             when agent_id is not null then 'agent:' || agent_id::text
             else 'agency:' || agency_id::text
           end
           order by created_at, id rows unbounded preceding
         ) as cum from app.wallet_entries
       ) s on s.id = w.id
      where w.running_balance is distinct from s.cum`,
  );
  check("every committed row: running_balance == window SUM(amount_cents)", mismatch.rows[0].n === 0, `${mismatch.rows[0].n} mismatches`);

  const potMismatch = await pool.query(
    `select count(*)::int as n from (
       select case
                when agent_id is not null then 'agent:' || agent_id::text
                else 'agency:' || agency_id::text
              end as pot,
              sum(amount_cents) as total
         from app.wallet_entries group by 1
     ) s
     join (
       select distinct on (case
                             when agent_id is not null then 'agent:' || agent_id::text
                             else 'agency:' || agency_id::text
                           end)
              case
                when agent_id is not null then 'agent:' || agent_id::text
                else 'agency:' || agency_id::text
              end as pot,
              running_balance
         from app.wallet_entries order by 1, created_at desc, id desc
     ) l on l.pot = s.pot
     where l.running_balance is distinct from s.total`,
  );
  check("every pot: last running_balance == SUM(amount_cents)", potMismatch.rows[0].n === 0, `${potMismatch.rows[0].n} mismatches`);

  console.log("\n=== 0079 — pool retired ===");
  const poolTables = await pool.query(
    `select to_regclass('app.agency_wallets') as wallets,
            to_regclass('app.agency_wallet_allocations') as allocations`,
  );
  check("app.agency_wallets is gone", poolTables.rows[0].wallets === null);
  check("app.agency_wallet_allocations is gone", poolTables.rows[0].allocations === null);

  const archives = await pool.query(
    `select
       (select count(*) from app.agency_wallets_archive)::int as wallet_rows,
       (select coalesce(sum(balance_cents),0) from app.agency_wallets_archive)::bigint as wallet_cents,
       (select count(*) from app.agency_wallet_allocations_archive)::int as alloc_rows`,
  );
  check("archive tombstones exist", archives.rows[0].wallet_rows >= 0 && archives.rows[0].alloc_rows >= 0,
    `${archives.rows[0].wallet_rows} pool rows archived`);

  const conservation = await pool.query(
    `with archived as (
       select coalesce(sum(balance_cents),0) as pool_cents from app.agency_wallets_archive
     ), moved as (
       select coalesce(sum(amount_cents),0) as moved_cents
         from app.wallet_entries where provider_reference = 'pool-migration'
     )
     select archived.pool_cents, moved.moved_cents,
            archived.pool_cents - moved.moved_cents as delta
       from archived, moved`,
  );
  const cons = conservation.rows[0];
  check("pool money moved into the ledger cent-for-cent", Number(cons.delta) === 0,
    `pool=${cons.pool_cents} moved=${cons.moved_cents}`);

  const agentCredits = await pool.query(
    `select coalesce(sum(amount_cents),0)::bigint as credits
       from app.wallet_entries
      where provider_reference = 'pool-migration' and agent_id is not null and amount_cents > 0`,
  );
  const agencyDebits = await pool.query(
    `select coalesce(sum(amount_cents),0)::bigint as debits
       from app.wallet_entries
      where provider_reference = 'pool-migration' and agent_id is null and amount_cents < 0`,
  );
  check("agent credits are fully paid by agency debits",
    Number(agentCredits.rows[0].credits) === Number(agencyDebits.rows[0].debits) * -1,
    `credits=${agentCredits.rows[0].credits} agency_debits=${agencyDebits.rows[0].debits}`);

  const overAllocated = await pool.query(
    `select coalesce(sum(c.amount_cents),0)::bigint as credits, a.balance_cents
       from app.agency_wallets_archive a
       left join app.wallet_entries c
         on c.idempotency_key like 'pool_backfill_agent_%'
        and c.provider_reference = 'pool-migration'
        and c.agency_id = a.agency_id
      group by a.agency_id, a.balance_cents
     having coalesce(sum(c.amount_cents),0) > a.balance_cents`,
  );
  check("no agency was credited more than its pool held", overAllocated.rows.length === 0,
    `${overAllocated.rows.length} over-allocated agencies`);

  // Conservation PER AGENCY (migration 0088): each agency's archived pool
  // total equals the agency credit it received in the ledger. The grand
  // total is the net movement of every pool-migration row.
  const perAgency = await pool.query(
    `select a.agency_id, a.pool_cents, coalesce(l.ledger_cents, 0) as ledger_cents
       from (
         select agency_id, sum(balance_cents)::bigint as pool_cents
           from app.agency_wallets_archive group by agency_id
       ) a
       left join (
         select agency_id, sum(amount_cents)::bigint as ledger_cents
           from app.wallet_entries
          where provider_reference = 'pool-migration'
            and agent_id is null
            and idempotency_key like 'pool_backfill_agency_%'
          group by agency_id
       ) l on l.agency_id = a.agency_id
      where a.pool_cents <> coalesce(l.ledger_cents, 0)`,
  );
  check("pool money is conserved PER AGENCY (archive == agency credit)",
    perAgency.rows.length === 0,
    `${perAgency.rows.length} agencies out of balance`);

  const grand = await pool.query(
    `select (select coalesce(sum(balance_cents),0) from app.agency_wallets_archive)::bigint as archive,
            (select coalesce(sum(amount_cents),0) from app.wallet_entries
              where provider_reference = 'pool-migration')::bigint as ledger`,
  );
  check("pool money is conserved IN TOTAL", Number(grand.rows[0].archive) === Number(grand.rows[0].ledger),
    `archive=${grand.rows[0].archive} ledger=${grand.rows[0].ledger}`);

  // -------------------------------------------------------------------------
  // Behavioural checks inside a transaction that is ROLLED BACK.
  // -------------------------------------------------------------------------
  console.log("\n=== 0078 — trigger behaviour (rolled back) ===");
  const client = await pool.connect();
  try {
    // SESSION GUARDS. `idle_in_transaction_session_timeout` makes the SERVER
    // kill the backend if this client goes idle mid-transaction (a crashed
    // or killed client would otherwise leave the transaction open on the
    // server, holding ACCESS EXCLUSIVE locks on app.wallet_entries and the
    // suite advisory lock - which blocks every other money check AND the
    // live app's workers). `statement_timeout` makes a stuck statement fail
    // the gate instead of hanging forever.
    await client.query("SET idle_in_transaction_session_timeout = '60s'");
    await client.query("SET statement_timeout = '10min'");
    await client.query("BEGIN");
    // SUITE LOCK. The behavioural checks below swap the wallet triggers
    // (DROP/CREATE TRIGGER takes an ACCESS EXCLUSIVE lock on the table)
    // while holding the pot advisory locks the triggers take. Two instances
    // of this suite running at the same time would therefore hold each
    // other's locks and deadlock (40P01). A transaction-scoped advisory lock
    // makes the suite mutually exclusive: the second instance waits here
    // instead of deadlocking, and runs cleanly once the first is done.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["verify:money:suite"]);

    // An agency with NO agency-level ledger rows — the scratch pot starts at 0.
    const seed = await client.query(
      `select a.id as agency_id
         from app.agencies a
        where not exists (
          select 1 from app.wallet_entries w
           where w.agency_id = a.id and w.agent_id is null
        )
        order by a.created_at asc limit 1`,
    );
    if (!seed.rows.length) {
      check("scratch agency available for the trigger test", false, "every agency has ledger rows");
    } else {
      const { agency_id: agencyId } = seed.rows[0];
      const suffix = `verify_${Date.now()}`;
      let n = 0;
      const mk = async (amount, createdAt) => {
        const key = `${suffix}_${n++}`;
        const res = await client.query(
          `insert into app.wallet_entries
             (agency_id, agent_id, type, amount_cents, currency, idempotency_key, created_at)
           values ($1,null,'manual_adjustment',$2,'USD',$3,$4)
           returning id, idempotency_key, amount_cents, running_balance`,
          [agencyId, amount, key, createdAt],
        );
        return res.rows[0];
      };

      const base = new Date(Date.now() - 60000);
      const r1 = await mk(100, base.toISOString());
      check("first row: running_balance == amount", Number(r1.running_balance) === 100, r1.running_balance);

      const r2 = await mk(50, new Date(base.getTime() + 1000).toISOString());
      check("second row: running_balance == prev + amount", Number(r2.running_balance) === 150, r2.running_balance);

      // Backdated insert: the tail must be forward-fixed.
      await mk(25, new Date(base.getTime() + 500).toISOString());
      const tail = await client.query(
        `select id, amount_cents, running_balance from app.wallet_entries
          where idempotency_key like $1 order by created_at asc, id asc`,
        [`${suffix}_%`],
      );
      const tailSum = tail.rows.reduce((s, r) => s + Number(r.amount_cents), 0);
      const last = tail.rows[tail.rows.length - 1];
      check("backdated insert forward-fixes the tail", Number(last.running_balance) === tailSum,
        `last running_balance=${last.running_balance} sum=${tailSum}`);
      const chainOk = tail.rows.every((r, i) =>
        Number(r.running_balance) === Number(r.amount_cents) + (i === 0 ? 0 : Number(tail.rows[i - 1].running_balance)));
      check("backdated insert keeps the chain self-consistent", chainOk, `${tail.rows.length} rows`);

      // Append-only: an edit of a ledger field must be rejected. SAVEPOINTs
      // keep the transaction usable after each expected error.
      await client.query("SAVEPOINT edit_test");
      let editRejected = false;
      try {
        await client.query(`update app.wallet_entries set amount_cents = amount_cents + 1 where idempotency_key = $1`, [r1.idempotency_key]);
      } catch (e) {
        editRejected = /append-only/i.test(e.message);
      }
      await client.query("ROLLBACK TO SAVEPOINT edit_test");
      check("editing a ledger row is rejected", editRejected);

      await client.query("SAVEPOINT delete_test");
      let deleteRejected = false;
      try {
        await client.query(`delete from app.wallet_entries where idempotency_key = $1`, [r1.idempotency_key]);
      } catch (e) {
        deleteRejected = /append-only/i.test(e.message);
      }
      await client.query("ROLLBACK TO SAVEPOINT delete_test");
      check("deleting a ledger row is rejected", deleteRejected);

      // Migration 0091: DELETE row triggers do not fire for TRUNCATE, so the
      // ledger needs its own BEFORE TRUNCATE statement guard. SAVEPOINTs
      // keep the transaction usable after each expected error.
      await client.query("SAVEPOINT truncate_test");
      let truncateRejected = false;
      try {
        await client.query("truncate app.wallet_entries");
      } catch (e) {
        truncateRejected = /append-only|truncate/i.test(e.message);
      }
      await client.query("ROLLBACK TO SAVEPOINT truncate_test");
      check("truncating the ledger is rejected", truncateRejected);

      // CASCADE must not be a bypass: the BEFORE TRUNCATE trigger on
      // app.wallet_entries itself fires when that table is named in the
      // statement, even when CASCADE is present.
      await client.query("SAVEPOINT truncate_cascade_test");
      let truncateCascadeRejected = false;
      try {
        await client.query("truncate app.wallet_entries cascade");
      } catch (e) {
        truncateCascadeRejected = /append-only|truncate/i.test(e.message);
      }
      await client.query("ROLLBACK TO SAVEPOINT truncate_cascade_test");
      check("truncating the ledger with CASCADE is rejected", truncateCascadeRejected);

      // Migration 0088: only the re-stitch may move `running_balance`.
      await client.query("SAVEPOINT balance_test");
      let balanceRejected = false;
      try {
        await client.query(`update app.wallet_entries set running_balance = running_balance + 1 where idempotency_key = $1`, [r1.idempotency_key]);
      } catch (e) {
        balanceRejected = /running.balance/i.test(e.message);
      }
      await client.query("ROLLBACK TO SAVEPOINT balance_test");
      check("editing running_balance directly is rejected (only the trigger may move it)", balanceRejected);

      // The shared lock helper must take the SAME lock the triggers take.
      let lockCallable = false;
      try {
        await client.query(`select app.wallet_pot_lock($1, $2)`, [agencyId, null]);
        lockCallable = true;
      } catch { /* handled below */ }
      check("app.wallet_pot_lock is callable", lockCallable);

      // MULTI-ROW insert: one statement, several rows in the same pot.
      // 0078's AFTER ROW forward-fix double-counted here — every AFTER ROW
      // trigger re-added its amount to every later row of the pot. Migration
      // 0087 replaced it with an AFTER STATEMENT re-stitch. This check is the
      // regression test for that bug.
      const multiKey = `${suffix}_multi`;
      await client.query(
        `insert into app.wallet_entries
           (agency_id, agent_id, type, amount_cents, currency, idempotency_key)
         select $1, null, 'manual_adjustment', v, 'USD', $2 || v::text
           from (values (1000),(2000),(3000)) t(v)`,
        [agencyId, multiKey],
      );
      const potRows = await client.query(
        `select id, amount_cents, running_balance,
                sum(amount_cents) over (order by created_at, id rows unbounded preceding) as expected
           from app.wallet_entries
          where agency_id = $1 and agent_id is null
          order by created_at, id`,
        [agencyId],
      );
      const potBad = potRows.rows.filter((r) => Number(r.running_balance) !== Number(r.expected));
      check("multi-row insert keeps every running_balance correct", potBad.length === 0,
        `${potBad.length}/${potRows.rows.length} mismatched rows`);
      const multiRows = potRows.rows.filter((r) => String(r.amount_cents) === "1000" || String(r.amount_cents) === "2000" || String(r.amount_cents) === "3000");
      check("multi-row insert wrote all three rows into the pot", multiRows.length === 3,
        `${multiRows.length}/3 rows`);
    }

    // ---------------------------------------------------------------------
    // 0088 — the HISTORICAL corruption is repaired.
    //
    // Migration 0079 backfilled with `insert ... select` (a multi-row insert)
    // while 0078's broken AFTER ROW forward-fix was still installed, so a
    // database with two allocations in one enabled pool, or one agent funded
    // by two agencies, could be left with inflated running balances. 0087
    // removed the broken trigger but cannot repair rows that were already
    // written; 0088 re-stitches every pot from the authoritative window sum.
    //
    // This check proves the whole chain:
    //   1. put the 0078-era trigger set back (broken AFTER ROW + the
    //      permissive guard 0088 replaced),
    //   2. reproduce BOTH historical shapes,
    //   3. show that they really are corrupted (the double count),
    //   4. restore the shipped trigger set,
    //   5. run 0088's repair block - extracted VERBATIM from the migration
    //      file, so this exercises the shipped SQL, not a copy of it,
    //   6. show that every row is correct again.
    //
    // Everything happens inside the transaction that is ROLLED BACK.
    // ---------------------------------------------------------------------
    console.log("\n=== 0088 — historical corruption is repaired (rolled back) ===");
    {
      const mismatchCount = async (whereSql, params) => {
        // The window is computed over EVERY row of the pot and the filter is
        // applied AFTERWARDS. That is the authoritative definition
        // (0087/0088 re-stitch the whole pot) — filtering first would
        // compute the window over a SUBSET of the pot and report a false
        // mismatch whenever a pot holds rows with different
        // provider_reference values.
        const r = await client.query(
          `select count(*)::int as bad from (
             select we.id, we.agency_id, we.agent_id, we.provider_reference, we.running_balance,
                    sum(we.amount_cents) over (
                      partition by case when we.agent_id is not null
                                       then 'agent:' || we.agent_id::text
                                       else 'agency:' || we.agency_id::text end
                      order by we.created_at, we.id rows unbounded preceding) as expected
               from app.wallet_entries we) t
            where t.running_balance <> t.expected and (${whereSql})`,
          params,
        );
        return r.rows[0].bad;
      };

      // --- 1. the 0078-era trigger set ---------------------------------
      await client.query(
        `create or replace function app.verify_permissive_guard()
           returns trigger language plpgsql as $$ begin return new; end; $$`,
      );
      await client.query(`drop trigger if exists wallet_entries_append_only_trg on app.wallet_entries`);
      await client.query(
        `create trigger wallet_entries_append_only_trg before update on app.wallet_entries
           for each row execute function app.verify_permissive_guard()`,
      );
      await client.query(`drop trigger if exists wallet_entries_restitch_after_statement_trg on app.wallet_entries`);
      await client.query(`drop trigger if exists wallet_entries_running_balance_after_insert_trg on app.wallet_entries`);
      await client.query(
        `create trigger wallet_entries_running_balance_after_insert_trg
           after insert on app.wallet_entries for each row
           execute function app.wallet_entries_running_balance_after_insert()`,
      );

      // --- 2. the two historical shapes --------------------------------
      const sfx = `repair_${Date.now()}`;
      // The row ids are EXPLICIT so the `(created_at, id)` key order is
      // fixed. This matters: the 0078-era double count does NOT cancel in
      // general, but it DOES cancel when the amounts happen to be in
      // descending key order — and the ids are random by default, so a
      // random insert could (and did) land on the cancelling permutation
      // and make this check fail on a healthy database. With ids
      // ...a1 < ...a2 < ...a3 and amounts 3000/1000/2000 the corruption is
      // deterministic: 3000 / 7000 / 10000 instead of 3000 / 4000 / 6000.
      const idPrefix = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0");
      const fixedId = (n) => `${idPrefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;

      // Shape A: TWO allocations in ONE agency -> two rows in ONE agency pot.
      const agencyA = await client.query(
        `insert into app.agencies (name, slug)
         values ($1, $2) returning id`,
        [`verify_${sfx}_a`, `verify_${sfx}_a`],
      );
      await client.query(
        `insert into app.wallet_entries
           (id, agency_id, agent_id, type, amount_cents, currency, idempotency_key)
         values ($2::uuid,$1,null,'manual_adjustment',3000,'USD',$3),
                ($4::uuid,$1,null,'manual_adjustment',1000,'USD',$5),
                ($6::uuid,$1,null,'manual_adjustment',2000,'USD',$7)`,
        [
          agencyA.rows[0].id,
          fixedId(1),
          `${sfx}_a_3000`,
          fixedId(2),
          `${sfx}_a_1000`,
          fixedId(3),
          `${sfx}_a_2000`,
        ],
      );
      // Shape B: ONE agent funded by TWO agencies -> two rows in ONE agent
      // pot (the pot rule: one pot per AGENT, the agency_id is bookkeeping).
      const agencyB = await client.query(
        `insert into app.agencies (name, slug)
         values ($1, $2) returning id`,
        [`verify_${sfx}_b`, `verify_${sfx}_b`],
      );
      const agencyC = await client.query(
        `insert into app.agencies (name, slug)
         values ($1, $2) returning id`,
        [`verify_${sfx}_c`, `verify_${sfx}_c`],
      );
      const agent = await client.query(
        `insert into app.agents (agency_id, approval_status)
         values ($1, 'approved') returning id`,
        [agencyB.rows[0].id],
      );
      await client.query(
        `insert into app.wallet_entries
           (id, agency_id, agent_id, type, amount_cents, currency, idempotency_key)
         values ($7::uuid,$1,$3,'manual_adjustment',3000,'USD',$4),
                ($8::uuid,$2,$3,'manual_adjustment',1000,'USD',$5),
                ($9::uuid,$1,$3,'manual_adjustment',2000,'USD',$6)`,
        [
          agencyB.rows[0].id,
          agencyC.rows[0].id,
          agent.rows[0].id,
          `${sfx}_b_1`,
          `${sfx}_b_2`,
          `${sfx}_b_3`,
          fixedId(11),
          fixedId(12),
          fixedId(13),
        ],
      );

      // --- 3. the corruption is real ------------------------------------
      const badAgencyPot = await mismatchCount(
        `agency_id = $1 and agent_id is null`,
        [agencyA.rows[0].id],
      );
      check("0079's shape A (two allocations in one agency) WAS corrupted",
        badAgencyPot > 0, `${badAgencyPot} mismatched rows`);
      const badAgentPot = await mismatchCount(`agent_id = $1`, [agent.rows[0].id]);
      check("0079's shape B (one agent funded by two agencies) WAS corrupted",
        badAgentPot > 0, `${badAgentPot} mismatched rows`);

      // --- 4. the shipped trigger set ----------------------------------
      await client.query(`drop trigger if exists wallet_entries_running_balance_after_insert_trg on app.wallet_entries`);
      await client.query(
        `create trigger wallet_entries_restitch_after_statement_trg
           after insert on app.wallet_entries referencing new table as new_rows
           for each statement execute function app.wallet_entries_restitch_after_statement()`,
      );
      await client.query(`drop trigger if exists wallet_entries_append_only_trg on app.wallet_entries`);
      await client.query(
        `create trigger wallet_entries_append_only_trg before update on app.wallet_entries
           for each row execute function app.wallet_entries_append_only()`,
      );

      // --- 5. 0088's repair block, VERBATIM from the migration file ----
      const migrationSql = fs.readFileSync(
        path.resolve(process.cwd(), "supabase/migrations/0088_wallet_repair_and_conservation.sql"),
        "utf8",
      );
      const block = (startMark, endMark) => {
        const a = migrationSql.indexOf(startMark);
        const b = migrationSql.indexOf(endMark, a);
        if (a === -1 || b === -1) throw new Error(`0088 marker not found: ${startMark}`);
        return migrationSql.slice(a, b).trim();
      };
      const repairSql = block(
        "-- 2. Repair every pot's running balance from the authoritative window sum.",
        "-- 3. Conservation, per agency and in total.",
      );
      let repairRan = true;
      let repairError = "";
      try {
        await client.query(repairSql);
      } catch (e) {
        repairRan = false;
        repairError = e.message.slice(0, 160);
      }
      check("0088's repair block runs (it must work under its OWN tightened guard)",
        repairRan, repairError);

      // --- 6. every row is correct again -------------------------------
      const fixedAgencyPot = await mismatchCount(
        `agency_id = $1 and agent_id is null`,
        [agencyA.rows[0].id],
      );
      check("0088's repair fixed the agency pot", fixedAgencyPot === 0,
        `${fixedAgencyPot} mismatched rows`);
      const fixedAgentPot = await mismatchCount(`agent_id = $1`, [agent.rows[0].id]);
      check("0088's repair fixed the agent pot", fixedAgentPot === 0,
        `${fixedAgentPot} mismatched rows`);

      // --- 7. and the shipped trigger set stops it happening again -----
      await client.query(
        `insert into app.wallet_entries
           (agency_id, agent_id, type, amount_cents, currency, idempotency_key)
         select $1, null, 'manual_adjustment', v, 'USD', $2 || v::text
           from (values (3000),(1000),(2000)) t(v)`,
        [agencyA.rows[0].id, `${sfx}_again_`],
      );
      const afterAgain = await mismatchCount(
        `agency_id = $1 and agent_id is null`,
        [agencyA.rows[0].id],
      );
      check("a further multi-row batch stays correct (0087's re-stitch holds)",
        afterAgain === 0, `${afterAgain} mismatched rows`);
    }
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
  }

  // -------------------------------------------------------------------------
  // Concurrency probe: two connections, one pot.
  //
  // The guarantee under test: a writer that holds the pot lock blocks every
  // other writer of that pot, so two concurrent charges can never both read
  // the same balance and both spend it. The probe proves the lock is shared
  // between CONNECTIONS (not just re-entrant inside one), using the very
  // function the app and the triggers call.
  // -------------------------------------------------------------------------
  console.log("\n=== concurrency — the pot lock serialises writers ===");
  {
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    try {
      const pot = await c1.query(
        `select agency_id, agent_id from app.wallet_entries
          where agent_id is not null group by agency_id, agent_id limit 1`,
      );
      const { agency_id: potAgency, agent_id: potAgent } = pot.rows[0];

      await c1.query("BEGIN");
      await c1.query(`select app.wallet_pot_lock($1, $2)`, [potAgency, potAgent]);

      await c2.query("BEGIN");
      await c2.query(`set local lock_timeout = '300ms'`);
      let blocked = false;
      try {
        await c2.query(`select app.wallet_pot_lock($1, $2)`, [potAgency, potAgent]);
      } catch (e) {
        blocked = /lock timeout|canceling statement due to lock timeout/i.test(e.message);
      }
      await c2.query("ROLLBACK");
      check("a second connection is BLOCKED while the first holds the pot lock", blocked);

      // Once the first writer releases, the second one gets in.
      await c1.query("ROLLBACK");
      await c2.query("BEGIN");
      let acquired = false;
      try {
        await c2.query(`select app.wallet_pot_lock($1, $2)`, [potAgency, potAgent]);
        acquired = true;
      } catch { /* handled below */ }
      await c2.query("ROLLBACK");
      check("the lock is released when the writer's transaction ends", acquired);
    } finally {
      c1.release();
      c2.release();
    }
  }

  await pool.end();
  console.log(failures ? `\n${failures} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});