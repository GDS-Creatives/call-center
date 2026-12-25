-- 0105: Complete the legacy fee waiver from 0104.
--
-- 0104 waived pending fees with due_date < 2026-12-01. The September–December
-- 2026 legacy batch also contains 9 fees due on 2026-12-01 exactly (6 dialer
-- + 3 software, $450 total) that are attached to the invoices already voided
-- by 0104. This migration waives every remaining pending fee due on or before
-- 2026-12-01 and writes the same append-only audit evidence per row.
--
-- Idempotent: after this runs no pending legacy fee remains and a re-run
-- matches 0 rows / writes no audit rows.

WITH waived AS (
  UPDATE app.agent_fees
     SET status = 'waived', updated_at = now()
   WHERE status = 'pending'
     AND due_date <= DATE '2026-12-01'
  RETURNING id, agency_id, agent_id, kind, amount_cents, due_date, invoice_id
)
INSERT INTO app.audit_logs
  (agency_id, actor_user_id, action, target_type, target_id, ip_address, user_agent, metadata)
SELECT w.agency_id,
       (SELECT id FROM "user" WHERE email = 'admin@coveragecalls.com' ORDER BY id LIMIT 1),
       'legacy_fee_waived',
       'agent_fee',
       w.id::text,
       NULL,
       NULL,
       jsonb_build_object(
         'source', 'client_decision_2026-12-26',
         'reason', 'Legacy test-era fee waived by client decision (2026-12-26)',
         'agent_id', w.agent_id,
         'kind', w.kind,
         'amount_cents', w.amount_cents,
         'due_date', w.due_date,
         'invoice_id', w.invoice_id
       )
FROM waived w;
