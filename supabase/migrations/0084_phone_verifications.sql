-- 0084: SMS phone-verification state for Phase B5.
--
-- WHY: A verified phone is a security control, while "user".phone_number is
-- only contact information. Keeping the issued OTP and its delivery state in
-- one authoritative row prevents duplicate or contradictory verification
-- sources. The raw six-digit code is NEVER stored here: code_hash contains
-- only an HMAC-SHA256 digest made with a server-side secret.
--
-- Migration numbers 0078-0085 are reserved; this file owns 0084 only.
-- The DDL is idempotent so a partially provisioned environment can safely
-- rerun it. The separate event table records Telnyx event IDs for webhook
-- idempotency while phone_verifications remains the source of truth for the
-- OTP itself.
--
-- "user".phone_verified_at is written ONLY after a successful OTP
-- verification. It must not be populated from registration or contact data.
CREATE TABLE IF NOT EXISTS app.phone_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  phone_e164 text NOT NULL,
  code_hash text NOT NULL,
  purpose text NOT NULL DEFAULT 'signup',
  attempts int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 5,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz NULL,
  verified_at timestamptz NULL,
  send_count int NOT NULL DEFAULT 1,
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  provider_message_id text NULL,
  provider_status text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS phone_verifications_user_id_idx
  ON app.phone_verifications(user_id);
CREATE INDEX IF NOT EXISTS phone_verifications_phone_e164_idx
  ON app.phone_verifications(phone_e164);
CREATE INDEX IF NOT EXISTS phone_verifications_provider_message_id_idx
  ON app.phone_verifications(provider_message_id);

ALTER TABLE app.phone_verifications ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'app'
      AND tablename = 'phone_verifications'
      AND policyname = 'allow_all'
  ) THEN
    CREATE POLICY allow_all ON app.phone_verifications
      FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Durable webhook idempotency. The unique event_id makes a repeat a no-op;
-- provider_message_id correlates an event to its authoritative OTP row.
CREATE TABLE IF NOT EXISTS app.telnyx_messaging_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL UNIQUE,
  provider_message_id text NULL,
  event_type text NOT NULL,
  attempt int NOT NULL DEFAULT 1 CHECK (attempt IN (1, 2)),
  provider_status text NULL,
  error_code text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS telnyx_messaging_events_provider_message_id_idx
  ON app.telnyx_messaging_events(provider_message_id);

ALTER TABLE app.telnyx_messaging_events ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'app'
      AND tablename = 'telnyx_messaging_events'
      AND policyname = 'allow_all'
  ) THEN
    CREATE POLICY allow_all ON app.telnyx_messaging_events
      FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;

ALTER TABLE "user" ADD COLUMN IF NOT EXISTS phone_verified_at timestamptz NULL;
COMMENT ON COLUMN "user".phone_verified_at IS
  'Written only after successful SMS OTP verification; never inferred from contact data.';
