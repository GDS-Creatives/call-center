-- 0086: one advisory-lock helper for the wallet pot (Phase D2 hardening).
--
-- Migration 0078 takes a per-pot advisory lock inside the BEFORE/AFTER INSERT
-- triggers so the running balance can never be stitched from a stale snapshot.
--
-- The APP has to take the SAME lock whenever it READS a balance and then
-- WRITES a charge from it — the per-call agent charge does exactly that:
-- read the agent's balance, then debit `min(balance, price)`. Without the
-- lock, two concurrent calls for the same agent could both read the same
-- balance and both charge it, driving the pot negative — the guarantee the
-- single-pot charge documents ("the charge never exceeds the balance").
--
-- The lock key now lives in ONE place — `app.wallet_pot_lock()` — and both the
-- triggers and the app call it, so the two can never drift apart.

create or replace function app.wallet_pot_lock(p_agency_id uuid, p_agent_id uuid)
returns void
language plpgsql
as $$
begin
  perform pg_advisory_xact_lock(hashtext(case
    when p_agent_id is not null then 'wallet-pot:agent:' || p_agent_id::text
    else 'wallet-pot:agency:' || p_agency_id::text
  end));
end;
$$;

-- BEFORE INSERT: same behaviour as 0078, now through the shared helper.
create or replace function app.wallet_entries_running_balance_before_insert()
returns trigger
language plpgsql
as $$
declare
  prev_balance bigint := 0;
begin
  -- Advisory xact lock: serializes concurrent writers into the same pot.
  -- The function is VOLATILE, so the SELECT below takes a fresh snapshot
  -- AFTER the lock is granted and sees the committed predecessor row.
  perform app.wallet_pot_lock(new.agency_id, new.agent_id);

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

-- AFTER INSERT: a row inserted with an OLDER created_at shifts every later row
-- in the pot, so re-stitch the tail. Normal appends touch zero rows.
create or replace function app.wallet_entries_running_balance_after_insert()
returns trigger
language plpgsql
as $$
begin
  perform app.wallet_pot_lock(new.agency_id, new.agent_id);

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
