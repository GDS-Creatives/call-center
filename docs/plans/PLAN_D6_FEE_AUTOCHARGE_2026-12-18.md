# PLAN — Phase D6 Slice 2: Fee Debit + Auto-Charge Sweep

- **Date:** 18 December 2026
- **Status:** 🟡 **BUILD PLAN READY — implementation has not started.** The implementation is blocked from live rollout by client answer **B6** (whose balance pays a monthly fee) and by **B1** (client approval and publication of the final Privacy Policy).
- **Live queue:** `docs/WORKPLAN.md` → Phase D → D6.
- **Master spec:** `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` §10 D-6/D-43 and `docs/client/CLIENT_DECISIONS_2026-12-10.md` §5.
- **Depends on:** migration **0093** (`app.fee_consent_events`), the per-agency billing default, and the existing append-only wallet ledger.
- **Migration:** **none needed for this plan.** **0098** is the first migration number available to this slice if implementation proves a schema change is unavoidable.
- **Effort:** ~4–6 dev-days after B1 and B6 are resolved.

> **The contract in one sentence:** a due monthly fee may debit the **agent's own wallet** exactly once, in full, only when the agent has valid consent at the current approved policy version; both the admin Charge action and the background sweep call the same transactional writer, and the append-only ledger entry is the proof that money moved.

---

## 1. Objective, scope, and non-goals

### 1.1 Objective

Build one canonical fee-charge path that:

1. debits a due `app.agent_fees` row from the agent's wallet in one transaction;
2. never overdraws the wallet and never makes a partial debit;
3. writes one append-only `app.wallet_entries` row with a deterministic idempotency key;
4. requires current, version-matched legal consent on **both** the manual and automatic paths;
5. is safe under duplicate requests, worker retries, concurrent workers, and a redelivered sweep;
6. leaves one fee failure isolated from every other fee; and
7. exposes the same behaviour through the existing admin Charge action and a pg-boss sweep.

### 1.2 In scope

- A new canonical `chargeAgentFee()` service used by both callers.
- Agent-wallet debit behind a default-off rollout flag.
- Replacement of the current status-only Charge route with the canonical service.
- A scheduled pg-boss sweep plus one bounded-retry job per fee.
- Fail-closed consent resolution in both paths, including the published CMS policy version check.
- An audit outcome for every attempted charge, written in the same transaction as a successful debit.
- Idempotency, no-overdraft, failure-isolation, and live-database verification.
- A mutual-exclusion guard so the agent-wallet path and the legacy agency weekly invoice cannot both bill the same fee.

### 1.3 Out of scope

- The agency-pays fee path, agency-level consent, and agency-pot fee debit. B6 has not selected that path, so this plan does not build it.
- Saved cards, Stripe PaymentMethods, off-session charges, recurring card charges, or card-on-file mechanisms. The repository contains none, and this slice invents none.
- Any change to the C7 caller-ID charge. B4 remains unanswered; this plan does not reinterpret or extend it.
- Fee generation pricing, subscription-plan pricing, refunds, waivers, fee forgiveness, or arrears collection.
- Auto top-up, borrowing, negative balances, or partial payment.
- A new balance column, a saved-card table, a separate charge-ledger table, or any second mutable money truth.
- Phase E log-centre work, Phase F reporting work, and Phase G integrations.

---

## 2. Current state, verified against the repository

| Area | Evidence today | Consequence for this slice |
|---|---|---|
| Fee row | `supabase/migrations/0031_agent_fees.sql:5-18` defines `app.agent_fees` with `agent_id`, `agency_id`, positive `amount_cents`, `status ∈ {pending, charged, waived, failed}`, `due_date`, nullable `invoice_id`, and `charged_at`. | The row already identifies the payer candidate, amount, due date, and terminal states. It has no wallet-entry link, but the deterministic wallet key can provide that link without a column. |
| Fee creation | `src/server/services/agent-fees.ts:18-52` generates one monthly fee per `(agent, kind, due month)` through the repository's `ON CONFLICT DO NOTHING` path (`src/server/repositories/agent-fees.ts:18-30,58-64`). | Fee generation remains unchanged. This slice starts after a pending fee exists. |
| Legacy weekly invoice | `src/server/services/agent-fees.ts:62-106` claims pending, unlinked fees with `FOR UPDATE SKIP LOCKED`, creates one **agency** invoice per agency, and writes that invoice id onto every claimed fee. | The existing invoice is an agency-pays artifact. An agent-wallet debit must not also mark that invoice paid, and both billing modes must not claim the same fee. |
| Current Charge route | `src/app/api/v1/agent-fees/[id]/charge/route.ts:15-23` changes `app.agent_fees.status` to `charged` and changes the linked invoice to `paid`. It writes no wallet row. | The route's present behaviour is a false payment receipt: it says “charged” without moving money. It must call the canonical service and must never retain a status-only fallback. |
| Fee status writer | `src/server/repositories/agent-fees.ts:47-55` updates a pending row and sets `charged_at` when the new status is `charged`. | A terminal status alone must not be treated as proof of payment. The new writer checks the ledger key first and treats `agent_fees.status` as a projection. |
| Fee consent policy | `src/domain/fee-consent.ts:20` keeps `FEE_CONSENT_POLICY_APPROVED = false`; `src/domain/fee-consent.ts:27` still names a draft policy version. | No live consent and therefore no live fee charge is permitted until B1 is approved and a final version is published. |
| Fail-closed policy check | `src/server/services/fee-consent.ts:65-90` requires approval, an active publication, a non-empty body, and an exact published/server version match. | The existing pure policy decision is reused, not reimplemented. |
| CMS publication read | `src/server/services/fee-consent.ts:111-138` reads `content.body` and `content.policy_version` from the `privacy` CMS section. Its comment at `src/server/services/fee-consent.ts:101-109` records that the admin editor currently writes `{ body }` only. `src/app/dashboard/admin/cms/page.tsx:156-166` confirms that editor behaviour. | The final policy version needs a durable publication path before rollout. A body edit must not silently erase the version and make consent fail without an explanation. |
| Current consent | `src/server/repositories/fee-consents.ts:45-69` appends evidence; `src/server/repositories/fee-consents.ts:77-88` returns the latest event for one agent at one exact policy version. `src/server/services/fee-consent.ts:240-259` returns `mayCharge` only when the policy is active and that event granted consent. | One resolver supplies the legal answer to both callers. Older-version consent is invisible; a revocation is the latest event and blocks charging. |
| Wallet ledger | `supabase/migrations/0001_callrelay_platform.sql:44` defines `app.wallet_entries` with signed `amount_cents`, `agent_id`, and a unique `idempotency_key`. | A negative `charge` row is a fee debit. The unique key is the idempotency anchor. |
| Append-only guard | `supabase/migrations/0078_wallet_entries_running_balance.sql:127-167` rejects ledger edits and deletes; `supabase/migrations/0091_wallet_no_truncate.sql` closes TRUNCATE. | The fee debit must append; it must never edit a balance or an old row. |
| Agent balance | `src/server/repositories/wallet-entries.ts:30-35,95-101` derives the agent balance from the sum of that agent's ledger rows. | There is no mutable wallet balance to update. The debit changes the derived balance by exactly the fee amount. |
| Canonical pot lock | `supabase/migrations/0086_wallet_pot_lock.sql:16-26` defines `app.wallet_pot_lock(agency_id, agent_id)`; `src/server/repositories/wallet-entries.ts:104-122` calls it. | The fee writer uses this same helper before it reads a balance and writes a debit. |
| Global money order | `src/server/services/admin-credits.ts:28-34` states the order `agency-funds:<agency>` → AGENCY pot → AGENT pot. `src/server/services/admin-credits.ts:257-321` implements the ordered lock plan. | The fee writer follows that exact order. The AGENCY pot lock is taken even though the agent-wallet fee writes only the AGENT pot, so this path cannot invert the global order. |
| No-overdraft pattern | `src/server/services/admin-credits.ts:519-535` rejects a debit that would make a pot negative; `src/server/services/admin-credits.ts:542-570` writes the ledger row with `ON CONFLICT (idempotency_key) DO NOTHING`. | The fee writer follows the same check-under-lock and insert-under-lock pattern. There is no partial fee debit. |
| Audit trail | `src/server/services/admin-credits.ts:643-704` writes the audit row in the same transaction as the ledger row. `supabase/migrations/0089_admin_credit_audit.sql:32-45` supplies `ip_address` and `user_agent`. | A successful fee debit and its audit evidence commit together or not at all. |
| pg-boss | `src/server/services/boss.ts:62-76` provides the shared start-once client. `src/worker/index.ts:38-55,70-82` creates and schedules queues. | The new sweep follows the existing worker registration pattern. |
| Per-job isolation | `src/worker/index.ts:97-120` uses `perJobResults: true` and returns a failed result for one job while continuing the batch. `src/server/services/buffer-queue.ts:83-89` shows the bounded `retryLimit`/`retryDelay` send options. | The fee sweep uses one job per fee, so one fee cannot block another and a transient failure has a bounded retry count. |
| Transaction helper | `src/server/db.ts:29-43` opens, commits, rolls back, and releases a PostgreSQL client. | The canonical service may accept a caller-owned `PoolClient`, as the D3 credit service does, so the live gate can prove the whole path inside one rolled-back transaction. |
| Live-gate pattern | `scripts/verify-admin-credits.ts:60-69`, `scripts/verify-consent-rls.ts:76-85`, and `scripts/verify-webhook-log.ts:56-62` each use one explicit transaction that is rolled back. `package.json:21-31` wires the live gates. | The new `verify:fee-autocharge` gate follows the same isolation rule and runs one at a time with the other live gates. |
| Migration reservations | `scripts/check-migrations.cjs:22-27` reserves 0083 and 0094–0096. | D6 does not use those numbers. This plan needs no migration; if a later reviewed design proves one is required, it is 0098. |
| Live client state | `docs/WORKPLAN.md:270-274` records the D6 contract and today's no-money Charge defect. `docs/WORKPLAN.md:607-612` records B1, B4, and B6. `docs/PROGRESS.md:1209` records the Privacy Policy draft and the still-disabled consent gate. | B1 and B6 are explicit rollout gates. B4 is not silently assumed or folded into this fee contract. |

### 2.1 The invoice conflict that must be closed

The current model says “the agency pays” because `generateWeeklyInvoices()` creates an agency invoice. The proposed client model says “the agent's wallet pays.” Those are mutually exclusive for the same fee.

The implementation must therefore make the modes mutually exclusive:

- while the agent-wallet rollout flag is off, the existing weekly-invoice behaviour is unchanged;
- when the agent-wallet rollout flag is enabled, the weekly-invoice generator must not claim new agent fees;
- the canonical fee writer never creates an invoice and never changes an invoice to `paid`;
- before the agent-wallet flag is enabled, operations resolves any pending legacy fee already attached to an agency invoice, because that invoice is an agency-pays artifact and must not be double-billed.

This is a safety guard, not an agency-pays implementation. If B6 selects the agency, this plan is replaced rather than extended with an unapproved agency debit.

---

## 3. The money model

### 3.1 One source of truth per fact

| Fact | Authoritative source | Projection or evidence |
|---|---|---|
| Agent spendable balance | Sum of `app.wallet_entries.amount_cents` for that agent | `running_balance` on the latest ledger row; `walletEntries.sumByAgent()` |
| Money actually moved for a fee | Existence of the unique ledger key `agent_fee_<feeId>` with the expected negative amount and agent id | `app.agent_fees.status = 'charged'`, `charged_at`, and the audit row are updated in the same transaction |
| Agent permission to be charged | Latest consent event at the current approved policy version | `resolveCurrentFeeConsent()` returns `mayCharge`; the event id and version go into the audit metadata |
| Published policy in force | Active CMS `privacy` section with a non-empty body and an exact published version | `feeConsentPolicyState()` |
| Fee amount and due date | Locked `app.agent_fees` row | Fee list and invoice history |

`app.agent_fees.status` is never accepted as proof that money moved. A row that says `charged` but has no matching ledger key is `inconsistent_state`; the service refuses to debit it and reports it for reconciliation.

### 3.2 Exact ledger movement

For fee `F`, agent `A`, agency `G`, and amount `N` cents:

| Ledger field | Exact value |
|---|---|
| `agency_id` | `G` from the locked fee row |
| `agent_id` | `A` from the locked fee row |
| `type` | `charge` |
| `amount_cents` | `-N` |
| `currency` | `USD` |
| `call_id` | `NULL` |
| `provider_reference` | `agent-fee:<F>` |
| `idempotency_key` | `agent_fee_<F>` |
| `running_balance` | Database-maintained; never supplied by the application |

The key is deterministic because the fee id is the business identity of the monthly charge. `ON CONFLICT (idempotency_key) DO NOTHING` remains the final database race guard, but the service also checks the key under the fee-row lock so it can return `already_charged` without treating a duplicate as a fresh charge.

### 3.3 The canonical transaction

`chargeAgentFee()` owns this sequence. The manual route and the sweep worker pass a `source` and actor context; neither contains money logic.

1. Open one transaction unless the caller supplies its own `PoolClient`.
2. Reject the request when `FEE_AGENT_WALLET_DEBIT_ENABLED` is off. No status, invoice, audit-success, or ledger write occurs.
3. Read the fee to learn `agency_id` and `agent_id`, then acquire all wallet locks in the one global order:
   1. transaction advisory lock `agency-funds:<agency_id>`;
   2. AGENCY pot: `app.wallet_pot_lock(agency_id, NULL)`;
   3. AGENT pot: `app.wallet_pot_lock(agency_id, agent_id)`.
4. Lock and re-read the fee with PostgreSQL's `FOR UPDATE` row lock. Reject a missing fee, a non-positive amount, a missing agency, a soft-deleted agent, or a fee whose agency no longer matches the agent's current agency.
5. Look up `app.wallet_entries` by `idempotency_key = 'agent_fee_<feeId>'`.
   - If exactly one matching row exists with the expected agent and amount, return `already_charged`; repair the fee projection to `charged` if a prior partial projection is missing. Write no second debit.
   - If the fee status is terminal but no matching ledger row exists, return `inconsistent_state`; write no debit.
6. Resolve the live CMS policy and the agent's current consent inside the same transaction. The required chain is `CMS published_version = FEE_CONSENT_POLICY_VERSION = consent event policy_version`, and the latest event at that version must have `consented = true`.
7. Read the agent's effective balance under the AGENT pot lock.
8. If the balance is less than the fee amount, write an `insufficient_funds` audit outcome with `required_cents`, `available_cents`, the fee id, policy version, and consent event id. Write no wallet row, change no invoice, and leave the fee `pending`. Return `insufficient_funds`.
9. If the balance is exactly the fee amount, debit the full amount and leave the pot at zero. If it is greater, debit the full amount and leave the remainder.
10. Insert exactly one negative `charge` ledger row using the deterministic key.
11. Update the locked fee from `pending` to `charged`, set `charged_at`, and leave `invoice_id` unchanged.
12. Insert one `agent_fee_charge` audit row in the same transaction. Its metadata names the source, outcome, amount, balance before and after, wallet entry id, fee id, agent id, consent event id, and policy version.
13. Commit. If any write fails, roll back the ledger, fee projection, and audit together.

The AGENCY pot lock is deliberate even though no agency ledger row is written. Every money path must be able to take the same sequence without an inversion. Omitting the AGENCY pot would make this path a different lock graph from the documented global order.

### 3.4 Insufficient funds: `pending`, not `failed`

The earlier WORKPLAN sketch at `docs/WORKPLAN.md:272` proposed `failed`. This plan deliberately chooses **pending**:

- an underfunded wallet can receive money later;
- `failed` is a terminal state in the existing schema, but the current repository has no explicit failed-to-pending retry transition;
- the explicit `insufficient_funds` audit outcome records why no debit occurred without pretending the fee was paid; and
- the next sweep can retry the still-pending fee after funding lands.

The existing `failed` enum value remains in the schema and is not rewritten by this slice.

### 3.5 Conservation and no-overdraft guarantees

- A successful fee changes the agent-pot sum by exactly `-N` cents.
- No agency-pot, payment, invoice, or card-provider row changes.
- A refused fee changes the agent-pot sum by zero.
- A partial debit is impossible: the comparison is `balance < amount`, and the write is the full negative amount or no write.
- A negative agent balance is never created by this path.
- The ledger key, fee-row lock, and same-transaction audit make the operation exactly-once in money terms.

---

## 4. The automatic sweep

### 4.1 Two-queue shape

| Queue | Responsibility | Money movement |
|---|---|---|
| `sweep-fee-autocharge` | Scheduled hourly at minute 5. Finds due pending fees and sends one `charge-agent-fee` job for each. | None |
| `charge-agent-fee` | Runs `chargeAgentFee()` for one fee. | Exactly one debit or no debit |

The sweep never performs a debit itself. Separating discovery from charging means one fee cannot prevent another fee from being processed, and every individual job has its own retry history.

### 4.2 Sweep discovery

The sweep does nothing unless **both** rollout flags are on:

1. `FEE_AGENT_WALLET_DEBIT_ENABLED`; and
2. `FEE_AUTOCHARGE_SWEEP_ENABLED`.

It then reads pending fees whose `due_date` is on or before the current UTC date. It excludes fees that already have the `agent_fee_<feeId>` ledger key. It reads ids in keyset pages of 500 so one large result set is not materialized at once, but it does not truncate the due set: every due pending fee is considered during that sweep.

For each fee id, the sweep sends a separate `charge-agent-fee` job. A send failure for one fee is logged and the sweep continues with the next fee; the next hourly sweep picks up a fee whose send failed.

### 4.3 Bounded retry and failure isolation

Each `charge-agent-fee` job uses:

- `retryLimit: 3`, meaning one initial attempt plus at most three retries;
- `retryDelay: 60` seconds between attempts; and
- `perJobResults: true`, so one job can be returned as failed while the other jobs in the batch continue.

Outcome handling separates business facts from transient failures:

| Outcome | Job result | Retry now? | Later retry |
|---|---|---|---|
| `charged` | completed | No | No |
| `already_charged` | completed | No | No |
| `insufficient_funds` | completed | No | Yes, on a later sweep after funding |
| `consent_required`, `policy_not_active`, or `revoked` | completed | No | Yes, on a later sweep after a valid current-version grant |
| `not_pending` or `inconsistent_state` | completed | No | No, until an operator resolves the fee |
| Database/network/unknown transient error | failed | Yes, bounded to three retries | The next hourly sweep may try again |

This avoids three pointless retries for a wallet that cannot change without a human action, while still retrying real infrastructure failures.

### 4.4 Idempotent redelivery

The sweep may enqueue the same fee more than once. The worker may run twice. A job may be redelivered after the database committed but before the worker acknowledged it. Every such case reaches the same canonical service, which checks the unique ledger key under the fee-row lock. The result is at most one wallet row for one fee.

### 4.5 Observability

The worker emits structured events for `fee_autocharge_enqueued`, `fee_autocharge_completed`, `fee_autocharge_failed`, and `fee_autocharge_retryable_error`. The event includes the fee id, agent id, outcome, amount, and safe reason. It does not log consent text, IP evidence, user-agent evidence, or device fingerprints.

---

## 5. The manual Charge path

### 5.1 Route contract

`POST /api/v1/agent-fees/[id]/charge` keeps its current `wallet:manage` authorization and agency/platform-admin scope. It changes only the action: instead of updating the fee and invoice directly, it calls `chargeAgentFee()` with `source = "manual"`.

The route resolves actor evidence through the canonical `clientIpDetails(request)` resolver. It passes the validated actor id, IP, IP source, trust flag, and user agent to the service. The service never guesses trust and never accepts an actor-supplied ip string as authoritative.

The old status-only behaviour is deleted. When the agent-wallet flag is off, the route returns a controlled `503` explaining that fee charging is not enabled. It must not mark the fee `charged` and must not mark an invoice `paid` without money.

### 5.2 Manual responses

| Service outcome | HTTP | Fee | Ledger | Invoice |
|---|---:|---|---|---|
| `charged` | 200 | `charged` | One negative row | Untouched |
| `already_charged` | 200 | `charged` | No new row | Untouched |
| `not_found` | 404 | Unchanged | No row | Untouched |
| `not_pending` | 409 | Unchanged | No row | Untouched |
| `consent_required` | 409 | `pending` | No row | Untouched |
| `policy_not_active` | 503 | `pending` | No row | Untouched |
| `revoked` | 409 | `pending` | No row | Untouched |
| `insufficient_funds` | 409 | `pending` | No row | Untouched |
| `inconsistent_state` | 409 | Unchanged | No row | Untouched |
| `fee_charging_disabled` | 503 | Unchanged | No row | Untouched |

The response names the reason and, for insufficient funds, the required and available cents. The existing admin fees panel already displays the server's error message (`src/app/dashboard/admin/payments/fees-panel.tsx:213-229`), so no new payment screen is required. The implementation must add a route test that proves a double-click or repeated request cannot create two ledger rows.

### 5.3 The waive path stays separate

`POST /api/v1/agent-fees/[id]/waive` continues to mark a pending fee `waived` without moving money. It is not an alternative debit path and does not bypass consent because no money moves. A charged fee cannot be waived.

---

## 6. Flags, configuration, and rollout order

### 6.1 One central module

All new D6 rollout flags and auto-charge constants live in one new domain module, `src/domain/fee-autocharge.ts` (not yet created). No service, route, queue, or worker may read these environment variables directly.

| Runtime flag or constant | Default | Owner and effect |
|---|---|---|
| `FEE_AGENT_WALLET_DEBIT_ENABLED` | **OFF** when unset | Enables the canonical agent-wallet debit. It gates both the manual route and each automatic charge job. Only `true` and `1` mean ON; every other value is OFF. |
| `FEE_AUTOCHARGE_SWEEP_ENABLED` | **OFF** when unset | Enables discovery and enqueueing of `charge-agent-fee` jobs. It never enables a debit by itself; `FEE_AGENT_WALLET_DEBIT_ENABLED` must also be ON. |
| `FEE_AUTOCHARGE_SWEEP_CRON` | `5 * * * *` | Hourly discovery cadence. The due-date comparison uses the database's UTC date. |
| `FEE_AUTOCHARGE_RETRY_LIMIT` | `3` | Maximum pg-boss retries for one transient fee-job failure. |
| `FEE_AUTOCHARGE_RETRY_DELAY_SECONDS` | `60` | Delay between those retries. |
| `FEE_AUTOCHARGE_PAGE_SIZE` | `500` | Keyset page size for fee-id discovery; it is not a total-work cap. |
| `FEE_AUTOCHARGE_QUEUE` | `charge-agent-fee` | Per-fee work queue name. |
| `FEE_AUTOCHARGE_SWEEP_QUEUE` | `sweep-fee-autocharge` | Scheduled discovery queue name. |
| `FEE_AUTOCHARGE_AUDIT_ACTION` | `agent_fee_charge` | Audit action used by the canonical writer. |
| `agentFeeIdempotencyKey(feeId)` | `agent_fee_<feeId>` | The one deterministic wallet key builder. |

The pre-existing legal gate `FEE_CONSENT_POLICY_APPROVED` remains in `src/domain/fee-consent.ts`; it is not duplicated in the new module. It is a client-approval constant, not a runtime rollout switch. Its current value remains `false` until B1 is answered.

### 6.2 Rollout order

| Step | Action | Gate before the next step |
|---:|---|---|
| 0 | Implement and deploy with both runtime flags unset/OFF and `FEE_CONSENT_POLICY_APPROVED = false`. The old status-only Charge behaviour is gone. | Typecheck, mocked suites, build, docs audit, and the existing live gates pass. No fee money moves. |
| 1 | Resolve B1: the client approves the final Privacy Policy; publish the exact final body and version to the active CMS `privacy` section; set `FEE_CONSENT_POLICY_APPROVED = true` and `FEE_CONSENT_POLICY_VERSION` to that same approved version. Make the CMS version durable across later body edits. | An agent can append and revoke consent; an old-version grant is invalid; a CMS version mismatch blocks the charge. |
| 2 | Resolve B6 as **agent's wallet**. Enable `FEE_AGENT_WALLET_DEBIT_ENABLED=true`; leave `FEE_AUTOCHARGE_SWEEP_ENABLED` OFF. Resolve any pending legacy fee already attached to an agency invoice. | One consented, funded canary fee creates exactly one negative ledger row, one charged fee, one audit row, no invoice change, and no second debit on retry. |
| 3 | Observe the manual canary and reconciliation output for one full billing cycle or an agreed observation window. | No overdraft, duplicate, drift, unexplained fee status, or invoice mutation. |
| 4 | Enable `FEE_AUTOCHARGE_SWEEP_ENABLED=true`. | The hourly sweep processes one fee per job; a deliberately failing fee does not block the next; a retry never creates a second ledger row. |
| 5 | Keep both flags ON only while B1's policy remains published and current. | Any policy-version change makes old consent invalid and therefore blocks new charges until consent is captured again at the new version. |

If B6 selects the agency, step 2 is not executed, both agent-wallet flags stay OFF, and this plan is replaced by a separate agency-consent and agency-pot design.

---

## 7. Schema changes

### 7.1 Decision: no migration

**No schema change is needed.** The slice uses only existing structures:

| Existing structure | Reused contract |
|---|---|
| `app.agent_fees` | Amount, agent, agency, due date, status, `invoice_id`, and `charged_at` |
| `app.wallet_entries` | Signed amount, agent pot, unique idempotency key, database-maintained running balance |
| `app.fee_consent_events` | Append-only grant/revocation history at an exact policy version |
| `app.audit_logs` | Same-transaction outcome, actor, and safe reason |
| `app.cms_sections` | Published policy body and version |

The implementation must not add a `balance_cents` column, a `wallet_entry_id` fee column, an `auto_charge` agent column, a `failure_reason` column, an attempt counter, a saved-card table, or a recurring-payment table. The ledger key already relates the fee to its money row, and the audit row already records an unsuccessful attempt's reason.

### 7.2 Migration number and reservations

- **0098** is reserved for D6 only if a separately reviewed implementation discovers a genuine schema need. This plan creates no `0098` file.
- **0083**, **0094**, **0095**, and **0096** remain reserved for Phase G and are not available to D6.
- A migration is not created merely to add a fee-to-wallet foreign key. The unique idempotency key, locked fee row, and same-transaction audit provide the required proof without another mutable link.
- No automatic backfill rewrites legacy `charged` fees. The rollout preflight reports legacy status-only rows for operator reconciliation.

### 7.3 Legacy rows

The current Charge route can create a `charged` fee with no ledger row. Those rows remain historical evidence of the old behaviour and are not silently converted into real payments. The sweep excludes them because they are not `pending`. The manual service reports a charged row without the matching key as `inconsistent_state` rather than charging it.

---

## 8. Test and live-gate plan

### 8.1 Mocked Vitest suites never touch PostgreSQL

Every new mocked suite mocks `@/server/db` and the repository boundary. It must not create a `pg.Pool`, open a connection, or call a live `verify:*` script.

| Suite | Required coverage |
|---|---|
| Domain flag/config suite | Both flags default OFF when unset; only `true`/`1` enable them; invalid values fail closed; all auto-charge constants and the idempotency-key builder live in the one central module; no other source file reads those environment variables directly. |
| Canonical fee-service suite | Exact lock order; fee-row lock; expected ledger fields and negative sign; exact balance debit; no overdraft; no partial debit; insufficient funds writes no ledger row and leaves the fee pending; duplicate call returns `already_charged`; ledger-present/fee-projection-missing reconciles without a second debit; terminal-status-without-ledger returns `inconsistent_state`; audit commits with the ledger and rolls back with it; no invoice mutation. |
| Consent suite for the fee path | Approval false; CMS missing/inactive/empty/no version/version mismatch; no current event; revoked current event; grant under an older version; current-version grant. Every non-grant case writes no ledger row. The same resolver is called by the manual and sweep paths. |
| Manual route suite | Flag off returns 503 and changes nothing; agency scope and platform-admin scope; missing fee; terminal fee; no consent; insufficient funds; successful charge; repeated request; server reason reaches the response. |
| Sweep/queue suite | Both flags required; due UTC-date selection; existing-ledger fees excluded; one job per fee; one enqueue failure does not stop later fees; bounded `retryLimit`/`retryDelay`; `perJobResults` marks one failed job without failing the others; business outcomes complete without pointless retries; transient errors remain retryable. |
| Weekly-invoice guard suite | Agent-wallet flag off preserves the legacy weekly-invoice path; agent-wallet flag on claims no new agent fee for an agency invoice; no existing invoice is deleted or mutated. |
| CMS publication regression suite | The final policy body and version publish together; a later body edit preserves `policy_version`; an inactive or empty policy remains inactive; the server constant and CMS version must match exactly. |

### 8.2 New live gate

- **Create (not yet):** `scripts/verify-fee-autocharge.ts`
- **Add (not yet):** npm script `verify:fee-autocharge` running `tsx scripts/verify-fee-autocharge.ts`.

The gate uses the real service code and the real database inside **one transaction that is rolled back**. It must not bypass consent, mock the policy, or insert a permanently approved consent row. It refuses to run with a clear precondition failure until `FEE_CONSENT_POLICY_APPROVED = true`, the live CMS privacy policy is active and non-empty, and the CMS version matches the server version. After B1, it appends its own current-version consent fixture inside the transaction and proves that fixture is absent after rollback.

Every row the gate creates carries a run marker derived from a random UUID. After rollback, the gate queries by those markers and proves zero rows remain; it does not use racy before/after row counts.

**Planned live-gate check count: 42 checks.**

| Group | Checks | What is proved |
|---|---:|---|
| Preconditions and fixture | 8 | A real approved agent and agency exist; policy approval is true; the CMS policy is active; its body is non-empty; its published version matches the server version; a current-version consent grant is appended in the transaction; a synthetic pending fee is created; its wallet key is absent before the test. |
| Manual successful debit | 12 | The outcome is `charged`; exactly one ledger row exists; its key, type, sign, amount, agent, agency, currency, and provider reference are exact; the fee is `charged` with `charged_at`; the running balance is before minus amount; the audit row names the wallet entry, consent event, policy version, source, and balance. |
| Idempotency | 5 | A second manual call reports `already_charged`; the ledger count stays one; the agent balance does not move again; the fee stays `charged`; the successful-charge audit count stays one. |
| Consent fail-closed | 6 | No current event, a revoked current event, an older-version grant, a CMS version mismatch, and an inactive/empty CMS publication each create no ledger row; every affected fee stays pending. |
| No overdraft and no partial debit | 6 | A short balance returns `insufficient_funds`; no wallet row appears; the balance is unchanged; the fee stays pending; the audit records required and available cents; a linked agency invoice is not marked paid. |
| Per-fee isolation | 3 | A deliberately failing fee writes no ledger row; the next fee still charges once; the failed fee does not change the next fee's amount or outcome. |
| Rollback proof | 2 | Marker-based wallet rows are absent after rollback; marker-based fee, consent, and audit rows are absent after rollback. |
| **Total** | **42** | **The gate must print 42/42 PASS and leave the live database unchanged.** |

The per-job pg-boss result contract is proved by mocked worker tests. The live gate proves the database transaction, isolation, consent, idempotency, and conservation behaviour without starting a queue or writing a job.

### 8.3 Full implementation gate

Run the normal project checks in this order:

1. `npm run typecheck`
2. targeted mocked Vitest suites
3. full `npm test`
4. `npm run build`
5. `npm run lint:ui`
6. `npm run audit:docs`
7. `npm run check:migrations`
8. `npm run migrate:dry-run`
9. the live gates, **one at a time**, in this order:
   - `npm run verify:money` — current baseline 40/40
   - `npm run verify:money:replay` — current baseline 42/42
   - `npm run verify:credits` — current baseline 43/43
   - `npm run verify:reconciliation` — current baseline 29/29
   - `npm run verify:consent-rls` — current baseline 53/53
   - `npm run verify:access-log` — current baseline 33/33
   - `npm run verify:webhook-log` — current baseline 64/64
   - `npm run verify:fee-autocharge` — new baseline 42/42, after B1 is live

No live gate runs concurrently with another live gate. A failure stops the rollout; it is not retried in a loop. The general mocked-test baseline recorded in `docs/WORKPLAN.md` is 1715 passed, 5 skipped, 185 files; the implementation must add tests without reducing that baseline.

---

## 9. Edge-case matrix

| Case | Required behaviour |
|---|---|
| Runtime flags unset | No automatic charge and no manual debit. The manual route returns 503 and changes no fee, invoice, or ledger row. |
| Sweep flag ON but debit flag OFF | The sweep enqueues nothing and moves no money. |
| Debit flag ON but sweep flag OFF | Manual charging works; the sweep enqueues nothing. |
| `FEE_CONSENT_POLICY_APPROVED = false` | No fee charge in either path. The reason is `policy_not_active`. |
| CMS policy missing, inactive, empty, or missing a version | No fee charge in either path. |
| CMS published version differs from the server version | No fee charge. Consent under either version is not accepted as current. |
| No consent event at the current version | The fee stays pending; no ledger row; explicit consent outcome. |
| Revocation at the current version | The fee stays pending; no ledger row; explicit revoked outcome. |
| Grant under an older policy version | It is invisible to current consent resolution; no ledger row. |
| Balance exactly equals the fee | Debit the full amount; the pot ends at zero. |
| Balance below the fee | No partial debit; no ledger row; fee stays pending; `insufficient_funds` audit. |
| Balance negative before the attempt | The fee is refused because the resulting balance would be negative; no new row makes it worse. |
| Same fee manually charged while the sweep charges it | The fee-row lock serializes them; one ledger row exists; the loser receives `already_charged`. |
| Same pg-boss job delivered twice | One ledger row exists; the second attempt returns `already_charged`. |
| Ledger row exists but the fee projection is pending | Reconcile the fee projection to `charged`; write no second debit. |
| Fee says charged but no matching ledger row exists | Return `inconsistent_state`; do not trust the mutable status and do not debit. |
| Fee is waived, failed, or otherwise not pending | No debit. Manual action returns 409. |
| Fee amount is zero or negative | Refuse. The schema normally prevents this, but the service does not rely on the schema alone. |
| Fee has no agency | Refuse; there is no agency scope for the lock or ledger row. |
| Agent was soft-deleted after fee creation | Do not autocharge that fee. Keep it pending for manual reconciliation or waiver. |
| Agent moved agency after fee creation | Refuse as `agency_changed`; do not book the debit against stale agency bookkeeping. The locked fee and current agent agency must agree. |
| One fee throws a transient database error | That job alone fails and retries at most three times. Other fee jobs continue. |
| One fee is underfunded | That job completes with `insufficient_funds`; other fee jobs continue. A later sweep retries it. |
| One fee enqueue fails | The sweep logs the failure and continues; the next hourly sweep picks it up. |
| Fee is already linked to a pending agency invoice | The agent-wallet writer never marks the invoice paid. The rollout preflight resolves this legacy overlap before enabling the flag. |
| Agent-wallet mode is enabled while weekly invoice generation is active | The mutual-exclusion guard claims no new agent fee for an agency invoice. |
| Existing agency invoice is already pending | It is not silently deleted or marked paid. Operations resolves it explicitly. |
| Policy changes after a fee was scanned but before its job runs | The job re-resolves the live policy and current consent and refuses the old-version consent. |
| Agent revokes consent after a job was enqueued | The job re-checks consent and refuses to debit. |
| Balance changes after a job was scanned | The job reads the balance under the AGENT pot lock and uses the current value. |
| C7 caller-ID charge exists for the same agent | It is a different ledger key and remains untouched. B4's wording is not used as authority for this monthly fee. |
| Stripe/card data exists elsewhere in the platform | It is not reused. This slice charges the wallet balance only. |

---

## 10. Client blockers and decisions

| Ask | Current state | What it blocks | Exact rule in this plan |
|---|---|---|---|
| **B1 — Privacy Policy approval** | The client asked us to draft it. `docs/legal/PRIVACY_POLICY_DRAFT_2026-12-17.md` exists, but the client has not approved a final version. `FEE_CONSENT_POLICY_APPROVED` remains false. | Live consent capture, the new live gate, and every real fee charge. | Fail closed until the final body and one exact final version are published in the CMS and the server constant matches. No draft, placeholder, or “coming soon” page counts as consent evidence. |
| **B4 — caller-ID charge wording** | Not answered; it was re-asked plainly in `docs/client/DRAFT_CLIENT_MESSAGE_2026-12-18.md`. | Final confirmation of C7's existing per-call charge wording. It is not a technical dependency of this monthly-fee slice. | This plan does not assume B4, change C7, reuse C7 wording as consent text, or claim the two charges are the same contract. C7 remains a separate, already-built charge. |
| **B6 — whose balance pays the monthly fee** | Unanswered. The 2026-12-18 client message asks **agent wallet or agency** and states the recommendation. | Enabling the agent-wallet flag and choosing the billing branch. | Build the agent-wallet branch behind a default-off flag. Do not build or enable agency-pays until the client explicitly chooses it. If the answer is agency, replace this plan. |

B1 and B6 are release blockers for D6 slice 2. B4 remains a client blocker for C7's final wording and must not be silently converted into an approval. The existing privacy-policy placeholders and TBC questions listed in `docs/legal/PRIVACY_POLICY_DRAFT_2026-12-17.md` also remain client work; this plan does not invent legal answers.

---

## 11. Ordered implementation slices and gates

### Slice 0 — Resolve the two decisions and the publication mechanism

- Obtain B1 approval and B6's payer answer.
- Publish the exact final Privacy Policy version through a durable CMS path.
- Set the legal approval/version constants only after publication is verified.
- Do not enable either runtime flag in this slice.

**Gate:** the consent endpoint accepts a grant at the published version; a body edit preserves the version; a mismatch fails closed; B6 is recorded.

### Slice 1 — Central flags and pure contracts

**Create (not yet):** `src/domain/fee-autocharge.ts` and `src/domain/fee-autocharge.test.ts`.

- Define the exact runtime names, defaults, queue names, cron, retry bounds, page size, audit action, and idempotency-key builder.
- Centralize flag parsing; no direct environment reads elsewhere.
- Define the typed charge outcomes and source values used by the route and worker.

**Gate:** typecheck plus the domain suite; unset flags are OFF; invalid values fail closed; a source scan finds no second reader of the two flag names.

### Slice 2 — Canonical fee writer and transaction

**Create (not yet):** `src/server/services/fee-autocharge.ts` and `src/server/services/fee-autocharge.test.ts`.

- Implement the exact transaction and lock sequence from §3.
- Add client-aware reads to the CMS section and consent repositories, and to `feeConsentPolicyState()` / `resolveCurrentFeeConsent()`, so policy, consent, fee, balance, and ledger decisions use one transaction.
- Add the agent-fee repository methods for locked read, due-fee discovery, and conditional projection update.
- Write the same-transaction audit outcome.
- Keep invoice status untouched.

**Gate:** the canonical service suite proves success, no-overdraft, no partial debit, exact lock order, idempotency, consent refusal, projection reconciliation, audit atomicity, and invoice immutability.

### Slice 3 — Manual route and invoice mutual exclusion

**Modify:** `src/app/api/v1/agent-fees/[id]/charge/route.ts`, `src/server/services/agent-fees.ts`, and the relevant existing tests.

- Delete the status-only and invoice-paid path.
- Call the canonical service with the canonical actor/IP resolver.
- Add the weekly-invoice mutual-exclusion guard while agent-wallet mode is enabled.
- Keep waive separate.

**Gate:** route tests prove authorization, every typed response, no status-only fallback, idempotent double-click behaviour, and no invoice mutation. The invoice-guard suite proves the legacy path is unchanged while the new flag is off.

### Slice 4 — pg-boss sweep and per-fee isolation

- **Create (not yet):** `src/server/services/fee-autocharge-queue.ts` and its mocked test suite.
- **Modify:** `src/worker/index.ts`.

- Create both queues, schedule discovery, send one job per fee, apply bounded retries, and use `perJobResults` for per-fee isolation.
- Register the worker with safe concurrency and structured logging.
- Do not start a queue from a request route except through the shared start-once client if the implementation needs to enqueue a retry; the scheduled worker remains the primary producer.

**Gate:** worker tests prove both flags are required, due-date selection, independent job results, bounded retry, continued processing after one failure, and duplicate-job idempotency.

### Slice 5 — Live gate, review, and rollout

- **Create (not yet):** `scripts/verify-fee-autocharge.ts`.
- **Modify:** `package.json` to add `verify:fee-autocharge`.

- Implement the 42-check rolled-back gate.
- Run an independent code review of the money writer, lock order, consent boundary, worker isolation, and gate.
- Run the full check list in §8.3 with all live gates one at a time.
- Run the manual canary in §6.2 before enabling the sweep.

**Gate:** all mocked checks, full project checks, and every live gate pass; the new gate reports 42/42; the canary produces exactly one ledger row and one audit row; the retry produces no second row; no invoice changes; no database residue remains after the live gate.

### Planned implementation file map

**Create (not yet):**

| File | Purpose |
|---|---|
| `src/domain/fee-autocharge.ts` | Central flags and auto-charge constants |
| `src/domain/fee-autocharge.test.ts` | Flag/default/config tests |
| `src/server/services/fee-autocharge.ts` | Canonical transactional fee writer |
| `src/server/services/fee-autocharge.test.ts` | Money, consent, idempotency, and audit tests |
| `src/server/services/fee-autocharge-queue.ts` | pg-boss discovery and per-fee send helpers |
| `src/server/services/fee-autocharge-queue.test.ts` | Retry and failure-isolation tests |
| `scripts/verify-fee-autocharge.ts` | 42-check live gate |

**Modify:**

| File | Change |
|---|---|
| `src/server/repositories/agent-fees.ts` | Locked read, due discovery, and projection update |
| `src/server/repositories/fee-consents.ts` | Transaction-client-aware current-consent read |
| `src/server/repositories/cms-sections.ts` | Transaction-client-aware policy read |
| `src/server/services/fee-consent.ts` | Transaction-client-aware policy and consent resolution |
| `src/server/services/agent-fees.ts` | Weekly-invoice mutual-exclusion guard |
| `src/app/api/v1/agent-fees/[id]/charge/route.ts` | Canonical manual charge and typed errors |
| `src/worker/index.ts` | Queue creation, schedule, and worker registration |
| `package.json` | `verify:fee-autocharge` script |

No migration file is planned.

---

## 12. Non-goals restated as hard boundaries

1. **No saved card, card-on-file, PaymentMethod, off-session invoice, or recurring card charge.** The monthly fee repeats, but each repetition is a fresh wallet debit backed by current consent.
2. **No agency-pays debit, agency consent, or agency invoice redesign in this slice.** B6 must select the agency before that path is designed.
3. **No C7 caller-ID behaviour change.** B4 is unanswered, and C7's `agent_buffer_charge_<callId>` rows are separate from `agent_fee_<feeId>` rows.
4. **No partial debit, overdraft, negative balance, or fee forgiven as a partial payment.**
5. **No auto top-up, credit line, or borrowing.**
6. **No second money truth.** Balance is the ledger sum; payment proof is the ledger key; `agent_fees.status` is a same-transaction projection only.
7. **No retroactive repair of legacy status-only charges.** They are reported for operator reconciliation, not silently backfilled as payments.
8. **No invoice marked paid without a payment.** The agent-wallet path never marks an agency invoice paid.
9. **No change to fee creation, fee amount calculation, plan pricing, or the weekly invoice's historical records.**
10. **No Phase E, Phase F, or Phase G work.**
11. **No rollout before B1 and B6.** Default-off flags are a safety mechanism, not a substitute for the client decisions.
12. **No database write from a mocked Vitest suite.** PostgreSQL proof belongs only in `scripts/verify-fee-autocharge.ts` (not yet created) and the existing live gates, each isolated and run one at a time.
