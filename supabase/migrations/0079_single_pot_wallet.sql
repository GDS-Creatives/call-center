-- 0079: retire the agency pool wallet — ONE pot per agent (Phase D2).
--
-- FILE CORRECTION (after this migration was applied to the development DB)
-- ------------------------------------------------------------------------
-- This file was corrected after being applied. The database this repository
-- developed against applied an earlier revision; migration
-- `0088_wallet_repair_and_conservation.sql` re-proves conservation per agency
-- for that revision. The corrected file is what every new database runs.
--
-- The correction closes three gaps found by an independent adversarial review:
--   * the backfill now pre-acquires EVERY money lock in the one global order
--     (`agency-funds:<agency>` -> AGENCY pot -> AGENT pot), so planner-dependent
--     row order cannot form a lock cycle with an application money writer;
--   * an expected backfill idempotency-key collision now ABORTS the migration
--     instead of silently skipping both halves of an allocation; and
--   * conservation is proved for EVERY expected allocation individually (by
--     allocation id, amount, agency and agent), not only in aggregate.
--
--
-- The pool was a THIRD money pot (agent ledger + agency ledger + pool). It is
-- gone after this migration: every agent has exactly one wallet, and every
-- movement is one append-only `wallet_entries` row.
--
-- Where the money goes (money is conserved, cents for cents):
--
--   pool balance          -> the agency pot (wallet_entries, agent_id IS NULL)
--   allocation (ENABLED)  -> the agent's pot, debited from the agency pot
--   allocation (DISABLED) -> stays with the agency. A disabled pool never
--                            counted toward a spendable agent balance, so
--                            crediting it would DOUBLE the agent's balance
--                            and mint money that the pool did not hold.
--
-- WHY the ENABLED filter (the one judgement call in this migration):
--   The master spec (`docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` §Money)
--   states the backfill exists so that "every agent's spendable balance is
--   identical on cutover day". The old spendable balance was
--   personal-ledger + allocation, and the allocation counted ONLY while the
--   pool was enabled (`sumEffectiveByAgent`). Crediting an allocation from a
--   DISABLED pool would therefore HAND an agent money they could never spend
--   before — changing their spendable balance, which is exactly what the
--   backfill is meant to prevent. That money stays with the agency pot, where
--   the head can move it to an agent with Payments › Credits.
--   To flip this rule (credit disabled-pool allocations as well), delete the
--   `where enabled = true` predicate in the two `pools` CTEs below — the
--   conservation check in step 5 still holds.
--
-- An over-allocated pool (sum of allocations > pool balance) is capped at the
-- pool balance, oldest allocation first — the allocation table could exceed the
-- balance, but the pool could not.
--
-- The pool rows are archived (read-only tombstones) so the pre-drop state
-- stays auditable and the migration is reversible by hand.
--
-- CONCURRENCY (this file was hardened after an independent review)
-- ------------------------------------------------------------------
-- The first revision archived the pool, re-read the LIVE pool tables for the
-- backfill, and dropped them - all inside one transaction, but under READ
-- COMMITTED each statement sees its own snapshot. A top-up landing between
-- the archive and the backfill would make the archive and the ledger
-- disagree, and one landing between the backfill and the drop would be LOST
-- together with the table. This revision therefore:
--   * LOCKS both source tables (share row exclusive - blocks writes, allows
--     reads) before it touches anything, and holds the lock until the
--     transaction commits;
--   * derives the backfill from the ARCHIVE - the frozen snapshot - instead
--     of re-reading the live tables;
--   * aggregates the pool per agency, so an agency with more than one pool
--     row is credited ONCE with the SUM (the old revision would have hit the
--     `on conflict do nothing` on `pool_backfill_agency_<agency_id>` and
--     silently DROPPED the other rows' money, and its `pools` CTE would have
--     duplicated every allocation of that agency);
--   * asserts conservation per agency AND in total, and proves every expected
--     allocation credit/debit pair individually — not just "the agent credits
--     never exceed the pool".
--
-- The database this repository developed against applied the earlier
-- revision of this file; migration `0088_wallet_repair_and_conservation.sql`
-- re-proves conservation per agency for it.

-- ---------------------------------------------------------------------------
-- 0. Freeze the source tables. No pool top-up or allocation change can slip
--    in between the archive, the backfill and the drop.
-- ---------------------------------------------------------------------------
lock table app.agency_wallets in share row exclusive mode;
lock table app.agency_wallet_allocations in share row exclusive mode;

-- ---------------------------------------------------------------------------
-- 1. Archive the pool state (tombstone — nothing writes to these tables).
-- ---------------------------------------------------------------------------
create table if not exists app.agency_wallets_archive (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null,
  balance_cents bigint not null,
  enabled boolean not null,
  updated_at timestamptz,
  archived_at timestamptz not null default now(),
  migration text not null default '0079'
);

create table if not exists app.agency_wallet_allocations_archive (
  id uuid primary key default gen_random_uuid(),
  allocation_id uuid not null,
  agency_id uuid not null,
  agent_id uuid not null,
  allocated_cents bigint not null,
  updated_at timestamptz,
  archived_at timestamptz not null default now(),
  migration text not null default '0079'
);

insert into app.agency_wallets_archive (agency_id, balance_cents, enabled, updated_at)
select aw.agency_id, aw.balance_cents, aw.enabled, aw.updated_at
  from app.agency_wallets aw
 where not exists (
   select 1 from app.agency_wallets_archive a
    where a.agency_id = aw.agency_id and a.migration = '0079'
 );

insert into app.agency_wallet_allocations_archive (allocation_id, agency_id, agent_id, allocated_cents, updated_at)
select awa.id, awa.agency_id, awa.agent_id, awa.allocated_cents, awa.updated_at
  from app.agency_wallet_allocations awa
 where not exists (
   select 1 from app.agency_wallet_allocations_archive a
    where a.allocation_id = awa.id and a.migration = '0079'
 );

alter table app.agency_wallets_archive enable row level security;
alter table app.agency_wallet_allocations_archive enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where policyname = 'allow_all' and tablename = 'agency_wallets_archive') then
    create policy allow_all on app.agency_wallets_archive using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where policyname = 'allow_all' and tablename = 'agency_wallet_allocations_archive') then
    create policy allow_all on app.agency_wallet_allocations_archive using (true) with check (true);
  end if;
end $$;

-- The corrected backfill must call the shared app.wallet_pot_lock helper,
-- but on a genuinely fresh database this file runs BEFORE 0086 (which creates
-- that helper). Bootstrap the IDENTICAL helper only when it is absent, and
-- remove that temporary bootstrap at the end of this file. The durable helper
-- still has exactly one canonical definition: migration 0086.
do $$
begin
  if to_regprocedure('app.wallet_pot_lock(uuid,uuid)') is null then
    execute $bootstrap$
      create function app.wallet_pot_lock(p_agency_id uuid, p_agent_id uuid)
      returns void
      language plpgsql
      as $body$
      begin
        perform pg_advisory_xact_lock(hashtext(case
          when p_agent_id is not null then 'wallet-pot:agent:' || p_agent_id::text
          else 'wallet-pot:agency:' || p_agency_id::text
        end));
      end;
      $body$
    $bootstrap$;
    perform set_config('app.wallet_pot_lock_bootstrap_0079', 'on', true);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Freeze the exact backfill data and pre-acquire EVERY money lock.
--
--    The two temporary tables are built from the ARCHIVE — the same frozen
--    rows the inserts below read — and are dropped at COMMIT. Because the
--    lock sweep and all three INSERTs read these tables, the set of locked
--    pots can never drift from the set of pots the backfill writes.
--
--    The lock order is the ONE global money order used by the application:
--
--      agency-funds:<agency>  (sorted) -> AGENCY pot (sorted) -> AGENT pot (sorted)
--
--    Every lock is taken once. The BEFORE INSERT trigger still calls
--    app.wallet_pot_lock(), but the lock is already held by this transaction,
--    so the trigger's acquisition is a no-op. Planner-dependent INSERT row
--    order therefore cannot form a cycle with an application money writer.
-- ---------------------------------------------------------------------------
create temp table pool_backfill_agencies_0079
on commit drop
as
select awa.agency_id, sum(awa.balance_cents)::bigint as balance_cents
  from app.agency_wallets_archive awa
 where awa.migration = '0079'
 group by awa.agency_id;

create temp table pool_backfill_allocations_0079
on commit drop
as
with pools as (
  -- Same rule as the agency credit: sum EVERY archived pool row for the
  -- agency, then decide on the sum. The pool balance is what the agency
  -- actually held, so allocations can only ever be paid out of it.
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
)
select s.id as allocation_id,
       s.agency_id,
       s.agent_id,
       s.credit_cents
  from share s;

do $$
declare
  v_agency record;
  v_agent record;
begin
  -- Phase 0: agency-money writers. This is the exact key and mechanism the
  -- application uses: pg_advisory_xact_lock(hashtext('agency-funds:<agency>')).
  for v_agency in
    select agency_id
      from pool_backfill_agencies_0079
     order by agency_id
  loop
    perform pg_advisory_xact_lock(
      hashtext('agency-funds:' || v_agency.agency_id::text)
    );
  end loop;

  -- Phase 1: AGENCY pots. These are exactly the agency pots the inserts
  -- below touch: an agency receives either its pool credit or the debits
  -- that pay its enabled allocations (or both).
  for v_agency in
    select agency_id
      from (
        select agency_id
          from pool_backfill_agencies_0079
         where balance_cents > 0
        union
        select agency_id
          from pool_backfill_allocations_0079
         where credit_cents > 0
      ) touched
     order by agency_id
  loop
    perform app.wallet_pot_lock(v_agency.agency_id, null);
  end loop;

  -- Phase 2: AGENT pots. The pot is keyed by the AGENT alone; the agency id
  -- is bookkeeping, so an agent funded by several agencies is locked once.
  for v_agent in
    select distinct on (agent_id) agent_id, agency_id
      from pool_backfill_allocations_0079
     where credit_cents > 0
     order by agent_id, agency_id
  loop
    perform app.wallet_pot_lock(v_agent.agency_id, v_agent.agent_id);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3. The pool balance lands in the agency pot (it was never in the ledger:
--    pool top-ups wrote only `payments`, so the money was invisible).
--
--    The remaining pool cash (what the allocations did not claim) stays with
--    the agency — the head moves it to agents with Payments › Credits.
--
--    ONE row per agency, carrying the SUM of that agency's pool rows.
--
--    There is deliberately NO `on conflict do nothing` here or below. If an
--    expected idempotency key is already reserved, the INSERT must abort the
--    whole migration; silently skipping either half of an allocation would
--    leave the agent short while aggregate conservation still appeared true.
-- ---------------------------------------------------------------------------
insert into app.wallet_entries (agency_id, agent_id, type, amount_cents, currency, idempotency_key, provider_reference)
select a.agency_id,
       null,
       'manual_adjustment'::app.ledger_type,
       a.balance_cents,
       'USD',
       'pool_backfill_agency_' || a.agency_id::text,
       'pool-migration'
  from pool_backfill_agencies_0079 a
 where a.balance_cents > 0;

-- ---------------------------------------------------------------------------
-- 4. Enabled allocations become agent credits, paid for out of the agency pot.
--    Read from the frozen backfill table above, so the backfill can never
--    disagree with the tombstones or with the locks that were pre-acquired.
-- ---------------------------------------------------------------------------
insert into app.wallet_entries (agency_id, agent_id, type, amount_cents, currency, idempotency_key, provider_reference)
select s.agency_id,
       s.agent_id,
       'manual_adjustment'::app.ledger_type,
       s.credit_cents,
       'USD',
       'pool_backfill_agent_' || s.allocation_id::text,
       'pool-migration'
  from pool_backfill_allocations_0079 s
 where s.credit_cents > 0;

insert into app.wallet_entries (agency_id, agent_id, type, amount_cents, currency, idempotency_key, provider_reference)
select s.agency_id,
       null,
       'manual_adjustment'::app.ledger_type,
       -s.credit_cents,
       'USD',
       'pool_backfill_transfer_' || s.allocation_id::text,
       'pool-migration'
  from pool_backfill_allocations_0079 s
 where s.credit_cents > 0;

-- ---------------------------------------------------------------------------
-- 5. Conservation. The agent credits can never exceed the pool, every agent
--    credit is paid for by an agency debit, and each agency's archived pool
--    total equals what the ledger received. Any breach fails the migration
--    (and rolls the whole file back).
--
--    The allocation proof is INDIVIDUAL: every enabled allocation in the
--    archive must have exactly one agent credit and exactly one agency debit,
--    tied back to that allocation id and carrying the expected amount,
--    agency and agent. Aggregate conservation alone can hide a paired
--    omission (both halves skipped), so it is never the only proof.
-- ---------------------------------------------------------------------------
do $$
declare
  over_allocated text;
  allocation_mismatch text;
  unbalanced text;
  allocation_credit_rows bigint;
  expected_allocation_credit_rows bigint;
  allocation_debit_rows bigint;
  expected_allocation_debit_rows bigint;
begin
  -- (a) the agent credits never exceed the pool they came from
  select string_agg(agency_id::text || ' credits ' || credits::text || ' > pool ' || pool::text, ', ')
    into over_allocated
    from (
      select aw.agency_id,
             aw.balance_cents as pool,
             coalesce(sum(c.amount_cents), 0) as credits
        from (
          -- Same sum-then-filter rule as the backfill itself, so the pool
          -- this check compares against is the pool the credits were paid
          -- from.
          select agency_id, sum(balance_cents)::bigint as balance_cents
            from app.agency_wallets_archive
           where enabled = true and migration = '0079'
           group by agency_id
        ) aw
        left join app.wallet_entries c
          on c.idempotency_key like 'pool_backfill_agent_%'
         and c.provider_reference = 'pool-migration'
         and c.agency_id = aw.agency_id
       group by aw.agency_id, aw.balance_cents
    ) t
   where credits > pool;

  if over_allocated is not null then
    raise exception 'pool backfill would mint money: %', over_allocated;
  end if;

  -- (b) EVERY expected allocation is present, individually. A zero-cent
  --     capped allocation must have no credit and no debit; a positive-cent
  --     allocation must have exactly one of each, with the expected fields.
  select string_agg(
           e.allocation_id::text
           || ': expected ' || e.credit_cents::text
           || ' cents, credit rows ' || a.credit_rows::text
           || ' (exact ' || a.exact_credit_rows::text || ')'
           || ', debit rows ' || a.debit_rows::text
           || ' (exact ' || a.exact_debit_rows::text || ')',
           ', ')
    into allocation_mismatch
    from pool_backfill_allocations_0079 e
    join lateral (
      select
        (select count(*)
           from app.wallet_entries w
          where w.idempotency_key = 'pool_backfill_agent_' || e.allocation_id::text) as credit_rows,
        (select count(*)
           from app.wallet_entries w
          where w.idempotency_key = 'pool_backfill_agent_' || e.allocation_id::text
            and w.agency_id = e.agency_id
            and w.agent_id = e.agent_id
            and w.amount_cents = e.credit_cents
            and w.type = 'manual_adjustment'::app.ledger_type
            and w.provider_reference = 'pool-migration') as exact_credit_rows,
        (select count(*)
           from app.wallet_entries w
          where w.idempotency_key = 'pool_backfill_transfer_' || e.allocation_id::text) as debit_rows,
        (select count(*)
           from app.wallet_entries w
          where w.idempotency_key = 'pool_backfill_transfer_' || e.allocation_id::text
            and w.agency_id = e.agency_id
            and w.agent_id is null
            and w.amount_cents = -e.credit_cents
            and w.type = 'manual_adjustment'::app.ledger_type
            and w.provider_reference = 'pool-migration') as exact_debit_rows
    ) a on true
   where a.credit_rows <> (case when e.credit_cents > 0 then 1 else 0 end)
      or a.exact_credit_rows <> (case when e.credit_cents > 0 then 1 else 0 end)
      or a.debit_rows <> (case when e.credit_cents > 0 then 1 else 0 end)
      or a.exact_debit_rows <> (case when e.credit_cents > 0 then 1 else 0 end);

  if allocation_mismatch is not null then
    raise exception 'pool backfill allocation is incomplete: %', allocation_mismatch;
  end if;

  -- No extra allocation movement may hide behind the aggregate proof.
  select count(*)
    into allocation_credit_rows
    from app.wallet_entries
   where provider_reference = 'pool-migration'
     and idempotency_key like 'pool_backfill_agent_%';

  select count(*)
    into expected_allocation_credit_rows
    from pool_backfill_allocations_0079
   where credit_cents > 0;

  select count(*)
    into allocation_debit_rows
    from app.wallet_entries
   where provider_reference = 'pool-migration'
     and idempotency_key like 'pool_backfill_transfer_%';

  select count(*)
    into expected_allocation_debit_rows
    from pool_backfill_allocations_0079
   where credit_cents > 0;

  if allocation_credit_rows <> expected_allocation_credit_rows
     or allocation_debit_rows <> expected_allocation_debit_rows then
    raise exception
      'pool backfill allocation row count mismatch: credits % vs %, debits % vs %',
      allocation_credit_rows,
      expected_allocation_credit_rows,
      allocation_debit_rows,
      expected_allocation_debit_rows;
  end if;

  -- (c) every agency's archived pool total equals the agency credit it got
  select string_agg(
           a.agency_id::text || ': archive ' || a.pool_cents::text
           || ' vs ledger ' || coalesce(l.ledger_cents, 0)::text,
           ', ')
    into unbalanced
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

  if unbalanced is not null then
    raise exception 'pool money is not conserved per agency: %', unbalanced;
  end if;

  -- (d) and the grand total matches, to the cent
  if (select coalesce(sum(balance_cents), 0) from app.agency_wallets_archive)
     <> (select coalesce(sum(amount_cents), 0) from app.wallet_entries
          where provider_reference = 'pool-migration') then
    raise exception 'pool money is not conserved in total: archive % vs ledger %',
      (select coalesce(sum(balance_cents), 0) from app.agency_wallets_archive),
      (select coalesce(sum(amount_cents), 0) from app.wallet_entries
        where provider_reference = 'pool-migration');
  end if;
end $$;

-- If 0079 had to bootstrap the shared pot-lock helper for a fresh migration
-- chain, remove that temporary definition now. Migration 0086 remains the
-- single durable owner of app.wallet_pot_lock.
do $$
begin
  if current_setting('app.wallet_pot_lock_bootstrap_0079', true) = 'on' then
    execute 'drop function app.wallet_pot_lock(uuid,uuid)';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. The pool is gone.
-- ---------------------------------------------------------------------------
drop table if exists app.agency_wallet_allocations;
drop table if exists app.agency_wallets;
