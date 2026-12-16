-- 0078: wallet_entries.running_balance (Phase D1 — single-pot ledger).
--
-- One row per money movement; `running_balance` is the cumulative balance of
-- the pot the row belongs to, so the ledger can be checked with ONE
-- arithmetic rule:  previous_running_balance + amount_cents = running_balance.
--
-- Pot:
--   * agent_id IS NOT NULL -> THE AGENT'S wallet. One pot per AGENT — the
--     agency_id on the row is bookkeeping (which agency the movement belongs
--     to for reporting/RLS), NOT part of the balance identity. An agent whose
--     rows span two agencies (they moved agencies) still has ONE balance,
--     which is what the client asked for and what D7 reconciles.
--   * agent_id IS NULL      -> the agency's own pot (agency-level ledger).
--
-- The column is DERIVED and trigger-maintained:
--   * app code can never set it — the BEFORE INSERT trigger always overwrites
--     whatever the INSERT supplied.
--   * the ledger fields (type / amount / currency / call / idempotency key /
--     agency / agent / created_at) are append-only — the guard trigger rejects
--     any UPDATE that changes them. Only `running_balance` may move, and only
--     through the trigger's own forward-fix.
--
-- The authoritative balance is still SUM(amount_cents); `running_balance` is a
-- materialised convenience that makes every row self-checking (and is what
-- Phase D7 reconciles).

alter table app.wallet_entries add column if not exists running_balance bigint;

-- Backfill: cumulative sum per pot, ordered by (created_at, id).
update app.wallet_entries w
   set running_balance = s.cum
  from (
    select id,
           sum(amount_cents) over (
             partition by case
               when agent_id is not null then 'agent:' || agent_id::text
               else 'agency:' || agency_id::text
             end
             order by created_at, id
             rows unbounded preceding
           ) as cum
      from app.wallet_entries
  ) s
 where w.id = s.id
   and w.running_balance is distinct from s.cum;

alter table app.wallet_entries alter column running_balance set not null;

-- Hot-path index for the trigger's "previous row in this pot" lookup.
create index if not exists idx_wallet_entries_pot_running
  on app.wallet_entries (agent_id, created_at, id);
create index if not exists idx_wallet_entries_agency_pot_running
  on app.wallet_entries (agency_id, created_at, id)
  where agent_id is null;

-- BEFORE INSERT: set the row's running balance from the previous row in the
-- same pot. Serialized per pot so two concurrent inserts can never read the
-- same "previous row" and write the same running balance.
create or replace function app.wallet_entries_running_balance_before_insert()
returns trigger
language plpgsql
as $$
declare
  prev_balance bigint := 0;
  pot_key text;
begin
  pot_key := case
    when new.agent_id is not null then 'wallet-pot:agent:' || new.agent_id::text
    else 'wallet-pot:agency:' || new.agency_id::text
  end;

  -- Advisory xact lock: serializes concurrent writers into the same pot.
  -- The function is VOLATILE, so the SELECT below takes a fresh snapshot
  -- AFTER the lock is granted and sees the committed predecessor row.
  perform pg_advisory_xact_lock(hashtext(pot_key));

  select w.running_balance
    into prev_balance
    from app.wallet_entries w
   where (
         (w.agent_id is not null and new.agent_id is not null and w.agent_id = new.agent_id)
      or (w.agent_id is null and new.agent_id is null and w.agency_id = new.agency_id)
       )
     and (w.created_at, w.id) < (new.created_at, new.id)
   order by w.created_at desc, w.id desc
   limit 1;

  prev_balance := coalesce(prev_balance, 0);
  new.running_balance := prev_balance + new.amount_cents;
  return new;
end;
$$;

drop trigger if exists wallet_entries_running_balance_before_insert_trg on app.wallet_entries;
create trigger wallet_entries_running_balance_before_insert_trg
  before insert on app.wallet_entries
  for each row execute function app.wallet_entries_running_balance_before_insert();

-- AFTER INSERT: a row inserted with an OLDER created_at shifts every later row
-- in the pot, so re-stitch the tail. Normal appends touch zero rows.
create or replace function app.wallet_entries_running_balance_after_insert()
returns trigger
language plpgsql
as $$
begin
  perform pg_advisory_xact_lock(hashtext(case
    when new.agent_id is not null then 'wallet-pot:agent:' || new.agent_id::text
    else 'wallet-pot:agency:' || new.agency_id::text
  end));

  update app.wallet_entries w
     set running_balance = w.running_balance + new.amount_cents
   where (
         (w.agent_id is not null and new.agent_id is not null and w.agent_id = new.agent_id)
      or (w.agent_id is null and new.agent_id is null and w.agency_id = new.agency_id)
       )
     and (w.created_at, w.id) > (new.created_at, new.id);
  return null;
end;
$$;

drop trigger if exists wallet_entries_running_balance_after_insert_trg on app.wallet_entries;
create trigger wallet_entries_running_balance_after_insert_trg
  after insert on app.wallet_entries
  for each row execute function app.wallet_entries_running_balance_after_insert();

-- Append-only guard: the ledger fields can never be rewritten. Only
-- `running_balance` may move (the forward-fix above writes it).
create or replace function app.wallet_entries_append_only()
returns trigger
language plpgsql
as $$
begin
  if new.type <> old.type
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
  return new;
end;
$$;

drop trigger if exists wallet_entries_append_only_trg on app.wallet_entries;
create trigger wallet_entries_append_only_trg
  before update on app.wallet_entries
  for each row execute function app.wallet_entries_append_only();

-- A ledger row is never deleted (the running balance would silently change).
create or replace function app.wallet_entries_no_delete()
returns trigger
language plpgsql
as $$
begin
  raise exception 'wallet_entries is append-only: delete is not allowed (id=%)', old.id;
end;
$$;

drop trigger if exists wallet_entries_no_delete_trg on app.wallet_entries;
create trigger wallet_entries_no_delete_trg
  before delete on app.wallet_entries
  for each row execute function app.wallet_entries_no_delete();
