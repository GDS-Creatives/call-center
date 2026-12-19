# Coverage Calls Platform — Progress Report (2026-12-19)

**Report date:** 2026-12-19
**Repo:** `C:\Users\jaisi\Documents\GDS Creatives\call-center`
**Scope:** **D6 slice 2 built and reviewed**, **E3's second review-fix round closed**, the **E4 build plan landed**, and **two live gates repaired**
**Live queue:** `docs/WORKPLAN.md` · **Append-only log:** `docs/PROGRESS.md`

---

## 1. Executive summary

**44 of 55 core tasks are shipped and verified (80%).** Eleven remain: **B0** (blocked on the client's 10DLC paperwork), **D6 slice 2** (now **code-complete and reviewed** — it counts as remaining only because its live gate cannot pass until the client's Privacy Policy is approved), **E4–E5**, and **F1–F7**.

Today was a **build, review and repair** day:

1. **D6 slice 2 — the fee debit and the auto-charge sweep — was built** (26 files, +4,528 / −40), then the independent review came back **FAIL (2 MAJOR + 7 MINOR)**. Every finding was closed at source with regression tests, the slice was committed (`346dc03`), and the **re-review returned PASS** — with 2 MINOR + 5 NIT notes, also closed (`c2d98d5`).
2. **The binding 42-check D6 live gate now exists** (`npm run verify:fee-autocharge`). It **refuses before opening any transaction** until client ask **B1** is resolved — it currently reports exactly **3 unmet preconditions** and writes nothing. Its harness is proven today by a selftest (**5/5**) that also `EXPLAIN`-checks all 23 gate statements.
3. **E3's re-review came back FAIL (3 MAJOR + 1 MINOR + 1 NIT)** — the mandatory live gate was red and asserted the wrong rollback invariant, its Calls and Payments checks were vacuous, and the Access account filter dropped resolvable rows. All five were closed at source and committed (`4744ae9`); the **re-review then returned PASS WITH NOTES** (1 MINOR + 3 NIT, closed in `c2d98d5`).
4. **Two live gates were red and both were the gate's fault** — `verify:access-log` (32/33) and `verify:admin-logs` (23/24) asserted `app.access_logs` was empty after rollback. It is append-only evidence and 20 genuine rows exist. Both are now **marker-based** and green (33/33 and 35/35).
5. **The E4 (Agent 360) build plan landed** (858 lines, 14 sections) — including the **G1 identity seam** agreed yesterday.

**No money moved today.** Not one cent. The ledger still holds **16 rows totalling 316,360 cents**; every agent balance and agency pot is unchanged; **0 consent events**, **0 fees charged**, `FEE_CONSENT_POLICY_APPROVED` still `false`, both rollout flags still OFF, **no migration**.

---

## 2. The scoreboard

| Phase | Name | Status |
|---|---|---|
| 0 | Design System | ✅ Complete |
| 0.8 | Codemod + theme hardening | ✅ Complete |
| 0.9 | Calls loop fix + sidebar + light/dark | ✅ Complete |
| A | Declutter | ✅ Complete (10/10) |
| B | Signup + First-Run | 🟡 **B1–B5 code-complete & verified · 🔴 B0 blocked on the client's 10DLC data** |
| C | Calls Hub | ✅ Complete (C1–C7, including the C7 caller-ID charge) |
| D | Money | 🟡 **D1–D5, D7, D8 shipped & live-verified · D6 slice 1 shipped · D6 slice 2 CODE-COMPLETE & reviewed, rollout blocked on B1 + B6** |
| E | Logs & Agent 360 | 🟡 **E1 + E2 + E3 shipped & live-verified (E3 round 2 closed) · E4 build plan written · E5 not started** |
| F | Reports + Polish | ⏸️ Not started — the plan carries **F6 (the leaderboard, no timestamp)** and **F7 (the marketing showcase)** |
| G | Deferred integrations | ⏸️ After F — **except G1 (Didit), pulled ahead of F on 2026-12-18** |

---

## 3. What shipped today (7 commits)

| Commit | What it is |
|---|---|
| `28aa2bb` | **The E4 Agent 360 build plan** — 858 lines, 14 sections: the six-tab screen, the canonical reader map, five pure read-time risk signals, the G1 identity seam, agent-scoped compliance evidence, safe exports, the hard boundaries, and a proposed 44-check live gate. |
| `346dc03` | **Phase D6 slice 2 — the agent-wallet fee debit and the auto-charge sweep.** 26 files, +4,528 / −40. The canonical `chargeAgentFee()` writer, the rewritten manual Charge route, the weekly-invoice mutual exclusion, the hourly pg-boss sweep, the durable CMS `policy_version` publication path, the **42-check live gate** + its selftest, and **41 new unit tests** across six new suites. |
| `4744ae9` | **Phase E3 review-fix round 2** — 9 files, +475 / −97. Marker-based rollback proofs in two live gates, a shipping-SQL tiebreaker assertion with **controlled tied rows**, non-vacuous Payments checks, the canonical **resolved-agency** expression for the Access Account filter/projection/join, and the proxy-trust invariant fixed at the canonical resolver. |
| `96fb760` | The 2026-12-19 progress report + the WORKPLAN brought to the shipped state. |
| `69c73b6` | The orchestrator summary line appended to `docs/PROGRESS.md`. |
| `c2d98d5` | **Both re-reviews PASS — their notes closed**: the login-user account branch asserted live (gate 35/35), the probe row marker, the plan counts, the ≥ 300-cent precondition, the synthetic-snapshot selftest, the explicit exit code and `setStatus` typed to `"waived"` only. |

---

## 4. The verification gate

Every phase passes only when all of these are green. The live-database gates run **one at a time**, each inside **one rolled-back transaction**; the mocked vitest suites never touch PostgreSQL.

### 4.1 The build gate (today, on the final tree)

| Check | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | ✅ **0 errors** |
| Tests | `npx vitest run` | ✅ **1,852 passed / 5 skipped / 0 failed — 198 files** |
| Production build | `npm run build` | ✅ **clean** (188 static pages) |
| UI gate | `npm run lint:ui` | ✅ **PASS** — inline styles **250** ≤ baseline 266, 0 failures |
| Docs | `npm run audit:docs` | ✅ **PASS** — 29 markdown files, 0 broken references |
| Migrations | `npm run check:migrations` | ✅ **PASS** — 93 files, all recorded, 0001 → 0097 |

> **Baseline floor: 1,852 passed / 5 skipped / 198 files** (was 1,762 / 5 / 191). It must never drop below this.

### 4.2 The live-database gates (today, one at a time)

| Gate | Result | What it proves |
|---|---|---|
| `verify:money` | ✅ **40/40** | the ledger's append-only guards, the running balance, the pot lock |
| `verify:money:replay` | ✅ **42/42** | the whole money chain replayed on a fresh pool shape, rolled back |
| `verify:credits` | ✅ **43/43** | the real D3 credit service against the live DB |
| `verify:reconciliation` | ✅ **29/29** | 0 mismatches, 0 unverified, 19 explained |
| `verify:consent-rls` | ✅ **53/53** | the live D6 consent boundary, evaluated as a real non-bypass role |
| `verify:access-log` | ✅ **33/33** | the E1 evidence boundary + pool isolation (was **32/33 — gate defect fixed**) |
| `verify:webhook-log` | ✅ **64/64** | the E2 evidence boundary, the **real** writer run twice |
| `verify:admin-logs` | ✅ **35/35** | the E3 log centre (was **23/24 — gate defect fixed**; now **35** checks — membership **and** login-user account resolution) |
| `verify:fee-autocharge` | ⛔ **REFUSED — by design** | the binding 42-check D6 gate refuses before opening any transaction until **B1** is resolved (3 unmet preconditions, wrote nothing) |
| `verify:fee-autocharge:selftest` | ✅ **5/5** | the harness: the transaction wrapper, the marker rollback proof, the reporter's count/exit-code contract, the refusal shape (synthetic pre-B1 snapshot), and **all 23 gate statements `EXPLAIN`-checked** |

### 4.3 The database

**No migration was added today.** The live database is unchanged at **93 recorded migrations (0001 → 0097)**.

---

## 5. D6 slice 2 — the fee debit (built, reviewed, fixed, dark)

### 5.1 The money contract

- **ONE canonical writer** — `chargeAgentFee()` — serves both the admin Charge button and the sweep, so the two can never take different paths.
- **Exactly ONE append-only ledger row per fee**: a negative `charge` amount under the deterministic **`agent_fee_<feeId>`** idempotency key, with `provider_reference = agent-fee:<feeId>`, `currency = USD`, `call_id = NULL`, the agency and agent taken from the **locked** fee row, and `running_balance` never supplied by the application.
- **The one global lock order**: `agency-funds:<agency>` advisory → **AGENCY pot** → **AGENT pot**, taken **before** the balance is read. The fee row is then locked `FOR UPDATE` and re-read; the idempotency key is looked up under that lock.
- **No overdraft, no partial debit, no negative balance.** An exact balance is debitable; a short balance writes an `insufficient_funds` audit row and **no** wallet row, and leaves the fee pending.
- **The fee status is a projection** in the same transaction and is never accepted as proof that money moved. A terminal fee with no matching ledger row is `inconsistent_state` and writes nothing.
- **The consent chain is re-resolved inside the one transaction** on the same client: `CMS published_version = FEE_CONSENT_POLICY_VERSION = consent event policy_version`, with the latest event at that version granted. The policy is not mocked and consent is not bypassed.
- **The invoice is never touched** by the writer, and the weekly invoice generator claims no new fee while the agent-wallet mode is on.
- **The sweep moves no money.** It discovers due fees by the **database's UTC date**, excludes fees that already have the ledger key, pages by keyset (not a total-work cap), sends one job per fee, isolates each enqueue failure, and bounds retries (`retryLimit 3`, `retryDelay 60`, `perJobResults true`). Business outcomes complete; only a transient error retries. The job payload carries only observability fields — the writer reloads the fee from the database, so a tampered job cannot change what is debited.
- **Both flags live in one module** (`src/domain/fee-autocharge.ts`) and only the exact values `true` and `1` enable them. Both default **OFF**.

### 5.2 The review round — FAIL (2 MAJOR + 7 MINOR), all closed at source

The independent money review confirmed the runtime writer was structurally sound — **no path marks a fee `charged` without exactly one matching negative ledger row; no caller-supplied field can influence the amount, the account or the consent decision** — but returned FAIL on two MAJORs and seven MINORs.

**The two MAJORs were real:**

1. **The CMS editor could not publish a new policy version.** `buildPrivacyPolicyContent()` copied `existing.policy_version` and had no input for a new version — so the `CMS version = server version = consent version` chain could never be established through the admin path. Now: an explicit version input that **preserves** the current version on a body-only edit and **refuses a versionless first publication** (one atomic `UPDATE` for body + `policy_version`; the API answers 422 and writes nothing).
2. **The binding 42-check live gate and its package wiring were missing.** Now built and wired — see §5.3.

**The seven MINORs:** `not_pending` is reachable again for waived/failed fees; the existing-key check demands the **complete** exact ledger movement before accepting a row as payment proof; and the conflict path, the caller-owned transaction boundary, the audit rollback, the real pot-lock SQL and the aliased environment-read scan all have honest regressions.

### 5.3 The new live gate — `npm run verify:fee-autocharge` (42 checks)

The gate uses the **real service** and the **real database** inside **one transaction that is rolled back**, passing its own `PoolClient` to the writer so the service cannot commit it. It **refuses before opening any transaction** until `FEE_CONSENT_POLICY_APPROVED = true`, the live CMS privacy policy is active with a non-empty body, and its `policy_version` exactly equals the server version. Every fixture row carries a UUID-derived marker, and after the rollback the gate proves **by marker** that nothing persisted.

**Today it refuses** — the live CMS privacy section is `active = false` with **no `policy_version`**, which is the B1 blocker. That is the designed behaviour:

```
verify:fee-autocharge precondition refusal
  - [FEE_CONSENT_POLICY_APPROVED] ...
  - [CMS_POLICY_ACTIVE] ...
  - [CMS_POLICY_VERSION_MATCH] ...
No database transaction was opened and no data was written.
verify:fee-autocharge REFUSED: 3 precondition(s) unmet.
```

Because the binding gate cannot run until B1, its **harness** is proven today by `npm run verify:fee-autocharge:selftest` — **5/5 PASS**, including that **all 23 parameterized gate statements pass `EXPLAIN`** without executing them, so a typo in any of the 42 checks is caught now.

---

## 6. E3 — the log centre's second review round (closed at source)

The independent re-review returned **FAIL (3 MAJOR + 1 MINOR + 1 NIT)**:

1. **MAJOR — the live gate asserted the wrong rollback invariant.** It required `app.access_logs` to be empty after rollback. It is append-only evidence and **20 genuine rows exist** (real login failures and a browser navigation from earlier testing). Both `verify:admin-logs` and `verify:access-log` were red. Now **marker-based**: each tags its own rows with a per-run UUID and proves **its own** rows are gone; pre-existing evidence is reported informationally.
2. **MAJOR — the live gate could not detect broken implementations.** The Calls order check compared two unchanged query results on a database with **zero** rows sharing a `started_at`. Now the gate **creates four controlled tied rows** and proves they come back strictly `id DESC`, and asserts the **shipping SQL** — not a helper's output — carries the tiebreaker in both the inner CTE and the outer query. The list SQL was extracted into an exported `buildCallsListSql()` used by the repository, so there is no second copy to drift. The login row is identified by its marker; the Payments checks require both datasets **populated**, `all.total === live.total + test.total`, and the **no-mode default** to equal live mode.
3. **MAJOR — the Access account (tenant) identity was incomplete.** The Account filter compared only the **recorded** `l.agency_id`, while the actor-resolution branches projected no agency — so login rows with no recorded agency showed **no account** and could not be found through the filter. There is now **one canonical expression** — `COALESCE(l.agency_id, m.agency_id, am.agency_id, au.agency_id)` — used identically in the filter, the projected `agency_id`, and the agency join, with the resolution ambiguity-safe under the existing `HAVING count(*) = 1` guards. The live gate now proves a row with **no recorded agency** resolves its account from the membership and the Account filter **finds** it.
4. **MINOR — an invalid configured proxy header persisted contradictory checkout evidence.** `clientIpDetails()` returned `trusted: true` with no valid address. The canonical resolver now returns `trusted: false` when no valid address was resolved.
5. **NIT — the Phase E master plan status was stale.** Updated.

---

## 7. E4 — Agent 360 (plan landed)

`docs/plans/PLAN_E4_AGENT_360_2026-12-18.md` — 858 lines, 14 sections. One platform-admin screen answers *what this agent did, where they did it, what it cost, and what evidence exists*, reading the canonical Calls / finance / access-log / webhook readers and deriving **five pure, read-time risk signals** (never stored as a verdict). It consumes **one typed G1 identity-verification seam** and degrades honestly to "Identity verification is not configured". It creates **no migration** and ships with a proposed 44-check live gate.

---

## 8. The money state — untouched

| Item | Value |
|---|---|
| Ledger rows | **16** |
| Ledger total | **316,360 cents** |
| Agent balances | AG-0002 **25,200**; AG-0003, AG-0007, AG-0013, AG-0025, AG-0026 **25,000** each; AG-0022 **23,400** |
| Agency pots | `90f69fd9`, `993866cd`, `c932ce47` each **+50,000** (plus the fixture pot `…00a1` at −7,240) |
| `agent_fees` | **32 pending**, 0 charged |
| `fee_consent_events` | **0** |
| CMS privacy | `active = false`, **no `policy_version`** |
| **Money moved today** | **0 cents** |

---

## 9. The review record

| Phase | Review | Verdict | Fix round |
|---|---|---|---|
| D6 slice 2 | money review | ❌ FAIL — 2 MAJOR + 7 MINOR | ✅ all closed at source (`346dc03`); **re-review PASS** — all 9 closed, gate real, cannot move money |
| D6 slice 2 | re-review notes (MINOR + NIT) | ⚠️ 2 MINOR + 5 NIT | ✅ closed (`c2d98d5`): the funded-agent precondition now requires ≥ 300 cents; the selftest asserts a **synthetic** pre-B1 snapshot so B1 publication cannot turn it red; explicit `return 0` exit code; `setStatus` typed to `"waived"` only |
| E3 | re-review of round 1 | ❌ FAIL — 3 MAJOR + 1 MINOR + 1 NIT | ✅ all closed at source (`4744ae9`); **re-review PASS WITH NOTES** |
| E3 | re-review notes (MINOR + NIT) | ⚠️ 1 MINOR + 3 NIT | ✅ closed (`c2d98d5`): the live gate now asserts the **login-user** account branch too (35/35); the vocabulary probe row carries the marker; the plan counts corrected |
| E1, E2 (×2) | earlier rounds | ❌ FAIL | ✅ closed in earlier commits |
| D5 backend | review | ✅ PASS — 5 MINOR + 3 NIT | ✅ closed |

**Both re-reviews are in: D6 slice 2 → PASS; E3 round 2 → PASS WITH NOTES.** Every note was closed at source in `c2d98d5`, and the full gate was re-run green afterwards. The only open item is the plan's **rollout preflight** (reporting legacy status-only `charged` fees and invoice-attached fees to an operator) — a rollout prerequisite before the agent-wallet flag is enabled, recorded in the WORKPLAN's D6 row.

---

## 10. Waiting on the client

| Ask | What it blocks |
|---|---|
| **B1** — approve the Privacy Policy draft + send the 4 placeholders | consent acceptance, any fee auto-charge, and the `verify:fee-autocharge` 42-check run |
| **B6** — whose balance pays the monthly fee (recommendation: the agent's own wallet) | the D6 slice-2 rollout |
| **B4** — re-asked in plain language | C7's final wording only (C7 is built, live, reviewed) |
| **A1 + A2** — EIN / legal name / address / 3 sample SMS; Telnyx access | **B0** (the SMS OTP is the one hard blocker) |
| **C1** `TRUSTED_PROXY_HEADER`, **C2** `DEVICE_FINGERPRINT_SECRET` | C1 only affects the accuracy of the audit IP; C2 blocks E4's shared-device signal |
| **Didit account + workflow id** | G1 live testing (G1 can be built and reviewed without it) |

---

## 11. Decisions taken today

1. **D6 slice 2 ships dark.** All the code is in, all the flags default OFF, the gate refuses until B1 — building the code is not enabling it.
2. **A gate that only passes on an unused database proves nothing.** Both E1/E3 live gates are now **marker-based**; pre-existing append-only evidence is reported, never asserted empty.
3. **The shipping SQL is the proof, not a helper's output.** `buildCallsListSql()` is exported and used by the repository — no second copy — and the gate asserts the tiebreaker in it.
4. **There is ONE account expression** for access evidence; the filter, the projection and the join cannot drift.
5. **The proxy-trust invariant lives at the canonical resolver** — `trusted` is false whenever no valid address was resolved.
6. **The review-fix round commits only its fix** — D6 slice 2 (`346dc03`) and E3 round 2 (`4744ae9`) are separate commits, and no fix round rewrote published history.

---

## 12. What was deliberately **not** done

- **No money moved.** No fee charged, no wallet row written, no invoice touched.
- **No flag enabled.** `FEE_AGENT_WALLET_DEBIT_ENABLED` and `FEE_AUTOCHARGE_SWEEP_ENABLED` are OFF; `FEE_CONSENT_POLICY_APPROVED` is `false`; `FEE_CONSENT_POLICY_VERSION` unchanged.
- **No migration.** No 0098 was needed.
- **No client answer was invented.** B1, B4, B6, A1/A2 remain unanswered.
- **No review was faked.** Both re-reviews ran to completion — D6 **PASS** and E3 **PASS WITH NOTES** — and the notes were closed at source (`c2d98d5`).
- **No failure was hidden.** The two red gates, the two FAIL verdicts and the D6 review's caveats are all recorded here.
- **The rollout preflight was not silently skipped.** The reviewer flagged that the plan's preflight (legacy status-only `charged` fees, invoice-attached fees) does not exist; it is recorded in the WORKPLAN as a prerequisite before the flag is enabled.

---

## 13. Next moves

1. **E4 (Agent 360)** — implement from its plan (six tabs + the pure `access-risk.ts` + the G1 seam).
2. **E5** — the 180-day purge worker + storage guard.
3. **G1 (Didit)** — build before Phase F, behind `identity_verification_enabled` (default OFF).
4. **Phase F** (F1–F7), with G2–G6 after it.
5. **Chase the client** on B1 (Privacy Policy), B6 (fee payer), B4, and A1/A2 (10DLC).
6. **D6 rollout** (only when B1 + B6 land): run the 42-check gate to 42/42, run the rollout preflight, then enable the flags.

---

## 14. The invariants we are holding

- **One canonical money writer** — the button and the sweep cannot diverge.
- **Money is conserved** — the ledger reconciles; every balance is the sum of its rows.
- **No duplicate writable truth** — the fee status is a projection; the ledger row is the proof.
- **Fail closed** — no consent, no charge; no valid IP, no trust; no version, no publication.
- **Append-only evidence** — never deleted, never asserted empty.
- **Reviewed before shipped** — every FAIL is closed at source with a regression test.
- **Verified before concluded** — a green build and all nine live gates, run one at a time.
