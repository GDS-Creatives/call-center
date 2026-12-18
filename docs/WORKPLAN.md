# Workplan — Call Center Platform Cleanup (Phases 0 → F + G)

**Date:** 2026-12-07 · last updated 2026-12-12  
**Status:** Active  
**Source of truth:** **this file** (the live queue) + `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` (the master spec) + `docs/PROGRESS.md` (the append-only log)  
**Rule:** No phase gate passes until `tsc --noEmit` = 0, `vitest` green, `next build` clean, `lint:ui` not worse, and visual check at 375/768/1280.

> **📋 What we need from the client** → see **[Client-side asks](#client-side-asks--what-we-need-from-the-client-and-what-each-item-blocks)** below. Two items block live work (the 10DLC business paperwork + Telnyx access — **B0**); five one-line answers each block one task; one deployment setting; and four Phase G items that are deliberately deferred.

> The repo-root `ROADMAP.md` is the **older lifecycle roadmap** (Phases 0–7, Aug–Sep 2026). Phases 6 and 7 are deferred behind this cleanup. It is kept for history and is **not** the active queue.

---

## Test Baseline (verified 2026-12-17, after D8 + D6 slice 1 + the Phase D review-fix round + the D8/D6 re-review fix round + Phase E1 + the D8/D6 SECOND re-review fix round + the D8/D6 residual round + Phase E2 + the Phase E2 review-fix round)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** ✅ |
| `npx vitest run` | **1715 passed / 5 skipped / 0 failed / 185 files** ✅ |
| `npm run build` | **clean** — 185 static pages ✅ |
| `npm run lint:ui` | **PASS** — inline styles 250 (baseline 266), no hex/rgba, no sub-13px text in TSX/CSS/components, no nested cards ✅ |
| `npm run audit:docs` | **PASS** — 23 markdown files, 0 broken refs ✅ |
| `npm run check:migrations` | **PASS** — 92 files, all recorded (0081 + 0082 applied to the live DB) ✅ |
| `npm run migrate:dry-run` | **PASS** — 0081 applied cleanly and rolled back, then applied to the live DB ✅ |
| `npm run verify:money` | **PASS** — **40/40**, re-run against the post-E1 build |
| `npm run verify:money:replay` | **PASS** — **42/42**, re-run (the 0078 → 0079 → 0087 → 0088 → 0091 chain replayed on a fresh pool shape, rolled back) |
| `npm run verify:credits` | **PASS** — **43/43**, re-run (the real D3 service against the live DB inside one rolled-back transaction) |
| `npm run verify:reconciliation` | **PASS** — **29/29**, re-run (the real D7 service against the live DB inside one rolled-back transaction: 0 mismatches, 0 unverified, 19 explained) |
| `npm run verify:consent-rls` | **PASS** — **53/53** (the live D6 consent boundary — the catalog, the policy evaluated as a REAL non-bypass role, the append-only guards, and the privilege state compared BEFORE vs AFTER the rollback) |
| `npm run verify:access-log` | **PASS** — **33/33** (new gate: the live E1 evidence boundary — the catalog, the partition-level guards, the closed vocabulary, and the **pool isolation**) |
| `npm run verify:webhook-log` | **PASS** — **64/64** (the live E2 evidence boundary — the catalog, the partition-level guards, the closed vocabularies, the **duplicate is NOT dropped**, the counter can never disagree with the delivery rows, and the **REAL writer** run twice inside the gate's own rolled-back transaction) |

> Baseline floor: **1715 passed / 5 skipped / 185 files** (was 1680 / 5 / 183 after Phase E2, 1655 / 5 / 181 after the E1 review-fix round and the D8/D6 residual round, 1636 / 5 / 180 after the D8/D6 SECOND re-review fix round, 1626 / 5 / 180 after Phase E1, 1609 / 5 / 179 after the D8/D6 re-review fix round, 1577 / 5 / 176 after the D8 + D6-slice-1 + Phase-D-review-fix work, 1493 / 5 / 169 before it, 1464 / 5 / 169 after the C7 round-2 fixes, 1376 / 5 / 163 at the D5 landing, 1143 / 5 / 153 at the Phase D1/D2 close, 1147 / 5 / 153 at the Phase C close, 1021 / 5 / 141 on 2026-12-09).
> The four **live** gates above are the money proof and are re-run **one at a time** after every money change — never in parallel with each other, and never piped into a reader (a long-running script piped into `findstr`/`grep` can deadlock the transaction and leak the table locks). `verify:consent-rls`, `verify:access-log` and `verify:webhook-log` are three further live gates and follow the same one-at-a-time rule.
>
> **Why the count moved:** Phase D3 added the CSV parser (46), the credit service (30), two credits route suites (14) and the Credits UI suite (14); Phase D7 added the three-era judge (51); Phase C7 added the buffer charge (20), the campaign-aware funding gate (21), the verdict-driven reveal (15), the rewritten finalize tests (17), the setup-status suite (8), the buffer-queue suite (5) and the routing/charging price-agreement regression tests (5); **D8 added `agent-funding-lock.test.ts` (21)** and the setup-card suite grew by 3; **D6 slice 1 added the fee-consent suite (13), the consent route suite (12), the agent-wallet consent suite (7) and the plans-page suite (5)**; **the Phase D review-fix round added 5 D7 regressions, 3 D3 regressions, 2 CSV regressions, the export-route suite (5) and the reconciliation-route suite (4)**; **the D8/D6 re-review fix round added 32 more across 3 new files** — the funding sweep suite (7), the roster funding-authorization suite (4), the consent RLS suite (4), 6 routing/ping D8 regressions, 5 D8 lock-predicate regressions and the setup-card enforcement-off case; **Phase E1 added the access-evidence suite (17)**; **the D8/D6 SECOND re-review fix round added 10 more** — 1 roster ownership regression, 2 funding-sweep ownership regressions, 3 consent trigger assertions and 4 gate-wiring assertions (the consent static suite grew from 4 to 11 tests); **the E1 review-fix round added 19 more** — the access-evidence suite grew from 17 to **33** (the pool-isolation shape, the device-fingerprint contract, the lifecycle hooks, the `AppError` body, the rate-limit rejection path, the login body read, and the failed-login email) and the new repository suite added **3** (the evidence pool, never the shared product pool); **the E2 review-fix round added 16 more** — the webhook-evidence suite grew from 14 to **26** (the two-dimensional redaction: an email hidden under `metadata.id`, a JSON document under `id`, a card number under `amount`, a phone number under an opaque id, a non-uuid under our own id, header-value smuggling, the hard 8,000-character cap, the pool-connect and `BEGIN` failure boundaries, the savepoint path, and the PERSISTED `duplicate` status), the Stripe route suite grew from 6 to **10** (the unreadable body, the missing signature, a thrown money branch, and a failed reversal), and the Retreaver service contract grew by 2 (the resolved agency/campaign/publisher ids); **the E2 SECOND fix round added 19 more** — the webhook-evidence suite grew from 26 to **32** (primitive array elements, digit-bearing provider ids, the complete Stripe prefix list, the source-specific provider-event-id validator, the related-id validator, and the unsafe-event-id-never-touches-the-key-table rule), the Stripe route suite grew from 10 to **11** (a 404 is an ERROR delivery), and **two new route suites** prove the Retreaver and ping boundaries (the unchanged provider-facing bodies, the tenant identity on the row, the unauthorised delivery's empty claim, and the error row on a failed evaluation).

---

## Phase Overview

| Phase | Name | Status | Dev-Days | Tests Added |
|---|---|---|---|---|
| 0 | Design System | ✅ Done | 6 | — |
| 0.8 | Codemod + theme hardening | ✅ Done | 2 | `dashboard/page.test.ts` (4) |
| 0.9 | Calls loop fix + sidebar declutter + light/dark hardening | ✅ Done | 1 | `calls/url-state.test.ts` (25) |
| A | Declutter | ✅ Done | 5 | — |
| B | Signup + First-Run | 🟡 B1–B5 code-complete & verified; **B0 blocked on 10DLC data** | 7 | `setup-status.test.ts` (8), `setup-card.test.ts` (8), `phone-otp.test.ts` (10), `telnyx-messaging.test.ts` (10), `onboarding-bookings.test.ts` (4), `sheet-a11y.test.ts` (8), `agent-onboarding.test.ts` (13) |
| C | Calls Hub | ✅ C1–C7 done & verified (6 review defects fixed 2026-12-11; C7 — the atomic buffer-crossing caller-ID charge — code-complete 2026-12-14) | 9 | `calls-filters.test.ts` (20), `calls-filters` repo (14), `url-state.test.ts` (34), `call-filters.test.ts` (7), `caller-reveal.test.ts` (7), `caller-reveal-privileged.test.ts` (4), `export/route.test.ts` (5), `caller-display.test.ts` (4), `buffer-charge.test.ts` (20), `agent-funding.test.ts` (21), `caller-reveal.test.ts` (15), `finalize-call.test.ts` (17), `setup-status.test.ts` (8) |
| D | Money | 🟡 **D1, D2, D3, D4, D5, D7, D8 done & verified; D6 slice 1 done** (0078 + 0079 + 0086 + 0087 + 0088 + 0089 + 0090 + 0091 + **0092** + **0093** applied to the live DB); **D5's backend review PASS** (no MAJOR; 5 MINOR + 3 NIT, all fixed); **the Phase D review-fix round closed** (2 MAJOR + 9 MINOR + 1 NIT, all fixed with regression tests); **the D8/D6 re-review fix round closed** (3 MAJOR + 3 MINOR + 1 NIT, all fixed with regression tests, and migration 0093's RLS repaired on the live DB); **the D8/D6 SECOND re-review fix round closed** (2 MAJOR + 1 MINOR — the funding-ownership column and the missing live consent gate — both fixed, with a new 51-check live gate); **the D8/D6 RESIDUAL round closed and independently verified PASS** (4 residual MINOR — the canonical owner in setup-status/action-emails, the `effective_user_id` column the view never had, and the consent gate's before/after privilege comparison — the live gate is now 53 checks); **D6 slice 2 (the fee debit + the auto-charge sweep) waits on client answers B1 + B6** | 10 | `wallet-entries.test.ts` (9), `wallet-transfers.test.ts` (3), `payment-credit.test.ts` (6), `credit-csv.test.ts` (59), `admin-credits.test.ts` (33), the credits route suites (18), `credits-panel.test.ts` (14), `admin-finance.test.ts` (31), the finance route suite (11), `directory-options.test.ts` (6), `csv.test.ts` (11), `ledger-reconciliation.test.ts` (56), `agent-funding-lock.test.ts` (27), `agent-funding-lock.sweep.test.ts` (9), `route.funding.test.ts` (5), `fee-consent-rls.test.ts` (11), `fee-consent.test.ts` (13), the fee-consent route suite (12), the agent-wallet consent suite (7), the plans-page suite (5), `verify:money` live-DB suite (40 checks), `verify:money:replay` fresh-pool suite (42 checks), `verify:credits` (43 checks), `verify:reconciliation` (29 checks), `verify:consent-rls` live-DB suite (51 checks) |
| E | Logs & Agent 360 | 🟡 **E1 + E2 done** (migrations 0081 + 0082 applied to the live DB); **the E1 review-fix round is closed** (2 MAJOR + 3 MINOR + 1 NIT, all fixed with regression tests and a new 33-check live gate); **the E2 review-fix round is closed** (4 MAJOR + 4 MINOR + 1 NIT, all fixed with regression tests; the live gate is now **64 checks** and exercises the **REAL writer**); **the E2 SECOND fix round is closed** (2 MAJOR + 7 MINOR + 2 NIT — the primitive-array-element leak, the digit-bearing provider id, the unvalidated `provider_event_id`, the 404-recorded-as-`ok`, the flaky and racy live gate, the poisoned-client cleanup, the incomplete Retreaver tenant identity, the missing Stripe prefixes and the missing agent/agency indexes — all fixed with regression tests); E3–E5 not started | 8 | `access-log.test.ts` (33), `access-logs.test.ts` (3), `webhook-log.test.ts` (32), the Stripe webhook-log route suite (11), the Retreaver + ping webhook-log route suites (11), `verify:access-log` live-DB suite (33 checks), `verify:webhook-log` live-DB suite (64 checks) |
| F | Reports + Polish | ⏸️ Not started | 5 | — |
| G | Deferred integrations | ⏸️ After F | ~15 | — |

**Task count:** **54 core tasks** across Phases 0→F (6 in Phase 0, 6 in 0.8, 10 in A, 6 in B, 7 in C, 8 in D, 5 in E, 6 in F — Phase 0.9 folded into A) + **6 deferred** in Phase G = **60 total**.
**Progress:** **42/54 core tasks done (78%)**; **12 core tasks remain** — B0 (blocked on the client's 10DLC data), D6 (slice 2 only — the consent machinery and the per-agency default are shipped), E3–E5, F1–F6. Phase G is 0/6 and deliberately deferred.

> Counted from the per-phase tables below: Phase 0 (6/6) + 0.8 (6/6) + A (10/10) + B (5/6 — B0 blocked) + C (7/7 — C7 code-complete) + D (7/8 — D1, D2, D3, D4, D5, D7, D8 done; D6's slice 2 remains) + E (2/5 — E1 and E2 done) = **42 done**. The remainder is 54 − 42 = **12**. Task IDs below are authoritative: Phase D runs **D1–D8** and Phase F runs **F1–F6**.

**Expected final test count:** ≥ 1376 + new tests per phase (each phase adds targeted tests; baseline must never drop).

---

## Delivery timeline (estimate as of 2026-12-15)

**Where we are:** the **end of Phase D (Money)**, with **Phase E's first two slices shipped**. 42/54 core tasks are shipped and verified (78%). **D8 and D6 slice 1 are both shipped and live-verified** (migrations 0092 and 0093 applied; all four live money gates re-run green). The only Phase D work left is **D6 slice 2 — the fee debit and the auto-charge sweep** — which waits on the client's answers **B1** (privacy policy) and **B6** (which balance the fee debits). **Phase E's E1 (access evidence) and E2 (webhook evidence) are both shipped, applied to the live database and gate-proven**; E3 + E4 (the read-only screens) can now be built in parallel, and E5 (purge/storage) follows them. Phases F and G are untouched.

**The numbers below are the plan's own `Dev-Days` column**, converted to calendar time at the velocity the last sprint actually ran (10 core tasks + ~390 tests in 6 working days, with parallel workers). They are an **estimate, not a commitment** — a phase that goes through an independent review round costs roughly 20–30% more than its first-pass estimate, and both of the last two reviews found real defects.

| Work | Engineering effort | Calendar (parallel) | Gate |
|---|---|---|---|
| Finish Phase D — D6 slice 2 (the fee debit + the auto-charge sweep) | ~3 dev-days | **~2–3 days, blocked on B1 + B6** | The fee debit moves money; `verify:money` + `verify:credits` re-run |
| Phase E — Logs & Agent 360 (E1–E5) | 8 dev-days | **~1–1.5 weeks** | Bad Stripe signature → `status='error'`; export contains IP |
| Phase F — Reports + polish (F1–F6) | 5 dev-days | **~3–4 days** | Lighthouse a11y ≥ 95; client QA |
| **Everything we control** | **~16 dev-days** | **~2–2.5 weeks → ≈ 30 Dec 2026** | Every phase gate green |
| Phase G — the deferred integrations (G1–G6) | ~15 dev-days | **~2–2.5 weeks** — **gated on 7 client answers (D1–D7)** and on Phase F closing first | Each item behind its own flag · the full plan: `docs/plans/PLAN_PHASE_G_DEFERRED_INTEGRATIONS_2026-12-16.md` |
| **Everything, including Phase G** | **~31 dev-days** | **~4.5–5.5 weeks → ≈ 15 Jan 2027**, +2 weeks QA buffer → **end of Jan 2027** | |

**The one item that is not ours to schedule — the SMS OTP (B0).** The OTP code is **complete and tested** (`phone-otp.test.ts` 10, `telnyx-messaging.test.ts` 10: 6 digits, 10-minute expiry, 5 attempts, 3/hour throttle, unverified → `/verify-phone`). What is missing is **carrier approval**: Telnyx cannot register a 10DLC brand without the client's EIN, exact legal name, registered address and three sample SMS messages, and we need Telnyx account access to register the `2FA` campaign and assign the number. Carrier review is **1–3 business days** on a clean submission, **1–2 weeks** if it is rejected and resubmitted. If the paperwork lands **this week**, the OTP can be live **by 22–29 Dec 2026**; every week the paperwork is late pushes it out a week.

**Critical path:** `B0 paperwork → Telnyx brand + campaign → number → staging run-through`. It runs **in parallel** with Phases E and F and blocks **nothing** except the Phase B end-to-end gate (signup → email → SMS OTP → dashboard → book call → add funds → go live).

**Assumptions this estimate rests on:** (1) the client answers the asks in "Client-side asks" within 1–2 working days — the 7 Phase G answers (D1–D7) and the 5 one-line confirmations; (2) the parallel-worker setup keeps running; (3) no third review round finds another class of defect (two have so far, both money-critical, both closed with regression tests); (4) client QA and content (privacy policy, scripts, training video) are supplied as they come.

> **Delivery risk worth flagging:** ~~every change since the last commit (24 Oct 2026) is uncommitted~~ — **RESOLVED 2026-12-16.** The whole tree was committed as `49ce0a2` ("Checkpoint: Phases 0.8–D shipped"), 320 files, with the full gate set green at the time of the commit. The working tree is clean.

---

## Phase 0 — Design System Foundation ✅ DONE

**Goal:** Enforced primitives so later phases don't re-invent styling inline.

| ID | Task | Status | Test Gate |
|---|---|---|---|
| 0.1 | Token v2: type scale 13–32px, 8 tokens, 4px spacing, 3 radii, 2 shadows, dark/light theme | ✅ Done | `tokens.css` has 8 type tokens, 6 spacing, 3 radii, 2 shadows |
| 0.2 | `<Card>` primitive, 3 variants; delete `.cc-card`, `.chart-card`, `.admin-chart-card`, `.stat-card`, `.settings-card` | ✅ Done | Single card class; no nesting |
| 0.3 | Primitives: PageHeader, StatCard, FormField, Badge, Tabs, FilterBar | ✅ Done | Each has loading/empty/error/disabled states |
| 0.4 | `<Sheet>` right-side detail panel | ✅ Done | ESC closes; focus trap |
| 0.5 | `/dev/ui` gallery route | ✅ Done | Every primitive, every state, one screen |
| 0.6 | `lint:ui` gate + baseline file | ✅ Done | Fails on new inline styles / hex / sub-13px / nested cards |

**Gate:** `lint:ui` passes · `/dev/ui` reviewed · zero text below 13px · single Card primitive · Lighthouse a11y ≥ 95 · `tsc` 0 · `vitest` green.  
**Actual:** All passed.

---

## Phase 0.8 — Codemod + theme hardening ✅ DONE

**Goal:** Get the whole dashboard onto the design system and make light mode a real theme.

| ID | Task | Status | Result |
|---|---|---|---|
| 0.8a | AST codemod — static style objects → utility classes | ✅ Done | 1,588 attributes converted; inline styles 1,899 → **266** |
| 0.8b | Colour literal sweep → `src/lib/ui-colors.ts` | ✅ Done | 236 literals centralised; `lint:ui` hex check passes |
| 0.8c | Theme-aware surface tokens (`--surface-*`, `--shadow-card`, `--capsule-bg`) | ✅ Done | Dark + light both defined |
| 0.8d | Console rail de-duplication + spacing | ✅ Done | One rail, one logo, one label; 42px targets; legacy `globals.css` overrides removed |
| 0.8e | Server-side role redirect for `/dashboard` | ✅ Done | Admin → `/dashboard/admin`, publisher → `/dashboard/publisher` before first paint; no "Redirecting to…" screen |
| 0.8f | `lint:ui` baseline lowered | ✅ Done | `lint-ui-baseline.json` = 266; gate PASSES end to end |

**Gate:** `tsc` 0 · `vitest` ≥ 989 · `build` clean · `lint:ui` PASS · browser-checked in both themes.  
**Actual:** All passed — `src/app/dashboard/page.test.ts` (4 tests) covers the role routing.

---

## Phase A — Declutter ✅ DONE

**Goal:** Remove nav items, merge Leads/Recordings into Calls, new sidebar.

| ID | Task | Files | Status | Test Gate |
|---|---|---|---|---|
| A1 | New nav arrays + redirects (agent 9, admin 14 groups) | `layout.tsx`, `proxy.ts` | ✅ Done | Old routes 302; nav counts correct |
| A2 | Leads → Calls tab | `calls/page.tsx` | ✅ Done | `/dashboard/leads` 302s to `/dashboard/calls?tab=leads` |
| A3 | Recordings → Calls tab | `calls/page.tsx` | ✅ Done | `/dashboard/recordings` 302s to `/dashboard/calls?tab=recordings` |
| A4 | Delete Campaign Updates | `campaign-updates/page.tsx` | ✅ Done | Nav gone; route 302s |
| A5 | Delete Pool Wallet UI | `wallet/pool/page.tsx`, `layout.tsx` | ✅ Done | No Pool link anywhere |
| A6 | Skills → Settings › Products (3-row config) | `admin/skills/page.tsx`, `settings/products/page.tsx` | ✅ Done | `/dashboard/settings/products` renders 3 rows |
| A7 | Book Call → onboarding route kept, nav removed | `onboarding/page.tsx`, `proxy.ts` | ✅ Done | Nav gone; `/dashboard/onboarding` still works |
| A8 | Fees removed from Payments nav (route kept) | `admin/fees/page.tsx` | ✅ Done | Nav gone; route still live |
| A9 | Scripts copy fix | `scripts/page.tsx` | ✅ Done | "Create Your Sales script" |
| A10 | Rebuild sidebar with Phase 0 primitives | `layout.tsx`, `<Sidebar>`, `<NavItem>` | ✅ Done | One rail, one logo, 42px targets, active style correct, single-item groups unlabelled |

**Gate:** Every old URL 302s · nav counts admin 14 groups / agent 9 · Leads/Recordings tabs work · Pool gone · Skills→Products (3 rows) · Scripts copy updated · Sidebar 44px targets · `tsc` 0 · `vitest` green · `lint:ui` not worse.

**Closed by 0.8:** the rail was rendering TWO `<Sidebar>` shells (nested), which produced the duplicate logo, duplicate section label and a floating collapse button; legacy `globals.css` rules (236px rail, 26px padding, grid nav, 9px labels) were overriding the Phase 0 primitives. Both removed.

---

## Phase B — Signup + First-Run 🟡 B1–B5 DONE · B0 BLOCKED (10DLC client data)

**Depends on:** A6 (Products config), client 10DLC business data (EIN, legal name, address, 3 sample SMS).

**Reality map:** `C:\Users\jaisi\.opencode-memory\call-center\PHASE_B_MAP.md` — file:line map of the current signup/first-run flow plus 10 implementation gotchas: a fresh signup has NO membership + NO agency, so the `PATCH /api/v1/agents/[id]` self-path returns 403 (B1 Step 2 needs a new signup-scoped write path); the `app.agents` row is created lazily on first dashboard load, so picked products/states must survive deferred creation; product slugs vs names mismatch (`agents.skills` stores NAMES); `app.skills.visibility` already gates the product list, so fetch `GET /api/v1/skills` instead of hardcoding 3 checkboxes; booking state is browser-local + GHL-hosted (the `onboarding_bookings` API is dead code, so B4 needs a GHL webhook or a manual-confirm POST); training has no aggregate; migrations 0078–0085 are reserved (0084 = phone_verifications, 0085 = onboarding_bookings_agent_link); `proxy.ts` `authPaths` has no `/verify-phone`; wallet balance is derived, not a column; `/api/v1/me/setup` does not exist yet.

| ID | Task | Depends | Test Gate | Status |
|---|---|---|---|---|
| B0 | 10DLC: confirm/create brand, register `2FA` campaign, assign local number (external, Telnyx) | Telnyx portal access | Campaign status = `approved` in Telnyx; number + profile stored in `SYSTEM_SETTINGS` | 🔴 Blocked — client data |
| B1 | 2-step signup: Step 1 (account) → Step 2 (products) + Licensed States optional multi-select | A6 | Step 1: name/email/phone/password/terms; Step 2: product checkboxes + licensed states | ✅ Done — `agent-onboarding.test.ts` (13) |
| B2 | `GET /api/v1/me/setup` + `onlineBlockers()` wiring | — | Returns identity_status, wallet_balance, onboarding_booked, training_done, can_go_live | ✅ Done — `setup-status.test.ts` (8) |
| B3 | Command "Getting set up" card (5 steps) | B2 | Shows: Identity ✓/!, Wallet $/Add, Onboarding Book/!, Training Watch/!, Go Live Locked/Ready | ✅ Done — `setup-card.test.ts` (8) |
| B4 | First-login onboarding-call sheet + persistence | 0085 | Sheet opens on first login if not booked; saves to `onboarding_bookings` | ✅ Done — `onboarding-bookings.test.ts` (4), `sheet-a11y.test.ts` (8) |
| B5 | Phone OTP (SMS) — send/confirm/verify screen | 0084, B0 | 6 digits, 10-min expiry, 5 attempts, 3/hr throttle; unverified → redirect `/verify-phone` | ✅ Done (code) — `phone-otp.test.ts` (10), `telnyx-messaging.test.ts` (10). Live send blocked by B0 |

**Gate:** full new-agent run on staging — signup → email → SMS OTP → dashboard → book call → add funds → go live. Target < 10 min. OTP delivers on AT&T, T-Mobile, Verizon.  
**Tests:** `phone-otp.test.ts` (expiry / attempts / throttle / channel fallback).

**Note:** Didit identity verification (old B6/B7) moved to Phase G. Until G1 ships there is no identity check and nothing blocks go-live.

---

## Phase C — Calls Hub ✅ C1–C7 DONE

**Depends on:** A2, A3 (tabs), 0080 (caller search columns — **applied 2026-12-11**).

| ID | Task | Depends | Test Gate | Status |
|---|---|---|---|---|
| C1 | Extend `GET /api/v1/calls` with 9 filters + joins | 0080 | Filter matrix: 9 filters × (admin, head, agent) × (empty, 1 row, 500 rows) | ✅ Done — `calls-filters.test.ts` (20), `calls-filters.test.ts` repo (14) |
| C2 | Filter bar + URL state + saved views | C1 | Filters persist in URL; saved views work | ✅ Done — `url-state.test.ts` (34), `call-filters.test.ts` (7) |
| C3 | 3 tabs (All / Leads / Recordings) | A2, A3 | All three tabs render; Leads/Recordings show filtered data | ✅ Done (Phase A) |
| C4 | `callerRevealFor(..., {privileged})` + admin unmask + audit write | 0081 | Admin always reveals; agent buffer-gated; reveal is audit-logged | ✅ Done — `caller-reveal.test.ts` (7), `caller-reveal-privileged.test.ts` (4) |
| C5 | Export respects filters, all columns | C1 | Export contains filtered rows + all columns | ✅ Done — `export/route.test.ts` (5) |
| C6 | Inline recording player + download | C3 | Player renders; download works | ✅ Done — `?inline=1` + HTTP Range (206) so the `<audio>` element plays and seeks |
| C7 | Billable / Non-Billable Caller ID → wallet deduction (per-call, from Calls row) | C4, D2 | Ledger row written for every reveal; deduction matches configured rate | 🟡 **Round-2 review fixes in flight** (2026-12-15) — round 1 (6 MAJOR + 3 MINOR) all fixed; a **fresh second review confirmed 8 of the 9 and found 6 NEW defects (3 MAJOR + 3 MINOR)** now being fixed: `finalizeCall` rounding the duration and writing a terminal `not_crossed` (a 30.1 s call could be permanently uncharged); the subscription read before the pot lock (concurrent crossings could exceed the allowance); agents able to write `agent_id` / `connected_at` / `ended_at` on their own call; the app clock vs the database clock; the Calls list's stale buffer boundary; and the missing integration regressions. Migration 0090 applied 2026-12-14; `buffer-charge.test.ts` (20), `agent-funding.test.ts` (21), `caller-reveal.test.ts` (15), `finalize-call.test.ts` (17), `setup-status.test.ts` (8), `buffer-queue.test.ts` (5), `call-orchestrator.test.ts` (+5 routing/charging price-agreement regressions) |

**Gate:** filter matrix test passes.  
**Tests:** `calls-filters.test.ts` (9-filter matrix), `caller-reveal.test.ts` (admin-always-revealed + agent-buffer cases).  
**Status (2026-12-11):** ✅ **C1–C6 code-complete and verified.** Migration 0080 applied; 136/136 escrow rows backfilled (`npm run backfill:caller-search`). Six defects were found and fixed during verification — a 500 on every Calls request (`ORDER BY c.` is not in scope outside the CTE), a full-table backfill running on every list/export request, an inline player that could never play (`Content-Disposition: attachment`), the post-buffer reveal gate being bypassable by reversing the unkeyed `from_hash`, the detail route ignoring `{ privileged }` and logging reveals with `console.info` instead of persisting them, and the `call:ringing` websocket payload carrying the caller hash to the browser.  
**C7 contract (client answered 2026-12-10):** fixed price (campaign per-call price), **block** when underfunded, deduct **after the buffer crosses**, routing eligibility **per campaign**, "Go Online" disabled with a not-enough-funds message. Full contract: `docs/client/CLIENT_DECISIONS_2026-12-10.md` §2.

### C7 — Post-buffer caller-ID deduction + per-campaign routing affordability

**Plan:** `docs/plans/PLAN_C7_BUFFER_CHARGE_2026-12-14.md` (the analysis, the decisions and the slices).

- **The gap it closes.** Today the reveal is gated by TIME only (`callerRevealFor`) and the agent is charged at CALL END (`deductAgentForCall`, a partial `min(balance, price)` charge). The client wants ONE atomic event at the buffer crossing where the reveal is **impossible without the payment**, and a shortfall **blocks** the reveal instead of charging a partial amount.
- **The atomic event is one transaction that persists its verdict.** The verdict lives on the call (`app.calls.caller_reveal_state` — migration 0090): `charged` (the wallet paid), `blocked` (the wallet was short — NO ledger row, the number stays masked), `free` (nothing to pay), `not_crossed` (the call ended before the buffer), `legacy` (the call predates C7 and was charged by the old rule). The money path writes it; the reveal gate reads it. **One fact, two readers — they cannot disagree.**
- **The trigger is the buffer crossing itself.** A pg-boss job is scheduled with a delay of the campaign's `buffer_seconds` from the moment the call connects, plus an on-demand ensure in the single-call read path so the agent sees the number the moment they open the call. Both are idempotent (a state guard + a unique `idempotency_key`).
- **No partial charges.** A priced call costs the campaign's per-call price **or nothing**: if the wallet is short, the reveal is blocked and no money moves. The legacy flat $1 for an unpriced call keeps its amount and its all-or-nothing rule.
- **The routing eligibility the client asked for is already per campaign** — `routeCall` computes `walletEligible` against THAT campaign's price, so $30 in the wallet allows a $20 campaign and excludes a $35 one. ✅ Already correct.
- **The Go-Online gate becomes campaign-aware.** Today a balance of $1 unlocks Go Online even when every live campaign costs $35. It must require enough balance for **at least one** live campaign, with the client's wording: *"Not enough funds in the wallet. Please add funds to go live."*
- **The finalize-time agent charge is removed** — the buffer-crossing charge IS the agent's per-call payment, so there is one payment per call, not two. The subscription's allowance counting moves with it.
- **The D7 judge becomes regime-aware** so the history is never judged by the wrong rules (`legacy` calls keep the old rules; everything else uses the new ones).

**Status (2026-12-15):** ✅ **Done & verified.** Migration `0090_caller_reveal_state` **applied to the live database** (12 statements). The shipped pieces:
  - `src/server/services/buffer-charge.ts` — `ensureBufferCharge` is ONE transaction that takes the pot lock, reads the balance, writes the ledger row, counts the subscription allowance (only on the `free` verdict) and persists the verdict (`charged` / `blocked` / `free`). The reveal and the payment cannot disagree: the money path writes the verdict, the reveal gate reads it.
  - `src/server/services/caller-reveal.ts` — `callerRevealFor` is verdict-driven: the assigned agent reveals only when `caller_reveal_state IN ('charged','free')`; `legacy`/missing fall back to the old time-only rule; `pending`/`blocked`/`not_crossed` stay masked.
  - **Three idempotent triggers**, all keyed by `bufferChargeKey`: the delayed pg-boss `charge-buffer` job, the on-demand `ensureBufferCharge` in `GET /api/v1/calls/[id]`, and the 30s worker sweep for pending calls.
  - `src/server/services/agent-funding.ts` — `fundingStatus` computes the cheapest live campaign price through the SAME `chargeCentsFor` rule the charge uses, so the gate and the charge can never disagree about the price. The blocker message is the client's exact wording, exported as `NOT_ENOUGH_FUNDS_MESSAGE`.
  - `deductAgentForCall` is **deleted** from `finalizeCall` — the finalize path takes no agent pot lock and writes no agent charge row. One payment per call.
  - **D6 (the one deliberate change to an existing money rule): a SUBSCRIPTION COVERS THE CALL** — no wallet charge, the reveal is allowed, the allowance is counted in the same transaction (plan D1).
  - **A shortfall BLOCKS the reveal** — no ledger row, no partial charge. A call that ended before the buffer elapsed is `not_crossed`: never charged, always masked.
  - **Migration 0091** (`wallet_no_truncate`, applied live) — a `BEFORE TRUNCATE` statement trigger on `app.wallet_entries` raises; `TRUNCATE … CASCADE` is rejected too. The ledger is append-only by construction, not only by convention.

---

## Phase D — Money 🟡 D1, D2, D3, D4, D5, D7, D8 DONE · D6 slice 1 done, slice 2 blocked on the client

**Depends on:** D2 verified before running migration.

| ID | Task | Depends | Test Gate |
|---|---|---|---|
| D1 | Migration 0078: `wallet_entries.running_balance` column | — | ✅ **Done** — backfilled for existing rows, trigger-maintained, append-only guard |
| D2 | Migration 0079: backfill pool → `manual_adjustment`, drop `agency_wallets` + `agency_wallet_allocations` | D1 | ✅ **Done** — agent balances unchanged after backfill; no FK violations |
| D3 | Admin Payments › Credits (manual top-ups, Credit/Debit, bulk CSV) | D2 | ✅ **Done** — every entry logged with the admin IP (migration 0089 + `app.audit_logs`), single credit/debit + bulk CSV import, all-or-nothing, idempotent, overdraft refused; the legacy ledger route now uses the same audited path; `verify:credits` (43 live-DB checks) + 104 unit/route/UI tests |
| D4 | Agent Wallet page: running balance column | D2 | ✅ **Done** — "Balance after" column + `running_balance_cents`; `prev + amount == current` verifiable per row |
| D5 | Payments tabs: Fees / Credits / Ledger / Invoices | A8 | Each tab has filters + export | ✅ **Done** (2026-12-15) — `GET /api/v1/admin/finance?view=ledger\|invoices\|fees\|payments` + `/export` (CSV/XLSX), auth `wallet:manage` (never `wallet:view` — agents hold `view` and would see the platform ledger), UUID-validated filters, an invalid filter value → **400 with the allowed values**, ledger ordering `created_at DESC, id DESC`, ledger pot semantics: `agent_id` → that agent's **whole** pot (no agency filter), `agency_id` alone → the **agency pot** (`agent_id IS NULL`). The 5-tab UI (Payments · Fees · Credits · Ledger · Invoices) shipped with per-tab filters and CSV/XLSX export; the existing Stripe tab stays; `/dashboard/admin/fees` redirects to `?tab=fees`. **Independent backend review: PASS, no MAJOR** — 5 MINOR + 3 NIT, all closed (see the review section below) |
| D6 | Plans toggle: per-agency pay-as-you-go default | A1 | New agencies default pay-as-you-go; existing unchanged | 🟡 **Slice 1 done & live-verified (2026-12-16); slice 2 blocked on the client.** **Slice 1 shipped:** migration **0093** (applied live) changes **only the column default** — `app.agencies.require_subscription_for_online` now defaults to `false`; **there is no `UPDATE` of existing agencies** (verified live: 15 agencies, 14 `true` / 1 `false`, unchanged after the apply). The new append-only table `app.fee_consent_events` records every consent decision as legal evidence (agent, user, consented, policy version, the exact consent text, policy URL, IP + source + trust, user agent, device fingerprint, timestamp), with UPDATE/DELETE/TRUNCATE guards and the money/PII `agency_isolation` RLS policy. `GET/POST /api/v1/me/fee-consent` (self-only agent, `wallet:recharge`, 10 req / 5 min) + the agent-wallet consent checkbox (off by default) + the admin per-agency billing-mode radio on the plans page + the agency-detail wording. **The consent check FAILS CLOSED** until the CMS privacy page is active, non-empty and version-matched — so no fee can be auto-charged today, by design. **Slice 2 (the fee debit + the auto-charge sweep) waits on client answers B1 (privacy policy) and B6 (which balance the fee debits).** ⚠ **The plan surfaced a real gap: the Fees "Charge" button moves NO money** — it flips `app.agent_fees.status` to `charged` and marks the invoice `paid`, and nothing in the fee path writes `app.wallet_entries`. The weekly invoice is an **agency** invoice, so today's model is "the agency pays the fee", not "the agent's wallet is debited" |
| D7 | Ledger reconciliation view (per-call: charge → invoice → payout) | D4 | ✅ **Done** — the rules the money code follows, stated once as a pure function; `reconciled` / `not_charged` / `short` / `unknown` / `mismatch` with the reason; **three-era regime-aware** judging; every pot's ledger sum next to its displayed balance; `verify:reconciliation` (29 live-DB checks, the spec's 20-call gate + independent recomputation + every call that ever moved money) + 51 unit tests |
| D8 | Auto-lock after 14 days no funding (skip if balance > 0; day-10 warning) | D2 | Locked at day 14; warning at day 10; unlock auto on funding — ✅ **client answered 2026-12-10: automatic on funding, no admin step** | ✅ **Done & live-verified (2026-12-16).** Migration **0092** (applied live) adds `app.agent_last_funding_at(uuid)` — the ONE SQL definition of "funding" — a partial index over the funding rows, and the **read-only view** `app.agent_funding_state` (a view, not a table: Postgres refuses INSERT/UPDATE on it). The lock is a **computed, ledger-derived predicate with no new writable money state**: `locked iff balance <= 0 AND days_since_funding >= 14`, with the day count a FRACTION so 13.99 days is not locked and exactly 14 is. "Skip if balance > 0" is a **separate** condition. Enforced in exactly **three** server paths — the Go-Online blocker, the routing candidate gate and the Retreaver ping — each using the same predicate and each failing **open** (never locking a live agent) when the clock or the balance cannot be read. The lock lifts **the moment a funding row lands** — no unlock writer, no admin step, no second source of truth; D8 adds no hook to the Stripe webhook, the agency→agent transfer or the admin-credit path. The only writes are `app.outbox` notices (deterministic ids → `ON CONFLICT DO NOTHING` → exactly-once) for the day-10 warning, the day-14 notice and the unlock, emitted by a daily worker sweep. **No ledger row, no pot lock, no new advisory-lock key** — `app.wallet_pot_lock(agency_id, agent_id)` and the global lock order stay the sole lock authority. ⚠ **Enforcement is behind `FUNDING_LOCK_ENFORCEMENT`, which defaults OFF**: measured on the live DB, **2 of the 9 non-deleted approved agents (AG-0027, AG-0034) would lock on day 1** — both never funded, $0.00 balance, clock = `agents.created_at`. The warning sweep runs regardless; the flag only decides whether the computed lock is applied, and it is enabled only after a full 10-day notice window |

**Gate:** reconciliation gate passes.  
**Tests:** `agent-funding.test.ts` (rewrite for single pot), `payment-credit.test.ts` (remove pool kind, keep idempotency).  
**Status (2026-12-17):** 🟡 **D1 + D2 + D3 + D4 + D5 + D7 + D8 shipped and live-verified; D6 slice 1 shipped; D6 slice 2 remains.** Migrations 0078, 0079, 0086, 0087, 0088, 0089, 0090, 0091, **0092** and **0093** are all applied to the live database, `check:migrations` reports 91 files recorded (0001→0093), and the live gates are green against the final build (`verify:money` 40/40, `verify:money:replay` 42/42, `verify:credits` 43/43, `verify:reconciliation` 29/29, `verify:consent-rls` 51/51). The C7 second review-fix round (6 findings) and the D3 + D7 final review round (**2 MAJOR + 9 MINOR + 1 NIT**, all closed with regression tests) are both closed. The D5 backend's independent review came back **PASS** (no MAJOR) with 5 MINOR + 3 NIT, all now fixed. An independent review of D8 + D6 slice 1 found **3 MAJOR + 3 MINOR + 1 NIT** — all closed in the first fix round; the **re-review** of that fix round came back **FAIL** with **2 MAJOR + 1 MINOR**, and those are now closed too (see the section below).

### The D8/D6 re-review — FAIL, and the second fix round that closed it

The first independent review of D8 + D6 slice 1 returned **3 MAJOR + 3 MINOR + 1 NIT**. The fix round closed all seven, but the **re-review** of that fix round came back **FAIL** with **2 MAJOR + 1 MINOR**. The leak was closed; the *ownership* was not.

1. **MAJOR — funding ownership read the wrong column.** The roster's self-authorization and the funding sweep's notice addressee both used `agents.user_id`. That column is **NOT** the authoritative owner: an agent can be created with a **membership** (the normal path — the membership owns the login) or with `agents.user_id` alone (a pending-at-sign-up row). A read-only live probe found **2 of the 20 active agents with `agents.user_id = NULL` and a non-NULL membership `user_id`, both approved** — and **0 agents with no owner at all** and **0 rows where the two columns disagree** where both are set. So the membership is authoritative and `agents.user_id` is the fallback. **Fixed:** one exported constant, `AGENT_EFFECTIVE_OWNER_SQL = "COALESCE(m.user_id, a.user_id)"`, is now THE definition of an agent's owner. The repository selects it as `effective_user_id`; the roster authorizes on it; the sweep's own SQL selects it (and a test asserts the sweep's SQL contains the **exported constant verbatim**, so the two cannot drift). The same precedence the mail code already used (`agentIdentity()` joins memberships) and the same one the repository already used for display names (`COALESCE(u.name, u2.name)`). Regression tests cover the live shape — `agents.user_id = NULL`, membership owner set — on both the roster and the sweep.
2. **MAJOR — the "RLS regression test" never touched the database.** `fee-consent-rls.test.ts` read migration 0093 **as text** and applied regex assertions: it never connected to PostgreSQL, never inserted a consent row, never exercised RLS, and did not even assert the append-only trigger definitions. The live database was correct, but nothing in the repo would have caught a dropped trigger or policy. **Fixed:** a new live gate, `npm run verify:consent-rls` (**51 checks**, `scripts/verify-consent-rls.ts`), proves the boundary three ways inside one rolled-back transaction — **the catalog** (RLS on, the PERMISSIVE `agency_isolation` policy, the **RESTRICTIVE** `own_agent_consent_insert` policy, the SECURITY DEFINER helper, the row-level append-only trigger, the statement-level TRUNCATE trigger, the revoked INSERT grants); **the behaviour**, with the policy evaluated as a **real non-bypass role** (`SET LOCAL ROLE authenticated`, the caller scope carried in the transaction-local `app.agency_id` / `app.agent_id` settings): the caller's own agent may append, a **same-agency user may NOT forge another agent's consent** (`42501`, refused by `own_agent_consent_insert`), a cross-agency row is refused, and with **no caller scope the write fails CLOSED**; and **the append-only guard**, where UPDATE / DELETE / TRUNCATE are rejected **even for the application's own BYPASSRLS connection** — with a **real row present first**, because a row trigger never fires on an empty table. The static suite was rewritten to be honest about what it proves (the FILE) and to assert that the live gate exists and is wired into `package.json`, so the database half cannot quietly go missing.
3. **MINOR — the fix commit bundled unrelated work.** The first fix commit (`67c154d`) also carried the Phase E planning document and the regenerated graphify artifacts, which obscured the review boundary. **Not rewritten** — the history is append-only and rewriting it would be a larger risk than the untidiness. The rule going forward: **a fix round commits only the fix.** This round's commit carries the two fixes and their tests, nothing else.

> **One false alarm worth recording.** While building the gate, the first probe reported the forged insert as **ALLOWED** — which would have been a live legal-evidence hole. It was the probe that was wrong: it had set the `app.agent_id` scope to the **inserted** id, so every insert legitimately named the caller's own agent. With the scope fixed to the caller's agent, the forged insert is refused with `42501`. **A gate that proves nothing is worse than no gate**, so the probe was rewritten rather than the conclusion reversed. The gate now asserts the *control* (the same row with the caller's own agency is accepted) alongside the rejection, so the agency boundary is proven by the difference, not by a message string — PostgreSQL names the restrictive policy in its error but leaves the permissive one unnamed.

### D6 + D8 — the build plans (2026-12-15) and the D5 backend review

**D5's independent backend review — PASS, no MAJOR.** The reviewer confirmed the whole 11-point contract (permissions, filters, ledger pot semantics and ordering, payments live/test separation, fees, invoices vs D7, read-only, bound parameters, UUID validation, money-type normalisation, formula-injection neutralisation, export format and cap). It found **5 MINOR + 3 NIT**, and every one is now closed:

1. **MINOR (orchestrator fix) — the CSV formula guard mangled legitimate negative money.** `csvCell` prefixed *any* string starting with `-`, but the export formats money with `formatCents`, so `-$5.00` — a **formatted amount** — picked up a stray apostrophe and every non-Excel consumer read a corrupted money string. **Fixed:** a cell is only quoted when what follows the leading character looks like something a spreadsheet would *evaluate*; a plain amount (`-1600`, `-$5.00`, `-1,200.50`) is data and is left alone.
2. **MINOR — the export wrote `Date.toString()`, not ISO.** Postgres hands a `timestamptz` back as a JS `Date`, and `String(date)` prints "Tue Dec 15 2026 15:30:00 GMT+0530 (India Standard Time)" — a **server-timezone-dependent** string, and a `DATE` column picked up a spurious time of day. **Fixed:** timestamps are exported as ISO, and `due_date` is cast to text in SQL so it stays a plain calendar date. The Fees tab's "overdue" check now reads a `YYYY-MM-DD` string in **local** time, because `new Date("2026-12-15")` is UTC midnight and would mark a fee overdue on the day it is due in any timezone behind UTC.
3. **MINOR — `status` was not validated for invoices and payments.** `status=complete&view=payments` returned **200 with an empty list** instead of a 400 naming the allowed values. **Fixed:** a per-view allow-list — invoices (`pending, paid, open, overdue, failed, disputed, void, cancelled`) and payments (`pending, completed, failed, refunded`, the DB CHECK list from migration 0003).
4. **MINOR — the 5,000-row export cap was silent.** An admin could download a partial ledger that looked complete. **Fixed:** the query asks for one row more than the cap and the route returns `X-Export-Truncated: true` — the same signal the sibling Credits export already uses.
5. **MINOR — a latent 500: the payments WHERE builder bound a column that does not exist.** `app.payments` has **no** `call_id` column (migrations 0003 / 0056 / 0059 / 0063), so the moment anything set `call_id` for the payments view the query died. **Fixed:** the binding is deleted and the filter is **rejected** at parse time (`400 call_id is not supported for the payments view`) instead of being silently ignored — an admin who is told "no rows matched" when their filter never applied is worse off than one who is told the filter is invalid.
6. **NIT — untyped rows.** `FinanceRow` is still `Record<string, unknown>`, so a renamed SQL alias would not fail the build. Left open deliberately: the panels keep their own per-view row interfaces, and tightening the service types means changing all four panels' contracts at once — it is NIT work, not release work.
7. **NIT — no runtime proof that the *export* route denies an agent.** **Fixed:** a 403 test now covers the export route, not just the list route.
8. **NIT — the CSV guard missed a dangerous prefix behind leading whitespace or a BOM.** **Fixed:** the test strips whitespace and the BOM before the prefix test (and the original text is what gets quoted).

**D8 — 14-day auto-lock, day-10 warning, automatic unlock on funding.** The plan's shape: **a computed, ledger-derived lock with no new writable money state.**

- **"No funding for 14 days"** is derived from the append-only ledger: the last row in the **agent's own pot** with `amount_cents > 0` and a type of `top_up`, `transfer` or `manual_adjustment`. Debits, charges, refunds and payouts never move the clock. An agent who was never funded starts the clock at `agents.created_at`.
- **"Skip if balance > 0"** is a **separate** condition: a pot that holds money is never locked, however old the last funding was.
- **The lock is an independent hard exclusion**, not a wallet-affordability rule: a locked agent is `funded = false`, cannot go online, and is excluded from routing **before** selection and dialling — including the Retreaver ping, so a locked agent can never accept a call.
- **Automatic unlock needs no writer.** The predicate is recomputed from the ledger on every read, so the funding row lifts the lock on the next read — no admin step, no unlock job, no second source of truth. D8 therefore adds **no** hook to the Stripe webhook, the agency→agent transfer or the admin-credit path, and the D3 manual-credit transaction is untouched.
- **The only new writes are `app.outbox` notices** — the day-10 warning, the day-14 notice and the unlock notice — with deterministic ids so `ON CONFLICT DO NOTHING` makes each exactly-once. A daily worker sweep (mirroring the 30-second buffer sweep) emits them. GoHighLevel mirrors the outbox topics; the platform never reads GHL state, so a GHL outage can neither lock nor unlock anyone.
- **No new money state, no new lock key.** D8 writes no ledger row and takes no pot lock, so the global lock order (`agency-funds:<agency>` → AGENCY pot → AGENT pot) and `app.wallet_pot_lock(agency_id, agent_id)` stay the sole lock authority.
- **Migration 0092** (reserved): `app.agent_last_funding_at(uuid)` — one SQL definition of "funding" so the SQL and the TypeScript cannot drift — a partial index on the funding rows, and the read-only `app.agent_funding_state` view (a view, not a table: Postgres refuses INSERT/UPDATE on it).
- **⚠ The measured blast radius is the thing to plan around: 2 of the 9 approved live agents would lock on day 1** — **AG-0027** and **AG-0034**. Both were **never funded** and hold a **$0.00** balance, so their clock starts at `agents.created_at` (64 and 32 days ago respectively); the other seven are skipped purely by the "balance > 0" rule (their last funding is 64–82 days old). So the warning sweep and the enforcement flag land **first**, and enforcement is enabled only after a full 10-day notice window — otherwise two live agents are locked out of calls with no warning ever having reached them.

**D6 — plans toggle + fee auto-charge with consent.** The plan's shape:

- **The per-agency plan default already exists.** `app.agencies.require_subscription_for_online` was added by migration 0076 (live: 6 agencies `true`, 1 `false`); `false` = pay-as-you-go, `true` = subscription + wallet. **No new column is needed** — only the default for *new* agencies changes, and existing agencies keep their setting.
- **Consent is per agent, not per agency** — an agency-level consent cannot prove which agent or cardholder authorised a charge. Each consent is an **append-only event** carrying the agent, the user, the boolean, the **policy version**, the exact consent text, the policy URL, the validated IP + source + trust, the user agent, the device fingerprint and the timestamp. The current consent is the latest event for that agent **at the current policy version**; a revocation appends `consented = false`, and consent given under an older policy version is no longer valid. **Without valid consent the fee stays `pending` and is never debited.**
- **One writer for a money movement:** a canonical `chargeAgentFee()` serves both the admin "Charge" button and the automatic sweep, so the button and the sweep can never take different paths. It takes `agency-funds:<agency>` → the **AGENT** pot lock → locks and re-reads the fee row → reads the consent → writes the debit → creates/uses the invoice → updates the fee → writes the audit row, **all in one transaction**. Idempotency has four guards: the fee-row lock and its terminal status, a unique wallet key (`agent_fee_<feeId>`), the single linked consent event, and the invoice linkage under the same transaction.
- **An overdraft is refused, not negative:** no debit, no paid invoice, the fee becomes `failed`, and an append-only audit row records `insufficient_funds` with the amount, the balance and the fee id. The same service permits an explicit retry after funding.
- **The consent endpoints fail closed** until the CMS privacy policy is active, non-empty, and its published version matches the server's approved policy version. A "coming soon" policy is not consent evidence.
- **⚠ The plan surfaced a real gap in the product, not just a missing feature.** Today the Fees "Charge" button **moves no money**: it flips `app.agent_fees.status` to `charged` and marks the invoice `paid`, and **nothing in the fee path writes `app.wallet_entries`** (verified by reading every fee writer — `agent-fees.ts`, the repository, the charge/waive routes, the weekly invoice run and the delivery service). The weekly invoice is an **agency** invoice, so today's model is *"the agency pays the fee"*, while the client's decision (D-6) is *"auto-charge their card automatically, with consent"*. **Which pot the auto-charge debits is a client decision** — the agent's wallet (the only balance that can be charged automatically today, because there is no saved-card or off-session recurring mechanism in the repo) or the agency pot (which keeps the current invoicing model but cannot be charged without the agency's agreement). This must be answered before D6 is built, and it is added to the client asks.

### D8 + D6 slice 1 — what shipped (2026-12-16)

**D8 — the 14-day funding lock is live.** Migration **0092** is applied to the live database (`check:migrations`: 90 files, 0001→0093, all recorded).

- **The one SQL definition of "funding"** — `app.agent_last_funding_at(uuid)` — plus a partial index over the funding rows only, plus the **read-only view** `app.agent_funding_state` (balance, clock, fractional day count, `funding_locked`, `funding_warning`). The TypeScript reads the function, so the SQL and the app cannot drift; `agent-funding-lock.test.ts` reads migration 0092 and **fails** if the two funding filters ever disagree.
- **One predicate, three enforcement paths.** `evaluateFundingLock({ balanceCents, daysSinceFunding })` is the single rule: `locked iff balance <= 0 AND days >= 14`, with "skip if balance > 0" as a separate condition and the day count a fraction (13.99 is not locked; exactly 14 is). The same SQL expression (`fundingLockSql()`) is used by the **routing candidate gate** and the **Retreaver ping**; the **Go-Online blocker** uses the TypeScript predicate. Each path fails **open** when the clock or the balance cannot be read — an unknown clock must never lock a live agent out of calls — and each path logs the migration skew when 0092 is not applied.
- **Enforcement is behind `FUNDING_LOCK_ENFORCEMENT` (default OFF).** The warning sweep runs regardless; the flag only decides whether the computed lock is applied. This is deliberate: **2 of the 9 non-deleted approved agents (AG-0027, AG-0034) would lock on day 1** — both never funded, $0.00 balance, clock = `agents.created_at`. The flag is enabled only after a full 10-day notice window.
- **Exactly-once notices.** The daily worker sweep (`sweep-funding-locks`, 03:10) reads the view, writes the day-10 warning / the day-14 lock notice / the unlock notice into `app.outbox` with a deterministic id per (topic, agent, funding cycle) and `ON CONFLICT (id) DO NOTHING`. It **never moves money, never takes a pot lock, and never unlocks anybody** — the unlock notice only *reports* that the ledger already lifted the lock.
- **Where the agent sees it:** the Take Calls funding checklist (the lock message leads every funding message; the day-10 warning is shown as an action), the setup card's Wallet step (Locked / Action needed), `GET /api/v1/agent/funding` (the lock state, the day count and the message), and the **admin Agents roster**, which gained a Funding column showing the balance, a `Warning · Nd` badge and a `Locked` badge.

**D6 slice 1 — the consent machinery is live.** Migration **0093** is applied.

- **Only the default changed.** `app.agencies.require_subscription_for_online` now defaults to `false`; there is **no `UPDATE`** of existing agencies. Verified on the live database after the apply: **15 agencies, 14 `true` / 1 `false` — unchanged.**
- **`app.fee_consent_events`** is the append-only legal-evidence log: agent, user, `consented`, policy version, the exact consent text, the policy URL, IP + source + trust, user agent, device fingerprint, timestamp, and a monotonic `sequence` so "the latest event" is exact. UPDATE, DELETE and TRUNCATE are all rejected by database triggers.
- **The RLS policy is `agency_isolation`, not `allow_all`.** This was an orchestrator finding on the worker's first draft: the table holds IP addresses and device fingerprints (personal data) and every row is legal evidence, so it follows the money/PII house pattern (`audit_logs`, `wallet_entries`), not the public-CMS pattern (`cms_sections` — the one table with `allow_all`). `allow_all` would have exposed every agent's IP and device, and `with check (true)` would have let any role **forge** a consent event — the append-only trigger stops UPDATE and DELETE but does nothing about a forged INSERT. The app connects with BYPASSRLS, so the policy exists to deny the anon/authenticated PostgREST roles.
- **It fails closed, today.** The consent endpoint refuses to record anything until the CMS privacy page is active, non-empty and version-matched, so **no fee can be auto-charged yet** — which is exactly the specified behaviour until client answer **B1**. The repo has no published-version field, so the server half is implemented and the CMS half is left as a marked TODO rather than inventing a CMS field.
- **What is in the UI:** the agent-wallet consent checkbox (off by default, disabled while the policy is inactive), the admin per-agency billing-mode radio on the plans page (Pay-as-you-go / Subscription + wallet), and the agency-detail wording.

### The D8 + D6 slice 1 re-review fix round (2026-12-16): 3 MAJOR + 3 MINOR + 1 NIT, all closed

An independent review of D8 and D6 slice 1 came back **FAIL**. All seven findings are now closed, each with a regression test, and the corrected migration 0093 policy has been applied to the **live** database.

**The three MAJORs:**

1. **A failed balance read was treated as a balance of zero.** `fundingLockState()` used to catch a rejected balance query and substitute `0` — but `0` is a *real* balance (an empty wallet), and an empty wallet plus an old clock is exactly what makes an agent lock-eligible. A transient database error could therefore take a healthy, funded agent out of the rota. **Fix:** the balance is now `number | null` with an explicit `balanceKnown` flag; `evaluateFundingLock()` treats an unknown balance as lock-eligible **never** (and warns never); a known zero still locks. `src/server/services/agent-funding.test.ts` now mocks the D8 balance/clock methods (it previously did not, so the D8 path was never exercised at all) and covers the failed-read case.
2. **Routing and the Retreaver ping failed CLOSED, not open.** The locked query was retried without the lock only for SQLSTATE `42883`/`42P01`; every other error (a connection reset, a permission error, a timeout) propagated and took routing or ping evaluation down. Worse, routing evaluated the D8 SQL **unconditionally**, so an optional feature's failure could break routing even while enforcement was OFF. **Fix:** with enforcement off, the lock SQL is not built at all; with enforcement on, **any** error from the locked query is caught, logged and retried once without the lock using the same arguments and client. A non-D8 error while enforcement is off still propagates normally — the fix does not swallow unrelated failures.
3. **The roster leaked per-agent money state to ordinary agency users.** `GET /api/v1/agents` attached `funding_balance_cents`, `funding_locked`, `funding_warning` and `days_since_funding` to every row, and the `agent` role holds `agents:view` — so any agent could read every other agent's wallet balance in their agency. The funding notices also carried `balance_cents` and **no addressee**, and `notifications.findForViewer()` shows an unaddressed row to every viewer in the agency. **Fix:** funding fields are attached only to platform admins, agency heads (`context.isHead`) and the caller's own agent row (matched on `user_id`); a row the caller may not see carries **no funding fields at all** — not `0`, not `false`, so "hidden" can never be mistaken for "no balance". The notices are now addressed with `payload.userId` (which `findForViewer()` already filters on) and no longer carry the balance. Four authorization tests cover the ordinary agent, the agency head, the platform admin and the agency-less 403.

**The three MINORs:**

4. **The UI reported a computed lock as an enforced lock.** While enforcement is off the lock is computed and reported but **nobody is actually taken out of routing** — yet the roster said "Locked / locked out of routing" and the setup card and Take Calls collapsed the same two states. **Fix:** the API now returns `funding_lock_enforced`, and all three surfaces distinguish **"Lock pending — not enforced"** from **"Locked"**. The day-10 warning still shows in both states, because the warning is always accurate.
5. **The consent RLS isolated by agency, not by the consenting agent.** `agency_isolation` proves only that a row is in the caller's agency — a same-agency user could have forged **another agent's** consent event if a non-bypass role ever received INSERT. **Fix:** migration 0093 now adds `app.current_agent_id()` (SECURITY DEFINER, pinned `search_path`, reading the transaction-local `app.agent_id` setting) and a **RESTRICTIVE** `own_agent_consent_insert` policy for INSERT binding **both** `agency_id` and `agent_id`. RESTRICTIVE is deliberate: a second *permissive* policy would be ORed with `agency_isolation` and would **not** close the hole. INSERT is additionally revoked from `PUBLIC`, `anon` and `authenticated`.
6. **The migration/TypeScript drift guard did not prove an exact match.** The old guard searched the whole migration file, so it could not detect an extra funding type in one of the two predicates. **Fix:** the guard now extracts the funding types from the SQL **function body** and from the **partial-index predicate** separately and compares the exact **sets** against the TypeScript `FUNDING_TYPES` — so a fourth type added to one and not the other fails the build.

**The NIT:** the "mail exactly once" comment was inaccurate. The outbox row is committed before the direct email, and a mail failure is swallowed — so the **outbox row** is exactly-once and the **mail** is at-most-once and may never be delivered. The comment now says exactly that.

**The live repair.** Migration 0093 had already been applied, so the live database still carried the original agency-only policy. The file's correction block is idempotent (`drop policy if exists` + `create policy`), so it was re-run through `scripts/apply-migration.cjs` — **18/18 statements OK** — and the live database now carries the restrictive policy, the helper and the revoked grants. Proven live, in rolled-back transactions: a forged consent naming another agent's id is **rejected** (`new row violates row-level security policy "own_agent_consent_insert"`), the caller's **own** consent is **allowed** (the policy is not a blanket block), a cross-agency consent is **rejected**, and UPDATE / DELETE / TRUNCATE / TRUNCATE CASCADE are all rejected. The existing agency default is untouched: **15 agencies, 14 `true` / 1 `false` — unchanged**.

**The gates after the fix round:** `tsc --noEmit` 0 · `vitest` **179 files, 1609 passed / 5 skipped / 0 failed** · `build` clean (185 pages) · `lint:ui` PASS (250 inline styles vs the 266 baseline) · `audit:docs` PASS (22 files) · `check:migrations` PASS (90 files) · `migrate:dry-run` PASS · and all four live money gates re-run **one at a time**: `verify:money` **40/40**, `verify:money:replay` **42/42**, `verify:credits` **43/43**, `verify:reconciliation` **29/29** (0 mismatches, 0 unverified, 19 explained).

### D3 + D7 — the final independent review (2026-12-15): 2 MAJOR + 9 MINOR + 1 NIT, all being fixed

The reviewer split its verdict: **"D3's audited money path is ship-ready, but D7 judges C7 charges against today's mutable bid instead of the persisted charge amount and assumes one agent charge row per call, so the reconciliation view can report false mismatches that block release."** The D3 gaps are all MINOR; the D7 gaps include two MAJOR.

**The two MAJORs (D7):**
1. **D7 judged C7 charges against the CURRENT price, not the price that was charged.** The reconciliation SQL read the live `app.bid_overrides` / `app.campaigns` price. But the charge-time amount is persisted on the call in `app.calls.buffer_charge_cents` — migration 0090 wrote that column **exactly so the reconciliation view could read the charge without joining the ledger**, and the query never selected it. `bid_overrides` is **mutated in place** (`upsert` / `clear`) and campaign prices are editable, so after any bid edit or override clear every historical C7 charge was judged against a different number → `agent_charge_mismatch` **false mismatches that block the release gate**; conversely a wrongly-priced charge could be **masked**. **Fix:** select `c.buffer_charge_cents` and use it as the C7 expected amount for `reveal_state = 'charged'`, cross-check it against the ledger row (a disagreement there IS a real mismatch), and fall back to the current bid only when the persisted amount is absent. The independent gate derives the same fact from the same immutable column.
2. **D7 assumed exactly ONE agent charge row per call, but the pre-D2 writer could write TWO.** The historical writer (commit `bf3aa5b`) wrote `agent_charge_<callId>` for the personal part **and** `agent_charge_pool_<callId>` for the agency-pool remainder — two rows with the same `call_id` + `agent_id`. The pool path was live until migration 0079 (2026-12-12), i.e. through **both** the subscription era and the qualified era. A legitimate call charged partly from the personal ledger and partly from the pool was reported as `agent_charge_extra_rows` + `agent_charge_mismatch` — a **false mismatch that blocks the release** — because the expected amount was derived from the personal balance alone. **Fix:** in the two old eras accept 1–2 agent charge rows and compare the **SUM** against `min(effective balance, worth)`; detect the pool row by its `agent_charge_pool_` idempotency prefix and treat the allocation as part of the balance. The C7 era still expects exactly one row.

**The MINORs:** the D3 admin routes never passed `ipTrusted` (the service inferred it, so a configured-but-invalid proxy header recorded `ip_trusted = false` while the helper said trusted); CSV kind inference only recognised `AC-` codes (an agency slug / name / uuid without a `kind` column was inferred as an agent); the fingerprint / row-key canonicalisation joined fields with an unescaped `|` and hashed with FNV-1a 64-bit (two different rows could collide → a false 409 that blocks a legitimate import); no rate limiting on the D3 money routes or the D7 read route; unvalidated UUID filter params → **500** instead of 400; the D3 API accepted amounts beyond `Number.MAX_SAFE_INTEGER` (silently losing cents, or a bigint 500); zero-bid qualified calls were judged against $0 while the writer had charged the legacy $1; the "independent" gate mirrored the service's assumptions instead of deriving them from persisted facts; and the D7 UI fell back to `agent_balance_at_call` while the judge used `agent_balance_at_finalize` (the screen could show a different number from the one the verdict was based on).

**The NITs:** D3 target resolution ran before the write transaction (so an agent→agency change could leave a stale bookkeeping `agency_id` — no money misapplied, because the pot key is the agent id), and `parseAmountToCents` silently accepted a trailing comma ("100,").

### The FIRST independent review of C7 (2026-12-15) — 6 MAJOR + 3 MINOR, all fixed

The first independent review of C7 found 6 MAJOR and 3 MINOR defects. Every one is closed, and each fix has a regression test:

1. **MAJOR — an unassigned call was poisoned to `not_crossed`.** `no_agent` is **not** a terminal verdict: the call stays `pending` and is settled when an agent is assigned. The GET route only calls `ensureBufferCharge` when the requesting agent IS the assigned agent (`requireCallAccess` now returns `viewerAgentId`).
2. **MAJOR — a charge could commit without a reveal.** The verdict claim (`UPDATE … WHERE caller_reveal_state = 'pending'`) now happens **BEFORE** the ledger INSERT; a zero-row claim writes **no** ledger row.
3. **MAJOR — rounded seconds vs a fractional sweep.** `connectedMsOf()` (milliseconds) replaced the second-rounded version. The boundary is `elapsedMs < bufferSeconds * 1000`; the sweep SQL changed `>` to `>=`; the worker re-enqueues via `enqueueBufferCharge(callId)` when the outcome is `not_crossed`, so a late buffer is never lost.
4. **MAJOR — `buffer_seconds = 0` was treated as missing.** `buffer-queue.ts` now uses `row.buffer_seconds != null ? row.buffer_seconds : DEFAULT_BUFFER_SECONDS`.
5. **MAJOR — routing used 10¢ while the charge used 100¢.** ONE shared price rule, `walletPriceCents(priceCents)` in `buffer-charge.ts` (unpriced OR zero-priced → `LEGACY_UNPRICED_CHARGE_CENTS = 100`), is now used by the routing gate, the Go-Online gate **and** the charge, so they can never disagree. `call-orchestrator.test.ts` carries the regression: an agent with 10¢ is **not** routed to an unpriced campaign that costs $1.
6. **MAJOR — the exact funds message was suppressed.** `onlineBlockers` pushes `NOT_ENOUGH_FUNDS_MESSAGE` first when the wallet cannot afford any live campaign, and the subscription blocker separately; `take-calls/page.tsx` shows both `fundingDesc` and `goOnlineBlockedReason`.
7. **MINOR — the sweep included soft-deleted calls.** The sweep now filters `c.deleted_at IS NULL`.
8. **MINOR — a price-query failure was swallowed.** `liveCampaignPrices` no longer catches; `fundingStatus` fails **closed** via `liveCampaignPricesVerified`, with a distinct blocker message.
9. **MINOR — test gaps.** New tests: the `no_agent` non-terminal verdict, assign-later settling, the zero-row claim writing no row, claim-before-insert ordering, the exact boundary (30.1s / exactly 30.000s / 29.9s), `walletPriceCents`, the zero-buffer case, the exact funds message with a subscription required, fail-closed prices, the explicit reveal states, and the unassigned-call case.

**Gate after the round-1 fixes:** `tsc` 0 · `vitest` **1376 passed / 5 skipped / 163 files, 0 failed** · `build` clean (181 pages) · `lint:ui` PASS · `audit:docs` 0 broken refs · `check:migrations` PASS (88 files) · `migrate:dry-run` PASS · `verify:money` **40/40** · `verify:money:replay` **42/42** · `verify:credits` **43/43** · `verify:reconciliation` **29/29** (all four live-DB gates re-run against the live database after the C7 changes; the live ledger is unchanged).

### The SECOND independent review of C7 (2026-12-15) — 6 NEW findings, all being fixed

A fresh-context reviewer re-read the whole path. It **confirmed 8 of the 9 round-1 fixes are genuinely closed** (the `no_agent` non-terminal verdict, the claim-before-insert ordering, the zero-buffer case, the one shared price rule, the exact funds message, the soft-delete filter, the fail-closed price query, and the enumerated regressions) — and found **6 defects the first review had missed**:

1. **MAJOR — `finalizeCall` can permanently poison a crossed call as `not_crossed`.** `finalizeCall` rounded the connected duration to whole seconds and wrote the verdict itself with `connectedSeconds <= bufferSeconds`. The corrected buffer service crosses at `elapsedMs >= bufferSeconds * 1000`. A **30.1-second** call rounds to `30`, so `30 <= 30` is true and finalize wrote the terminal verdict — winning the race against the buffer charge. The call was then never charged, never consumed an allowance, and the caller ID stayed masked **forever**. **Fix:** `finalizeCall` no longer decides the C7 verdict at all — the verdict goes through `ensureBufferCharge`, which handles an ended call (`ended_at - connected_at`) and settles `not_crossed` only when the elapsed time is **strictly** below the buffer. The sweep can also settle an ended-but-`pending` call, so a failed settle is recoverable.
2. **MAJOR — concurrent crossings could consume more subscription allowance than the plan permits.** The subscription was read **before** the agent pot lock was taken, so two crossings could both see an active subscription while one allowance remained; `incrementCallsUsed` was an unconditional `calls_used = calls_used + 1` with no capacity condition. **Fix:** after the pot lock, the active subscription is re-read **`FOR UPDATE`** and coverage is recomputed; the increment is **conditional on remaining capacity** and returns whether it actually incremented; if the capacity is gone the call falls back to the wallet charge-or-block decision **in the same transaction**. The `free` verdict is only persisted when the allowance was really consumed.
3. **MAJOR — agents could mutate the money-critical fields the charge trusts.** `updateCallSchema` permitted `agent_id`, `connected_at` and `ended_at`, and an assigned agent could PATCH them: backdating `connected_at` charged and revealed **early**, setting `ended_at` **suppressed** the legitimate charge, and changing `agent_id` made the charge debit **another agent's pot**. **Fix:** those three fields are removed from the agent-writable schema (only the trusted provider-webhook / accept / connect / hangup service paths write them), and the schema is **strict** so a money-critical field in the body is a **422**, not a silent no-op.
4. **MINOR — the service, the sweep and the queue did not share one clock.** The sweep used PostgreSQL `NOW()` while the service and the queue delay used the app server's `Date.now()` — a skewed app clock could charge and reveal **early**. **Fix:** the elapsed connected time is computed **in SQL from the database clock**, and the same expression serves the service, the sweep and the Calls list.
5. **MINOR — the Calls list/export reported a different buffer boundary.** It truncated the elapsed time to an integer and used `>`, so a call charged at exactly 30 s (or 30.1 s) showed "Buffer Crossed = false". **Fix:** fractional epoch seconds and `>=`, from the same expression.
6. **MINOR — the missing integration regressions.** New tests now cover the finalize race at 29.9 s / 30.000 s / 30.1 s, two concurrent free crossings with one allowance left, the agent PATCH rejection, and the sweep/service agreeing on the same call.

### D1 — `wallet_entries.running_balance` (migration 0078, applied 2026-12-12)

- Column `running_balance bigint NOT NULL`, backfilled as the cumulative `SUM(amount_cents)` per pot.
- **Pot = one wallet per AGENT** (`agent_id` when present) **or one per AGENCY** (`agent_id IS NULL`). The `agency_id` on an agent row is bookkeeping, not part of the balance identity — AG-0022's rows span two agencies and still show one balance of $234.00.
- Trigger-maintained, never app-written: `BEFORE INSERT` sets it from the previous row in the pot (per-pot `pg_advisory_xact_lock`), and an **AFTER STATEMENT** re-stitch (migration 0087) recomputes the whole pot from the authoritative window sum whenever the statement was not a plain append (backdated rows, or more than one row in one statement).
- **Append-only guard:** `UPDATE` of any ledger field (type / amount / currency / call / provider ref / idempotency key / agency / agent / created_at) raises; `DELETE` raises. Only `running_balance` may move, and only through the trigger's own forward-fix.
- Verification: `npm run verify:money` — every committed row satisfies `running_balance == window SUM(amount_cents)`; every pot's last `running_balance == SUM(amount_cents)`.
- **Migration 0086 (`wallet_pot_lock`)** — hardening added after the review: the per-pot advisory lock key now lives in ONE place (`app.wallet_pot_lock(agency_id, agent_id)`), called by both triggers and by the app. The per-call agent charge reads the balance and then writes the debit, so it must hold the same lock — otherwise two concurrent calls for one agent could both read the same balance and both spend it, driving the pot negative. With the lock, the read-then-write is atomic and the charge can never exceed the balance.
- **Migration 0087 (`wallet_entries_restitch`)** — fixes a **real bug found by probing the live database**: 0078's `AFTER INSERT` forward-fix double-counted on a **multi-row insert**. PostgreSQL fires every `AFTER ROW` trigger at the end of the statement, so each one re-added its own amount to every later row of the pot that the `BEFORE` trigger had already stitched. Proof (probe inside a rolled-back transaction, with the row ids in ascending key order): inserting 3 rows (1000, 2000, 3000) in ONE statement into one pot produced running balances **3000 / 4000 / 7000** instead of **3000 / 4000 / 6000**. (With random ids the shape of the damage varies — the corruption is key-order dependent — so the verification suites fix the key order.) The app only ever inserted one row at a time, so no live row was wrong — but migration 0079's own backfill uses `insert … select` (an enabled pool with 2+ allocations puts 2 rows in the same agency pot) and D3's bulk CSV credit import will too. 0087 replaces the `AFTER ROW` trigger with an **`AFTER STATEMENT` re-stitch** (`REFERENCING NEW TABLE`) that recomputes each touched pot from `SUM(amount_cents) OVER (PARTITION BY pot ORDER BY created_at, id)` — once per statement, correct for every insert shape, with a fast path that skips the recompute for a plain single-row append. `verify:money` now has a permanent regression check for it.
- **Agent-only pot filter (fix):** `GET /api/v1/wallet/entries` filtered a plain agent's ledger by `agency_id` **and** `agent_id`. Since D2 the pot is keyed by `agent_id` ALONE, so that filter hid the agent's rows from their other agency — AG-0022's ledger showed only the $16.00 charge and not the $250.00 top-up, while the balance tile above it showed the full $234.00. A plain agent is now filtered by `agent_id` only; heads and admins keep the agency-wide view.
- **Independent review (fresh context) — 3 MAJOR + 4 MINOR, all now closed:**
  1. **MAJOR — 0079 could leave corrupted running balances behind.** 0079 backfills with `insert … select` (a multi-row insert) and ran while 0078's broken AFTER ROW trigger was still installed. On a database where an ENABLED pool had 2+ allocations in one agency (2 rows into the same agency pot), or where ONE agent was allocated by two agencies (2 rows into the same agent pot), the rows would be double-counted. The dev database happened to have exactly one pool row per agency and both allocations on a DISABLED pool, so nothing was corrupted there — luck, not design. **Fixed by migration 0088**, which re-stitches every pot from the authoritative window sum (the same definition 0078 used, so the repair can never disagree with it) and is idempotent. **The mechanism was then MEASURED on the live database** (inside rolled-back transactions, and again during the fresh-pool replay): the pot order is `(created_at, id)` and `created_at` is the transaction timestamp, so one statement's rows share a timestamp and the tie-break is the row id. The `BEFORE INSERT` trigger is a VOLATILE trigger function, so its SELECT takes a fresh snapshot that INCLUDES the rows inserted earlier by the same statement — it stitches the batch on its own, but it picks the previously-inserted sibling with the **greatest key smaller than its own**, which with random `gen_random_uuid()` ids is not necessarily the logically-previous row. The `AFTER ROW` trigger then fires once per row at the end of the statement and adds each row's amount AGAIN to **every row with a greater key**. Net effect: every row that is not last in key order is counted twice — and how many rows are wrong depends on the random ids (one probe produced 1 wrong row, another 2). With the key order pinned to ascending ids the damage is deterministic: amounts 3000/1000/2000 give running balances **3000 / 7000 / 10000** instead of 3000 / 4000 / 6000. **That key-order dependence is why a single test run proves nothing here — the corruption can miss entirely — and it is exactly why the verification suites now fix the key order.**
  2. **MAJOR — 0079 was not safe against concurrent pool writes.** It archived, re-read the live tables, and dropped them with no lock; under READ COMMITTED each statement sees its own snapshot, so a top-up could make the archive and the ledger diverge, or be lost with the table. **The 0079 file now locks both source tables and derives the backfill from the ARCHIVE** (the frozen snapshot) instead of re-reading the live tables — so every database that has not applied it yet is safe. The development database applied the earlier revision; migration 0088 re-proves conservation per agency for it.
  3. **MAJOR — agency balance read-then-write paths did not hold the agency pot lock.** `wallet-transfers` read the agency balance before its writes, `finalizeCall` checked the balance before its charge, and the admin credit/debit route took NO lock at all — so a concurrent admin debit could pass a balance check and leave the agency pot overdrawn. **Fixed**: the transfer path, the finalize path and the admin route now all take `agency-funds:<agency>` AND the agency pot lock before their balance read, and the pot lock is the one every writer of that pot shares (the ledger triggers take it too).
  4. **MINOR — multi-pot inserts had no global lock order.** The per-row BEFORE trigger locks pots in statement row order, so two multi-row statements touching the same pots in reverse order could deadlock. **Re-checked after the agency-pot-lock fix turned this from theoretical into LIVE**: taking the agency pot lock inside `finalizeCall` made that path take **agent pot → agency pot**, while `wallet-transfers` takes **agency pot → agent pot** — a real deadlock cycle (a transfer and a call finalization for the same agency + agent could each hold one lock and wait for the other). **Fixed by establishing one global order that every money path follows: `agency-funds:<agency>` → AGENCY pot → AGENT pot.** `finalizeCall` now takes the agency pot lock at the top of its transaction, before the agent charge; the disposition-confirm path (the only other multi-pot writer — it credits the call's agency and the parent agency's commission) now pre-acquires both agency pot locks in sorted order. **For D3's bulk CSV import**: pre-acquire every affected pot lock in sorted key order before the batch insert, and follow the same order.
  5. **MINOR — the append-only guard allowed arbitrary `running_balance` updates.** **Fixed by 0088**: the guard now rejects any change to `running_balance` that is not made by the re-stitch (which announces itself with a transaction-local flag), and `id` joined the immutable field list.
  6. **MINOR — equal-timestamp rows could display in the wrong order.** The running balance is defined over `(created_at, id)` but the list used `created_at DESC` alone, so rows written in one transaction could appear in a different order than the balance they carry. **Fixed**: the wallet ledger now orders by `created_at DESC, id DESC`.
  7. **MINOR — verification did not cover the claimed guarantees.** `verify:money` now also proves that a second connection is BLOCKED while another holds the pot lock (and gets in once it is released), that a direct `running_balance` edit is rejected, that conservation holds per agency and in total, and that a multi-row insert still produces a correct running balance on every row.
- **The shipped 0079 has never run as written on any database.** The development database applied its EARLIER (pre-hardening) revision, and a fresh/staging database would run the shipped file against pool shapes that have never existed in production (two allocations in one enabled pool, one agent funded by two agencies, an over-allocated pool, a disabled pool). **`npm run verify:money:replay` now proves it** — a permanent suite that rebuilds the retired pool tables, seeds seven agencies covering every one of those shapes, and then runs **the shipped migration files VERBATIM** (same statement splitter the migration runner uses) through the whole chain: the 0078-era trigger set → 0079 → 0087's re-stitch → 0088's guard + repair. It checks the money at every step (conservation per agency and in total, every agent credit paid for by an agency debit, the disabled pool's money still with the agency, over-allocations capped at the pool balance), proves the 0078-era corruption really happens, proves 0087 alone does **not** repair the rows 0079 already wrote, proves 0088's repair runs **under the tightened guard** and fixes every row, and proves a further multi-row batch is still correct afterwards. Everything runs inside one transaction that is rolled back — the live database is not touched.
- **Proving the repair exposed a second-order bug, now fixed.** 0088's repair block had to move `running_balance` — and 0088 is also the migration that TIGHTENS the append-only guard so that only the re-stitch may move that column. The repair did not announce itself, so **0088's own guard rejected 0088's own repair**: on a database with a genuinely corrupted pot the migration would have failed and rolled back. It had passed on the development database only because that ledger was already correct, which made the repair a no-op (`is distinct from` matched nothing). The repair now sets the same transaction-local flag (`app.wallet_re_stitch`) the re-stitch uses, so it works under either guard. `verify:money` now proves this end to end: it puts the 0078-era trigger set back, reproduces **both** historical shapes (two allocations in one agency, one agent funded by two agencies), shows the corruption is real, restores the shipped trigger set, runs 0088's repair block **extracted verbatim from the migration file**, and shows every row is correct again.

### D2 — single-pot wallet (migration 0079, applied 2026-12-12)

- Pool rows archived to `app.agency_wallets_archive` / `app.agency_wallet_allocations_archive` (read-only tombstones), then `app.agency_wallets` + `app.agency_wallet_allocations` **dropped**.
- **Pool balance → the agency pot** (`manual_adjustment`, `idempotency_key = pool_backfill_agency_<agency_id>`). The pool left no ledger trail, so this money was invisible before; it is now visible and owned by the agency.
- **Enabled-pool allocations → the agent's pot**, paid for by an agency debit (`pool_backfill_agent_<id>` / `pool_backfill_transfer_<id>`). Capped at the pool balance, oldest allocation first; a `DO` block raises and rolls the migration back if the credits would ever exceed the pool.
- **Disabled-pool allocations stay with the agency.** The old spendable balance was `personal + allocation (only while the pool was enabled)` — crediting a disabled pool's allocation would hand an agent money they could never spend before, which is exactly what the backfill is meant to prevent (master spec §Money: *"This keeps every agent's spendable balance identical on cutover day"*). To flip the rule, delete the `where enabled = true` predicate in the two `pools` CTEs.
- **Live-DB outcome:** agent balances **unchanged** (AG-0002 $252.00, AG-0003/0013/0025/0026/0007 $250.00, AG-0022 $234.00); agency pots +$500.00 each for `90f69fd9`, `993866cd`, `c932ce47`; ledger total 166,360 → 316,360 cents (**+150,000 = exactly the pool money**); pool tables gone; 9 pool rows + 2 allocations archived.
- Code: `walletEntries.sumEffectiveByAgent` is now a documented alias of `sumByAgent`; `effectiveBalanceSql` moved into `wallet-entries.ts` (personal rows only); the pool repo, pool API routes, pool page, pool schemas and the `spendAllocation` split were **deleted**; `agency_wallet_topup` Stripe sessions now credit the agency ledger; legacy pool top-up refunds debit the agency ledger.
- **Bug fixed by this refactor:** the old pool spend wrote BOTH an allocation decrement *and* a personal ledger charge — a double deduction of the effective balance. The single-pot charge writes exactly one row, capped at the agent's real balance (never negative).

> **C7 was unblocked** (it was waiting on D2) and is now code-complete — see the C7 section above.

### D3 — Admin › Payments › Credits (manual credit/debit + bulk CSV import)

- **What it is.** A platform-admin screen for moving money into and out of a wallet by hand: one credit or debit, or a whole CSV of them. The gate is *"every entry logged with admin IP"* — a manual movement is money with no Stripe receipt behind it, so the platform has to be able to answer later, without asking anyone: who moved it, from where, how much, to whose wallet, and why.
- **Migration 0089 (`admin_credit_audit`)** — adds `ip_address` and `user_agent` to the EXISTING `app.audit_logs` table (one audit table, one source of truth — not a second one). Both columns are nullable, because the 1,239 caller-reveal rows written before the column existed have no IP and a historic row must never be rewritten to acquire one. Two indexes back the Credits screen's listing (by action, by target).
- **The IP is recorded, and so is where it came from.** The address comes from the header the deployment's proxy contract names (`TRUSTED_PROXY_HEADER` — normally `x-forwarded-for`), resolved through the same `clientIpDetails` helper the rate limiter uses, and the trail stores `ip_source` next to it. **The header is only as trustworthy as the proxy that overwrites it**, so the helper trusts exactly ONE header — the configured one — and records `ip_trusted` alongside the address. **If `TRUSTED_PROXY_HEADER` is not set (or is set to a header the edge does not overwrite), the address is `unknown`, the rate limiter falls back to the shared `unknown` bucket, and the trail says `unknown` rather than recording a forged address.** The trail says where the address came from instead of asking an auditor to assume it. **Deployment action: set `TRUSTED_PROXY_HEADER` to the header the edge actually overwrites.**
- **The legacy ledger route was a SECOND, unaudited way to move money — it no longer is.** `POST /api/v1/wallet/entries` wrote the `wallet_entries` row on its own, with no trail and no overdraft check, which made the D3 gate untrue. It now delegates to the same service, so the money and the audit row are written in one transaction and a debit that would overdraw is refused. (No frontend code posted to it — it was an API-only path.)
- **The money path (`src/server/services/admin-credits.ts`)** — the ONLY way an admin touches a pot outside the payment flow, and it always writes BOTH halves in ONE transaction: the `wallet_entries` row (the money) and the `audit_logs` row (the trail). If the audit row cannot be written, **the money does not move** — a wallet change without a trail is worse than no wallet change at all.
- **The global lock order is honoured.** The bulk import touches many pots, so it pre-acquires **every** affected lock before it writes anything, in the one global order: `agency-funds:<agency>` → AGENCY pot → AGENT pot, sorted inside each phase. Two imports that touch the same pots therefore take them in the same order and cannot deadlock. (`buildLockPlan` is pure and unit-tested.)
- **The whole batch is ONE multi-row INSERT.** This is exactly the shape migration 0087 exists for: the BEFORE-row trigger cannot stitch a multi-row insert on its own, and the AFTER STATEMENT re-stitch recomputes each touched pot from the authoritative window sum. The app then **reads the balances back** rather than trusting `RETURNING` (which would show the BEFORE-trigger value).
- **The row ids are assigned by the app, sorted, so the file order IS the pot order.** Every row of one INSERT shares the transaction's `created_at`, so the id is the only tie-break — with random ids the rows would scramble and "balance after this line" would mean nothing. The ids are generated, sorted, then handed to the rows in file order.
- **A debit may never overdraw a pot.** The balance is read UNDER the pot lock, so the check and the write are atomic, and a refused debit writes nothing at all.
- **The bulk import is all-or-nothing.** Every line is parsed, resolved and checked BEFORE anything is written, so a typo on line 9 cannot leave lines 1-8 applied. A file with one bad line comes back with EVERY error line and nothing was applied.
- **Re-importing the same file can never double-credit.** The idempotency key is `manual_bulk_<batch id>_<row key>`, where the batch id is the hash of the file's bytes and the row key is a hash of the row's content (plus its occurrence number, so two identical rows are two movements). The same file uploaded twice is skipped line by line. A DIFFERENT file with the same rows is refused with a 409 that asks the admin to confirm — the honest answer to "have I done this already?" is always asked, never assumed.
- **The CSV format is explicit** — `kind,target,amount,direction,reason` — so the admin can read the first row and know exactly what will happen. Amounts are parsed as a DECIMAL STRING into integer cents (never through a float), the file is capped at 500 rows, and the parser accepts the header aliases a spreadsheet export would produce.
- **Target resolution refuses to guess.** An agent resolves by code / email / id, an agency by code / slug / name / id. **Names are not accepted** — two agents can share a name, and crediting the wrong wallet is not a mistake the platform can undo. An ambiguous match is an error, not a coin toss.
- **API:** `GET /api/v1/admin/credits` (the trail), `POST /api/v1/admin/credits` (one movement), `POST /api/v1/admin/credits/import` (the CSV). Platform admins only (`wallet:manage`).
- **Verification:** `npm run verify:credits` — **43 checks** that run the REAL service against the LIVE database inside one transaction that is rolled back (the live ledger is untouched: still 16 rows / 316,360 cents). It proves the import, the ledger rows, the running balance, the audit trail with the IP, the idempotency, the overdraft refusal and the all-or-nothing rule — plus the legacy route's contract, which is now audited too. Plus **104 unit/route/UI tests** (`credit-csv.test.ts` 46, `admin-credits.test.ts` 30, the two credits route suites 14, `credits-panel.test.ts` 14).
  - **A live-DB gate caught a real bug in the trail's own metadata.** The audit insert built its `jsonb` with `unnest(...)` and then read the IP-source header from the **array parameter** (`$17::text`) instead of the **unnested column** (`x.ip_source`), so every row recorded the literal array text (`{x-forwarded-for}`) instead of the header name. The unit tests passed — only the live gate could see it, because only the live gate reads the metadata back.

### D7 — Ledger reconciliation view (per call: charge → invoice → payout)

- **What it is.** One screen that answers the only question that matters about money: *"for this call, who was supposed to pay what, who actually paid it, and does the number on the wallet still add up?"* It is **not** a second ledger — it reads the append-only ledger, the invoices and the calls, and judges them against **the same rules the money code follows when it writes** (`finalizeCall` in `call-orchestrator.ts`).
- **The rules are a pure function.** `judgeCall(row)` in `src/server/services/ledger-reconciliation.ts` states every rule once and returns the verdict. It touches no database, so a rule change is a code change with a unit test — not a data migration. 51 unit tests cover it.
- **The five verdicts, and why they are not all red.** `reconciled` (everything that should have moved did), `not_charged` (nothing moved, and the row says **why** — below the minimum connected time, an unfunded account, an unfunded agent), `short` (the agent's wallet held less than the call was worth, so the wallet was charged what it had), `unknown` (the balance at the finalize transaction cannot be reconstructed from an append-only ledger — reported, never judged), and `mismatch` (the numbers disagree with the rules — the row an admin must see first). A call with no movement is NOT a discrepancy when there is a reason for it; that distinction is the difference between a useful screen and a wall of red.
- **The history spans THREE money-rule eras, and the judge knows which one settled each call.** The discriminator is the finalize instant (`invoice.created_at`, falling back to `ended_at`) against the boundary `2026-10-15T16:39:49Z` (commit `bf3aa5b`):
  1. **`subscription_era`** (before the boundary) — a SUBSCRIPTION COVERED THE CALL: the allowance was counted and the wallet was **not** charged, qualified or not. Without a subscription the call cost the flat $1, capped by the wallet.
  2. **`qualified_era`** (the boundary → C7) — a QUALIFIED call was charged the bid **even with a subscription**; an unqualified call kept the old rule (the subscription covers it, otherwise $1). The agent charge ran BEFORE the agency's balance gate, so a **failed invoice does not excuse a missing agent charge** — the agent did the work.
  3. **`c7`** — full price or nothing; the subscription covers the call again (plan D6).
  The boundary was proven from the code history (commit `bf3aa5b`, 2026-10-15T22:09:49+05:30), not guessed. `QUALIFIED_CHARGE_ERA_START` is exported so the gate and the service cannot disagree about it. The live gate caught what a wrong era does: the first two-regime version reported **15 false mismatches** for calls from Oct 4–13 (all qualified + subscription + no charge row — correct under the rule that was live then).
- **The agent's balance at the moment of the charge is reconstructed from the ledger, not guessed.** `running_balance` is the balance AFTER a row, so the balance BEFORE the agent's charge row is `running_balance - amount_cents`. That is what proves an agent with an empty wallet was not charged — and it is why the rule `charged = balanceBefore > 0 ? min(balanceBefore, bid) : 0` can be checked exactly rather than approximately.
- **When the balance cannot be reconstructed, the view says so instead of guessing.** If the agent's pot moved after the call ended, the state at finalize is unknowable from an append-only ledger. That case is reported (`agent_balance_ambiguous`) and counted as `unknown` — **never** as reconciled and **never** as a mismatch. A false mismatch would block a release for nothing.
- **The pot check uses the AUTHORITATIVE pot key.** One pot per AGENT (`agent_id` when present), one per AGENCY (`agent_id IS NULL`) — the `agency_id` on an agent row is bookkeeping, not balance identity. The gate caught exactly this: an early version of the pot query grouped by `(agency_id, agent_id)` and split AG-0022's pot (whose rows genuinely span two agencies) into two "broken" halves. It was wrong, the gate failed, and it was fixed.
- **API:** `GET /api/v1/admin/reconciliation` — the calls, the pots and the summary. Platform admins only (`wallet:manage`).
- **Verification:** `npm run verify:reconciliation` — **29 checks** that run the REAL service against the LIVE database inside one transaction that is rolled back. It covers the spec's gate literally — *"for 20 historical calls, SUM(wallet_entries) == displayed balance and charge == campaign bid; any mismatch blocks release"* — and adds three things the spec does not ask for but that make the gate worth running: the charge numbers are recomputed with an **independent query and an independently written contract** (`independentChargeContractIssue` / `independentSubscriptionEraContractIssue` / `independentC7ChargeContractIssue` — written from the money code's rules, NOT by calling `judgeCall`, so a bug in the view cannot hide a bug in the data), the pot numbers are checked against an independent recomputation too, and **every call in the whole database that ever moved money** is reconciled, not just the last 20.
  - **Three live bugs the gate caught (all fixed):** (1) the reconciliation SQL had a `JOIN app.agent_subscriptions s` with **no ON clause** — a Postgres syntax error, so the D7 query had **never actually run** against a database; (2) the gate's own fixture seeding used a **duplicate `idempotency_key`** on two rows and could not insert; (3) the judge's first two-regime version did not know the `subscription_era` and reported 15 false mismatches. A gate that has never run against a database is not a gate.
  - **The gate seeds deterministic adversarial fixtures** (fixed UUIDs) inside the rolled-back transaction, including one `subscription_era` call whose plan covered it (no charge row → reconciled) and one that was wrongly charged (→ mismatch), and one `qualified_era` call with a subscription that WAS charged the bid (→ reconciled, not a mismatch). The era fixtures use their own agent so their pot never disturbs the balances the other fixtures assert.

---

## Phase E — Logs & Agent 360 🟡 E1 + E2 DONE (both review-fix rounds closed; the build plan is written)
**Depends on:** Migration 0081–0085, proxy (A1).
**The full plan:** `docs/plans/PLAN_PHASE_E_LOGS_AND_AGENT_360_2026-12-16.md`.

| ID | Task | Depends | Test Gate |
|---|---|---|---|
| E1 | Access logs + table + fraud-prevention fields | 0081 | ✅ **SHIPPED 2026-12-17** — migration 0081 applied to the live DB; a login from a new IP appears in Access within 5s (the read tab lands in E3). **The independent review came back FAIL (2 MAJOR + 3 MINOR + 1 NIT) and the fix round is closed** — a dedicated evidence pool, a real device fingerprint, the lifecycle hooks, the partition-level TRUNCATE guard, and a new **33-check live gate** (`verify:access-log`) |
| E2 | Webhook events table + writers (Stripe + Retreaver) | 0082 | ✅ **SHIPPED 2026-12-17** — migration 0082 applied to the live DB; a bad Stripe signature leaves a row with `status='error'` BEFORE the 401 goes back to Stripe, and the route still returns 401. A repeated provider event id gets its OWN row marked `duplicate` (the uniqueness lives in the key table, so a repeat is never dropped). **The independent review came back FAIL (4 MAJOR + 4 MINOR + 1 NIT) and the fix round is closed** — a **two-dimensional redaction** (a key AND a value shape, so an email can no longer hide under `metadata.id`), the original Stripe body-read 401 restored, **every failed delivery now leaves a row**, the **REAL writer** exercised against the real database, a **hard** 8,000-character cap, and a repeatable **64-check live gate** (`verify:webhook-log`). **The SECOND review came back FAIL (2 MAJOR + 7 MINOR + 2 NIT) and that round is closed too** — a **primitive array element can no longer smuggle a value in**, a **provider id carries the personal-data screen**, the **`provider_event_id` has its own source-specific validator** (so an email can never reach the repeat counter), **a 404 is an ERROR delivery** (the status now follows the response code), the live gate is **flaky-proof and race-proof**, the **poisoned-client cleanup** is fixed, the Retreaver rows carry their **full tenant identity**, the **Stripe prefix list is complete**, and the **agent/agency lookup indexes** exist |
| E3 | Admin › Logs: 4 tabs (Access, Webhooks, Payments, Calls), filter bar, export | E1, E2 | Every tab exports; filters work |
| E4 | Agent 360: `/dashboard/agents/[id]` with 6 tabs + fraud dashboard | E3 | Single screen, no navigation needed; shows login history, calls taken, session timeline, risk flags |
| E5 | 180-day purge worker + storage guard (monthly partitions, `pg_total_relation_size` monitor, 70% alert) | E1, E2 | Purge runs; storage panel shows table sizes |

**Gate:** inject bad Stripe signature → row appears with `status='error'`; export contains IP.  
**Tests:** `access-log.test.ts` (the writer never blocks) + the webhook-log, admin-logs, agent-360, log-maintenance and access-risk suites.

### E1 — what shipped (2026-12-17)

- **Migration `0081_access_logs.sql` is applied to the live database** (`check:migrations`: 91 files, all recorded). `app.access_logs` is **monthly-partitioned by `created_at`** (the current month + the next three are created), with the current month + 3 ahead so the E5 purge can drop whole partitions instead of deleting rows one by one.
- **The IP is never caller-controlled.** The one resolver is `clientIpDetails(request)` in `src/server/rate-limit.ts`, which trusts **exactly one** configured header and validates the value with `node:net`'s `isIP`. An unresolvable address is stored as **NULL** with `ip_trusted = false` (PostgreSQL's `inet` cannot hold the literal "unknown"); `ip_source` still records which header was attempted. **A forged address is worse than an honestly missing one.**
- **The unauthenticated public ingestion route is DELETED.** `src/app/api/v1/access-log/route.ts` accepted a client-supplied IP and user agent and only wrote to the console — anyone could POST a forged address. The proxy now calls the internal service directly, and the route no longer exists in the build.
- **The writer never blocks the request.** `logAccessInBackground()` is fire-and-forget — a log write that hangs forever or fails outright cannot delay or break the request it describes (both cases are proven by tests). **But the failure is no longer silent:** it warns, so a broken log pipeline (a missing monthly partition, a database outage, schema skew) is visible instead of quietly producing an empty log centre.
- **A closed event vocabulary** — exactly `request`, `login_success`, `login_failure`, `logout`, `session_revoked`, `password_reset` — enforced in **both** TypeScript and the database (a CHECK constraint rejects anything else).
- **Append-only, by the database.** UPDATE, DELETE **and** TRUNCATE are rejected by triggers (PostgreSQL does not fire row triggers for TRUNCATE, so both a row trigger and a statement trigger are needed). The RLS policy is `agency_isolation` — the money/PII house pattern, **not** `allow_all` — and INSERT is revoked from `PUBLIC`/`anon`/`authenticated`. The identity columns carry **no foreign keys**, so the evidence outlives the rows it points at.
- **Proven live** (in rolled-back transactions): a row writes and the `inet` IP round-trips; an arbitrary event value and an out-of-range status are rejected by the database; UPDATE / DELETE (single and all rows) / TRUNCATE / TRUNCATE CASCADE are all rejected; the row is unchanged after every attempt; and nothing persisted.
- **The API records what only it can know.** The proxy records the page decision (it cannot see the downstream route's final status); `apiHandler` records the **final status and duration**; the auth route records `login_success` / `login_failure` — including the rate-limit rejection — **without consuming the response body** and **without guessing the actor** from a submitted email.

> **Three things the plan settled that the spec left open.**
> 1. **Didit is NOT in Phase E.** The spec's E2 row names it, but Phase G owns it (the client's own instruction). Phase E builds the generic `webhook_events` table; G1 plugs Didit into it.
> 2. **The spec's `UNIQUE (source, provider_event_id)` contradicts "one row per delivery, including duplicates".** A duplicate delivery would be silently dropped — losing the exact fraud signal the client wants. The plan splits it: a small `app.webhook_event_keys` table carries the uniqueness, and every delivery keeps its own row.
> 3. **There is an existing unauthenticated `POST /api/v1/access-log` that accepts a caller-supplied IP** — **Phase E deleted it** and replaced it with one internal writer that resolves the IP itself through `clientIpDetails()`.
>
> Also settled: the customer IP for a payment is captured at **checkout** (the webhook delivery IP is the provider's server, not the customer), and the log centre is **platform-admin only** — agency heads get no access to IP addresses, device fingerprints and login history.
>
> **Known operational risk (deferred to E5):** only the current month + 3 partitions exist, so on day one of an uncovered month the insert fails and **only the log write** fails — the request still succeeds, and the failure now warns. E5's partition worker is what closes this permanently.

### E1 — the independent review, and the fix round that closed it (2026-12-17)

A fresh-context reviewer re-read the whole E1 path and came back **FAIL — 2 MAJOR + 3 MINOR + 1 NIT**. The resolver, the deleted route, the closed vocabulary and the schema were all confirmed sound; the findings were about the write path's blast radius and the fingerprint.

| # | Severity | What was wrong | What changed |
|---|---|---|---|
| 1 | **MAJOR** | **The "fire-and-forget" write was not isolated from product traffic.** The writer started the insert without awaiting it, but it ran on the **shared** application pool (`src/server/db.ts`, `max: 20`). A hung insert holds a connection until the server's `statement_timeout` (2 minutes) fires, so **twenty concurrent hung audit writes would hold every product connection for two minutes** and unrelated API queries would queue behind them. The test mocked the repository, so it proved only that the handler did not await the promise. | **A dedicated, small, time-bounded pool** (`src/server/access-log-db.ts`): `max: 3`, `connectionTimeoutMillis: 5000`, `statement_timeout: 3000`, `query_timeout: 4000`. The failure mode is now **the evidence is lost, the product is not** — a dropped access row is a far smaller harm than a dead API. Proven live: with **all three** evidence connections held by hung writes, a **product query still completes** (321ms against a 1604ms baseline), and the hung write is killed by the pool's **own** timeout, not the server's 2 minutes. |
| 2 | **MAJOR** | **The derived fingerprint could not support E4's shared-device signal.** It hashed `user-agent` + `accept-language` + `sec-ch-ua-platform` — a **cohort** identifier, not a device identifier. Every Chrome-on-Windows English browser produces the same value, so "the same fingerprint across several agents" would have flagged ordinary unrelated users as sharing a device. It was also **unsalted**, so the small input space was enumerable by dictionary attack. | **An HMAC-SHA256 of a first-party device id** — 128 bits of *our* randomness, kept by the browser in an HttpOnly cookie (`cc_device_id`), keyed with a server secret (`DEVICE_FINGERPRINT_SECRET`). The header-derived value is **no longer stored at all**; the raw user agent still has its own column. **If the secret is not configured, NO fingerprint is stored** — fail-closed, because a wrong fingerprint is worse than none. The spoofability is real and is stated in the plan: a shared-device match is a **signal to review, never a verdict**, and E4 must say so on the screen. |
| 3 | **MINOR** | **The background work was not lifecycle-bound.** A detached promise is not guaranteed to finish when the response completes on a serverless runtime. | The Proxy hands the write to **`event.waitUntil()`** and the Route Handlers to **`after()`** — the two hooks Next.js 16 documents for exactly this. `after()` throws outside a request scope, so the service falls back to a detached promise rather than turning logging into a crash — and the failure stays visible. |
| 4 | **MINOR** | **Several claimed behaviours were not actually proven by the tests.** The suite never read the login response **body**, never submitted an **email** in the failed-login test, never covered the rate-limit **429**, never asserted an `AppError`'s `errors` array, and the forged-field test injected an out-of-contract property. | All five are now real tests. The forged-field test is **renamed to say what it proves**: the forged value is **not reachable through the public contract** — the route deletion plus the resolver's validation are the anti-forgery proof. |
| 5 | **MINOR** | **The canonical IP resolver could discard a valid configured address.** `clientIpDetails` chose the first non-empty candidate *before* comparing it with `TRUSTED_PROXY_HEADER`, so with `x-real-ip` configured and an `x-forwarded-for` also present the result was `unknown` even though the configured header held a valid address. | The candidate whose source **is** the configured header wins. This loses evidence, never accepts a forged one — and an address from an unconfigured header is still refused. |
| 6 | **MINOR** | **The TRUNCATE guard covered the parent, not the partitions.** PostgreSQL clones **row** triggers to a partition but **not statement** triggers, so `TRUNCATE app.access_logs_2027_03` by the owner bypassed the guard while every check against the parent still looked healthy. | Migration 0081 now installs the guard on **every partition** as well (read from the catalog, so it covers the partitions E5 creates later — E5 must apply the same guard when it creates a partition), and the file was **re-applied to the live database**. Proven live: TRUNCATE on the parent **and** on a partition are both rejected. |
| 7 | **NIT** | The repository typed `event` as `string`, so an invalid value could compile at the lower boundary. | The shared `AccessEvent` type now closes that boundary. |
| 8 | **NIT** | The plan said migration 0081 would be applied after the review. | It was applied before; the status line is corrected. |

**The new live gate — `npm run verify:access-log` (33 checks):** the catalog (partitioning, the partition-key primary key, UTC bounds, RLS `agency_isolation`, the revoked INSERT grants), the **partition-level** append-only guards, the write and the closed vocabulary, and the **pool isolation**.

**Two gate flakes found and fixed while running the round** — both were TIMING facts, not product defects, and both are worth naming because a gate that fails randomly cannot be trusted:
1. `verify:money:replay`'s lock-order check gave connection B a **3-second** `lock_timeout`; on a loaded machine the observation loop plus the release exceeded it and PostgreSQL cancelled the wait — a flake that failed the gate with no money defect. The timeouts are now **30s / 60s** (the check is about the lock ORDER; the wait is still bounded).
2. The new evidence pool's `connectionTimeoutMillis` was **2000**, too tight to ESTABLISH a fresh connection to a remote PostgreSQL; the live gate failed on a slow handshake rather than on a real defect. It is now **5000** (still seconds, not the live database's 2-minute `statement_timeout`) and the gate retries the handshake, bounded.

---

## Phase F — Reports + Polish ⏸️ NOT STARTED (the build plan is written)

**The full plan:** `docs/plans/PLAN_PHASE_F_REPORTS_AND_POLISH_2026-12-17.md`.

| ID | Task | Test Gate |
|---|---|---|
| F1 | Reports tabs: Overview / Calls / Revenue / Agents / Publishers + per-tab export | 5 tabs, exports work, filters persist |
| F2 | Training video on Command + completion tracking | Video plays; completion marks step 4 done |
| F3 | Empty-state + copy pass across all new pages | No bare "No data"; icon + copy + CTA |
| F4 | Mobile pass (375px) on Command, Calls, Wallet | No horizontal scroll; FilterBar collapses to sheet |
| F5 | Final `lint:ui` sweep — drive inline styles to zero on every touched page | `lint:ui` = 0 violations on touched files; no hex < 13px; no nested cards |
| F6 | Closed Sale congrats toast + in-app notification + Main Admin Closed Sale entry | Toast fires on disposition = Closed; admin can record Closed Sale — ✅ **client answered 2026-12-10: BOTH a new admin entry AND a status change on an existing lead, plus agent-recorded sales, a platform-wide notification feed ("Congratulations to <agent>…") visible to every agent on next login, relative timestamps randomised within 2 min – 7 h (stable per sale), plus a leaderboard. Leaderboard yes/no still open (D-41)** |

**Gate:** Lighthouse a11y ≥ 95 on Command, Calls, Wallet · Client QA passes.  
**Tests:** none new beyond phase-specific additions.

> **Four things the plan settled that the spec left open.**
> 1. **The Admin Reports export is broken today and the plan fixes it first.** `src/app/api/v1/reports/export/calls/route.ts` filters `WHERE c.agency_id = $1` with an admin's `agencyId = null` — and `c.agency_id = NULL` matches no row, so **a platform admin downloads an empty file**. It also **hard-codes 30 days** (ignoring the range the user picked) and **sums every invoice status** while the screen counts only *paid* ones — so **the download can disagree with the screen**. The plan routes every tab's export through the **same service call the table uses**, so the two cannot diverge, and reuses D5's 5,000-row cap + `X-Export-Truncated`.
> 2. **An agent could read agency-wide money.** The `agent` role holds `reports:view` and the route filters by `agency_id`, so an agent could read their **whole agency's** call counts and revenue. F1 scopes the agent to **their own calls** and adds the missing **Reports nav item** for that role (the surface is currently undiscoverable).
> 3. **A training gate that could pass itself.** `setup-status.ts` computes `trainingDone = tutorialCount === 0 || completed >= total`, so an agency with **no published tutorials** reports training as **complete**. F2 makes zero tutorials **"not started"**, not "done".
> 4. **The `lint:ui` gate cannot see a per-file regression.** It enforces an **aggregate repository baseline** (266), so one file can gain ten inline styles while another loses ten and the gate still passes. F5 teaches the gate to fail **per file**, which is the only way a per-file zero is enforceable. (`src/app/dashboard/reports/page.tsx:145` still carries one today.)
>
> Also settled: **one money definition for the whole phase** (the canonical D5 finance service and the D7 judge own the numbers; a report never recomputes a charge and never contradicts the reconciliation verdict); **the leaderboard stays unshipped while D-41 is open** (the feed and the toast ship, the ranking does not); and **the two dead admin nav links stay dead** — `/dashboard/admin/logs` is Phase E's slot and `/dashboard/admin/compliance` is Phase G1's, so F fills neither.

---

## Phase G — Deferred Integrations ⏸️ DEFERRED TO THE VERY END (runs last, after F)

**The client's instruction (2026-12-07):** *"keep didit, esign, metapixel, ghl and publisher new changes at end bcz we will do first what was agreed in plan first."* Phase G is therefore the **last** phase, and it is worked **only after Phase F is closed and verified**.

**The detailed plan:** `docs/plans/PLAN_PHASE_G_DEFERRED_INTEGRATIONS_2026-12-16.md`.

### The four rules that govern every G item

1. **Each item is behind its own flag.** A G item is switched on one at a time, on its own schedule. **Nothing in Phase G can block or roll back Phases 0–F** — the platform must be shippable with every G flag off.
2. **Nothing in Phase G moves money.** The wallet, the ledger, the fee auto-charge and the reconciliation view are Phase D's, and they stay exactly as they are. A G item may *read* a balance (G2 links a signature to a funding record); it may never write one.
3. **The platform owns every decision; a provider never does.** GHL may drive a notification; it must never be the lock authority, and a provider outage must never fail open. This is the rule that survives every provider change.
4. **Verdicts, not artifacts.** Where a provider holds documents (Didit), we store the **redacted verdict only** — never the document, never raw PII, never a face image.

### The six tasks

| ID | Task | Depends on | What the client must supply | Flag | Effort | Status |
|---|---|---|---|---|---|---|
| **G1** | **Didit identity verification** + the Compliance queue + the Settings toggle | **E2** (the `webhook_events` table — a Didit delivery is a webhook event, including a declined one) | Nothing external — but a Didit account + workflow ID must be created before it can be tested live | `identity_verification_enabled` | ~3 dev-days | ⏸️ Deferred |
| **G2** | **PandaDoc e-sign gate before card entry** + the signature record | The Stripe card-entry point (Phase B funding flow) | 🔴 **PandaDoc API key, template ID, the agreement document, and a decision on whether agency admins also sign** (ask **D2**) | `esign_required_for_card` | ~3 dev-days | ⏸️ Deferred — ⚠️ **elevated 2026-12-10: the client confirmed this is a HARD gate, not a nice-to-have** — a first-time signer must sign before adding a card, and the signature evidence (agreement version, signer, timestamp, IP/device, document ref) links to the funding record for chargeback defence (D-43) |
| **G3** | **Meta Pixel / Conversion API** (`Lead`, `CompleteRegistration`, `Purchase`) | Nothing | 🔴 Pixel ID, CAPI token, test event code (ask **D3**) | `meta_pixel_enabled` | ~1.5 dev-days | ⏸️ Deferred — client parked it |
| **G4** | **GoHighLevel sign-up workflow** (`agent.created` + licensed states) | The Phase B sign-up event | 🔴 GHL API key + location ID (ask **D4**) | `ghl_sync_enabled` | ~2 dev-days | ⏸️ Deferred — client parked it |
| **G5** | **Publisher provisioning** — Retreaver campaign + Telnyx DID + tracking link, on **one** admin screen | The Retreaver + Telnyx adapters | 🔴 The DID budget model — buy per publisher on demand (~$1.10/number/month) or hold a pre-bought pool (ask **D1**) | `publisher_provisioning_enabled` | ~4 dev-days | ⏸️ Deferred — core plan first |
| **G6** | **The agreement evidence trail** — signature + access logs + call tracking, in one place | **G2** + **E1** (access logs) + **E4** (Agent 360) | Nothing | rides on G2's flag | ~1.5 dev-days | ⏸️ Deferred |

### The order we would build it in

```
   Phase F closes
        │
        ▼
   ┌─────────────┐        ┌─────────────┐        ┌─────────────┐
   │ G3  Meta    │        │ G4  GHL     │        │ G5  Publisher│
   │ Pixel/CAPI  │        │ signup      │        │ provisioning │
   │ (independent│        │ (independent│        │ (independent │
   │  — no deps) │        │  — no deps) │        │  — no deps)  │
   └──────┬──────┘        └──────┬──────┘        └──────┬──────┘
          │                     │                      │
          └─────────────────────┼──────────────────────┘
                                ▼
                     ┌─────────────────────┐
                     │ G1  Didit identity  │  ← needs E2's webhook_events
                     │ + Compliance queue  │
                     └──────────┬──────────┘
                                ▼
                     ┌─────────────────────┐
                     │ G2  PandaDoc e-sign │  ← the hard gate before card entry
                     │ + signature record  │
                     └──────────┬──────────┘
                                ▼
                     ┌─────────────────────┐
                     │ G6  Evidence trail  │  ← needs G2 + E1 + E4
                     └─────────────────────┘
```

**Why this order:** G3, G4 and G5 depend on nothing inside Phase G, so they can be built **in parallel** with each other and can even be started while Phase F is still being polished. G1 needs E2 (the webhook-events table that records every provider delivery). G2 is the client's hard gate, so it gets its own full review round. G6 is last because it is the evidence view that reads what G2, E1 and E4 wrote — there is nothing for it to show until they exist.

### Cross-phase dependencies to honour

- **E4's "Compliance" tab** is specified in the master spec as one of Agent 360's six tabs. It ships in Phase E **as an empty state** and is populated by **G1** — so E4 must not be blocked waiting for G1, and G1 must not have to rewrite E4.
- **G2's signature record** and **D3's consent record** are two different append-only evidence tables for two different things (agreement evidence vs automatic-charge consent). They are **not** merged, and neither is a second copy of the other.
- **G4 must not become the lock authority.** An earlier note in `docs/client/CLIENT_REPLIES_REPORT_2026-12-07.md` §3 proposed `agents.funding_locked_at` as the platform's lock. **D8 superseded that** — the lock is now *computed from the ledger* and has no stored column at all. GHL may send the day-10 warning; it may never decide who is locked.

### Phase G gate

1. `npx tsc --noEmit` → 0 errors
2. `npx vitest run` → green (baseline **1636 passed / 5 skipped / 180 files**; never below it)
3. `npm run build` → clean
4. `npm run lint:ui` → not worse than baseline
5. `npm run audit:docs` → 0 broken references
6. `npm run check:migrations` → PASS · `npm run migrate:dry-run` → PASS
7. **The four live money gates re-run green** (`verify:money`, `verify:money:replay`, `verify:credits`, `verify:reconciliation`) — **Phase G must not move a cent.**
8. **Every G flag OFF → the app behaves exactly as it does today** (the "all flags off" test is a real gate, not a formality).
9. Visual check at 375 / 768 / 1280 · `graphify update .`

**Effort:** ~15 dev-days in total, **~2–2.5 weeks** on the parallel-worker setup, **gated on 4 external credentials (D1–D4)** and on Phase F closing first.

---

## Client-side asks — what we need from the client, and what each item blocks

**Everything we can build without the client, we build.** The list below is the complete set of things only the client can supply. Two of them block live work; the rest block one task each. The client-facing version of this list is `docs/client/CLIENT_PHASE_REPORT_2026-12-15.md` §13.

### 🔴 BLOCKING — nothing else can start until this lands

| # | What we need | Why | Blocks | Owner |
|---|---|---|---|---|
| **A1** | **10DLC business registration data**:<br>1. EIN (Employer Identification Number)<br>2. the **exact legal business name**, exactly as registered<br>3. the **registered business address**<br>4. **three sample SMS messages** you would send to a customer (the carriers use these to verify the texts are genuine) | Telnyx (the SMS carrier) cannot register a messaging brand without the registered business identity. The carriers reject a brand whose sample messages are not representative of real customer traffic. | **B0** — the whole SMS verification feature. The code is complete and tested (`phone-otp.test.ts` 10, `telnyx-messaging.test.ts` 10); only the **live carrier approval** is missing, so the SMS code cannot actually send. | Client |
| **A2** | **Access to the Telnyx account** to register the brand, register the `2FA` messaging campaign and assign the local number | We cannot register on the client's behalf without account access. | **B0** | Client |

> **A1 + A2 are the only hard blocker in the entire plan.** Everything else in Phases 0→F is buildable, and is being built, in parallel.

### 🟡 ONE-LINE CONFIRMATIONS — each blocks exactly one task

| # | Question | Our recommended answer (already implemented or ready) | Blocks | Waiting since |
|---|---|---|---|---|
| **B1** | **Privacy policy revision** — will you write it, or shall we draft it for your review? | **We draft it for your review** — faster, and the revised version is needed to make the fee auto-charge consent defensible. The client only has to read and approve it. | **D6 slice 2** — the consent machinery is built and **fails closed** until the published policy is active and version-matched, so no fee can be auto-charged until this lands | 2026-12-10 |
| **B2** | **Closed Sale leaderboard** — yes or no? | **Yes.** It is a ranked list of agents by closed sales and total annual premium, visible to everyone. | **F6** | 2026-12-10 |
| **B3** | **Closed Sale timestamps** — confirm the randomised timestamps, with the disclosure line? | **Confirmed, with the disclosure**: *"activity timestamps on the leaderboard are approximate."* One line in the privacy policy/terms. | **F6** | 2026-12-10 |
| **B4** | **Caller-ID charge price** — confirm one wallet charge per call at the campaign's per-call price, at the buffer crossing | **Confirm as built.** Your own examples priced it at the campaign price ("buying calls at $35/60 seconds"). One sentence of confirmation. | **C7** — already built and reviewed; the confirmation closes the contract | 2026-12-10 |
| **B5** | **The two disabled-pool allocations** — leave the money with the agency, or credit it straight to those two agents? | **Leave it with the agency** (current behaviour). The rule we are applying is *"nobody's spendable balance changes on the day we switch."* Crediting it instead is a **one-line change** if you prefer. | Nothing — but it changes two agents' balances | 2026-12-12 |
| **B6** | **The fee auto-charge debits WHOSE balance?** | **The agent's own wallet.** Found while building D6 (2026-12-15): today's Fees "Charge" button moves **no money at all** — it flips the fee status and marks the invoice paid, while the weekly invoice is an **agency** invoice. So "auto-charge their card automatically" has to become "auto-debit the agent's wallet balance". The agent's wallet is the only balance that can be charged automatically today (there is no saved-card or off-session recurring charge in the app). If you would rather keep the agency-pays model, say so — then the auto-charge becomes an agency-pot debit plus an agency consent, which is a different build. | **D6 slice 2** — the fee debit + the auto-charge sweep (the consent machinery and the per-agency default are already shipped) | 2026-12-15 |

### 🟢 DEPLOYMENT / OPS — a setting, not a decision

| # | What we need | Why | Blocks |
|---|---|---|---|
| **C1** | **Set `TRUSTED_PROXY_HEADER`** to the header your edge actually overwrites (normally `x-forwarded-for`) | The admin-credit trail records the admin's IP address. A proxy-set header is only as trustworthy as the proxy that sets it, so the app trusts **exactly one** configured header and records **which** one it used. If it is unset (or set to a header the edge does not overwrite), the address is `unknown`, the rate limiter falls back to the shared `unknown` bucket, and the trail says `unknown` rather than recording a forged address. | The **accuracy** of the D3 audit trail's IP field and IP-keyed rate limiting. **Does not block any build.** |
| **C2** | **Set `DEVICE_FINGERPRINT_SECRET`** to a long random server secret (32+ characters; generate one, do not reuse a password) | Phase E1 records a **device fingerprint** so E4's "several agents on one device" risk signal can exist. The stored value is an **HMAC** of a first-party device id, keyed with this secret — without it the app stores **no fingerprint at all** (fail-closed, and it warns once). A missing secret means the shared-device signal stays **off**; a reused or public secret means the value could be recomputed by someone holding a copy of the evidence table. | The **shared-device signal** in E4. **Does not block any build** — E1 and E3 work without it. |

### ⏳ LATER — Phase G, deliberately deferred, no rush

| # | What we need | Blocks |
|---|---|---|
| **D1** | **Publisher phone numbers**: buy per publisher on demand (~$1.10/number/month) or hold a pre-bought pool? | G5 |
| **D2** | **PandaDoc**: which template, which API key, and does an agency admin sign as well as an agent? | G2 — **now a hard gate before a first-time signer can add a card**, so it is worth answering before G starts |
| **D3** | **Meta Pixel / Conversion API**: pixel ID, CAPI token, test event code | G3 |
| **D4** | **GoHighLevel sign-up workflow**: GHL API key + location ID | G4 |
| **D5** | **Does a DID purchase appear as a cost in the admin Payments centre?** *(found while planning G5, 2026-12-16)* | G5 — a number bought off the books is a number nobody reconciles. **We recommend recording it as a ledger cost so it shows on the admin screen.** |
| **D6** | **How often is an approved agent re-verified?** *(found while planning G1, 2026-12-16)* | G1 — yearly? on a change of address? never? **We recommend never re-verifying automatically** unless the client wants otherwise. |
| **D7** | **Cookie consent for the Meta pixel?** *(found while planning G3, 2026-12-16)* | G3 — the platform has no cookie banner today. Either the client accepts tracking-without-a-banner on the funnel pages, or we add one. |

### The answer to each question, and where it is recorded

| # | Question | Blocks | Status |
|---|---|---|---|
| 1 | Caller ID reveal rate — campaign bid or fixed price? If wallet short: block or allow negative? | C7 | ✅ **Answered 2026-12-10** — fixed price (campaign per-call price), block, deduct after buffer, per-campaign routing. D-18/D-35/D-36/D-37/D-38. **Confirmation B4 still outstanding.** |
| 2 | Auto-lock unlock — auto on funding, or manual admin? | D8 | ✅ **Answered 2026-12-10** — automatic on funding. D-15 |
| 3 | Closed Sale entry — new sale (agent + premium + carrier) or status change on existing lead? What marketing output? | F6 | ✅ **Answered 2026-12-10** — both, plus agent-recorded sales, platform-wide feed + leaderboard. D-19/D-40; **B2 + B3 still outstanding.** |
| 4 | Fees tab — auto-charge on plan start, or hide? | D6 | ✅ **Answered 2026-12-10** — auto-charge with consent checkbox, privacy-policy revision, IP + consent capture. D-6/D-43. **B1 still outstanding.** |
| 5 | Publisher DIDs — buy per publisher on demand (~$1.10/number/mo) or pre-buy pool? | G5 | ⏳ Still open — Phase G, non-blocking (**D1**) |
| 6 | PandaDoc — template, API key, who signs (agent only or agency admin too)? | G2 | ⏳ Still open — Phase G, non-blocking. **Elevated:** now a hard gate before first card entry (**D2**) |
| 7 | 10DLC business data (EIN, legal name, address, 3 sample SMS) | **B0** | 🔴 **Only hard blocker.** Client: *"I'll get that to you"* (**A1 + A2**) |
| 8 | Privacy policy revision — client writes it, or we draft it? | D6 | ⏳ Small answer, folded into D6 (**B1**) |
| 9 | Randomised Closed Sale timestamp — confirm intentional + accept disclosure line? | F6 | ⏳ Small answer, folded into F6 (**B3**) |
| 10 | Fee auto-charge — debit the agent's wallet, or keep the agency-pays model? | D6 | ⏳ **New 2026-12-15** — the D6 build plan found that the Fees "Charge" button moves no money today; the auto-charge needs a pot to debit (**B6**) |

---

## Verification Cadence (every phase gate)

1. `npx tsc --noEmit` → 0 errors
2. `npx vitest run` → green (baseline **1636 passed / 5 skipped / 180 files**; never below it)
3. `npm run build` → clean
4. `npm run lint:ui` → not worse than baseline (inline styles currently **253**, baseline 266; drive toward 0)
5. `npm run audit:docs` → 0 broken references (tombstones are excluded)
6. Visual check at 375 / 768 / 1280
7. `graphify update .` after structural changes

---

## Stale Workplans Deleted (2026-12-10)

Removed during the Phase B close-out, to avoid two competing sources of truth:
- `docs/CLIENT_MESSAGE_2026-12-07.md` — one-off client message, superseded by `docs/client/CLIENT_UPDATE_2026-12-10.md`
- `docs/DEVELOPMENT_PLAN_2026-12-03.md` — task-level roadmap superseded by this file (same phase/task/gate structure, kept live)
- `docs/research/retreaver-research-simple.md` — duplicate of `docs/research/retreaver-research.md`; also pointed at a non-existent `docs/build-plan.md`

## Stale Workplans Deleted (2026-12-07)

Removed to avoid confusion:
- `docs/plans/PLAN_AUTH_NAV_MODERN_2026-09-09.md` — completed phase, superseded by Phase 0/A
- `docs/plans/PLAN_CLIENT_FEEDBACK_PLUS_2026-09-09.md` — completed phase, superseded by PLAN_V2
- `docs/plans/P1_5_ACCEPTANCE.md` — marketplace acceptance complete, summarised in `PROGRESS.md`
- `docs/plans/RTB_MARKETPLACE_AND_CMS_PLAN.md` — marketplace track superseded by Phase 0–G cleanup
- `docs/plans/StateWiseRouting.md` — old routing decisions superseded by PLAN_V2 §10
- `docs/CLIENT_RESPONSE_2026-12-04.md` — superseded by `CLIENT_REPLIES_REPORT_2026-12-07.md`
- `docs/CLIENT_WHATSAPP_MESSAGE_2026-12-04.md` — superseded by `CLIENT_MESSAGE_2026-12-07.md` (since removed 2026-12-10)
- `docs/START_NOW_PLAN_2026-12-05.md` — obsolete, no blockers remain
- `docs/CLIENT_CHANGES_BRIEF_2026-12-02.md` — superseded by report + message

**Active plan docs (single source of truth):**
- `docs/WORKPLAN.md` — **the live queue**: phases 0→F + G, task tables, test gates, dependencies, open questions
- `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` — **the master spec**: decisions, flows, Phases 0–F + G
- `docs/PROGRESS.md` — **the log**: append-only session history
- `docs/README.md` — index of every doc in this folder
- `docs/client/CLIENT_REPLIES_REPORT_2026-12-07.md` — what the client approved, what ships now vs Phase G
- `docs/client/CLIENT_UPDATE_2026-12-10.md` — current plain-language client update
- `docs/client/CLIENT_DECISIONS_2026-12-10.md` — the client's 2026-12-10 answers as exact implementation contracts (caller-ID reveal + wallet, auto-lock, Closed Sale, fees/consent/PandaDoc) + what is still needed
- `docs/reports/PHASE_B_PROGRESS_REPORT.md` — technical progress report (Phases 0→B)
- `../ROADMAP.md` — the **older lifecycle roadmap** (Phases 0–7, Aug–Sep 2026). Its Phases 0/1/1.5/2/3 are complete; **Phases 6 (RTB marketplace) and 7 (CMS) are deferred** behind the Phase 0→F cleanup. Kept for history — it is **not** the active queue.
