-- 0090: the caller-reveal verdict (Phase C7 — post-buffer caller-ID deduction).
--
-- WHY THIS MIGRATION EXISTS
-- -------------------------
-- The client's contract (docs/client/CLIENT_DECISIONS_2026-12-10.md §2):
--
--   "the 19 dollars will only be deducted from the wallet after the 30
--    seconds crossed and the caller ID will be revealed"
--
--   "Under any circumstances if the client has less balance … then he should
--    be out of routing"
--
--   "A blocked reveal writes no ledger row."
--
-- So the reveal and the deduction must be ONE ATOMIC EVENT, and the reveal
-- must be IMPOSSIBLE without the deduction.
--
-- HOW THAT IS GUARANTEED
-- -----------------------
-- The verdict of that event is PERSISTED on the call, in this column. The
-- reveal gate reads it; the money path writes it. Both halves therefore
-- read the SAME fact, so they cannot disagree:
--
--   'pending'    — the buffer has not elapsed yet, or the event has not run.
--                  The number stays masked.
--   'charged'    — the wallet paid. The reveal is unlocked. A wallet_entries
--                  row exists.
--   'blocked'    — the wallet was short. The number stays masked and NO
--                  ledger row was written.
--   'free'       — there was nothing to pay (an unpriced call, or a
--                  subscription covered it). The reveal is unlocked; no row.
--   'not_crossed'— the call ended before the buffer elapsed. The number
--                  stays masked; no row.
--   'legacy'     — the call predates C7 and was charged by the OLD rule
--                  (a partial `min(balance, price)` charge at call end).
--                  The reconciliation judge applies the old rules to these
--                  and the new rules to the rest, so the history is never
--                  judged by the wrong rules.
--
-- WHY A COLUMN AND NOT A SECOND TABLE
-- ------------------------------------
-- One wallet, one ledger, one source of truth. These columns are the
-- VERDICT of the atomic event, not a second copy of the money — the amount
-- that was paid lives in `wallet_entries`, and `buffer_charge_cents` is only
-- a copy of what the charge row says (it exists so the reconciliation view
-- can read the charge WITHOUT joining the ledger).
--
-- THE BACKFILL
-- ------------
-- Every row that exists today was charged (or not charged) under the OLD
-- rule, so every existing row is 'legacy'. New rows default to 'pending'.
-- The default is changed AFTER the backfill, so a row inserted between the
-- two statements could not exist — the table is locked by the ALTER anyway.

alter table app.calls add column if not exists caller_reveal_state text;

update app.calls set caller_reveal_state = 'legacy' where caller_reveal_state is null;

alter table app.calls alter column caller_reveal_state set default 'pending';

alter table app.calls alter column caller_reveal_state set not null;

-- The allowed states. A typo in the application must fail loudly at the
-- database rather than create a state the reveal gate does not understand
-- (which would silently mask every caller number).
alter table app.calls drop constraint if exists calls_caller_reveal_state_check;
alter table app.calls add constraint calls_caller_reveal_state_check
  check (caller_reveal_state in (
    'legacy', 'pending', 'charged', 'blocked', 'free', 'not_crossed'
  ));

alter table app.calls add column if not exists buffer_charged_at timestamptz;
alter table app.calls add column if not exists buffer_charge_cents integer;

comment on column app.calls.caller_reveal_state is
  'C7 reveal verdict: legacy | pending | charged | blocked | free | not_crossed. The reveal gate reads it; the buffer-charge transaction writes it.';
comment on column app.calls.buffer_charged_at is
  'When the buffer-crossing charge was applied (Phase C7).';
comment on column app.calls.buffer_charge_cents is
  'The amount charged at the buffer crossing (Phase C7). Mirrors the wallet_entries row; 0 when nothing was charged.';

-- The worker finds the calls whose buffer has elapsed but whose verdict is
-- still pending. The partial index keeps that lookup to the live calls only
-- (a finished call is never pending again).
create index if not exists idx_calls_reveal_pending
  on app.calls (caller_reveal_state, connected_at)
  where caller_reveal_state = 'pending';
