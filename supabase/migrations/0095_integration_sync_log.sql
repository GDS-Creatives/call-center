-- Phase G4 — GoHighLevel signup workflow.
-- Operational trail for provider syncs (no money, no consent; never stores a
-- provider token or full contact PII). RLS is enabled with no permissive
-- policy for anon/authenticated; the application role is BYPASSRLS and the
-- platform admin reads through the app.

CREATE TABLE IF NOT EXISTS app.integration_sync_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  event text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('ok', 'error', 'skipped', 'pending')),
  request_redacted jsonb,
  response_redacted jsonb,
  error_message text,
  attempts integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS integration_sync_log_provider_entity_created_idx
  ON app.integration_sync_log (provider, entity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS integration_sync_log_provider_status_idx
  ON app.integration_sync_log (provider, status, created_at DESC);

ALTER TABLE app.integration_sync_log ENABLE ROW LEVEL SECURITY;
