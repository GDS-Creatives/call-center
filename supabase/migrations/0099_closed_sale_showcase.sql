-- 0099_closed_sale_showcase.sql
-- F6 + F7 — Closed Sale contract, platform feed, leaderboard, showcase.
--
-- A Closed Sale is recorded in app.closed_sales (the single source of truth for
-- "how many sales did we close"). It never moves money. The sale timestamp
-- (`sale_recorded_at`) is recorded but never displayed on any Closed Sale
-- surface: no leaderboard column, no time filter, no relative time, no feed
-- timestamp, no public timestamp.
--
-- Showcase records live in separate tables (app.showcase_agents /
-- app.showcase_sales) and are NEVER counted as real closed sales. The public
-- sign-up surface reads ONLY app.showcase_social_proof, a denormalised
-- projection holding the three display fields plus the opt-in flag.

alter table app.agents add column if not exists showcase_opt_in boolean not null default false;
alter table app.agents add column if not exists showcase_opt_in_at timestamptz;

create table if not exists app.closed_sales (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references app.agencies(id),
  agent_id uuid not null references app.agents(id),
  lead_id uuid references app.leads(id) on delete set null,
  call_id uuid references app.calls(id) on delete set null,
  disposition_id uuid unique references app.dispositions(id) on delete set null,
  source text not null check (source in ('admin_entry','lead_status','agent_recorded','disposition')),
  policy_type text not null check (policy_type in ('FE','TERM','WL','IUL','MEDICARE','ANNUITY')),
  carrier text not null check (carrier in ('AP','MOO','GERBER','FORESTERS','TRANSAMERICA','COREBRIDGE','ETHOS','OTHER')),
  sale_recorded_at timestamptz not null default now(),
  created_by uuid references app.memberships(id),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists closed_sales_agent_idx on app.closed_sales(agent_id) where deleted_at is null;
create index if not exists closed_sales_agency_idx on app.closed_sales(agency_id) where deleted_at is null;
create index if not exists closed_sales_lead_idx on app.closed_sales(lead_id) where deleted_at is null;
-- One live closed sale per lead (idempotence guard for the lead-status path).
create unique index if not exists closed_sales_lead_unique
  on app.closed_sales(lead_id) where lead_id is not null and deleted_at is null;

alter table app.closed_sales enable row level security;
drop policy if exists agency_isolation on app.closed_sales;
create policy agency_isolation on app.closed_sales
  using (agency_id = app.current_agency_id())
  with check (agency_id = app.current_agency_id());

-- Admin-created showcase agents (marketing personas — never real logins, never
-- in app.agents, never counted in the leaderboard or money).
create table if not exists app.showcase_agents (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid references app.agencies(id),
  first_name text not null check (char_length(first_name) between 1 and 40),
  last_name text check (last_name is null or char_length(last_name) between 1 and 40),
  active boolean not null default true,
  created_by uuid references app.memberships(id),
  created_at timestamptz not null default now()
);

alter table app.showcase_agents enable row level security;
drop policy if exists showcase_agents_isolation on app.showcase_agents;
create policy showcase_agents_isolation on app.showcase_agents
  using (agency_id is null or agency_id = app.current_agency_id())
  with check (agency_id is null or agency_id = app.current_agency_id());

-- Admin-added showcase sales: structured agent + policy type + carrier only
-- (no free-text field). Flagged showcase by table, excluded from closed-sale
-- counts, conversion and money.
create table if not exists app.showcase_sales (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid references app.agencies(id),
  agent_id uuid references app.agents(id) on delete set null,
  showcase_agent_id uuid references app.showcase_agents(id) on delete set null,
  policy_type text not null check (policy_type in ('FE','TERM','WL','IUL','MEDICARE','ANNUITY')),
  carrier text not null check (carrier in ('AP','MOO','GERBER','FORESTERS','TRANSAMERICA','COREBRIDGE','ETHOS','OTHER')),
  active boolean not null default true,
  created_by uuid references app.memberships(id),
  created_at timestamptz not null default now(),
  constraint showcase_sales_one_agent check ((agent_id is not null) <> (showcase_agent_id is not null))
);

create index if not exists showcase_sales_active_idx on app.showcase_sales(active);

alter table app.showcase_sales enable row level security;
drop policy if exists showcase_sales_isolation on app.showcase_sales;
create policy showcase_sales_isolation on app.showcase_sales
  using (agency_id is null or agency_id = app.current_agency_id())
  with check (agency_id is null or agency_id = app.current_agency_id());

-- The public sign-up projection: exactly the three display fields, an opt-in
-- flag and an active flag. Never a lead, never a disposition, never a wallet
-- row, and never a timestamp.
create table if not exists app.showcase_social_proof (
  id uuid primary key default gen_random_uuid(),
  source_type text not null check (source_type in ('closed_sale','showcase_sale')),
  source_id uuid not null,
  first_name text not null check (char_length(first_name) between 1 and 40),
  policy_type text not null check (policy_type in ('FE','TERM','WL','IUL','MEDICARE','ANNUITY')),
  carrier text not null check (carrier in ('AP','MOO','GERBER','FORESTERS','TRANSAMERICA','COREBRIDGE','ETHOS','OTHER')),
  opt_in boolean not null default false,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (source_type, source_id)
);

create index if not exists showcase_social_proof_public_idx
  on app.showcase_social_proof(updated_at desc)
  where active = true and opt_in = true;

alter table app.showcase_social_proof enable row level security;
drop policy if exists showcase_social_proof_read on app.showcase_social_proof;
-- Server-side projection only; the public API filters active AND opt_in in SQL.
create policy showcase_social_proof_read on app.showcase_social_proof
  using (true) with check (true);
