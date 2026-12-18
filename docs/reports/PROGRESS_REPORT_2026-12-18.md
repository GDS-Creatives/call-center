# Coverage Calls Platform — Progress Report (2026-12-18)

**Report date:** 2026-12-18
**Repo:** `C:\Users\jaisi\Documents\GDS Creatives\call-center`
**Scope:** the Phase D money close-out (D6 slice 2 building) and Phase E slices **E1–E3 shipped**, with **E4 planned**
**Live queue:** `docs/WORKPLAN.md` · **Append-only log:** `docs/PROGRESS.md`

---

## 1. Executive summary

**44 of 55 core tasks are shipped and verified (80%).** Eleven remain: **B0** (blocked on the client's 10DLC paperwork), **D6 slice 2** (the fee debit — in build now), **E4–E5**, and **F1–F7**.

Today was a **close-and-handoff day**, not a feature day:

1. **Phase E3 — the admin log centre — shipped**, then the independent review came back **FAIL (3 MAJOR + 1 MINOR)**. Every finding was confirmed genuine and **closed at source with regression tests**, and the whole phase was committed as one unit (`b6e5b15`).
2. **The client's 2026-12-17 answers were turned into shipped deliverables** (`0b09c38`): the privacy-policy draft, the replies report, and a ready-to-send message.
3. **The D6 slice-2 build plan was written and committed** (`28de638`) — the fee-debit money contract, reviewed line by line before a line of money code was written.
4. **D6 slice 2's implementation is in build right now**, behind flags that default **OFF**.
5. **E4's (Agent 360) build plan is being written right now**, in parallel.

**No money moved today.** Not one cent. Every ledger row, every pot and every fee is exactly where it was yesterday.

---

## 2. The scoreboard

| Phase | Name | Status |
|---|---|---|
| 0 | Design System | ✅ Complete |
| 0.8 | Codemod + theme hardening | ✅ Complete |
| 0.9 | Calls loop fix + sidebar + light/dark | ✅ Complete |
| A | Declutter | ✅ Complete (10/10) |
| B | Signup + First-Run | 🟡 **B1–B5 code-complete & verified · 🔴 B0 blocked on the client's 10DLC data** |
| C | Calls Hub | ✅ Complete (C1–C7, code-complete including the C7 caller-ID charge) |
| D | Money | 🟡 **D1–D5, D7, D8 shipped & live-verified · D6 slice 1 shipped · D6 slice 2 BUILDING** |
| E | Logs & Agent 360 | 🟡 **E1 + E2 + E3 shipped & live-verified · E4 plan in flight · E5 not started** |
| F | Reports + Polish | ⏸️ Not started — the plan carries **F6 (the leaderboard, no timestamp)** and **F7 (the marketing showcase)** |
| G | Deferred integrations (Didit, PandaDoc, Meta, GHL, publisher provisioning) | ⏸️ Deliberately last, after F |

> **A count correction was made today.** The queue said "43/55 (78%)" — the per-phase task tables actually sum to **44/55 (80%)** (6 + 6 + 10 + 5 + 7 + 7 + 3). The off-by-one is fixed in `docs/WORKPLAN.md`; the remaining eleven are **B0 · D6 · E4 · E5 · F1–F7**.

---

## 3. What shipped today (4 commits)

| Commit | What it is |
|---|---|
| `330458f` | **Phase E2 — the SECOND review-fix round closed** (2 MAJOR + 7 MINOR + 2 NIT): primitive array elements can no longer leak PII, every `provider_id` passes the personal-data screen, `provider_event_id` has its own source-specific validator, a Stripe 404 is an `error` delivery, the live gate is race-proof and marker-based, and the Retreaver rows carry their full tenant identity. |
| `0b09c38` | **Client deliverables** — the 2026-12-17 answers recorded (B1–B3 + the new showcase scope), the **privacy-policy draft** (2,252 words, 10 sections, 4 placeholders, 11 explicit TBCs), the ready-to-send message, and the rewritten F6/F7 plan. |
| `28de638` | **The D6 slice-2 build plan** — the fee-debit money contract: one append-only agent-pot ledger row per fee, the deterministic `agent_fee_<feeId>` idempotency key, the `agency-funds:<agency>` → AGENCY pot → AGENT pot lock order, no overdraft, no partial debit, a bounded-retry pg-boss sweep, and every runtime flag **defaulting OFF**. |
| `b6e5b15` | **Phase E3 — the admin log centre, with its review-fix round closed** (3 MAJOR + 1 MINOR). 45 files, +9,375 / −2,490. |

---

## 4. The verification gate

Every phase passes only when all of these are green. The live-database gates run **one at a time**, each inside **one rolled-back transaction**; the mocked vitest suites never touch PostgreSQL.

### 4.1 The build gate (today)

| Check | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | ✅ **0 errors** |
| Tests | `npx vitest run` | ✅ **1,762 passed / 5 skipped / 0 failed — 191 files** |
| Production build | `npm run build` | ✅ **clean** (188 static pages) |
| UI gate | `npm run lint:ui` | ✅ **PASS** — inline styles **250** ≤ baseline 266, 0 failures |
| Docs | `npm run audit:docs` | ✅ **PASS** — 27 markdown files, 0 broken references |
| Migrations | `npm run check:migrations` | ✅ **PASS** — 93 files, all recorded, 0001 → 0097 |
| Graph | `python scripts/graphify-update.py` | ✅ rebuilt — 2,325 nodes, 2,669 edges, 529 communities |

> **Baseline floor: 1,762 passed / 5 skipped / 191 files.** It must never drop below this.

### 4.2 The live-database gates (today, one at a time)

| Gate | Result | What it proves |
|---|---|---|
| `verify:money` | ✅ **40/40** | the ledger's append-only guards, the running balance, the pot lock |
| `verify:money:replay` | ✅ **42/42** | the whole money chain replayed on a fresh pool shape, rolled back |
| `verify:credits` | ✅ **43/43** | the real D3 credit service against the live DB |
| `verify:reconciliation` | ✅ **29/29** | 0 mismatches, 0 unverified, 19 explained |
| `verify:consent-rls` | ✅ **53/53** | the live D6 consent boundary, evaluated as a real non-bypass role |
| `verify:access-log` | ✅ **33/33** | the E1 evidence boundary + pool isolation |
| `verify:webhook-log` | ✅ **64/64** | the E2 evidence boundary, the **real** writer run twice |
| `verify:admin-logs` | ✅ **24/24** | **NEW** — the E3 log centre (see §5.3) |

### 4.3 The database

Migration **0097** (`payments_checkout_ip`) was **applied to the live database** today — 9/9 statements, then recorded by `npm run migrate` (`schema_migrations` now holds all 93 migrations).

---

## 5. Phase E3 — the admin log centre (shipped)

`/dashboard/admin/logs` — the nav slot that used to be a dead link — is now the platform log centre.

### 5.1 What it does

- **Four tabs** — Access · Webhooks · Payments · Calls — behind **one shared filter bar** (Agent · Account · Date from/to · IP · Type · the Payments Mode) and **one shared export** (CSV + XLSX, capped at **5,000 rows** with the explicit `X-Export-Truncated` signal, plus the spreadsheet-formula neutraliser).
- **Payments reads the canonical `admin-finance.ts` money query** — it never recomputes a charge and never becomes a second money reader.
- **Calls reads the canonical `calls.findManyFiltered()`** — never a second call query.
- **The checkout customer IP and the webhook delivery IP are never conflated.** The Payments tab shows the address the customer used at checkout (migration 0097, immutable); the Webhooks tab shows the **provider's server** address at delivery. They are never joined, substituted or overwritten by each other.
- **The `logs` permission is matrix-only** — admin `manage`, agents/publishers/**agency heads** nothing — enforced in the API route, the export route **and** the dashboard page guard (a server-side redirect before the shell renders).

### 5.2 The review round — FAIL (3 MAJOR + 1 MINOR), all closed at source

| Finding | What was wrong | The fix |
|---|---|---|
| **R10 · MAJOR** | The Calls list returned the **raw** repository rows, so the log centre handed out the caller-number escrow, the HMAC search key, the partial-search key, the **unkeyed** caller hash, the dialled number and the routing/qualification snapshots — a second reader giving away what the canonical Calls API withholds. | An explicit `CALL_LOG_SAFE_FIELDS` **allowlist** + `projectCallLogRow()`, applied to **both** the list and the export, so the two can never diverge. |
| **R1/R6 · MAJOR** | The Access tab filtered on `l.agent_id` — a column the writer deliberately leaves `NULL` (the auth context exposes no agent id, so the writer refuses to invent one) — and joined the agent **through** it. Every API row was unattributed and every agent filter returned **nothing**. | The reader now **resolves** the actor: the recorded **membership** first, then the recorded **user** (login evidence, where the session does not exist yet) in reverse canonical-owner order, with a `HAVING count(*) = 1` guard so a user who owns several agents stays **unattributed rather than guessed**. The filter and the projected identity use the **same expression**. |
| **R9 · MAJOR** | `safeCallOrderBy()` emitted one column, so rows sharing the sort column — in particular the many rows whose `started_at` is `NULL` — had **no stable order**. Offset pagination could repeat or drop a row and the export cut-off could move between two identical exports. | The canonical helper now appends the **`id` tiebreaker** in the same direction, and both the inner CTE and the outer query carry it. |
| **R3 · MINOR** | The Payments tab forced `mode: "all"` while the canonical finance query defaults to `mode: "live"` — so identical visible filters returned **different row sets** than the finance page. | The mode is now an **explicit, visible** filter (Live / Test / Live-and-test), **passed through unchanged**; unset → the canonical default applies. It is rejected on the other three tabs, and the URL builder is tab-aware. |

### 5.3 The new live gate — `npm run verify:admin-logs` (24 checks)

The Access path uses LATERAL joins and casts between TEXT and UUID columns. A mocked suite can only prove the **string** was assembled — only PostgreSQL can prove it accepts it. So the gate runs the **exact SQL the repository ships** (`buildAccessLogReadQuery` is exported and the repository uses it, so there is no second copy to drift) on the **same connection** its fixtures were written on, inside **one rolled-back transaction**:

- a row recording only the **membership** resolves to its agent;
- a **login** row recording only the **user** resolves to the user's agent;
- the agent filter matches the **resolved** agent; an unrelated agent filter returns nothing;
- the gate leaves **no** rows behind;
- the Calls projection drops every forbidden field and keeps what the tab shows;
- two identical live list runs return the **same rows in the same order**, and the order carries the tiebreaker;
- the Payments mode reaches the canonical finance query and is honoured — **live → 13 live-mode rows, test → 25 test-mode rows, all → 44** (not a vacuous pass: the live database has both).

---

## 6. D6 slice 2 — the fee debit (plan committed, implementation building)

**The gap the plan surfaced:** today the Fees **"Charge" button moves no money at all**. It flips `app.agent_fees.status` to `charged` and marks the invoice `paid`, and nothing in the fee path writes `app.wallet_entries`. It is a false payment receipt.

**The contract** (`docs/plans/PLAN_D6_FEE_AUTOCHARGE_2026-12-18.md`, committed):

- one canonical `chargeAgentFee()` service used by **both** the admin Charge action and the background sweep;
- exactly **one** append-only `app.wallet_entries` row per fee — `type = charge`, `amount_cents = -N`, `provider_reference = agent-fee:<feeId>`, `idempotency_key = agent_fee_<feeId>`, the running balance **never** supplied by the application;
- the locks taken **before** the balance is read and before the debit is written, in the one global order: advisory `agency-funds:<agency>` → **AGENCY pot** → **AGENT pot**;
- **no overdraft, no partial debit, no negative balance** — an underfunded wallet writes an `insufficient_funds` audit outcome and leaves the fee `pending`;
- the consent chain (`CMS published_version = FEE_CONSENT_POLICY_VERSION = consent event policy_version`) re-resolved **inside the same transaction**, failing closed;
- `app.agent_fees.status` is a **projection**, never proof that money moved — a `charged` fee with no ledger row is `inconsistent_state` and is **not** debited;
- the **agency invoice is never marked paid** without a payment, and the weekly-invoice generator stops claiming agent fees while agent-wallet mode is on;
- a two-queue sweep (`sweep-fee-autocharge` hourly at minute 5 → one `charge-agent-fee` job per fee), `retryLimit: 3`, `retryDelay: 60`, `perJobResults: true` — one failing fee never blocks another;
- a planned **42-check** live gate (`verify:fee-autocharge`) that refuses to run until the policy is actually approved.

**Both runtime flags default OFF** (`FEE_AGENT_WALLET_DEBIT_ENABLED`, `FEE_AUTOCHARGE_SWEEP_ENABLED`), and `FEE_CONSENT_POLICY_APPROVED` stays **false**. The code ships dark. **Building the code is not enabling it** — the rollout still waits on the client's B1 and B6.

**Status right now:** the implementation is in flight — the central domain module (`src/domain/fee-autocharge.ts` + its suite) has landed; the canonical writer, the manual route rewrite, the invoice mutual exclusion, the sweep and the mocked suites follow.

---

## 7. E4 — Agent 360 (plan in flight)

`/dashboard/agents/[id]` gains **six tabs** — Overview · Calls · Payments · Access Logs · Webhooks · Compliance — answering, in one screen: *"what did this person do, from where, and what did it cost them."* A **pure, deterministic** module `src/domain/access-risk.ts` (not yet written) derives five signals (new IP, impossible travel, shared device, authentication burst, repeated webhook failure) — **derived at read time, never stored as mutable flags**.

The plan is being written now with two honesty traps forced open:

- **"Impossible travel" without geolocation.** There is no IP-geolocation service in this repo. The plan must not invent distance maths; it must either define what the rule can honestly be, or rule the signal out rather than expose one that always returns false.
- **"Shared device" while `DEVICE_FINGERPRINT_SECRET` is unset** (client answer **C2** is outstanding). The fingerprint must degrade to an explicit *"not available"* state — never a silent `false`, never a match on an empty value.

The Compliance tab shows evidence that **already exists** (the D6 consent events, the caller-reveal audit rows) plus an explicit **"identity verification is not configured"** state until Phase G1 ships. It must never pretend a check happened that did not happen.

---

## 8. The money state — untouched

| Fact | Value today |
|---|---|
| Agent balances | AG-0002 **25,200** · AG-0003 / AG-0013 / AG-0025 / AG-0026 / AG-0007 **25,000** · AG-0022 **23,400** (cents) |
| Agency pots | **+50,000** each for `90f69fd9`, `993866cd`, `c932ce47` |
| Ledger | **16 rows**, total **316,360 cents** |
| Pool | 9 rows + 2 allocations archived · the pool migration nets **+150,000** |
| Money moved today | **0 cents** |

---

## 9. The review record

| Round | Verdict | Outcome |
|---|---|---|
| E2 review | FAIL — 4 MAJOR + 4 MINOR + 1 NIT | closed at source |
| E2 **second** review | FAIL — 2 MAJOR + 7 MINOR + 2 NIT | closed at source (`330458f`) |
| E3 review | FAIL — 3 MAJOR + 1 MINOR | closed at source (`b6e5b15`) |
| E3 **re-review** | ⏳ **in flight** against `b6e5b15` | verdict pending |

Two independent reviews in a row found real defects. That is the system working, not the system failing: every finding is confirmed at source before it is fixed, every fix carries a regression test, and **published history is never rewritten** — a new finding becomes a new round and a new commit.

---

## 10. Waiting on the client

| Ask | State | What it blocks |
|---|---|---|
| **B1 — the final Privacy Policy** | we drafted it (2,252 words); the client reviews and approves | consent capture, the D6 live gate, every real fee charge |
| **B4 — the caller-ID charge wording** | re-asked in plain language (their complaint was our wording) | C7's final wording — the code is built, live and reviewed |
| **B6 — whose balance pays the monthly fee** | asked; the recommendation is the agent's own wallet | enabling the D6 agent-wallet flag |
| **A1 + A2 — EIN, legal name, registered address, 3 sample SMS, Telnyx access** | their 2026-12-17 reply skipped question 1 | **B0** — the SMS OTP, the one hard blocker |
| **C1 — `TRUSTED_PROXY_HEADER`** | not set | only the accuracy of the D3 audit IP |
| **C2 — `DEVICE_FINGERPRINT_SECRET`** | not set | E4's shared-device signal |
| **B5 — two old pool allocations** | not mentioned | nothing |
| **G1 — identity verification** | deferred to Phase G | E4's Compliance tab shows an explicit "not configured" state until then |

**The ready-to-send message is written:** `docs/client/DRAFT_CLIENT_MESSAGE_2026-12-18.md`.

---

## 11. Decisions taken today

1. **The Access probe became a permanent gate, not a throwaway script.** The temporary live probe was promoted to `scripts/verify-admin-logs.ts` with an npm script, so the actor resolution stays live-provable forever instead of being proved once and forgotten.
2. **The stale live role-play credentials were not "fixed" by rewriting real users' passwords.** The end-to-end HTTP check could not sign in, so it was **dropped rather than faked** — the mocked route suites plus the live gate cover the contract, and the report says so plainly.
3. **E3 was committed as one coherent unit** rather than split across two commits, with the fix round inside it and the independent re-review running against the commit.
4. **D6 slice 2 ships dark.** Flags default OFF, `FEE_CONSENT_POLICY_APPROVED` stays false, and the old status-only Charge behaviour is **deleted** rather than kept as a fallback.
5. **The queue's task count was corrected** (44/55, not 43/55) — the per-phase tables are the authority.

---

## 12. What was deliberately **not** done

- **No money moved.** No fee was charged, no wallet was debited, no invoice was marked paid.
- **No flag was enabled**, no policy constant was flipped, no migration was invented for D6 (0098 stays reserved and unused).
- **No published history was rewritten** — no rebase, no amend, no force-push.
- **The C7 caller-ID charge was not touched**, and B4 was not treated as an answer.
- **The leaderboard was not built** — Phase F waits its turn, and it ships with **no timestamp at all**, per the client.
- **No agency-pays fee path** — B6 has not selected it, so it was not designed.
- **The client's showcase request was not rushed onto the public sign-up site** — a real agent's name on a public surface needs first-name-only, an explicit opt-in and removal on request, and that ships with F7.

---

## 13. Next moves

1. **Land the E3 re-review verdict.** If it is clean, close the phase; if it finds anything, that becomes round 2 — confirmed at source, fixed with a regression test, committed separately.
2. **Finish D6 slice 2** (canonical writer → manual route → sweep → mocked suites), then the **42-check** `verify:fee-autocharge` live gate, then an **independent money review** of the writer, the lock order, the consent boundary and the gate.
3. **Land the E4 build plan**, then build E4 (six tabs + the pure risk module).
4. **E5** — retention, purge and the storage guard.
5. **Phase F** — reports and polish, including F6 (the leaderboard, no timestamp) and F7 (the marketing showcase).
6. **Phase G last** — the deferred integrations.

---

## 14. The invariants we are holding

- **One append-only ledger.** Money moves only as a new row; no balance is ever updated, no ledger row is ever edited or deleted.
- **One source of truth per fact.** The balance is the ledger sum; payment proof is the ledger key; a fee's status is a same-transaction projection.
- **One lock order, everywhere:** `agency-funds:<agency>` → AGENCY pot → AGENT pot.
- **Fail closed.** No consent at the current approved policy version → the fee stays `pending` and nothing is debited.
- **Canonical readers only.** The log centre and Agent 360 read the existing call/money/evidence queries; they never become a second reader.
- **Honest UI.** If a check did not happen, the screen says so.
- **Proof before claims.** Every phase ships with an independent review, a real gate, and the numbers above.
