-- 0102: correct historical Stripe payment mode mismatches.
--
-- Stripe Checkout session ids encode their mode: cs_test_* is test mode and
-- cs_live_* is live mode. Four legacy rows (created 2026-09-21/22 before
-- livemode was stamped reliably) were stored with livemode=true while their
-- sessions are cs_test_*. The admin Payments page and the "Collected · Live"
-- totals therefore counted one completed $25 test payment as live money.
--
-- Verified against the Stripe API on 2026-12-25 (all 45 payment sessions
-- retrieved with the matching test/live key). The application now also
-- derives the displayed/filtered mode from the session id prefix, so this
-- correction and the read path agree.
update app.payments
   set livemode = false
 where stripe_session_id like 'cs_test_%'
   and livemode = true;

update app.payments
   set livemode = true
 where stripe_session_id like 'cs_live_%'
   and livemode = false;
