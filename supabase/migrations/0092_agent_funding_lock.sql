-- 0092: the agent funding lock — 14 days without funding locks the agent out
-- of routing, with a day-10 warning first (Phase D8).
--
-- FILE CORRECTION AFTER APPLY (the live database already applied the
-- original version of this file)
-- ------------------------------------------------------------------------
-- This file was corrected after it had been applied to the live database. The
-- original `app.agent_funding_state` view carried the balance, funding clock
-- and lock verdict, but not the agent's canonical owner. The TypeScript row
-- type declared `effective_user_id`, while the roster query did not select it.
--
-- The correction appends `effective_user_id` to the END of the view and joins
-- the agent's membership, so the owner is `coalesce(m.user_id, a.user_id)`:
-- the membership owner when present, with `agents.user_id` as the fallback for
-- a pending-at-sign-up row that has no membership yet. Appending the column
-- keeps `CREATE OR REPLACE VIEW` compatible with the already-applied view;
-- no existing column changes name, type or position.
--
-- This is a read-only correction: it adds no table, no writable state and no
-- money movement. `CREATE OR REPLACE VIEW` is idempotent, so the corrected file
-- can be re-applied safely to repair the live view.
--
-- THE CONTRACT (client decision 2026-12-10, D-15)
-- ------------------------------------------------
--   "an agent with no funding for 14 days is locked out of routing, with a
--    day-10 warning first, and the unlock is automatic on funding — no admin
--    step"; "skip if balance > 0": a pot that holds money is never locked.
--
-- WHAT THIS MIGRATION DOES
-- ------------------------
--   1. `app.agent_last_funding_at(uuid)` — the ONE SQL definition of "last
--      funding" (the newest funding row in the agent's own pot). The
--      TypeScript reads this function, so the SQL and the app cannot drift.
--   2. A partial index over ONLY the funding rows, so the clock query stays a
--      cheap index lookup instead of scanning the whole ledger.
--   3. `app.agent_funding_state` — a READ-ONLY view of the funding state per
--      agent. A view, not a table: PostgreSQL refuses INSERT/UPDATE on it, so
--      the lock state can never be written, back-dated or "fixed" by hand.
--
-- WHY IT STORES NO WRITABLE MONEY STATE
-- -------------------------------------
-- The lock is a PREDICATE over the append-only ledger, not a flag. There is no
-- `locked_at` column, no `last_funded_at` column and no unlock writer: the
-- predicate is recomputed from the ledger on every read, so the funding row
-- that lands today lifts the lock on the next read — automatically, with no
-- admin step and no second source of truth that could disagree with the
-- money. A mutable copy of "last funded at" would be exactly the kind of
-- second writable truth this codebase forbids.
--
-- THE CLOCK
-- ---------
-- "Last funding" = the newest row in the AGENT'S OWN POT (`agent_id` is not
-- null) with `amount_cents > 0` and a type of `top_up`, `transfer` or
-- `manual_adjustment`. Debits, charges, refunds, payouts and releases NEVER
-- move the clock — money LEAVING the pot is not funding. An agent who was
-- never funded starts the clock at `agents.created_at`.
--
-- ONE POT PER AGENT (OR ONE PER AGENCY)
-- -------------------------------------
-- The pot key is the AGENT id alone. `agency_id` on a ledger row is
-- bookkeeping only (which agency a movement is reported under), so a query on
-- an agent's money must NEVER add an agency filter: an agent's rows can span
-- two agencies and they are still ONE balance. Rows with `agent_id IS NULL`
-- are the agency pot and never fund an agent.
--
-- NO NEW LOCK KEY
-- ---------------
-- D8 writes no ledger row and takes no pot lock, so the global lock order
-- (`agency-funds:<agency>` → AGENCY pot → AGENT pot) and
-- `app.wallet_pot_lock(agency_id, agent_id)` stay the sole lock authority.
-- This migration adds NO advisory-lock key.

-- ---------------------------------------------------------------------------
-- 1. The one definition of "last funding".
--
-- STABLE (not VOLATILE): the answer depends only on the table contents, so
-- the planner may cache it for the statement. It reads the ledger; it never
-- writes it.
-- ---------------------------------------------------------------------------
create or replace function app.agent_last_funding_at(p_agent_id uuid)
returns timestamptz
language sql
stable
as $$
  select max(w.created_at)
    from app.wallet_entries w
   where w.agent_id = p_agent_id
     and w.amount_cents > 0
     and w.type in (
       'top_up'::app.ledger_type,
       'transfer'::app.ledger_type,
       'manual_adjustment'::app.ledger_type
     );
$$;

comment on function app.agent_last_funding_at(uuid) is
  'D8: the newest FUNDING row (amount_cents > 0 and type top_up/transfer/manual_adjustment) in the agent''s own pot. The one SQL definition of the funding clock — the TypeScript reads this function so the two can never drift. Debits, charges, refunds and payouts never move the clock.';

-- ---------------------------------------------------------------------------
-- 2. The partial index over the funding rows only.
--
-- The clock query is `max(created_at)` for ONE agent, filtered to funding
-- rows. Indexing only those rows keeps the index small (a ledger is mostly
-- charges and payouts) and lets the query be answered from the index alone.
-- The predicate is the SAME funding filter the function uses — one rule.
-- ---------------------------------------------------------------------------
create index if not exists idx_wallet_entries_agent_funding
  on app.wallet_entries (agent_id, created_at desc)
  where agent_id is not null
    and amount_cents > 0
    and type in (
      'top_up'::app.ledger_type,
      'transfer'::app.ledger_type,
      'manual_adjustment'::app.ledger_type
    );

-- ---------------------------------------------------------------------------
-- 3. The read-only funding state.
--
-- A VIEW, not a table: PostgreSQL refuses INSERT/UPDATE/DELETE on a plain
-- view, so the lock state can never be written or edited. Every column is
-- derived — the balance from the ledger, the clock from
-- `app.agent_last_funding_at()` (or `agents.created_at` for an agent who was
-- never funded).
--
-- The lock predicate, stated once:
--
--   balance_cents <= 0
--   AND now() - clock_start >= interval '14 days'
--
-- "Skip if balance > 0" is a SEPARATE condition from the clock: a pot that
-- holds money is never locked, however old the last funding was.
--
-- `days_since_funding` is a fraction, not a rounded day count, so the
-- boundary is exact: 13.99 days is NOT locked, exactly 14 days IS.
--
-- `funding_warning` is the day-10 notice period: the same "a pot that holds
-- money is never in trouble" rule, applied at 10 days. It stays true after
-- the lock — the client decides which of the two to show.
-- ---------------------------------------------------------------------------
create or replace view app.agent_funding_state as
select
  a.id as agent_id,
  a.agency_id,
  coalesce(b.balance_cents, 0)::bigint as balance_cents,
  f.last_funding_at,
  coalesce(f.last_funding_at, a.created_at) as clock_start,
  extract(epoch from (now() - coalesce(f.last_funding_at, a.created_at))) / 86400.0 as days_since_funding,
  (
    coalesce(b.balance_cents, 0) <= 0
    and now() - coalesce(f.last_funding_at, a.created_at) >= interval '14 days'
  ) as funding_locked,
  (
    coalesce(b.balance_cents, 0) <= 0
    and now() - coalesce(f.last_funding_at, a.created_at) >= interval '10 days'
  ) as funding_warning,
  -- The canonical owner: the membership's login when the agent has one,
  -- otherwise the agent's own login for a pending-at-sign-up row. This is
  -- appended last so CREATE OR REPLACE VIEW can repair the already-applied
  -- view without changing any existing column's name, type or position.
  coalesce(m.user_id, a.user_id) as effective_user_id
from app.agents a
left join app.memberships m on m.id = a.membership_id
cross join lateral (
  select app.agent_last_funding_at(a.id) as last_funding_at
) f
left join lateral (
  -- The agent's own pot ONLY: the pot key is the agent id, so there is
  -- deliberately NO agency filter here.
  select sum(w.amount_cents)::bigint as balance_cents
    from app.wallet_entries w
   where w.agent_id = a.id
) b on true
where a.deleted_at is null;

comment on view app.agent_funding_state is
  'D8: read-only funding state per agent (balance, funding clock, day count, lock, canonical owner). Derived from the append-only ledger — a view, so it can never be written. The 14-day threshold mirrors FUNDING_LOCK_DAYS in the app.';
