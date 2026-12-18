-- 0082: webhook evidence (Phase E2 — Logs & Agent 360).
--
-- WHAT THIS MIGRATION CREATES
-- ----------------------------
-- Two tables that together answer two DIFFERENT questions without either
-- one lying:
--
--   app.webhook_events      — one row per DELIVERY. Every delivery from
--                              Stripe and Retreaver leaves a row, including
--                              the duplicates and the signature failures.
--                              That is the fraud signal the client asked for.
--
--   app.webhook_event_keys  — one row per PROVIDER EVENT ID. It answers
--                              "have we seen this event before?" and "how
--                              many times was it delivered?" in ONE place.
--
-- WHY THE UNIQUENESS LIVES IN A SEPARATE TABLE
-- ---------------------------------------------
-- The master spec asks for `UNIQUE (source, provider_event_id)` on the
-- delivery table. The same spec also asks for "one row per delivery,
-- including duplicates and signature failures". Those two cannot both be
-- true: a duplicate delivery would violate the unique constraint and the
-- second delivery would be silently DROPPED — losing exactly the signal the
-- client wants. So the uniqueness moves to the small key table and every
-- delivery keeps its own row.
--
-- WHY THE KEY TABLE IS THE ONLY MUTABLE PART
-- -------------------------------------------
-- `app.webhook_events` is append-only evidence: UPDATE, DELETE and TRUNCATE
-- are rejected by database triggers. `app.webhook_event_keys` is an INDEX,
-- not evidence — it holds the repeat counter, which must move. It is still
-- locked down (no tenant-scoped role may read or write it), but its rows are
-- allowed to change because the counter is the point.
--
-- WHY AN UNVERIFIED DELIVERY NEVER TOUCHES THE KEY TABLE
-- -------------------------------------------------------
-- A delivery with a BAD SIGNATURE carries an untrusted body. If such a
-- body could create or increment a key row, anyone could POST forged
-- deliveries claiming a real event id and inflate its repeat count — a
-- denial of evidence. So only a VERIFIED delivery may write the key table,
-- and an unverified delivery stores NO provider event id at all. The claim
-- is still visible in the redacted payload and the payload hash proves
-- which body it was.
--
-- WHY IT IS MONTHLY-PARTITIONED
-- -----------------------------
-- The same reason as the access-evidence table: E5 purges old evidence by
-- dropping whole monthly partitions, which is a metadata operation instead
-- of a long row-by-row DELETE that would lock the table. The current month
-- and the next three months are created here.
--
-- WHY THE IDENTITY COLUMNS HAVE NO FOREIGN KEYS
-- ---------------------------------------------
-- The evidence must outlive the rows it points at. The ids are captured as
-- evidence at delivery time and deliberately reference nothing.
--
-- RLS follows the money/PII house pattern (`agency_isolation`, as on
-- `app.access_logs`, `app.audit_logs` and `app.wallet_entries`), not
-- `allow_all` (which exists on exactly one table, `app.cms_sections`, for
-- public website copy). The key table has no tenant dimension at all, so it
-- gets RLS with NO policy: a tenant-scoped role may see zero rows and write
-- nothing, and the platform's own connection reads it.

-- ---------------------------------------------------------------------------
-- 1. The key table: the authoritative "have we seen this event before?".
-- ---------------------------------------------------------------------------
create table if not exists app.webhook_event_keys (
  source text not null,
  provider_event_id text not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  delivery_count int not null default 0,

  constraint webhook_event_keys_pkey primary key (source, provider_event_id),
  constraint webhook_event_keys_source_check check (
    source in ('stripe', 'retreaver', 'telnyx', 'didit')
  ),
  constraint webhook_event_keys_delivery_count_check check (delivery_count >= 0)
);

comment on table app.webhook_event_keys is
  'E2: the authoritative repeat counter for provider event ids. One row per (source, provider_event_id); delivery_count is how many times that event was delivered. Only VERIFIED deliveries may write it. The table is an index, not evidence — its counter must move, so it is not append-only.';

comment on column app.webhook_event_keys.delivery_count is
  'How many times this provider event id has been delivered. 1 means the first delivery; 2 and above are repeats.';

-- ---------------------------------------------------------------------------
-- 2. The delivery table: one append-only row per delivery.
-- ---------------------------------------------------------------------------
create table if not exists app.webhook_events (
  id uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),

  -- WHO / WHAT. The source vocabulary is closed in the database as well as
  -- in TypeScript, so a delivery can never become a category nobody reads.
  source text not null,
  event_type text,

  -- The provider's event id. NULL for a delivery whose body could not be
  -- verified — an untrusted body may never claim an event id.
  provider_event_id text,

  -- The closed status vocabulary. The precedence is
  --   error > duplicate > ignored > ok
  -- and it is enforced by ONE pure function in the application
  -- (`resolveWebhookStatus`), never re-derived at a call site.
  status text not null,

  -- WHERE FROM. The delivery address is the PROVIDER's server, never the
  -- customer's device: the customer IP for a payment is captured at
  -- checkout. The address is resolved through the one trusted-proxy helper.
  request_ip inet,
  ip_source text,
  ip_trusted boolean not null default false,

  -- WHAT CAME BACK.
  response_code int,

  -- The allowlisted, size-capped fragment of the headers and the body.
  -- The raw payload is NEVER stored, and neither is the signature, the
  -- cookies, the Authorization header or any card data.
  headers_redacted jsonb,
  payload_redacted jsonb,

  -- sha256 of the RAW body. It proves "this is the same body we saw
  -- before" without keeping the body.
  payload_hash text,

  -- WHAT IT RELATES TO. `related_id` is text, not uuid, because the
  -- providers' own ids (a Stripe session, a Retreaver call uuid, a DID) are
  -- strings — the column holds the provider's identifier.
  related_type text,
  related_id text,

  agent_id uuid,
  agency_id uuid,

  -- PostgreSQL requires every unique/PK column on a partitioned table to
  -- include the partition key, so the globally unique id is paired with
  -- created_at in the primary key.
  constraint webhook_events_pkey primary key (id, created_at),
  constraint webhook_events_source_check check (
    source in ('stripe', 'retreaver', 'telnyx', 'didit')
  ),
  constraint webhook_events_status_check check (
    status in ('ok', 'error', 'ignored', 'duplicate')
  ),
  constraint webhook_events_response_code_check check (
    response_code is null or response_code between 100 and 599
  )
) partition by range (created_at);

comment on table app.webhook_events is
  'Append-only, monthly-partitioned webhook delivery evidence for Phase E. One row per DELIVERY — including duplicates and signature failures. Rows are never updated, deleted or truncated by the application.';

comment on column app.webhook_events.provider_event_id is
  'The provider event id, set ONLY for a verified delivery. An unverified body may never claim an event id, so it cannot inflate the repeat counter.';

comment on column app.webhook_events.payload_hash is
  'SHA-256 of the raw request body. Proves two deliveries carried the same bytes without keeping the bytes.';

comment on column app.webhook_events.payload_redacted is
  'An allowlisted, size-capped fragment of the body: object ids, event types, amounts and statuses. Never the raw payload, never PII, never card data.';

-- ---------------------------------------------------------------------------
-- 3. The read paths E3 will need.
-- ---------------------------------------------------------------------------
-- The admin log centre lists newest-first and filters by source.
create index if not exists webhook_events_created_idx
  on app.webhook_events (created_at desc);
create index if not exists webhook_events_source_created_idx
  on app.webhook_events (source, created_at desc);

-- The admin log centre can filter by a provider event id and follow the
-- repeats of one event.
create index if not exists webhook_events_provider_event_idx
  on app.webhook_events (source, provider_event_id);
create index if not exists webhook_events_related_idx
  on app.webhook_events (related_type, related_id);

-- E4's Agent 360 reads ONE agent's deliveries, newest first, and the admin
-- log centre reads ONE agency's deliveries. Without these two indexes the
-- per-agent lookup is a sequential scan of every partition — and these are
-- the two filters the whole log centre is built on.
create index if not exists webhook_events_agent_created_idx
  on app.webhook_events (agent_id, created_at desc);
create index if not exists webhook_events_agency_created_idx
  on app.webhook_events (agency_id, created_at desc);

-- The table is append-only and time-ordered, so BRIN is the right compact
-- index for the time predicate; the btree above remains the exact ordering
-- index.
create index if not exists webhook_events_created_brin_idx
  on app.webhook_events using brin (created_at);

-- The key table's whole purpose is "look this event id up".
create index if not exists webhook_event_keys_last_seen_idx
  on app.webhook_event_keys (last_seen_at desc);

-- ---------------------------------------------------------------------------
-- 4. Monthly partitions: the current month plus the next three.
-- ---------------------------------------------------------------------------
do $$
declare
  month_utc timestamp;
  partition_start timestamp;
  partition_end timestamp;
  partition_name text;
  month_offset integer;
begin
  month_utc := date_trunc('month', now() at time zone 'utc');

  for month_offset in 0..3 loop
    partition_start := month_utc + make_interval(months => month_offset);
    partition_end := partition_start + interval '1 month';
    partition_name := format('webhook_events_%s', to_char(partition_start, 'YYYY_MM'));

    execute format(
      'create table if not exists app.%I partition of app.webhook_events for values from (%L) to (%L)',
      partition_name,
      partition_start at time zone 'utc',
      partition_end at time zone 'utc'
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 5. RLS: the money/PII isolation policy, not public read access.
-- ---------------------------------------------------------------------------
alter table app.webhook_events enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'app'
       and tablename = 'webhook_events'
       and policyname = 'agency_isolation'
  ) then
    create policy agency_isolation on app.webhook_events
      using (agency_id = app.current_agency_id())
      with check (agency_id = app.current_agency_id());
  end if;
end $$;

-- The key table has no tenant dimension, so it gets RLS with NO policy: a
-- tenant-scoped role may see zero rows and write nothing. There is
-- deliberately no `allow_all` here — that policy exists on exactly one
-- table in this schema (cms_sections, for public website copy).
alter table app.webhook_event_keys enable row level security;

-- The application writes through its direct table-owner/BYPASSRLS
-- connection. No non-bypass role may append evidence or touch the counter
-- directly.
revoke insert, update, delete on table app.webhook_events from public, anon, authenticated;
revoke insert, update, delete on table app.webhook_event_keys from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. The append-only row guard on the DELIVERY table: no UPDATE, no DELETE.
-- ---------------------------------------------------------------------------
create or replace function app.webhook_events_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'webhook_events is append-only: % is not allowed', tg_op;
end;
$$;

drop trigger if exists webhook_events_append_only_trg on app.webhook_events;
create trigger webhook_events_append_only_trg
  before update or delete on app.webhook_events
  for each row execute function app.webhook_events_append_only();

-- ---------------------------------------------------------------------------
-- 7. The append-only TRUNCATE guard.
--
-- PostgreSQL does not fire row triggers for TRUNCATE. Without this separate
-- statement-level trigger, one command could erase the whole history while
-- every UPDATE/DELETE check still looked healthy.
--
-- The guard is installed on the parent AND on every partition: PostgreSQL
-- clones ROW triggers to a partition but NOT statement triggers, so
-- `TRUNCATE app.webhook_events_2027_03` by the owner would otherwise
-- bypass the guard entirely. The partition set is read from the catalog
-- rather than hardcoded, so this covers the partitions created here AND any
-- partition E5's maintenance worker creates later (E5 must apply the same
-- guard when it creates a partition).
-- ---------------------------------------------------------------------------
create or replace function app.webhook_events_no_truncate()
returns trigger
language plpgsql
as $$
begin
  raise exception 'webhook_events is append-only: truncate is not allowed';
end;
$$;

drop trigger if exists webhook_events_no_truncate_trg on app.webhook_events;
create trigger webhook_events_no_truncate_trg
  before truncate on app.webhook_events
  for each statement execute function app.webhook_events_no_truncate();

do $$
declare
  partition_name text;
begin
  for partition_name in
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'app'
       and c.relispartition
       -- An anchored regex, NOT a LIKE: in LIKE, `_` is a single-character
       -- wildcard, so `webhook_events_%` would also match the partition
       -- INDEXES.
       and c.relname ~ '^webhook_events_[0-9]{4}_[0-9]{2}$'
  loop
    execute format('drop trigger if exists webhook_events_no_truncate_trg on app.%I', partition_name);
    execute format(
      'create trigger webhook_events_no_truncate_trg
         before truncate on app.%I
         for each statement execute function app.webhook_events_no_truncate()',
      partition_name
    );
  end loop;
end $$;

-- The key table is an index, not evidence: its counter must move. But it is
-- still protected from being erased — a missing key row would make a
-- duplicate delivery look like a first delivery. Only the counter and the
-- last-seen stamp may change.
create or replace function app.webhook_event_keys_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' then
    if new.source is distinct from old.source
       or new.provider_event_id is distinct from old.provider_event_id
       or new.first_seen_at is distinct from old.first_seen_at
    then
      raise exception 'webhook_event_keys: only delivery_count and last_seen_at may change';
    end if;
    return new;
  end if;
  raise exception 'webhook_event_keys is append-only: % is not allowed', tg_op;
end;
$$;

drop trigger if exists webhook_event_keys_guard_trg on app.webhook_event_keys;
create trigger webhook_event_keys_guard_trg
  before update or delete on app.webhook_event_keys
  for each row execute function app.webhook_event_keys_guard();

drop trigger if exists webhook_event_keys_no_truncate_trg on app.webhook_event_keys;
create trigger webhook_event_keys_no_truncate_trg
  before truncate on app.webhook_event_keys
  for each statement execute function app.webhook_events_no_truncate();
