-- 0098: log retention — the ONE path allowed to delete log evidence (Phase E5).
--
-- WHAT THIS MIGRATION CREATES
-- ---------------------------
-- `app.access_logs` (0081) and `app.webhook_events` (0082) are append-only,
-- monthly-partitioned evidence tables. A normal UPDATE, DELETE or TRUNCATE is
-- rejected by database triggers on the parent AND on every partition.
--
-- E5 needs exactly one exception. The daily maintenance worker drops whole
-- expired partitions (a metadata operation) and then must delete the rows
-- older than the retention cut-off that live in the ONE partition straddling
-- the cut-off (the "boundary partition"). A row-by-row delete is the only way
-- to remove those rows without dropping evidence that is still inside the
-- window, so it goes through the two narrowly scoped SECURITY DEFINER
-- functions installed here:
--
--   app.purge_access_logs_before(p_before timestamptz)   -> bigint (rows deleted)
--   app.purge_webhook_events_before(p_before timestamptz) -> bigint (rows deleted)
--
-- THE AUTHORIZATION GUARD — "the purge announces itself"
-- -------------------------------------------------------
-- This is the same pattern migration 0088 uses for the wallet running-balance
-- re-stitch (`app.wallet_re_stitch`): the privileged operation sets a
-- TRANSACTION-LOCAL flag with `set_config(..., true)` and the append-only
-- trigger accepts the operation ONLY while that flag is set. Here the
-- function sets TWO transaction-local settings:
--
--   app.logs_purge         = 'on'
--   app.logs_purge_before  = the cut-off, as an ISO-8601 UTC string
--
-- and the row guard accepts a DELETE only when BOTH hold AND the row's
-- `created_at` is STRICTLY OLDER than the cut-off. Any other DELETE — without
-- the flag, without a cut-off, or aimed at a row at/after the cut-off — is
-- still rejected. UPDATE is still rejected unconditionally. TRUNCATE is still
-- rejected unconditionally by the statement guards from 0081/0082 (on the
-- parent and on every partition; the E5 maintenance worker applies the same
-- guard to every partition it creates).
--
-- WHAT THE FUNCTIONS WILL NOT DO
-- ------------------------------
--  * They delete from ONE named table only — each function names its table
--    with a schema-qualified reference; there is no table-name parameter.
--  * They refuse a NULL cut-off and a cut-off in the FUTURE (`p_before > now()`
--    would otherwise allow one call to erase all evidence).
--  * They delete only rows with `created_at < p_before`; the trigger re-checks
--    the same bound row by row, so even a bug in the WHERE clause cannot take
--    a row inside the window.
--  * They reset both flags before returning (and on error) so the exception
--    cannot leak into later statements of the same transaction.
--
-- WHO MAY CALL THEM
-- -----------------
-- EXECUTE is revoked from PUBLIC, anon and authenticated. The application
-- connects as the table-owner / BYPASSRLS role (the same connection the
-- migrations and the evidence writers use), and an object owner always keeps
-- its own privileges. The functions are SECURITY DEFINER with a fixed
-- `search_path = pg_catalog, pg_temp`, so their behaviour cannot be redirected
-- by a caller-controlled search path.
--
-- HONEST LIMITS (same as 0088/0093): the transaction-local flag deters any
-- ordinary DML — application code, a stray query, a compromised SQL string —
-- from deleting evidence. It is not a defence against the database OWNER
-- role: an owner can drop a trigger or call set_config itself. That is the
-- same trust boundary the rest of the append-only guards rely on.
--
-- IDEMPOTENT. Every object is `create or replace` / `revoke`; the triggers
-- themselves are untouched (only their function bodies are replaced, which
-- updates every cloned partition trigger in place). Safe to re-apply.

-- ---------------------------------------------------------------------------
-- 1. The access_logs row guard, with the ONE purge exception.
--
--    UPDATE stays impossible. DELETE is accepted only while the purge
--    function has announced itself for THIS transaction (flag + cut-off) and
--    only for a row strictly older than that cut-off.
--
--    The trigger is cloned onto every partition by PostgreSQL; replacing the
--    function body updates the parent trigger and every partition clone at
--    once.
-- ---------------------------------------------------------------------------
create or replace function app.access_logs_append_only()
returns trigger
language plpgsql
as $$
declare
  v_purge_before text;
begin
  if tg_op = 'DELETE' then
    v_purge_before := nullif(current_setting('app.logs_purge_before', true), '');
    if current_setting('app.logs_purge', true) is distinct from 'on'
       or v_purge_before is null then
      raise exception 'access_logs is append-only: delete is not allowed';
    end if;
    if old.created_at >= v_purge_before::timestamptz then
      raise exception 'access_logs: purge may only delete rows older than the retention cut-off';
    end if;
    return old;
  end if;

  raise exception 'access_logs is append-only: % is not allowed', tg_op;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. The webhook_events row guard, with the same ONE purge exception.
-- ---------------------------------------------------------------------------
create or replace function app.webhook_events_append_only()
returns trigger
language plpgsql
as $$
declare
  v_purge_before text;
begin
  if tg_op = 'DELETE' then
    v_purge_before := nullif(current_setting('app.logs_purge_before', true), '');
    if current_setting('app.logs_purge', true) is distinct from 'on'
       or v_purge_before is null then
      raise exception 'webhook_events is append-only: delete is not allowed';
    end if;
    if old.created_at >= v_purge_before::timestamptz then
      raise exception 'webhook_events: purge may only delete rows older than the retention cut-off';
    end if;
    return old;
  end if;

  raise exception 'webhook_events is append-only: % is not allowed', tg_op;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. The access_logs purge function.
--
--    Deletes ONLY rows older than p_before from app.access_logs, ONLY while
--    it has announced itself to the row guard. Returns the number of rows
--    deleted. Called by the E5 maintenance worker for the boundary partition
--    after the fully-expired partitions have been dropped.
-- ---------------------------------------------------------------------------
create or replace function app.purge_access_logs_before(p_before timestamptz)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_deleted bigint := 0;
begin
  if p_before is null then
    raise exception 'purge_access_logs_before: a cut-off timestamp is required';
  end if;
  if p_before > now() then
    raise exception 'purge_access_logs_before: refusing a cut-off in the future';
  end if;

  -- Announce the purge for THIS transaction only. The row guard accepts a
  -- DELETE only while both values are present and the row is older than the
  -- cut-off.
  perform set_config('app.logs_purge', 'on', true);
  perform set_config(
    'app.logs_purge_before',
    to_char(p_before at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US') || 'Z',
    true
  );

  begin
    delete from app.access_logs where created_at < p_before;
    get diagnostics v_deleted = row_count;
  exception when others then
    perform set_config('app.logs_purge', 'off', true);
    perform set_config('app.logs_purge_before', '', true);
    raise;
  end;

  perform set_config('app.logs_purge', 'off', true);
  perform set_config('app.logs_purge_before', '', true);

  return v_deleted;
end;
$$;

comment on function app.purge_access_logs_before(timestamptz) is
  'E5: the only path allowed to delete rows from app.access_logs. Deletes only rows with created_at < p_before, only while it announces itself to the row guard with the transaction-local app.logs_purge / app.logs_purge_before settings.';

revoke all on function app.purge_access_logs_before(timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The webhook_events purge function — the same contract for the second
--    log table. It never touches app.webhook_event_keys (the repeat counter
--    is an index, not partitioned evidence).
-- ---------------------------------------------------------------------------
create or replace function app.purge_webhook_events_before(p_before timestamptz)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_deleted bigint := 0;
begin
  if p_before is null then
    raise exception 'purge_webhook_events_before: a cut-off timestamp is required';
  end if;
  if p_before > now() then
    raise exception 'purge_webhook_events_before: refusing a cut-off in the future';
  end if;

  perform set_config('app.logs_purge', 'on', true);
  perform set_config(
    'app.logs_purge_before',
    to_char(p_before at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US') || 'Z',
    true
  );

  begin
    delete from app.webhook_events where created_at < p_before;
    get diagnostics v_deleted = row_count;
  exception when others then
    perform set_config('app.logs_purge', 'off', true);
    perform set_config('app.logs_purge_before', '', true);
    raise;
  end;

  perform set_config('app.logs_purge', 'off', true);
  perform set_config('app.logs_purge_before', '', true);

  return v_deleted;
end;
$$;

comment on function app.purge_webhook_events_before(timestamptz) is
  'E5: the only path allowed to delete rows from app.webhook_events. Deletes only rows with created_at < p_before, only while it announces itself to the row guard with the transaction-local app.logs_purge / app.logs_purge_before settings.';

revoke all on function app.purge_webhook_events_before(timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. WHAT IS DELIBERATELY NOT CHANGED HERE
--
--    The TRUNCATE guards (`app.access_logs_no_truncate` /
--    `app.webhook_events_no_truncate`, installed on the parent and on every
--    partition by 0081/0082) stay UNCONDITIONAL. The E5 maintenance worker
--    installs the same statement-level guard on every partition it creates,
--    because PostgreSQL clones ROW triggers to a new partition but NOT
--    statement triggers. Dropping an expired partition is DDL (DROP TABLE),
--    not TRUNCATE, so the guard does not block the retention drop.
-- ---------------------------------------------------------------------------
