-- 0093: D6 slice 1 — the fee-consent event log + the per-agency plan default.
--
-- FILE CORRECTION AFTER APPLY (2026-12-16)
-- ---------------------------------------------------------------------------
-- An independent review found that `agency_isolation` alone is not a safe
-- INSERT boundary for legal consent evidence: it proves only that the row is
-- in the caller's agency, not that the row belongs to the consenting agent.
-- A same-agency user could therefore forge another agent's consent event if
-- any non-bypass role ever received INSERT.
--
-- This file was ALREADY APPLIED to the live database, so the live database
-- still has the original agency-only policy. The correction below is
-- idempotent: it drops and recreates the restrictive own-agent INSERT policy,
-- so re-running this file repairs the live policy.
--
-- 0093 declares no GRANT INSERT to any role. The application writes through
-- its direct table-owner/BYPASSRLS database connection, whose owner privilege
-- remains intact. INSERT is revoked from PUBLIC and the non-bypass PostgREST
-- roles (`anon` and `authenticated`), so no non-bypass role retains INSERT.
--
-- WHAT THIS MIGRATION DOES
-- ------------------------
-- 1. New agencies default to PAY-AS-YOU-GO (a funded wallet alone unlocks
--    Go Online; `require_subscription_for_online = false`). The change is
--    `ALTER COLUMN ... SET DEFAULT`, which affects FUTURE inserts only.
--    There is deliberately NO `UPDATE app.agencies` in this file: the client
--    accepted "new agencies default pay-as-you-go; existing unchanged", so
--    every agency that exists today keeps the setting it was created with.
--
-- 2. It creates `app.fee_consent_events` — the append-only record of every
--    auto-charge consent decision an agent makes.
--
-- WHY CONSENT IS ITS OWN TABLE
-- ----------------------------
-- Consent is LEGAL EVIDENCE, not a derived fact. It cannot be recomputed
-- from a balance, a plan, an invoice or a fee row: the only thing that
-- proves an agent authorised an automatic charge is the event they created
-- when they ticked the box, carrying the policy version that was on screen
-- at that moment (and the IP, user agent and device that did it).
--
-- A boolean flag (e.g. `agents.auto_charge = true`) could be edited, and
-- editing it would destroy the evidence of what was actually agreed — so the
-- decision is stored as a HISTORY of append-only events instead. Granting
-- and revoking are both new rows; no earlier row is ever changed or
-- removed. The current consent is the latest event for that agent AT THE
-- CURRENT POLICY VERSION, so a consent given under an older policy stops
-- being valid the moment the policy version changes.
--
-- The guard below makes that structural rather than conventional: UPDATE,
-- DELETE and TRUNCATE are rejected by the DATABASE, not by application code
-- (it mirrors 0088's wallet guard and 0091's TRUNCATE guard).
--
-- The identity columns carry NO foreign keys on purpose: the evidence must
-- outlive the rows it points at. A CASCADE would destroy the consent
-- history when an agent row or a login is deleted, and a SET NULL would
-- mutate an append-only row (which the guard rejects, so the delete would
-- fail). The ids are captured as evidence at consent time instead.
--
-- `agency_id` is NOT NULL: a consent event always belongs to the agency
-- whose fees it authorises, and the agency is known when the consent is
-- made (an agent with no agency has no fees to auto-charge, so the endpoint
-- refuses instead of filing an orphan event).

-- ---------------------------------------------------------------------------
-- 1. The per-agency plan default — future inserts only.
-- ---------------------------------------------------------------------------
alter table app.agencies alter column require_subscription_for_online set default false;

-- ---------------------------------------------------------------------------
-- 2. The consent event log.
-- ---------------------------------------------------------------------------
create table if not exists app.fee_consent_events (
  id uuid primary key default gen_random_uuid(),
  -- Monotonic, assigned by the database: two events written in the same
  -- millisecond still have a total order, so "the latest event" is exact.
  "sequence" bigint generated always as identity,
  agency_id uuid not null,
  agent_id uuid not null,
  user_id text,
  consented boolean not null,
  policy_version text not null,
  consent_text text not null,
  policy_url text not null,
  ip_address text,
  ip_source text,
  ip_trusted boolean not null default false,
  user_agent text,
  device_fingerprint text,
  created_at timestamptz not null default now()
);

comment on table app.fee_consent_events is
  'Append-only legal evidence of every fee auto-charge consent decision (D6). Rows are never updated or deleted.';

-- The current consent for an agent: the latest event at one policy version.
create index if not exists fee_consent_events_agent_policy_sequence_idx
  on app.fee_consent_events (agent_id, policy_version, "sequence" desc);

-- The agency-wide history (who in this agency agreed, and when).
create index if not exists fee_consent_events_agency_created_at_idx
  on app.fee_consent_events (agency_id, created_at desc);

-- RLS: this table holds IP addresses, user agents and device fingerprints —
-- personal data — and every row is legal evidence of a consent decision.
-- It therefore follows the money/PII house pattern (`agency_isolation`, as
-- on app.audit_logs since migration 0089 and on app.wallet_entries), NOT
-- the public-CMS pattern: `allow_all` exists on exactly one table,
-- app.cms_sections, which holds public website copy.
--
-- `allow_all` would be wrong twice over here: it would let any non-bypass
-- role read every agent's IP and device, and `with check (true)` would let
-- any role INSERT a forged consent event. The append-only trigger stops
-- UPDATE and DELETE; it does nothing about a forged INSERT.
--
-- The application connects with BYPASSRLS, so the policy is never evaluated
-- for the app's own writes: it exists to deny the anon/authenticated
-- PostgREST roles.
alter table app.fee_consent_events enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'app'
       and tablename = 'fee_consent_events'
       and policyname = 'agency_isolation'
  ) then
    create policy agency_isolation on app.fee_consent_events
      using (agency_id = app.current_agency_id())
      with check (agency_id = app.current_agency_id());
  end if;
end $$;

-- The caller's own agent, for the consent INSERT boundary.
--
-- The repository had no caller-agent helper, so this mirrors the established
-- `app.current_agency_id()` contract: the caller scope carries the agent id in
-- the transaction-local `app.agent_id` setting. SECURITY DEFINER plus a fixed
-- search_path keeps policy evaluation independent of the caller's search_path;
-- the function reads no table, so it exposes no rows through definer rights.
create or replace function app.current_agent_id()
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select nullif(current_setting('app.agent_id', true), '')::uuid
$$;

comment on function app.current_agent_id() is
  'The caller''s own agent id, carried in the transaction-local app.agent_id setting. Used by the restrictive consent INSERT policy so legal evidence can only be appended for the consenting agent.';

-- RESTRICTIVE is deliberate. The unchanged `agency_isolation` policy remains
-- the permissive agency boundary; this policy is ANDed with it for INSERT, so
-- a row must also name the caller's own agent. A second permissive policy
-- would be ORed with agency_isolation and would NOT close the forgery hole.
drop policy if exists own_agent_consent_insert on app.fee_consent_events;
create policy own_agent_consent_insert on app.fee_consent_events
  as restrictive
  for insert
  with check (
    agency_id = app.current_agency_id()
    and agent_id = app.current_agent_id()
  );

-- Belt and braces: no non-bypass role may append consent evidence directly.
-- The application retains INSERT through its table-owner/BYPASSRLS connection.
revoke insert on table app.fee_consent_events from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The append-only guard: UPDATE and DELETE are rejected outright.
-- ---------------------------------------------------------------------------
create or replace function app.fee_consent_events_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'fee_consent_events is append-only: % is not allowed', tg_op;
end;
$$;

drop trigger if exists fee_consent_events_append_only_trg on app.fee_consent_events;
create trigger fee_consent_events_append_only_trg
  before update or delete on app.fee_consent_events
  for each row execute function app.fee_consent_events_append_only();

-- ---------------------------------------------------------------------------
-- 4. TRUNCATE is rejected too: PostgreSQL does not fire row triggers for
--    TRUNCATE, so without this statement-level guard the whole history
--    could be removed in one command while every append-only check still
--    looked healthy (the same hole 0091 closed for the wallet ledger).
-- ---------------------------------------------------------------------------
create or replace function app.fee_consent_events_no_truncate()
returns trigger
language plpgsql
as $$
begin
  raise exception 'fee_consent_events is append-only: truncate is not allowed';
end;
$$;

drop trigger if exists fee_consent_events_no_truncate_trg on app.fee_consent_events;
create trigger fee_consent_events_no_truncate_trg
  before truncate on app.fee_consent_events
  for each statement execute function app.fee_consent_events_no_truncate();
