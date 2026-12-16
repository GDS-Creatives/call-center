-- 0089: admin credit audit trail (Phase D3 — Admin › Payments › Credits).
--
-- WHY THIS MIGRATION EXISTS
-- -------------------------
-- D3's test gate is: **"Every entry logged with admin IP."** A manual
-- credit or debit is money moving without a Stripe receipt behind it, so
-- the platform has to be able to answer, later and without asking anyone:
-- who moved it, from which IP, how much, to whose wallet, and why.
--
-- `app.audit_logs` already exists (migration 0001) and is already used by
-- the caller-reveal trail (`action = 'caller_revealed'`). It has no column
-- for the request's IP address, so the trail would have had to bury it in
-- free-form metadata — unqueryable, and easy to lose.
--
-- This migration adds two COLUMNS (not another table — one audit table, one
-- source of truth) plus the indexes the Credits screen needs to list the
-- trail by action and by target.
--
-- The columns are nullable: the caller-reveal rows written before this
-- migration have no IP, and a historic row must never be rewritten to
-- acquire one. New admin-credit rows always carry both.
--
-- RLS: the table keeps its existing `agency_isolation` policy, exactly like
-- every other money table (migration 0070). The application talks to
-- Postgres as the table owner with BYPASSRLS, so platform admins can write
-- rows for ANY agency and the policy only denies the anon/authenticated
-- PostgREST roles — which must never read the audit trail directly.
-- No new policy is added: a policy that named a role helper the schema does
-- not have would break the migration, and the house pattern does not need
-- one.

alter table app.audit_logs add column if not exists ip_address text;
alter table app.audit_logs add column if not exists user_agent text;

comment on column app.audit_logs.ip_address is
  'Client IP of the request that caused this audit row (Phase D3 admin credits). Null for rows written before the column existed.';
comment on column app.audit_logs.user_agent is
  'User agent of the request that caused this audit row (Phase D3 admin credits). Null for rows written before the column existed.';

-- The Credits screen lists the trail newest-first, by action; and the
-- per-wallet history lists it by target.
create index if not exists idx_audit_logs_action_created
  on app.audit_logs (action, created_at desc);
create index if not exists idx_audit_logs_target_created
  on app.audit_logs (target_type, target_id, created_at desc);
