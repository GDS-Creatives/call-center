-- 0097: immutable checkout-customer IP evidence for payments.
--
-- The address captured here is the CUSTOMER's address at checkout creation.
-- It is intentionally separate from app.webhook_events.request_ip, which is
-- the provider's delivery address. A checkout IP must never be overwritten
-- later with a webhook address.
--
-- This migration is idempotent so it can be re-applied safely during a
-- rolling deployment. It is intentionally NOT applied by the E3 worker.

alter table app.payments
  add column if not exists ip_address inet;

alter table app.payments
  add column if not exists ip_source text;

alter table app.payments
  add column if not exists ip_trusted boolean not null default false;

comment on column app.payments.ip_address is
  'Customer IP captured at checkout creation from clientIpDetails(); NULL when no trusted address could be resolved.';
comment on column app.payments.ip_source is
  'The request header source used by clientIpDetails() when the checkout IP was captured.';
comment on column app.payments.ip_trusted is
  'Whether the checkout IP came from the configured trusted proxy header.';

-- The checkout evidence is immutable after insertion. Existing payment writers
-- may still update status, completion data and the live/test marker, but they
-- may never replace the customer address with another value.
create or replace function app.payments_checkout_ip_immutable()
returns trigger
language plpgsql
as $$
begin
  if new.ip_address is distinct from old.ip_address
     or new.ip_source is distinct from old.ip_source
     or new.ip_trusted is distinct from old.ip_trusted
  then
    raise exception 'payments checkout IP evidence is immutable';
  end if;
  return new;
end;
$$;

drop trigger if exists payments_checkout_ip_immutable_trg on app.payments;
create trigger payments_checkout_ip_immutable_trg
  before update on app.payments
  for each row execute function app.payments_checkout_ip_immutable();
