-- 0083: G1 — identity-verification verdicts (Didit).
--
-- LANDS OUT OF ORDER (2026-12-19): the live database is already at 0097.
-- This file is deliberately SELF-CONTAINED and IDEMPOTENT — a new table, its
-- RLS policy and its indexes, with no dependency on any later migration — so
-- it can be applied after 0097 and recorded in schema_migrations. The
-- contiguity check (scripts/check-migrations.cjs) expects 0001→0097 minus
-- the still-reserved 0094–0096 once this file is on disk.
--
-- WHAT THIS MIGRATION CREATES
-- ---------------------------
-- `app.identity_verifications` stores the VERDICT of an identity check, not
-- the artifacts. Didit holds the documents, selfies and raw decision
-- payloads; this table stores only:
--   * status   — the closed verdict vocabulary, and
--   * decision — a REDACTED summary (no document images, no raw PII, no
--                provider payload). The redaction happens in the domain
--                module before any value reaches SQL.
--
-- WHY RLS IS agency_isolation (NOT allow_all)
-- -------------------------------------------
-- A row carries the agent, the agency and the IP that started the check —
-- personal data. It follows the money/PII house pattern (`agency_isolation`),
-- as on app.audit_logs / app.wallet_entries / app.webhook_events. `allow_all`
-- exists on exactly one table in this schema (app.cms_sections, public
-- website copy) and would be wrong here.
--
-- WHY THERE ARE NO APPEND-ONLY TRIGGERS ON THIS TABLE
-- ---------------------------------------------------
-- A verification has a LIFECYCLE: the session endpoint inserts `pending`,
-- then the Didit webhook (or an audited admin override) writes the verdict
-- (approved / declined / review / expired) onto that same row. The row is
-- the single verdict record — no second table, no duplicate copy. The
-- Phase G plan's append-only requirement applies to G2's agreement
-- signatures (0094), not to this verdict row.
--
-- WHY THE IDENTITY COLUMNS HAVE NO FOREIGN KEYS
-- ---------------------------------------------
-- The verdict is compliance evidence and must outlive the rows it points at
-- (the same rule as app.access_logs and app.webhook_events).

create table if not exists app.identity_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id text,
  agent_id uuid,
  agency_id uuid,
  provider text not null default 'didit',
  session_id text not null unique,
  workflow_id text,
  status text not null default 'pending',
  -- REDACTED verdict summary only. Never a document, an image or raw PII.
  decision jsonb,
  ip inet,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  constraint identity_verifications_provider_check check (provider = 'didit'),
  constraint identity_verifications_status_check check (
    status in ('pending', 'approved', 'declined', 'review', 'expired')
  )
);

comment on table app.identity_verifications is
  'G1: the identity-verification verdict (Didit). One row per verification session: pending, then the verdict. Stores the status and a REDACTED decision only — never documents, images or raw PII.';
comment on column app.identity_verifications.decision is
  'Redacted verdict summary only (webhook type, provider status, feature names). Never a document, image or raw PII.';
comment on column app.identity_verifications.ip is
  'The trusted request address that started the verification session (resolved by the one trusted-proxy helper).';

-- The E4 seam reads the latest verdict for one agent, newest first.
create index if not exists identity_verifications_agent_created_idx
  on app.identity_verifications (agent_id, created_at desc);

-- The compliance queue lists pending / review rows.
create index if not exists identity_verifications_status_idx
  on app.identity_verifications (status);

-- The compliance queue flags several agents sharing one verification IP.
create index if not exists identity_verifications_ip_idx
  on app.identity_verifications (ip)
  where ip is not null;

-- RLS: the money/PII house pattern.
alter table app.identity_verifications enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'app'
       and tablename = 'identity_verifications'
       and policyname = 'agency_isolation'
  ) then
    create policy agency_isolation on app.identity_verifications
      using (agency_id = app.current_agency_id())
      with check (agency_id = app.current_agency_id());
  end if;
end $$;

-- The application writes through its direct table-owner/BYPASSRLS
-- connection. No non-bypass PostgREST role may append or change a verdict
-- directly.
revoke insert, update, delete on table app.identity_verifications from public, anon, authenticated;
