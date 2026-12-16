-- 0091: reject TRUNCATE against the append-only wallet ledger.
--
-- Migration 0078 installs a BEFORE DELETE row trigger, but PostgreSQL does not
-- fire row DELETE triggers for TRUNCATE. Without this statement-level guard,
-- `TRUNCATE app.wallet_entries` could remove the whole ledger in one command
-- while every existing append-only check still appeared healthy.
--
-- A BEFORE TRUNCATE trigger on the table itself also fires when the table is
-- named in a `TRUNCATE ... CASCADE` statement, so CASCADE cannot bypass it.
--
-- This is a new migration (not a correction to an applied file). The live
-- development database must apply 0091 before the live verification suite can
-- prove this guard is present.

create or replace function app.wallet_entries_no_truncate()
returns trigger
language plpgsql
as $$
begin
  raise exception 'wallet_entries is append-only: truncate is not allowed';
end;
$$;

drop trigger if exists wallet_entries_no_truncate_trg on app.wallet_entries;
create trigger wallet_entries_no_truncate_trg
  before truncate on app.wallet_entries
  for each statement execute function app.wallet_entries_no_truncate();
