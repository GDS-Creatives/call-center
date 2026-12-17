-- 0081: access evidence (Phase E1 — Logs & Agent 360).
--
-- WHAT THIS MIGRATION CREATES
-- ----------------------------
-- `app.access_logs` records who reached the platform, from where, what they
-- did, how long the request took and whether it succeeded. It is the evidence
-- behind the future Admin › Logs › Access tab and Agent 360 timeline.
--
-- WHY IT IS MONTHLY-PARTITIONED
-- -----------------------------
-- Access evidence is append-only and grows with every request. E5 purges old
-- evidence by dropping whole monthly partitions, which is a metadata
-- operation instead of a long row-by-row DELETE that would lock the table.
-- The current month and the next three months are created here so the table
-- is usable immediately and the maintenance worker has room to create the
-- following partitions ahead of time.
--
-- WHY THE IDENTITY COLUMNS HAVE NO FOREIGN KEYS
-- ---------------------------------------------
-- The evidence must outlive the rows it points at. A CASCADE would destroy
-- access history when an agent, membership, agency or login is deleted, and a
-- SET NULL would mutate an append-only row. The ids are therefore captured as
-- evidence at request time and deliberately reference nothing.
--
-- WHY THE ADDRESS IS NEVER CALLER-CONTROLLED
-- -------------------------------------------
-- The application resolves the address through the one trusted-proxy helper
-- in `src/server/rate-limit.ts`. An unresolved address is stored as NULL
-- (PostgreSQL `inet` cannot contain the literal "unknown"), with
-- `ip_trusted = false`; `ip_source` still records which header was attempted.
-- A forged address is worse than an honestly missing one.
--
-- WHY THE TABLE IS APPEND-ONLY
-- ----------------------------
-- UPDATE, DELETE and TRUNCATE are rejected by database triggers. PostgreSQL
-- does not fire row triggers for TRUNCATE, so both a row trigger and a
-- statement trigger are required. E5's narrowly-authorised purge path will
-- own the only future exception.
--
-- RLS follows the money/PII house pattern (`agency_isolation`, as on
-- `app.audit_logs` and `app.wallet_entries`), not `allow_all` (which exists
-- on exactly one table, `app.cms_sections`, for public website copy). This
-- table contains IP addresses and device fingerprints, so the anon and
-- authenticated PostgREST roles must never read or append it directly.

-- ---------------------------------------------------------------------------
-- 1. The partitioned access-evidence table.
-- ---------------------------------------------------------------------------
create table if not exists app.access_logs (
  id uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),

  -- WHO. Every identity is nullable because a request can arrive before the
  -- actor is known (for example, a failed login).
  --
  -- Better Auth owns public identity rows whose id is text; the platform's
  -- membership, agent and agency ids are UUIDs. The column types follow that
  -- existing contract rather than pretending every id is a UUID.
  user_id text,
  membership_id uuid,
  agent_id uuid,
  agency_id uuid,
  session_id text,

  -- WHAT. The event vocabulary is closed in the database as well as in
  -- TypeScript; arbitrary text can never become an evidence category.
  event text not null,
  method text,
  path text,
  status int,
  duration_ms int,

  -- WHERE FROM. The IP is resolved by the server's trusted-proxy contract.
  ip inet,
  ip_source text,
  ip_trusted boolean not null default false,
  user_agent text,
  device_fingerprint text,
  request_id text,

  -- PostgreSQL requires every unique/PK column on a partitioned table to
  -- include the partition key, so the globally unique id is paired with
  -- created_at in the primary key.
  constraint access_logs_pkey primary key (id, created_at),
  constraint access_logs_event_check check (
    event in (
      'request',
      'login_success',
      'login_failure',
      'logout',
      'session_revoked',
      'password_reset'
    )
  ),
  constraint access_logs_status_check check (status is null or status between 100 and 599),
  constraint access_logs_duration_check check (duration_ms is null or duration_ms >= 0)
) partition by range (created_at);

comment on table app.access_logs is
  'Append-only, monthly-partitioned access evidence for Phase E. Rows are never updated, deleted or truncated by the application.';

comment on column app.access_logs.ip is
  'Server-resolved client address. NULL means no trusted address could be resolved; readers expose that as unknown.';

comment on column app.access_logs.ip_trusted is
  'True only when the configured trusted-proxy contract selected and validated the recorded address.';

comment on column app.access_logs.device_fingerprint is
  'SHA-256 hash of a coarse device fingerprint. The raw fingerprint is never stored.';

-- ---------------------------------------------------------------------------
-- 2. The read paths E3/E4 will need.
-- ---------------------------------------------------------------------------
-- The actor timelines are the primary Agent 360 read path.
create index if not exists access_logs_agent_created_idx
  on app.access_logs (agent_id, created_at desc);
create index if not exists access_logs_user_created_idx
  on app.access_logs (user_id, created_at desc);
create index if not exists access_logs_agency_created_idx
  on app.access_logs (agency_id, created_at desc);

-- The admin log centre can filter by a resolved address.
create index if not exists access_logs_ip_idx
  on app.access_logs (ip);

-- The global newest-first list.
create index if not exists access_logs_created_idx
  on app.access_logs (created_at desc);

-- The table is append-only and time-ordered, so BRIN is the right compact
-- index for the time predicate; the btree above remains the exact ordering
-- index.
create index if not exists access_logs_created_brin_idx
  on app.access_logs using brin (created_at);

-- ---------------------------------------------------------------------------
-- 3. Monthly partitions: the current month plus the next three.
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
    partition_name := format('access_logs_%s', to_char(partition_start, 'YYYY_MM'));

    execute format(
      'create table if not exists app.%I partition of app.access_logs for values from (%L) to (%L)',
      partition_name,
      partition_start at time zone 'utc',
      partition_end at time zone 'utc'
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4. RLS: the money/PII isolation policy, not public read access.
-- ---------------------------------------------------------------------------
alter table app.access_logs enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'app'
       and tablename = 'access_logs'
       and policyname = 'agency_isolation'
  ) then
    create policy agency_isolation on app.access_logs
      using (agency_id = app.current_agency_id())
      with check (agency_id = app.current_agency_id());
  end if;
end $$;

-- The application writes through its direct table-owner/BYPASSRLS connection.
-- No non-bypass role may append evidence directly.
revoke insert on table app.access_logs from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. The append-only row guard: no UPDATE and no DELETE.
-- ---------------------------------------------------------------------------
create or replace function app.access_logs_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'access_logs is append-only: % is not allowed', tg_op;
end;
$$;

drop trigger if exists access_logs_append_only_trg on app.access_logs;
create trigger access_logs_append_only_trg
  before update or delete on app.access_logs
  for each row execute function app.access_logs_append_only();

-- ---------------------------------------------------------------------------
-- 6. The append-only TRUNCATE guard.
--
-- PostgreSQL does not fire row triggers for TRUNCATE. Without this separate
-- statement-level trigger, one command could erase the whole history while
-- every UPDATE/DELETE check still looked healthy.
-- ---------------------------------------------------------------------------
create or replace function app.access_logs_no_truncate()
returns trigger
language plpgsql
as $$
begin
  raise exception 'access_logs is append-only: truncate is not allowed';
end;
$$;

drop trigger if exists access_logs_no_truncate_trg on app.access_logs;
create trigger access_logs_no_truncate_trg
  before truncate on app.access_logs
  for each statement execute function app.access_logs_no_truncate();

-- ---------------------------------------------------------------------------
-- 7. The SAME guard on every partition.
--
-- FILE CORRECTION AFTER APPLY (2026-12-17)
-- ------------------------------------------
-- An independent review found that a statement trigger on a PARTITIONED
-- parent is NOT inherited by its partitions. PostgreSQL clones ROW triggers
-- to a new partition, but a statement-level trigger is created only on the
-- table it names. So `TRUNCATE app.access_logs_2027_03` — a direct
-- truncation of one partition — bypassed the guard entirely, while every
-- check against the parent still looked healthy.
--
-- The guard is therefore installed on every partition as well as on the
-- parent. The partition set is read from the catalog rather than hardcoded,
-- so this covers the partitions created here AND any partition E5's
-- maintenance worker creates later (E5 must apply the same guard when it
-- creates a partition).
--
-- This block is idempotent: re-running this file repairs the live database.
-- ---------------------------------------------------------------------------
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
       -- wildcard, so `access_logs_%` also matched the partition INDEXES
       -- (access_logs_2026_12_agency_id_created_at_idx) and the trigger
       -- tried to be created on an index.
       and c.relname ~ '^access_logs_[0-9]{4}_[0-9]{2}$'
  loop
    execute format('drop trigger if exists access_logs_no_truncate_trg on app.%I', partition_name);
    execute format(
      'create trigger access_logs_no_truncate_trg
         before truncate on app.%I
         for each statement execute function app.access_logs_no_truncate()',
      partition_name
    );
  end loop;
end $$;
