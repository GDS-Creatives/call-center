-- 0087: running_balance must survive a MULTI-ROW insert (Phase D2 hardening).
--
-- THE BUG
-- -------
-- 0078 (and 0086) maintain `running_balance` with two row triggers:
--   * BEFORE INSERT  -> sets the new row's value from the previous row in the
--                       pot (the fast path).
--   * AFTER INSERT   -> forward-fixes the tail of the pot when a row lands
--                       with an OLDER created_at.
--
-- The AFTER ROW trigger is wrong for a multi-row INSERT. PostgreSQL fires ALL
-- AFTER ROW triggers at the END of the statement, so for
--
--     insert into app.wallet_entries (...) values (a), (b), (c);
--
-- the AFTER trigger of (a) adds a.amount to every later row in the pot, the
-- AFTER trigger of (b) adds b.amount to every later row, and so on. The
-- BEFORE trigger had already stitched those rows correctly, so every row
-- after the first is counted twice.
--
-- PROOF (live database, probe run inside a transaction that was rolled back):
-- inserting 3 rows (1000, 2000, 3000) in ONE statement into one pot produced
-- running balances 3000 / 4000 / 7000 instead of 3000 / 4000 / 6000.
--
-- The exact shape of the damage depends on the row ids, because the pot
-- order is `(created_at, id)` and `created_at` is the transaction
-- timestamp: the AFTER ROW trigger adds each row's amount to every row with
-- a GREATER key, so the number of wrong rows varies with the (random) key
-- order - one probe produced 1 wrong row, another 2, and with ascending
-- fixed ids it is always 2. That is why the corruption can MISS entirely on
-- a random key order, and why a verification that asserts "this shape is
-- corrupted" has to fix the key order to be meaningful.
--
-- The app never batch-inserted, so no live row was wrong - but migration 0079
-- itself does (`insert ... select` backfill: an enabled pool with two or more
-- allocations puts two rows in the SAME agency pot), and Phase D3's bulk CSV
-- credit import will. This migration removes the landmine.
--
-- THE FIX
-- -------
-- Replace the AFTER ROW forward-fix with an AFTER STATEMENT trigger that
-- re-stitches every pot the statement touched, straight from the
-- authoritative definition:
--
--     running_balance = SUM(amount_cents) OVER (PARTITION BY pot
--                                                 ORDER BY created_at, id
--                                                 ROWS UNBOUNDED PRECEDING)
--
-- A statement-level trigger fires ONCE per statement no matter how many rows
-- it inserted, so the recompute is O(pot) per STATEMENT (not per row), and it
-- is correct for every shape: one row, many rows, backdated rows, rows that
-- share a timestamp.
--
-- The BEFORE ROW trigger stays as the fast path: it supplies the NOT NULL
-- value at insert time and is already correct for the common case (one row
-- appended at the end of the pot). The statement trigger skips the recompute
-- for that case, so the hot path stays O(log n).

-- ---------------------------------------------------------------------------
-- 1. The statement-level re-stitch.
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
    -- One iteration per POT, not per (agent, agency) pair: an agent whose
    -- rows span two agencies is still ONE pot (Phase D2 pot rule).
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
    -- How many rows did THIS statement add to this pot?
    select count(*) into v_new_count
      from new_rows n
     where (
           (n.agent_id is not null and v_pot.agent_id is not null and n.agent_id = v_pot.agent_id)
        or (n.agent_id is null and v_pot.agent_id is null and n.agency_id = v_pot.agency_id)
           );

    -- The newest PRE-EXISTING row of the pot (the rows this statement just
    -- added are excluded - they are already in the table).
    select w.created_at, w.id into v_max_old_created, v_max_old_id
      from app.wallet_entries w
     where (
           (w.agent_id is not null and v_pot.agent_id is not null and w.agent_id = v_pot.agent_id)
        or (w.agent_id is null and v_pot.agent_id is null and w.agency_id = v_pot.agency_id)
           )
       and not exists (select 1 from new_rows n where n.id = w.id)
     order by w.created_at desc, w.id desc
     limit 1;

    -- The OLDEST row this statement added to the pot.
    select n.created_at, n.id into v_min_new_created, v_min_new_id
      from new_rows n
     where (
           (n.agent_id is not null and v_pot.agent_id is not null and n.agent_id = v_pot.agent_id)
        or (n.agent_id is null and v_pot.agent_id is null and n.agency_id = v_pot.agency_id)
           )
     order by n.created_at asc, n.id asc
     limit 1;

    -- FAST PATH: exactly one row, appended after every pre-existing row.
    -- The BEFORE trigger already got it right and nothing else moved, so
    -- there is nothing to re-stitch.
    if v_new_count = 1
       and (v_max_old_id is null
            or (v_min_new_created, v_min_new_id) > (v_max_old_created, v_max_old_id)) then
      continue;
    end if;

    -- SLOW PATH: re-stitch the pot from the authoritative window sum. This
    -- is idempotent and correct for every insert shape.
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
  end loop;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Retire the AFTER ROW forward-fix (it double-counts on multi-row inserts)
--    and install the AFTER STATEMENT re-stitch.
-- ---------------------------------------------------------------------------
drop trigger if exists wallet_entries_running_balance_after_insert_trg on app.wallet_entries;

drop trigger if exists wallet_entries_restitch_after_statement_trg on app.wallet_entries;
create trigger wallet_entries_restitch_after_statement_trg
  after insert on app.wallet_entries
  referencing new table as new_rows
  for each statement
  execute function app.wallet_entries_restitch_after_statement();
