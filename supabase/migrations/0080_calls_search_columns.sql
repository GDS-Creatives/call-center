-- 0080_calls_search_columns.sql
--
-- Caller searchability for the Phase C Calls Hub.
--   * caller_number_hash stores an HMAC-SHA256 digest of the caller's digits.
--     It is the indexed exact-match search column.
--   * caller_number_last4 stores only the final four digits and is the indexed
--     partial-search column.
-- Plaintext caller numbers are NEVER stored in, searched with, or exposed
-- through these columns. The existing app.calls.caller_number_encrypted
-- escrow remains encrypted with the server-side AES-256-GCM helper.
--
-- The escrow payload is encrypted in Node (src/server/crypto.ts), not by a
-- PostgreSQL crypto extension, so PostgreSQL cannot decrypt it in this SQL
-- migration. CallRepository.backfillCallerSearchColumns() performs the
-- existing-row backfill after 0080 is applied: it uses decryptSecret(), then
-- derives the same HMAC and last four digits, and updates rows idempotently.
-- New inbound rows are populated by the same repository write path.
--
-- All DDL is idempotent so the migration can be safely re-run.

ALTER TABLE app.calls ADD COLUMN IF NOT EXISTS caller_number_hash text;
ALTER TABLE app.calls ADD COLUMN IF NOT EXISTS caller_number_last4 text;

CREATE INDEX IF NOT EXISTS calls_caller_hash_idx
  ON app.calls (agency_id, caller_number_hash);

CREATE INDEX IF NOT EXISTS calls_caller_last4_idx
  ON app.calls (agency_id, caller_number_last4);

COMMENT ON COLUMN app.calls.caller_number_hash IS
  'HMAC-SHA256 of caller digits only; exact-match search key. Plaintext is never searchable.';
COMMENT ON COLUMN app.calls.caller_number_last4 IS
  'Final four caller digits for partial search only; plaintext caller numbers are never searchable.';
