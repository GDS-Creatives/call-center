-- 0088: repair the running balance, prove conservation, lock down the ledger.
--
-- WHY THIS MIGRATION EXISTS
-- -------------------------
-- An independent review of Phase D1/D2 found three gaps. This migration closes
-- two of them and hardens the ledger; the third (0079's concurrency window) is
-- closed in the 0079 file itself for every database that has not applied it
-- yet, and documented below for the one that has.
--
-- (1) 0079's backfill could leave CORRUPTED running balances behind.
--     0079 inserts with `insert ... select` - a multi-row insert. It ran while
--     0078's AFTER ROW forward-fix trigger was still installed, and that
--     trigger double-counts same-pot rows (every AFTER ROW trigger re-adds its
--     own amount to every later row of the pot). So on a database where an
--     ENABLED pool had TWO OR MORE allocations in the same agency (two rows
--     into the same agency pot), or where ONE agent was allocated by two
--     agencies (two rows into the same agent pot), 0079 left the running
--     balance inflated on every row after the first.
--     The development database happened to have exactly one pool row per
--     agency and both of its allocations on a DISABLED pool, so nothing was
--     corrupted there - but that was luck, not design.
--     0087 replaced the broken trigger but cannot repair rows that were
--     already written. This migration repairs them: every pot is re-stitched
--     from the authoritative definition
--
--         running_balance = SUM(amount_cents) OVER (PARTITION BY pot
--                                                     ORDER BY created_at, id
--                                                     ROWS UNBOUNDED PRECEDING)
--
--     which is exactly how 0078 defined the column, so the repair can never
--     disagree with the original definition.
--
--     THE MECHANISM, MEASURED (live database, inside a rolled-back
--     transaction). The pot order is `(created_at, id)` and `created_at` is
--     `now()` - the TRANSACTION timestamp - so every row written by one
--     statement shares a timestamp and the tie-break is the row id.
--
--     The BEFORE INSERT trigger is a VOLATILE trigger function, so its
--     SELECT takes a fresh snapshot that INCLUDES the rows inserted
--     earlier by the same statement. It therefore stitches a multi-row
--     batch on its own - but its predecessor is the previously-inserted
--     sibling with the GREATEST key smaller than its own, not the row that
--     happens to be logically before it. With random `gen_random_uuid()`
--     ids the two are not the same thing.
--
--     The AFTER ROW trigger then fires once per row at the end of the
--     statement and adds each row's amount AGAIN to every row with a
--     GREATER key. Every row that is not last in key order is therefore
--     counted twice, and the number of wrong rows depends on the random
--     ids: a three-row insert produced 1 wrong row in one probe and 2 in
--     another. When the key order matches the insertion order (fixed,
--     ascending ids) the result is deterministic: amounts 3000/1000/2000
--     in that order give running balances 3000 / 7000 / 10000 instead of
--     3000 / 4000 / 6000.
--
--     That is why a single test run proves nothing here: the corruption
--     can miss entirely on a random key order, and the old verification
--     suite really did fail at random for exactly that reason.
--
-- (2) The conservation check was too weak. 0079 only asserted that the agent
--     credits never exceeded the pool. This migration asserts, per agency,
--     that the archived pool total equals the agency credit in the ledger,
--     and that the grand total matches. If the two ever disagree the
--     migration fails and rolls back rather than leaving a silent gap.
--
-- (3) The append-only guard let ANY `running_balance` change through. Only
--     the trigger may move that column. The guard now rejects a direct
--     update unless the statement runs inside the re-stitch (which sets a
--     transaction-local flag), and `id` joins the immutable field list.
--
-- CONCURRENCY NOTE (0079)
-- -----------------------
-- 0079 archived the pool, re-read the live pool tables for the backfill, and
-- dropped them - all inside one transaction, but under READ COMMITTED each
-- statement sees its own snapshot, so a top-up landing between the archive
-- and the backfill would make the archive and the ledger disagree, and one
-- landing between the backfill and the drop would be LOST with the table.
-- The 0079 file now locks both source tables and derives the backfill from
-- the ARCHIVE (the frozen snapshot) instead of re-reading the live tables.
-- The database this repository developed against applied the earlier
-- revision of 0079; migration 0088 re-proves conservation per agency below,
-- which is the check that revision lacked.
--
-- FILE CORRECTION (after this migration was applied to the development DB)
-- ------------------------------------------------------------------------
-- Three edits were made to this file after it had been applied:
--   * the repair block (step 2) now announces itself with the
--     `app.wallet_re_stitch` flag, so it works under the TIGHTENED guard
--     this same file installs. It was applied when the guard was still
--     permissive, and the development ledger was already correct, so the
--     repair was a no-op there; on a database with a genuinely corrupted
--     pot the old text would have been rejected by its own guard.
--   * the comment above documents the measured mechanism.
--   * the measured mechanism was then CORRECTED (see the note above): the
--     corruption is key-order dependent, not "every row after the first".
--     The old wording described one probe, not the general rule.
-- None of these edits changes a schema object: the two functions this file
-- installs are unchanged, so the development database and this file still
-- describe the same schema. The repair itself is idempotent DML that the
-- development database does not need (its ledger is already correct).
-- `scripts/verify-money-migrations.mjs` now exercises the repair end to end
-- on a deliberately corrupted pot, inside a rolled-back transaction, and
-- `scripts/verify-migration-replay.mjs` replays the whole 0078 -> 0079 ->
-- 0087 -> 0088 chain on a fresh pool shape.

-- ---------------------------------------------------------------------------
-- 1. Take every pot lock, in a deterministic order, before repairing.
--    (Same keys the triggers use, so the repair cannot interleave with a
--    concurrent insert into the same pot.)
-- ---------------------------------------------------------------------------
do $$
declare
  v_pot record;
begin
  for v_pot in
    select distinct pot_key, agency_id, agent_id
      from (
        select case
                 when agent_id is not null then 'wallet-pot:agent:' || agent_id::text
                 else 'wallet-pot:agency:' || agency_id::text
               end as pot_key,
               agency_id,
               agent_id
          from app.wallet_entries
      ) t
     order by pot_key
  loop
    perform app.wallet_pot_lock(v_pot.agency_id, v_pot.agent_id);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Repair every pot's running balance from the authoritative window sum.
--    Idempotent: a pot that is already correct is not touched.
--
--    The repair announces itself with the same transaction-local flag the
--    re-stitch uses (`app.wallet_re_stitch`), because step 5 of this same
--    file tightens the append-only guard so that ONLY the re-stitch may move
--    `running_balance`. Without the flag the repair would be rejected by
--    its own guard on any database where a row is actually wrong — which is
--    precisely the database this migration exists for. (It was applied to
--    the development database when the guard was still permissive, and the
--    ledger there was already correct, so the repair was a no-op.)
-- ---------------------------------------------------------------------------
select set_config('app.wallet_re_stitch', 'on', true);

update app.wallet_entries w
   set running_balance = s.cum
  from (
    select we.id,
           sum(we.amount_cents) over (
             partition by case
               when we.agent_id is not null then 'agent:' || we.agent_id::text
               else 'agency:' || we.agency_id::text
             end
             order by we.created_at, we.id
             rows unbounded preceding
           ) as cum
      from app.wallet_entries we
  ) s
 where w.id = s.id
   and w.running_balance is distinct from s.cum;

select set_config('app.wallet_re_stitch', 'off', true);

-- ---------------------------------------------------------------------------
-- 3. Conservation, per agency and in total. Raises (and rolls the migration
--    back) if the archived pool and the ledger ever disagree.
-- ---------------------------------------------------------------------------
do $$
declare
  mismatch text;
begin
  select string_agg(
           a.agency_id::text || ': archive ' || a.pool_cents::text
           || ' vs ledger ' || coalesce(l.ledger_cents, 0)::text,
           ', ')
    into mismatch
    from (
      select agency_id, sum(balance_cents)::bigint as pool_cents
        from app.agency_wallets_archive
       group by agency_id
    ) a
    left join (
      -- The AGENCY CREDIT rows only. The pool-movement ledger also holds the
      -- agency DEBITS that paid for the agent credits; those belong to the
      -- grand-total check below, not to the "the agency received the pool"
      -- check.
      select agency_id, sum(amount_cents)::bigint as ledger_cents
        from app.wallet_entries
       where provider_reference = 'pool-migration'
         and agent_id is null
         and idempotency_key like 'pool_backfill_agency_%'
       group by agency_id
    ) l on l.agency_id = a.agency_id
   where a.pool_cents <> coalesce(l.ledger_cents, 0);

  if mismatch is not null then
    raise exception 'pool money is not conserved per agency: %', mismatch;
  end if;

  -- Grand total: the archived pool equals the money that moved into the
  -- ledgers, to the cent.
  if (select coalesce(sum(balance_cents), 0) from app.agency_wallets_archive)
     <> (select coalesce(sum(amount_cents), 0) from app.wallet_entries
          where provider_reference = 'pool-migration') then
    raise exception 'pool money is not conserved in total: archive % vs ledger %',
      (select coalesce(sum(balance_cents), 0) from app.agency_wallets_archive),
      (select coalesce(sum(amount_cents), 0) from app.wallet_entries
        where provider_reference = 'pool-migration');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. The re-stitch is the only thing allowed to move `running_balance`.
--    It announces itself with a transaction-local flag; the append-only
--    guard rejects any other change to that column.
-- ---------------------------------------------------------------------------
create or replace function app.wallet_entries_restitch_after_statement()
returns trigger
language plpgsql
as $$
declare
  v_pot record;
  v_new_count integer;
  v_max_old_created timestamptz;
  v_max_old_id uuid;
  v_min_new_created timestamptz;
  v_min_new_id uuid;
begin
  for v_pot in
    select distinct on (pot_key) pot_key, agent_id, agency_id
      from (
        select case
                 when agent_id is not null then 'agent:' || agent_id::text
                 else 'agency:' || agency_id::text
               end as pot_key,
               agent_id,
               agency_id
          from new_rows
      ) t
     order by pot_key
  loop
    select count(*) into v_new_count
      from new_rows n
     where (
           (n.agent_id is not null and v_pot.agent_id is not null and n.agent_id = v_pot.agent_id)
        or (n.agent_id is null and v_pot.agent_id is null and n.agency_id = v_pot.agency_id)
           );

    select w.created_at, w.id into v_max_old_created, v_max_old_id
      from app.wallet_entries w
     where (
           (w.agent_id is not null and v_pot.agent_id is not null and w.agent_id = v_pot.agent_id)
        or (w.agent_id is null and v_pot.agent_id is null and w.agency_id = v_pot.agency_id)
           )
       and not exists (select 1 from new_rows n where n.id = w.id)
     order by w.created_at desc, w.id desc
     limit 1;

    select n.created_at, n.id into v_min_new_created, v_min_new_id
      from new_rows n
     where (
           (n.agent_id is not null and v_pot.agent_id is not null and n.agent_id = v_pot.agent_id)
        or (n.agent_id is null and v_pot.agent_id is null and n.agency_id = v_pot.agency_id)
           )
     order by n.created_at asc, n.id asc
     limit 1;

    -- FAST PATH: one row appended after every pre-existing row.
    if v_new_count = 1
       and (v_max_old_id is null
            or (v_min_new_created, v_min_new_id) > (v_max_old_created, v_max_old_id)) then
      continue;
    end if;

    -- SLOW PATH: re-stitch the pot from the authoritative window sum.
    -- The flag tells the append-only guard that this statement is the one
    -- allowed to move `running_balance`.
    perform set_config('app.wallet_re_stitch', 'on', true);
    update app.wallet_entries w
       set running_balance = s.cum
      from (
        select we.id,
               sum(we.amount_cents) over (
                 partition by case
                   when we.agent_id is not null then 'agent:' || we.agent_id::text
                   else 'agency:' || we.agency_id::text
                 end
                 order by we.created_at, we.id
                 rows unbounded preceding
               ) as cum
          from app.wallet_entries we
         where (
               (we.agent_id is not null and v_pot.agent_id is not null and we.agent_id = v_pot.agent_id)
            or (we.agent_id is null and v_pot.agent_id is null and we.agency_id = v_pot.agency_id)
               )
      ) s
     where w.id = s.id
       and w.running_balance is distinct from s.cum;
    perform set_config('app.wallet_re_stitch', 'off', true);
  end loop;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. The append-only guard, tightened.
--    * `id` joins the immutable fields.
--    * `running_balance` may only move inside the re-stitch.
-- ---------------------------------------------------------------------------
create or replace function app.wallet_entries_append_only()
returns trigger
language plpgsql
as $$
begin
  if new.id <> old.id
     or new.type <> old.type
     or new.amount_cents <> old.amount_cents
     or new.currency <> old.currency
     or new.call_id is distinct from old.call_id
     or new.provider_reference is distinct from old.provider_reference
     or new.idempotency_key <> old.idempotency_key
     or new.agency_id <> old.agency_id
     or new.agent_id is distinct from old.agent_id
     or new.created_at <> old.created_at then
    raise exception 'wallet_entries is append-only: only running_balance may be updated (id=%)', old.id;
  end if;

  if new.running_balance is distinct from old.running_balance
     and current_setting('app.wallet_re_stitch', true) is distinct from 'on' then
    raise exception 'wallet_entries: only the running-balance trigger may change running_balance (id=%)', old.id;
  end if;

  return new;
end;
$$;
