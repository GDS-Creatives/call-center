-- 0100: signup evidence — terms/SMS consent record + signup access-log event.
--
-- The sign-up form collects two separate checkboxes:
--   1. required acceptance of the Terms of Service + Privacy Policy;
--   2. optional, unbundled SMS consent.
-- Each completed signup writes one append-only row carrying the accepted
-- flags, consent timestamp, IP address, user agent and device fingerprint so
-- the platform can prove exactly what the visitor agreed to and from where.
--
-- The auth route also writes an explicit `signup` access-log row (with the
-- new user's id, resolved IP, user agent and device fingerprint). The existing
-- closed event vocabulary gains exactly one value: `signup`.

-- 1. Allow the `signup` access-log event on the partitioned table.
alter table app.access_logs
  drop constraint if exists access_logs_event_check;

alter table app.access_logs
  add constraint access_logs_event_check check (
    event in (
      'request',
      'login_success',
      'login_failure',
      'logout',
      'session_revoked',
      'password_reset',
      'signup'
    )
  );

-- 2. Append-only signup consent evidence.
create table if not exists app.signup_consents (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  email text,
  full_name text,
  phone text,
  terms_accepted boolean not null default false,
  sms_opt_in boolean not null default false,
  ip inet,
  ip_source text,
  ip_trusted boolean not null default false,
  user_agent text,
  device_fingerprint text,
  created_at timestamptz not null default now()
);

create index if not exists signup_consents_user_idx
  on app.signup_consents (user_id);

alter table app.signup_consents enable row level security;

comment on table app.signup_consents is
  'Append-only signup consent evidence (terms acceptance + optional SMS consent) with the server-resolved IP and request metadata.';

comment on column app.signup_consents.sms_opt_in is
  'Separate optional SMS consent; never bundled with the required terms acceptance.';
