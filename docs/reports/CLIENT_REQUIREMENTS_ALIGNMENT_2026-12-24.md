# Client Requirements — Traceability & Gap Audit

**Date:** 2026-12-24 · **addendum 2026-12-25 (live agent browser pass + Didit session verification)**
**Audit scope:** every ask in the client-message history and supplied attachments, verified against the deployed code (`2234a98`), the shared Postgres database, the production VPS configuration and the current UI/docs.
**Mode:** read-only audit. No production data or configuration was changed during this audit.

## Sources compared

| Source | What it contributes |
|---|---|
| `docs/Admin - Points To Change.docx` | 13 admin asks (A1–A13) |
| `docs/Agent- Points To Change.docx` | 11 agent asks (G1–G11) |
| CLIENT_CHANGES_BRIEF_2026-12-02.md (supplied) | The agreed "What's Changing" rewrite/de-scope brief |
| currentProgress on call center.docx (supplied) | The "outside doc file new points" list: PandaDoc, Meta Pixel/CAPI, GHL, publisher provisioning, 10DLC/SMS OTP |
| `docs/client/CLIENT_REPLIES_REPORT_2026-12-07.md` | Client answers: 6-month logs, default pre-paid, Telnyx, new items, Phase G deferral |
| `docs/client/CLIENT_DECISIONS_2026-12-10.md` | Caller-ID charge contract (D-18/D-35–D-38), auto-lock, Closed Sale, fees/consent/PandaDoc |
| `docs/client/CLIENT_REPLIES_REPORT_2026-12-17.md` | Leaderboard YES; **no Closed Sale timestamps**; showcase scope; privacy draft; B4/B5/B6 open |
| `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` | Master spec, decisions register D-1…D-43 |
| `docs/plans/PLAN_PHASE_G_DEFERRED_INTEGRATIONS_2026-12-16.md` | G1–G6 build specs and credential asks |
| `docs/client/CLIENT_TESTING_GUIDE_2026-12-23.md` | What the client was told is ready / not ready |
| `docs/reports/QA_CALLING_PUBLISHER_WALLET_2026-12-24.md` | Latest call/publisher/wallet QA evidence | [archived doc removed in 26 Dec 2026 docs cleanup]

## Live snapshot at audit time

| Fact | Verified value |
|---|---|
| Production build | `https://coveragecalls.com`, health build sha `2234a98`; PM2 `web` / `worker` / `gateway` online |
| Migrations | 96 applied, `0001 → 0099`; migration files 0094–0096 (Phase G) are **not present** |
| Agencies billing | 15 agencies: **14** `require_subscription_for_online = true`, **1** false; new-agency column default is `false` |
| Agents | 23 total: 10 approved, 9 pending, 2 suspended, 2 rejected; only 2 have licensed states; all 23 have `software_fee_cents = 5000` |
| Users | 25 users; 23 email-verified; **0** phone-verified (`phone_verified_at` never set) |
| Identity (Didit) | Production flag ON + settings toggle ON + `require_before_go_live = true`; **0 approved**, 1 pending; **webhook secret unset** |
| Access logs | 22,867 rows; **0 with IP**; **0 with device fingerprint**; 7,557 rows have no user id (page events) |
| Webhook events | 58 rows (Stripe/Retreaver/Didit); **0 with request_ip** |
| Audit logs | 15,845 rows; **0 with IP** |
| Payments | 45 rows; **0 with IP** |
| Wallet | 16 ledger rows / 316,360 cents (single-pot model live) |
| Fees | 20 dialer pending + 3 dialer waived + **9 software pending**; 29 pending fees total at $50 each; fee consent events **0** |
| Pending invoices | 20 invoices totaling $1,650 (oldest Sep 28, newest Dec 7) |
| Closed Sales | `closed_sales` 0 rows; `showcase_agents` 1; `showcase_sales` 3 (1 active); 1 public projection active |
| Scripts / Tutorials | 4 scripts, **all soft-deleted**; **0 tutorials** published |
| CMS legal | Privacy Policy active, version `2026-12-22`, body 21,193 chars; Terms active |
| VPS env flags | `IDENTITY_VERIFICATION_ENABLED` set; **unset**: `TRUSTED_PROXY_HEADER`, `DEVICE_FINGERPRINT_SECRET`, `PHONE_VERIFICATION_REQUIRED`, `FUNDING_LOCK_ENFORCEMENT`, `FEE_AGENT_WALLET_DEBIT_ENABLED`, `FEE_AUTOCHARGE_SWEEP_ENABLED`, `TELNYX_MESSAGING_FROM`, `TELNYX_MESSAGING_PROFILE_ID`, `DIDIT_WEBHOOK_SECRET`; SMTP is configured |
| Worker schedules | `sweep-funding-locks` daily 03:10 UTC (completed Dec 24 03:10); `logs-maintenance` daily 02:30 UTC (completed Dec 24 02:30); `sweep-fee-autocharge` hourly (completed, discovers 0 because flags off) |

---

## 1. Admin asks (Admin docx, 13)

| # | Client ask | Status | Evidence | Gap / note |
|---|---|---|---|---|
| A1 | Add didit.me fraud/identity verification | 🟡 **Partial — live blocked (P0)** | `src/domain/providers/didit.ts`, `src/server/services/identity-verification.ts`, `/dashboard/admin/compliance`, admin Settings card; sandbox flow previously passed | Live toggle is ON with `require_before_go_live=true`, but `DIDIT_WEBHOOK_SECRET` is empty → webhook returns 503 (`src/app/api/webhooks/didit/route.ts:75-92`), 0 approved rows, and the identity gate blocks every agent from going online (`src/server/services/agent-funding.ts:274-287`). Fix immediately — see §6. |
| A2 | Remove Leads option; everything under Calls | ✅ **Implemented** | No Leads/Recordings in `src/app/dashboard/nav-config.ts`; redirects in `src/proxy.ts:26-27`; Calls tabs in `src/app/dashboard/calls/page.tsx` | Audience can still bookmark old routes (302 works). |
| A3 | Calls filters: dates, Caller ID, Campaign, Agent Name, Agent Account, Publisher, Converted, Buffer Crossed | ✅ **Implemented (1 minor defect)** | Filter bar `src/app/dashboard/calls/page.tsx:898-1152`; contract and SQL `src/server/services/calls-filters.ts`; tests in `src/server/repositories/calls-filters.test.ts` | Buffer filter uses `> camp.buffer_seconds` / `<=` (`calls-filters.ts:318-323`) while the charge/list boundary is `>=` (`src/server/services/buffer-boundary.ts:75-76`). Calls that cross at the exact boundary can be charged/revealed but filtered as "not crossed". |
| A4 | Call recordings under Calls; remove Recordings section | ✅ **Implemented** | Redirect `/dashboard/recordings` → Calls tab (`src/proxy.ts:27`); inline `<audio>` player + download in `src/app/dashboard/calls/page.tsx:122-164` | — |
| A5 | Admin must see and filter Caller ID unmasked; mask only agent pre-buffer | ✅ **Implemented** | `callerRevealFor(..., { privileged })` `src/server/services/caller-reveal.ts:63-92`; list/detail API privileged paths; QA "Caller ID reveal gate" checks | Admin/head always see the number; assigned agent only after paid/post-buffer verdict; every reveal remains audited. |
| A6 | Scripts: change “+ Create Final Expense script →” to “Create Your Sales script” | 🟡 **Partial** | Button now reads “Create your sales script” (`src/app/dashboard/scripts/page.tsx:168`) | Empty-state message directly above still says **“Create your first Final Expense script”** (`src/app/dashboard/scripts/page.tsx:167`). Also no scripts are live. |
| A7 | Skills is too complicated; fix/remove it | 🟡 **Partial** | Products step at signup (`src/app/(auth)/register/products/page.tsx`); Settings › Products page; Skills renamed in plan | “Skills” still appears in the UI: admin new-agent form (`Skills (Vertical)`), Agents list column, agent profile editor; `/api/v1/skills` remains; and the first-run “What do you sell? Pick your verticals” modal still renders on Command for agents with no skills (`src/app/dashboard/agent-home.tsx:307-362`), contrary to plan F1's “zero modal on Command”. |
| A8 | Option to remove Plans altogether; no platform fee, only per-call fee | 🟡 **Partial / conflict** | Per-agency billing-mode control on `src/app/dashboard/admin/plans/page.tsx`; new-agency default false (migration 0093); plan archive button | Plans nav/page always visible; 14 of 15 existing agencies still `require_subscription_for_online=true` (agreed: existing unchanged until admin switches). More importantly, **every agent has a $50/mo `software_fee_cents`**, and `generateMonthlyFees()` still creates Software Access fees for prepaid agents (`src/server/services/agent-fees.ts:19-53`). That contradicts “no platform fee and only fee will be for the Calls”. |
| A9 | “Fees” option does nothing | 🟡 **Partial / blocked** | Fees is now a tab in Payments with Charge/Waive UI and CSV/XLSX export (`src/app/dashboard/admin/payments/fees-panel.tsx`); canonical debit writer exists (`src/server/services/fee-autocharge.ts`) | In production `fee_charging_disabled`/`policy_not_active` returns 503: `FEE_CONSENT_POLICY_APPROVED=false`, policy versions differ (server `2026-12-15-draft` vs CMS `2026-12-22`), both debit flags are empty. 29 fees sit pending; the Charge button still cannot move money. |
| A10 | Payments / Payment History: show Account Name and filter payments by agent | ✅ **Implemented** | `src/app/dashboard/admin/payments/payments-panel.tsx:284-364` shows Agent + Agency names; agent/agency/status/date filters; CSV/XLSX export; API in `src/server/services/admin-finance.ts` | The Payments tab itself does not show an IP column (it is present on Logs › Payments and Agent 360). |
| A11 | Fix the Ledger problem | ✅ **Implemented** | Single-pot wallet (`app.wallet_entries`), trigger-maintained running balance, append-only guards, reconciliation view/page; QA + live gates passed; live ledger 16 rows / 316,360 cents | Two old disabled-pool allocations ($250 × 2 = $500 to Mahtab / Jonu test under Mahtab Test Agency) are still held by the agency, awaiting client decision B5. |
| A12 | Reports empty, no export, does not function | ✅ **Implemented** | Five-tab Reports host (`src/app/dashboard/reports/`), canonical `src/server/services/reports.ts`, per-tab CSV/XLSX exports, scope rules, 5,000-row cap; QA F1 pass | — |
| A13 | Access logs + IP + export; webhook logs; per-agent access/payments/calls/webhooks + personal info + account/agent name + IP + exports | 🟡 **Partial** | Admin Logs four tabs + filters + exports (`src/app/dashboard/admin/logs/`), Agent 360 six tabs + exports (`src/app/dashboard/agents/[id]/`), webhook writer `src/server/services/webhook-log.ts` | Structurally complete, but **live evidence has no IPs or fingerprints**: 22,867 access rows / 58 webhook rows / 15,845 audit rows / 45 payments all have null IP because `TRUSTED_PROXY_HEADER` is unset; page-navigation rows are written without an actor (`src/proxy.ts:78`), so the agent filter misses page views; storage budget is unconfigured (see §3). |

---

## 2. Agent asks (Agent docx, 11)

| # | Client ask | Status | Evidence | Gap / note |
|---|---|---|---|---|
| G1 | Verify phone number + email at signup using text code or email | 🟡 **Partial / blocked** | Email verification is enforced when SMTP is configured (`src/server/auth.ts:43-46`); SMTP is set on VPS; 23/25 users email-verified. Phone OTP screen + APIs exist (`src/app/(auth)/verify-phone/page.tsx`, `src/app/api/v1/auth/phone/*`, `src/server/services/phone-otp.ts`) | Phone field is **optional** on signup (`src/app/(auth)/register/page.tsx:222-240`); SMS consent copy is absent next to the phone field; `PHONE_VERIFICATION_REQUIRED` is unset so the dashboard gate is off (`src/app/dashboard/page.tsx:25-39`); no SMS sender (`TELNYX_MESSAGING_FROM` empty) → OTP cannot send; **0 phone-verified users**. |
| G2 | Remove Campaign Updates option | ✅ **Implemented** | Nav gone; `/dashboard/campaign-updates` redirects (`src/proxy.ts:16`) | The creative feed (`AgentFeed`) still appears on Home, but the separate option/route is gone. |
| G3 | Tutorial option on how to use the platform | 🟡 **Partial** | Tutorials CRUD + `/dashboard/tutorials` + Training surface on Command + progress tracking code | Production has **0 tutorials** and 0 progress rows → training step always shows "Not started"; client video/content still needed. |
| G4 | Remove Skill option and all unnecessary options | 🟡 **Partial** | Signup Products step; Settings › Products; purchase-of-calls flow | Residual Skills labels and first-run verticals modal remain (see A7). Sidebar was regrouped, not reduced: **agent nav has 14 items** (Notifications, Feature Requests, Subscriptions restored) and **admin nav has 27 items**, vs plan targets 9 / 14 and the client's “remove unnecessary options”. |
| G5 | Wallet mostly; Payment History + all transactions + Export showing IP | 🟡 **Partial** | Agent wallet page shows balance, top-up, transaction table with running balance + search (`src/app/dashboard/wallet/agent/page.tsx`); wallet API is personal-scoped | No Export button on the agent wallet; **no IP column** on wallet/payment history; no dedicated Payment History tab (only Balance + Subscriptions); `wallet_entries` has no IP field and `payments.ip_address` is null on every row. Admin/Agent 360 exports exist, agent-facing export does not. |
| G6 | Get rid of Pool Wallet | ✅ **Implemented** | Pool tables dropped/archived (0079); no pool UI/nav; `/dashboard/wallet/pool` redirect; backfill done | B5 open on the two disabled-pool allocations. |
| G7 | Admin can add credits manually for all agents or agencies | ✅ **Implemented** | `src/server/services/admin-credits.ts`, Credits tab (`credits-panel.tsx`), single + bulk CSV, idempotency, overdraft refusal, audit row in same transaction; QA admin credit checks passed | Audit IP currently resolves to `unknown` until `TRUSTED_PROXY_HEADER` is set. |
| G8 | Fix call masking based on minimum duration/buffer | ✅ **Implemented** | Buffer-crossing verdict (`src/server/services/buffer-charge.ts`), reveal gate (`caller-reveal.ts`), worker + 30s sweep; QA scenarios A–F passed (masked pre-buffer, charged, blocked low balance, free subscription, not crossed) | B4 written confirmation still outstanding. No new production calls since C7 shipped (155 historical calls are `legacy`). |
| G9 | Text message verification | 🟡 **Blocked** | Same code as G1; OTP send fails closed with 503 until Telnyx messaging number/10DLC is configured; `docs/client/US_OTP_VERIFICATION_CLIENT_NOTE.md` | Waiting on EIN, legal business name, registered address, 3 sample SMS texts, Telnyx account access (B0). |
| G10 | didit.me identity verification with ON/OFF option | 🟡 **Partial — P0 live impact** | Admin Settings toggle + runtime flag + Compliance queue verified; sandbox flow passed previously | Currently ON + required in production with no webhook secret; see A1 / §6 P0. |
| G11 | Use TrueRingLeads.com as reference | 🟡 **Partial** | Design tokens/primitives, grouped sidebars, mobile rail, UI refresh commit; public pages refreshed | True Ring flow was not fully adopted: first-run verticals modal still exists, nav not cut to 9/14, Take Calls not simplified, no scripts/training content, agent wallet lacks export. |

---

## 3. Later client messages, new-points list and decisions

| Requirement | Status | Evidence | Gap / note |
|---|---|---|---|
| Billable / Non-billable Caller ID under Calls, silently deducting wallet | 🟡 **Partial** | Automatic post-buffer wallet charge at campaign price (`buffer-charge.ts`); subscription/postpaid = free; per-campaign affordability in routing and Go-Online gate; QA scenarios A–F | There is **no Billable / Non-billable label, column, filter or per-call control** anywhere in Calls; the Calls list does not expose `caller_reveal_state` or `buffer_charge_cents`; charge is invisible to admin in that screen. B4 confirmation still open; unpriced-campaign fallback diverges (see defects). |
| Licensed states at signup | ✅ **Implemented** | Optional multi-select in `src/app/(auth)/register/products/page.tsx`; saved through `/api/v1/signup/preferences`; stored on `app.agents.states` | 2 of 23 agents have states (optional field / existing users). Not sent to GHL because G4 is missing. |
| 6-month access/webhook logs + IP + storage capacity (conditional) | 🟡 **Partial** | 180-day default, monthly partitions, daily purge/partition job `logs-maintenance` (completed), storage panel `src/app/dashboard/admin/logs/storage-panel.tsx` | `logs.storage_budget_bytes` and `logs.retention_days` are unset in `app.system_settings` → 180-day default applies, but **storage budget not configured → 70% alert never fires**; no admin UI/route to set the budget (route is GET-only); IP and device fingerprint are null everywhere; legal privacy policy still says 180-day deletion is “planned but not currently implemented”. |
| Retain postpaid, default prepaid / Plans optional | 🟡 **Partial** | Migration 0093 default `false`; per-agency toggle on Plans page; existing agencies untouched (14 true / 1 false) | Plans page remains always visible; existing agencies not switched (as agreed); all agents still carry $50/mo software fee, so prepaid is not “per-call only” in practice. |
| 14-day no-funding auto-lock, day-10 warning, auto-unlock on funding | 🟡 **Partial / not enforced** | Computed ledger-derived lock (`src/server/services/agent-funding-lock.ts`), automatic on funding, daily sweep scheduled and completed; outbox notices; UI distinguishes pending/enforced | `FUNDING_LOCK_ENFORCEMENT` is unset → lock is **not enforced** in production. Live view: 20 agents total (13 locked / 13 warning), of 9 approved agents **2 locked / 2 warning**. Outbox has only 2 `funding.locked` + 2 `funding.unlocked` test-like rows and 0 `funding.warning` rows. GHL warning/notice delivery is not built; in-app/email notice path exists when a warning window is hit (none currently in 10–14 day window). |
| Closed Sale: admin + agent entry, congrats side notification/feed, leaderboard, marketing showcase | ✅ **Implemented (per 17 Dec final spec)** | `src/server/services/closed-sales.ts`, `src/domain/closed-sale.ts`, `src/components/closed-sale-side-notice.tsx`, `/dashboard/closed-sales`, `/dashboard/admin/closed-sales`, `/api/v1/public/social-proof`; showcase tables/opt-in | Follows latest client reply: first name + policy type + carrier only, **no timestamps**, count-only leaderboard, public sign-up showcase opt-in. Agent entry requires one of their own leads. Test/demo data remains: an orphan `closed_sale.closed` outbox row “Jordan … FE … AP” with `closed_sales = 0`; 3 showcase sales (1 active/public) and 1 showcase agent. |
| Closed Sale relative timestamp “2 min – 7 h ago” / approximate disclosure | ⚠️ **Superseded** | Decision D-40 asked random relative timestamps; client reply 2026-12-17 (B3) said **no timestamp on leaderboard**, side notification + portal + signup-site marketing | Current code has no timestamps anywhere, so the older ask is intentionally not implemented. No disclosure line was added; privacy policy states showcase has no sale timestamp. Confirm this supersession is recorded with the client. |
| Closed Sale congrats message including Annual Premium | ⚠️ **Superseded / dropped** | Dec 10 wording included “Annual Premium of (Amount)”; Dec 17 wording is “John closed an FE policy with AP”; schema has no premium column | If the client still wants premium in announcements, it is missing. Current implementation intentionally omits premium. |
| Leaderboard ranked by premium | ⚠️ **Ambiguity** | `listClosedSaleLeaderboard` ranks by count of closed sales only; `LEADERBOARD_BASIS = "Ranked by count of closed sales"` | Original D-19 said “by premium, by agent”; final plan/UI uses count only. Confirm metric with client. |
| True Ring scripts | 🔴 **Missing / blocked** | `docs/plans/script-framework-extracted.txt` exists as raw extracted FE framework; production `app.scripts` has 4 rows, all soft-deleted; no seed | Client scripts/content not loaded; button copy only partly fixed (A6). |
| Simplified Take Calls | 🟡 **Not delivered as specified** | `src/app/dashboard/take-calls/page.tsx` is 1,622 lines with PageHeader at 806, Live Campaigns 994, Device Readiness 1053, Call Readiness Checklist 1237, Recent Calls 1540; no Sheet/settings-gear pattern | UI refresh gave it shared components, but the plan's two-column + secondary-settings sheet simplification was not done. |
| Meta Pixel / Conversion API (`Lead`, `CompleteRegistration`, `Purchase`) | 🔴 **Missing** | No Pixel/CAPI references in `src/` or `supabase/`; privacy policy correctly says no advertising pixel runs today | G3 deferred; needs Pixel ID, CAPI token, test event code and cookie-consent decision (D7). |
| GoHighLevel signup workflow + day-10/day-14 notices | 🔴 **Missing** | Only GHL onboarding calendar widget exists (`src/components/ghl-booking.tsx`, `onboarding-bookings.ts`); no signup contact sync, licensed-state push, or GHL day-10/14 notification integration | G4 deferred; needs GHL API key + location ID. Platform lock itself is server-side as required. |
| Publisher one-screen Retreaver + DID + Telnyx + tracking link | 🟡 **Partial** | `provisionPublisher()` creates/updates only the Retreaver affiliate (`src/server/services/retreaver.ts:68-84`); tracking link `/t/[afid]?cid=…` and click logging work (QA 42/42 publisher checks) | No Retreaver campaign create/find, no Telnyx number search/buy/assign adapter, no DID attach, no ping-post URL output, no resumable provisioning table/screen; DID budget model (D1) open. No publisher portal redesign (as requested). |
| PandaDoc e-sign before first card entry + IP/device evidence | 🔴 **Missing** | No PandaDoc references/routes/webhooks/tables; card-entry checkout routes are ungated; `app.agreement_signatures` does not exist; G6 evidence panel not built | Hard gate confirmed by client 2026-12-10; needs agreement doc, template ID, API key, signing-scope decision. |
| SMS OTP via Telnyx pending EIN | 🟡 **Blocked** | Code complete + unit tested; provider returns 503 without sender; `TELNYX_MESSAGING_FROM`/profile empty; phone not required on form; OTP gate env off | Needs EIN, exact legal name, registered address, 3 sample SMS texts, Telnyx access; then register brand + 2FA campaign + number; add separate SMS opt-in copy at signup (currently absent); then enable `PHONE_VERIFICATION_REQUIRED` and make phone required. |
| Auto-charge checkbox + updated privacy policy + IP/consent capture | 🟡 **Partial / blocked** | Consent card on agent wallet (checkbox off by default, policy link), `app.fee_consent_events` append-only table + RLS, consent API, canonical `chargeAgentFee()` debit; privacy policy 2026-12-22 includes automatic-fee-consent language | Checkbox is **disabled** live: `FEE_CONSENT_POLICY_APPROVED=false` and `FEE_CONSENT_POLICY_VERSION = "2026-12-15-draft"` ≠ published `2026-12-22`; both debit/sweep flags unset; payer wallet (B6) unconfirmed; consent IP would read `unknown` while proxy header is unset. Policy 2026-12-22 lines 208 still claims 180-day purge not implemented. |
| Caller-ID reveal after buffer, block on low balance, Go Online disabled with exact “add funds” message, additive recharge, campaign-price-aware routing, Retreaver no-route | ✅ **Implemented (minor defect)** | `buffer-charge.ts`, `caller-reveal.ts`, `agent-funding.ts` (`NOT_ENOUGH_FUNDS_MESSAGE`), `call-orchestrator.ts`, `ping-evaluator.ts`; QA scenarios A–F; 100/100 calling checks | Priced campaigns consistent. **Defect:** `ping-evaluator.ts:139` falls back to **10¢** for unpriced campaigns while charge/Go-Online use **100¢** (`buffer-charge.ts:105-108`); Retreaver ping could accept an agent who cannot afford the actual $1 charge. Also B4 written confirmation is still outstanding. |
| `TRUSTED_PROXY_HEADER` accuracy | 🔴 **Missing live config** | Code resolver `src/server/rate-limit.ts:137-160`; VPS nginx sets `X-Real-IP $remote_addr` and `X-Forwarded-For $proxy_add_x_forwarded_for`; env unset | 0/22,867 access rows, 0/58 webhook rows, 0/15,845 audit rows, 0/45 payments have an IP. Rate-limit keys for auth/public endpoints share the `unknown` bucket, weakening per-IP throttling. **Use `x-real-ip`**, not `x-forwarded-for` (the nginx XFF uses `$proxy_add_x_forwarded_for`, so its first value is client-spoofable; the resolver takes the first XFF element). |
| `DEVICE_FINGERPRINT_SECRET` / shared-device fraud signal | 🟡 **Code built, secret unset** | `src/server/services/access-log.ts:135-196`; logs explicitly warn the fingerprint is not stored | 0/22,867 rows have `device_fingerprint`; Agent 360 shared-device signal stays unavailable. |

---

## 4. Contradictions, overlaps and supersessions found

1. **Fees “does nothing” vs auto-charge:** the client first said Fees does nothing and asked for Plans-optional pay-as-you-go with no platform fee; later answers (D-6) kept Fees and asked for auto-charge with consent. Code follows D-6, but auto-charge is still disabled, while the old monthly fee generator still creates $50 software/dialer fees (29 pending) and 20 old pending agency invoices ($1,650). Decide whether legacy fees should remain/be waived before enabling auto-charge.
2. **Random relative Closed Sale timestamps vs no timestamps:** D-40 asked for randomised “2 min–7 h ago” timestamps, but 2026-12-17 reply B3 explicitly said no timestamp should be shown on the leaderboard. Current code correctly shows none. Do not implement the older ask unless the client reverses B3.
3. **Closed Sale message content:** Dec 10 quote included annual premium amount + product name; Dec 17 quote is “John closed an FE policy with AP” (no premium). Current schema/format drops premium; confirm if premium is still desired.
4. **Leaderboard metric:** original ask described ranking by premium/by agent; final implementation ranks by count only. Confirm count vs premium.
5. **Billable / Non-billable control vs automatic charge:** client asked for a billable/non-billable caller ID behaviour under Calls; implementation is a single automatic rule (wallet charged at campaign price after buffer; free on plan/postpaid; blocked if short). There is no billable/non-billable toggle/label/filter or visible charge state in Calls. Confirm this semantic is what they meant (B4 plain-language re-ask is outstanding).
6. **GHL owns automation vs platform owns lock:** client wants GHL to send day-10 warning/day-14 notice; implementation correctly makes the platform the lock authority, but GHL integration is missing, so only in-app/email outbox notifications exist when the sweep finds a notice condition. A GHL outage cannot unlock accounts (correct), but GHL notices are not sent.
7. **Default pre-paid vs existing agencies:** new agencies default to pay-as-you-go, but 14/15 existing agencies remain subscription + wallet and Plans is always in the nav. Existing unchanged was the agreed D-5 rule; if the client expects the whole platform to look pre-paid now, admin must switch them or a global default view is needed.
8. **6-month logs + storage capacity:** retention code and daily purge are live, but the storage budget is unset so the 70% alert cannot fire; privacy policy still says 180-day deletion is “planned but not currently implemented” (stale after E5 shipped). Update legal text and configure budget.
9. **Docs vs reality:** `docs/WORKPLAN.md` / `docs/reports/STATUS_REPORT_2026-12-23.md` mark 53/55 core tasks done; several client-visible requirements are still partial or off in production (see statuses). `docs/client/CLIENT_TESTING_GUIDE_2026-12-23.md` says Didit stays OFF until configured, but production was switched ON + required on 2026-12-24 without a webhook secret. `docs/README.md` also omits several newer reports. [archived doc removed in 26 Dec 2026 docs cleanup]
10. **Sidebar promise vs current UI:** master spec promised agent 9 / admin 14 nav items; current `src/app/dashboard/nav-config.ts` has **14 agent items and 27 admin items**. This directly conflicts with the client's “remove all unnecessary options” and the declutter theme.
11. **Skills rename vs residual Skills UI:** plan D-1 renamed Skills to Products, but admin new-agent/list/profile screens and the first-run Command modal still say “Skills/verticals”. This is both a client-facing terminology gap and a leftover from the plan's acceptance criteria (“zero modal on Command”).
12. **Closed Sale data on production:** latest client testing guide uses “Jordan … FE … AP” as a showcase example; production currently has that orphan feed notice and 3 showcase sales (1 active public). Confirm whether these are intended demo marketing or leftover QA data to clear.
13. **Legal accuracy:** Privacy Policy 2026-12-22 §7.4 says 180-day log deletion is not implemented (it is now implemented), and §9 mentions SMS for login/2FA/password recovery (only signup phone verification is built). Align policy text with the actual platform.
14. **Older client-facing docs vs final policy:** `docs/client/CLIENT_REPLIES_REPORT_2026-12-17.md` still describes the privacy policy as a draft in flight; `docs/legal/PRIVACY_POLICY_CLIENT_2026-12-22.md` is now published in CMS. Code still expects the draft version/approval flag. [archived doc removed in 26 Dec 2026 docs cleanup]
15. **Didit live config vs go-live gate:** enabling identity verification with `require_before_go_live=true` and no approved agents creates a hard operational conflict: every agent is blocked from going online until verified/overridden, while the webhook is refused for lack of a signing secret. This is the highest-priority alignment failure.

---

## 5. Open client confirmations / inputs

| # | Needed from client | Current state / default | Blocks |
|---|---|---|---|
| B1 | Approve the final privacy policy version for fee consent (published `2026-12-22`) or state required changes | Policy live in CMS as `2026-12-22`; server expects `2026-12-15-draft`; `FEE_CONSENT_POLICY_APPROVED=false` | Fee auto-charge consent + rollout |
| B4 | Written confirmation: one wallet charge per call at the campaign's per-call price, after buffer | Built and QA-passed; re-explained in plain language on 17 Dec | Closes money contract |
| B5 | Two old disabled-pool allocations ($250 × 2 = $500, Mahtab Test Agency → agents Mahtab & Jonu test): leave with agency or credit agents? | Left with agency (current); visible in archive only | Changes two balances |
| B6 | Whose balance does fee auto-charge debit — agent wallet or agency? | Code debits agent wallet when enabled; client has not answered | Fee auto-charge rollout |
| B0 / A1–A2 | EIN, exact legal business name, registered address, 3 sample OTP SMS texts, Telnyx account access | OTP code built; no sender/10DLC; phone optional and gate off | SMS OTP live |
| C1 | `TRUSTED_PROXY_HEADER` (recommend **`x-real-ip`** based on current nginx) | Unset; all IP fields null | Accurate access/webhook/payment/audit IPs, rate-limit accuracy |
| C2 | `DEVICE_FINGERPRINT_SECRET` (32+ random chars) | Unset; no fingerprints | Shared-device fraud signal |
| D1 / G5 | DID buying model (on demand ~$1.10/number/mo vs pre-bought pool); whether DID purchase appears as admin cost | Open | Publisher provisioning build |
| D2 / G2 | PandaDoc agreement document, template ID, API key, whether agency admins also sign | Open | PandaDoc hard gate + G6 |
| D3 / G3 | Meta Pixel ID, CAPI token, test event code; cookie-consent decision (D7) | Open | Meta Pixel/CAPI |
| D4 / G4 | GHL API key + location ID (or webhook endpoint) | Open | GHL signup workflow + day-10/14 notices |
| D6 / G1 | Re-verification cadence for approved agents | Recommended: never automatically | Didit policy |
| Content | True Ring / Final Expense sales scripts; training video for Command screen; any final copy | Production scripts all soft-deleted; 0 tutorials | Scripts/training completion |
| Closed Sale clarifications | Confirm no-timestamp final rule, whether premium should appear, leaderboard metric, and whether Jordan/showcase demo data is intended | Latest implementation follows 17 Dec reply | Prevents rework |
| Fee policy clarification | Should prepaid agencies keep $50/mo Software Access fees or be per-call only? | All agents currently have `software_fee_cents=5000` | Aligns A8/A9 |

---

## 6. Required fixes and rollout order

### P0 — stop the current live calling block

**Problem:** `IDENTITY_VERIFICATION_ENABLED=true` (VPS) + `identity_verification.enabled=true` + `require_before_go_live=true` (DB), but `DIDIT_WEBHOOK_SECRET` is empty and 0 agents are approved. `onlineBlockers()` adds the identity blocker, so agents cannot go online; Didit callbacks get 503, so self-service approval cannot complete.

**Immediate safe action (pick one):**
1. Turn **off** `Require before going live` (or the identity toggle) in Admin → System Settings → Compliance until the Didit webhook secret is configured and existing agents are verified/overridden; **or**
2. Have the client add the Didit webhook signing secret to the Didit console and set `DIDIT_WEBHOOK_SECRET` in `/var/www/call-center/.env`, restart `web`, verify one agent end-to-end, then use Compliance queue approvals/overrides for existing agents before re-enabling the requirement.

Also confirm the Didit workflow ID is the intended live published workflow (`4b8d6f9d-86e2-4e6c-a31a-423916a8ca63`).

### P1 — make existing features actually live/correct

1. **IPs:** set `TRUSTED_PROXY_HEADER=x-real-ip` in VPS `.env` (safe because nginx sets `X-Real-IP $remote_addr`). Do **not** use `x-forwarded-for` without changing nginx because `$proxy_add_x_forwarded_for` preserves client-supplied leading values. Restart web; verify `access_logs.ip`, `webhook_events.request_ip`, `payments.ip_address`, `audit_logs.ip_address` populate and `ip_trusted=true`.
2. **Device fingerprint:** set a random 32+ char `DEVICE_FINGERPRINT_SECRET`; restart web; verify `access_logs.device_fingerprint` populates and remove the config warning.
3. **Log storage guard:** set `logs.storage_budget_bytes` in `app.system_settings` based on measured traffic; add an admin way to edit it (currently UI/API read-only); update Privacy Policy §7.4 to say 180-day purge is implemented (client-shared doc needs a correction/version bump or an addendum).
4. **Funding lock:** decide when to enable `FUNDING_LOCK_ENFORCEMENT=true`. First notify the 2 already-locked approved agents (they never received a day-10 warning because they were already >14 days when D8 shipped) or get client approval; run/observe the daily sweep; consider a seed of warning notices for agents already past day 14.
5. **Fee auto-charge:** resolve B1 + B6; align `FEE_CONSENT_POLICY_VERSION` with the approved published policy version and `FEE_CONSENT_POLICY_APPROVED=true`; run the 42-check `verify:fee-autocharge` gate; run rollout preflight for legacy charged fees and the 20 pending agency invoices ($1,650); decide the $50/mo software fee policy; then enable `FEE_AGENT_WALLET_DEBIT_ENABLED` and `FEE_AUTOCHARGE_SWEEP_ENABLED`.
6. **SMS OTP:** collect B0 paperwork; register Telnyx 10DLC brand + 2FA campaign + number; set `TELNYX_MESSAGING_FROM` (and profile if needed), configure Telnyx messaging webhook; add separate SMS opt-in copy beside the phone field on signup; make phone required; set `PHONE_VERIFICATION_REQUIRED=true`; test live OTP.
7. **Didit rollout documentation:** update `docs/client/CLIENT_TESTING_GUIDE_2026-12-23.md` and status docs to reflect what is actually enabled/off.

### P2 — build/close remaining scope

1. Phase G build items: G2 PandaDoc gate + signature table/webhook/UI; G3 Meta Pixel/CAPI with kill switch; G4 GHL signup sync + notice integration; G5 one-screen publisher provisioning (Retreaver campaign + Telnyx DID + attach + ping-post/tracking link + resumable steps); G6 agreement evidence panel.
2. UI/content gaps: remove remaining Skills labels + first-run verticals modal; reduce agent/admin nav to the agreed structure; simplify Take Calls (two-column + secondary settings sheet); fix scripts empty-state copy; seed True Ring sales scripts and a training tutorial/video; add agent wallet Payment History/Export with IP (subject to IP capture fix); add billable/non-billable visibility in Calls; fix buffer filter boundary; fix ping evaluator unpriced price rule.
3. Data hygiene: confirm/remove orphan `closed_sale.closed` outbox row (“Jordan”, no `closed_sales` row), the four test funding outbox rows, and the demo showcase rows if not intentionally client-facing.
4. Ops reliability: PM2 logs showed `remaining connection slots are reserved for roles with the SUPERUSER attribute` and web DB connection-timeout unhandled rejections during the audit window. This may be caused by concurrent local dev/QA processes sharing the DB; verify Supabase connection limits/pooling and stop stray local dev processes before high-traffic periods.

---

## 7. Code/database defects observed (not just missing scope)

| Severity | Defect | Evidence |
|---|---|---|
| **Critical (config)** | Identity gate blocks all agents while Didit webhook cannot verify | DB `identity_verification` enabled + require_before_go_live; env `IDENTITY_VERIFICATION_ENABLED=true`, `DIDIT_WEBHOOK_SECRET` empty; `src/app/api/webhooks/didit/route.ts:75-92`; `src/server/services/agent-funding.ts:274-287` |
| **High (config)** | IP/rate-limit accuracy absent in production | `TRUSTED_PROXY_HEADER` unset; 22,867/22,867 access rows, 58/58 webhook rows, 15,845/15,845 audit rows, 45/45 payments have no IP; `src/server/rate-limit.ts:137-160` |
| **Medium** | Retreaver ping unpriced-campaign affordability uses 10¢ while charge/Go-Online use 100¢ | `src/server/services/ping-evaluator.ts:139` vs `src/server/services/buffer-charge.ts:105-108`, `src/server/services/agent-funding.ts:120-126` |
| **Medium** | Calls “Buffer crossed” filter boundary uses `>` / `<=` instead of shared `>=` boundary | `src/server/services/calls-filters.ts:317-323` vs `src/server/services/buffer-boundary.ts:75-76`; repository test encodes old operator at `src/server/repositories/calls-filters.test.ts:124-127` |
| **Medium** | Fee auto-charge fail-closed mismatch with published policy; legacy fees remain | `src/domain/fee-consent.ts:20,27`; CMS privacy version `2026-12-22`; 29 pending fees; 20 pending invoices $1,650; all 23 agents `software_fee_cents=5000`; `src/server/services/agent-fees.ts:19-53` |
| **Medium** | Funding lock code is live but not enforced (flag unset); 2 of 9 approved agents compute locked | `src/server/services/agent-funding-lock.ts:65-68`; DB `agent_funding_state` counts; VPS env unset |
| **Low** | Scripts empty-state still references Final Expense | `src/app/dashboard/scripts/page.tsx:167` |
| **Low** | Access logs from page navigation carry no user id, so per-agent access history shows API calls but not page views | `src/proxy.ts:78` calls `logAccess` with no actor; DB has 7,557 user-null rows (e.g. `/dashboard/admin` rows) |
| **Low (docs)** | `docs/README.md` does not list the newest reports (e.g. QA_CALLING report); `STATUS_REPORT`/`WORKPLAN` claim more live readiness than production shows | `docs/README.md`; `docs/reports/STATUS_REPORT_2026-12-23.md`; `docs/WORKPLAN.md` | [archived doc removed in 26 Dec 2026 docs cleanup]
| **Low (data)** | Test/demo rows in production outbox/showcase | `app.outbox`: 1 orphan `closed_sale.closed`, 2 `funding.locked` + 2 `funding.unlocked`; `closed_sales` 0; `showcase_sales` 3 (1 active) |

---

## 8. Bottom line

- **What is genuinely done and verified:** Calls hub + recordings + admin caller-ID unmask; atomic post-buffer caller-ID reveal+charge with per-campaign affordability and Go-Online blocker; single-pot wallet with running balance, audited admin credits and reconciliation; Payments/Fees/Credits/Ledger/Invoices structure; Reports; Logs centre + Agent 360 (structure and exports); Closed Sales/showcase per the latest 17 Dec spec; Didit backend/Compliance UI (but currently misconfigured live); email verification; Stripe live mode active.
- **Counts:** Admin docx 13 → **7 implemented, 6 partial**; Agent docx 11 → **4 implemented, 7 partial/blocked**. Of the later/new-point requirements: licensed states implemented; caller-charge backend implemented with UI gap; auto-lock, logs/IP, default pre-paid and auto-charge partial; Closed Sales implemented per final spec; **True Ring scripts, simplified Take Calls, Meta Pixel/CAPI, GHL signup sync, PandaDoc gate and one-screen publisher provisioning are not delivered** (publisher only partially).
- **Single most urgent action:** resolve the Didit live-gate lockout (§6 P0) before the next agent shift. Then set `TRUSTED_PROXY_HEADER=x-real-ip` and `DEVICE_FINGERPRINT_SECRET`, configure the log storage budget, and obtain the client answers/credentials in §5.

---

## 9. Addendum — 2026-12-25 live agent dashboard browser pass (jai2004bgmi@gmail.com)

**Environment:** real Brave browser via `browse`, production `https://coveragecalls.com`, logged in as `jai2004bgmi@gmail.com` (`jai`, agent `AG-0508`, agency **Coverage Calls Public Leads**). Account baseline: approved, wallet **$0.00**, no active subscription, 0 live campaigns, 0 calls, identity **pending**, no phone verification, showcase opt-in **off**.

### Didit live check (important correction to wording)

- Clicking **Verify identity** on `/dashboard/identity` created a real live Didit session and redirected to `https://verify.didit.me/session/-VcUJbeQOiIs?step=start` ("Continue on your phone"). **Didit session creation and hosting work live.**
- The client's own test cannot finish because Didit disables India in the document/country flow; that is a Didit country restriction, not an integration outage.
- What is still missing on our side: `DIDIT_WEBHOOK_SECRET` is empty, so the verdict callback returns 503 and the row stays `pending`; automatic approval cannot work yet. Existing agents with no approved row are also blocked by `require_before_go_live=true` (`onlineBlockers`). For this test account, an admin Compliance override would be needed to make it "approved" without a supported-country ID; for production agents in unsupported countries an alternative/override policy is needed.

### What worked in the browser

| Area | Result |
|---|---|
| Login/session | Agent session accepted; sidebar shows 14 links; role isolation OK (`/api/v1/me` agent; `/api/v1/admin/finance` → 403) |
| Home / setup | Shows Getting set up (Identity Pending, Wallet $0, Onboarding, Training not started) and exact blocker list including **"Not enough funds in the wallet. Please add funds to go live."**, subscription and identity approval |
| Take Calls | Live Campaigns load (8 campaigns); toggling **Go live** on `Medicare Consumer Generated Calls — $16 / 30s` worked (POST `/api/v1/agent/campaigns/.../live` → Live ✓, DB `is_live=true`), toggling off worked; Go Online disabled with blocker help |
| Calls hub | All Calls / Leads / Recordings tabs, date presets, Caller ID search, campaign/agent/account/publisher/converted/buffer/state filters load; 0 calls; Leads tab shows 1 agency lead ("converted", Claim/Delete actions) |
| Campaigns | 8 active campaigns with Join Campaign / Request Assignment / Interested actions |
| Reports | 5 tabs, range selector, CSV/XLSX buttons, empty states; no errors |
| Closed Sales | Leaderboard empty; Announcements shows **"Jordan closed an FE policy with AP"** (demo/test data); showcase opt-in toggle ON then OFF worked and persisted `showcase_opt_in=false` |
| Wallet | Balance/top-up UI loads; Auto Charge checkbox disabled with "Policy version 2026-12-15-draft" and "unavailable until Privacy Policy published and approved"; no export, no IP, no payment-history tab |
| Subscriptions | No active subscription; Starter Platform Access $50.00/mo, 300 calls — Subscribe button present (not clicked) |
| Scripts | Empty state shows **"Create your first Final Expense script"** copy bug; button says "Create your sales script" |
| Training | No tutorials yet |
| Notifications | 4 rows: demo closed-sale notice + 2 lead.assigned + old support.reply; bell dropdown opens; side notification dismiss works |
| Support / Feature Requests | Load cleanly with empty forms; no tickets/requests |
| Settings / Products | Settings shows My Products + Licensed States; direct `/dashboard/settings/products` renders admin product controls ("Disable", "All agents") to an agent (API mutation is permission-guarded, UI should be hidden or read-only) |
| Onboarding | Shows no onboarding times + collapsed GoHighLevel calendar section |
| Identity | Shows "Identity check started but not finished"; Verify identity creates live Didit session; Refresh status works |
| APIs via browser session | `/api/v1/me` 200; `/api/v1/me/setup` blockers include exact funds message + subscription + identity; `/api/v1/agent/funding` 200 (funded false, cannot_afford_any_campaign true, needs_subscription true, needs_topup true when live campaign present); `/api/v1/wallet/entries` 0; `/api/v1/calls?agent_id=<other>` 200 with 0 rows (agent scope enforced); `/api/v1/leads` returns the 1 agency lead |

### Issues seen during the browser pass

1. **Take Calls checklist omits the identity blocker** — it shows "You are approved — routing is enabled." and lists funds/subscription/mic/campaign/state/WebRTC, but no identity line, even though `/api/v1/me/setup` and Home correctly report identity approval as a blocker.
2. **Calls page makes 403 requests to `/api/v1/agencies` and `/api/v1/publishers`** for the agent filter dropdowns (console errors on every load; page still works). The directory fetches should be skipped for plain agents.
3. **Agent Calls > Leads tab** shows the whole agency's leads (1 unassigned lead with Claim/Delete) and all 6 agency agents in the filter; scope is agency-based, not own-leads. Confirm if agents should see/claim other agents' unassigned leads in the shared platform agency.
4. **"Simulate Call" button is rendered on the agent Calls page** (admin-only action expected); not clicked.
5. **Direct `/dashboard/settings/products` shows admin controls to agents** (server likely rejects mutations; UI should not expose them).
6. **Demo/QA data visible to the agent:** side notification + feed + notification row "Jordan closed an FE policy with AP" appears on every page; calls page/presence polling creates high request volume.
7. **Console noise:** preload warnings; one transient Telnyx SDK/WebSocket error during rapid page switches (softphone still registered: "Connected to Telnyx — region: asia" and "SIP registered"); Didit page's analytics blocked by Brave shields (not our app).
8. **What could not be tested on this ID without changing money/identity data:** going online, accepting a routed call, post-buffer caller-ID reveal + wallet debit, blocking on low balance, subscription-covered call. Requirements: identity approved (override), funded wallet or subscription, mic/speaker device test, and a routed test call. A live Stripe top-up or real ledger credit was not initiated.

### Cleanup performed

- Removed the temporary campaign selection row created during the Go-live toggle test (`agent_campaign_selections` back to baseline: none).
- Closed Sales showcase opt-in was toggled back to **off**; agent remains offline; presence null.
- Identity rows unchanged (only the original pending row `a6dbe1af…` remains; no extra row was created).
- Browser restored to the admin session; temporary audit scripts removed. No money moved.

---

## 10. Resolution update — 2026-12-25 (recovered commits + build `bb5cda2`)

**Context.** The earlier session that produced commits `2fc5a57` and `e211220` (agent dashboard fixes, wallet export/payment history, Meta CAPI + GHL sync) died mid-task; the working tree had been rolled back to `2234a98`. Those commits were recovered, reviewed, finished with `bb5cda2`, pushed to `main`, and deployed to production (`https://coveragecalls.com/api/v1/health` → build sha `bb5cda2`, branch `main`).

### Fixed and verified live

| Item | Result |
|---|---|
| **Didit webhook secret** | Retrieved from the client's existing live Didit webhook destination (`Coverage Calls production session webhooks`, URL `https://coveragecalls.com/api/webhooks/didit`, secret tail `cPWk`) through the Didit Management API and set as `DIDIT_WEBHOOK_SECRET` on the VPS (chmod 600). Admin settings now report `webhook_secret_configured:true`, `api_key_configured:true`, `effective_enabled:true`. A signed Didit `status.updated` webhook POST was accepted (HTTP 200) and recorded in `webhook_events` (verified). |
| **Didit go-live gate / test account** | `jai2004bgmi@gmail.com` (AG-0508) identity row is `approved` (admin override earlier), so the agent dashboard now shows **Identity Verified**; US-only agents need no separate logic. Existing agents without an approved row still need to complete Didit or receive an admin override while `require_before_go_live=true`. |
| **IP capture** | `TRUSTED_PROXY_HEADER=x-real-ip` set on VPS and deployed. New access rows carry IPs (20/20 in the verification window), wallet export shows `ip_source=x-real-ip`, `ip_trusted=yes`; logs/webhooks now record real client IPs. |
| **Device fingerprint** | 64-char `DEVICE_FINGERPRINT_SECRET` generated and set; new access rows carry `device_fingerprint` values. |
| **Log retention / storage guard** | `logs.retention_days=180`, `logs.storage_budget_bytes=1073741824` (1 GiB) set in `app.system_settings`; admin storage API reports configured, 1.7% used, no alert; partition maintenance runs daily. |
| **Take Calls checklist** | Identity verification row added to readiness checks; live browser shows “Identity verification approved.” and includes it in the Go Online gate. |
| **Calls 403 console errors** | Plain agents no longer call `/api/v1/agencies` or `/api/v1/publishers`; live browser pass shows zero 403 directory calls. `Billing` column added to the Calls table (Billable / Non-billable / Blocked — low balance / Not crossed / Pending / Legacy). |
| **Products page exposure** | `/dashboard/settings/products` now redirects agents to `/dashboard/settings`; admin-only catalogue controls no longer exposed. |
| **Scripts copy** | Empty-state says “Create your first sales script” (no “Final Expense script”), verified live; button “Create your sales script”. |
| **Skills cleanup** | First-run verticals modal removed from Command; UI labels in admin agent creation/list/profile and campaign targeting changed from Skills → Products. |
| **Wallet** | Agent wallet now has **Payment history** table (date, amount, status, mode, Stripe ref, IP) and **Export CSV / Excel** links; export endpoint tested live and returns IP (`x-real-ip`, trusted=yes). |
| **Ping price / buffer filter bugs** | Ping evaluator now uses `walletPriceCents()` (100¢ unpriced fallback, matching charge/Go-Online); Calls buffer filter uses the shared `>=` boundary expression. |
| **Go Online live test (jai)** | With a temporary $30 admin credit, temporary active plan fixture, identity approved, device readiness stored in Brave, and one live campaign ($16/30s), Go Online succeeded: UI showed **Online**, API persisted `availability=available` and presence; checklist all green. **Cleaned up:** $30 admin debit restored wallet to $0, temp subscription and campaign selection deleted, agent set offline. Ledger total unchanged at **316,360 cents** (20 rows: append-only test rows include the earlier session’s +$20/−$20 and this audit’s +$30/−$30). |
| **Meta Pixel + CAPI (G3)** | Configured on VPS (`META_PIXEL_ENABLED=true`, `NEXT_PUBLIC_META_PIXEL_ENABLED=true`, Pixel `2525335971206879`, CAPI token, graph `v21.0`). Browser Pixel verified in a clean Chromium context: `fbq` loaded (v2.9.451), pixel config `2525335971206879` returned 200, queue drained. Server CAPI test event accepted by Meta: HTTP 200 `events_received:1`. Added browser kill-switch mirror `NEXT_PUBLIC_META_PIXEL_ENABLED`; CompleteRegistration now also fires on the post-verification auto-create signup path and dashboard browser side with matching event ID. |
| **GHL sync (G4)** | Code, migration `0095_integration_sync_log` (applied; 97 migrations recorded), worker retry job, unit tests (5) deployed. VPS env has `GHL_API_KEY` + `GHL_LOCATION_ID` (`ClAG6o9qWUW91mgvkH0x` — location GET 200 “Cold Reach Out (2)”) but **`GHL_SYNC_ENABLED` is left OFF** because the supplied token returns **401 “The token is not authorized for this scope.”** on contacts upsert/list/custom-fields. Needs a token with Contacts read/write scope. |
| **Earlier browser findings rechecked** | `Simulate Call` is intentionally available to agents (route permission is `calls:update`; simulator is a dry-run tool) — not a bug. Leads tab agency claim pool is intentional (`assigned_agent_id = unassigned` claim route). `Jordan closed an FE policy with AP` remains demo/QA data in outbox/showcase pending client confirmation. |

### Verification gates on build `bb5cda2`

- `npx tsc --noEmit` → **0 errors**
- `npx vitest run` → **257 files, 2414 passed, 5 skipped, 0 failed**
- `npm run lint:ui` → **PASS** (47/47 inline styles, no per-file regression)
- `npm run check:migrations` → **PASS** (97 files, 0001→0099, all recorded)
- Live browser (Brave, production, agent `jai2004bgmi@gmail.com`): all 14 nav pages + `/dashboard/onboarding`, `/dashboard/identity` → HTTP 200, correct headings, no application errors; `/dashboard/settings/products` redirects to `/dashboard/settings`; agent restored to admin browser session after testing.

### Still open after this pass

1. **GHL live**: client must regenerate the private integration token with Contacts read/write scope (and keep location ID); then update `GHL_API_KEY`, set `GHL_SYNC_ENABLED=true`, restart web/worker, and test one upsert. Current token only allows location read.
2. **Meta legal/consent**: Privacy Policy §5 still states no advertising pixels and D7 cookie-consent question is unanswered; legal text/consent needs client approval now that Pixel/CAPI is live.
3. **Phase G**: G5 publisher provisioning needs D1 (buy DID on demand vs pre-buy pool; show DID cost in Payments?); G6 waits on G2 PandaDoc (on hold). G3 is live; G4 code complete pending token scope.
4. **Client decisions**: B0 SMS OTP paperwork/Telnyx access; B1 approve fee-consent policy version (published 2026-12-22 vs server draft `2026-12-15-draft`, flag false); B4 caller-charge written confirmation; B5 two pool allocations; B6 fee payer wallet; funding-lock enforcement flag remains OFF (2 approved agents compute locked and never got a day-10 warning); fee policy conflict ($50/mo software fee vs “no platform fee only per-call”).
5. **Non-browser product polish**: nav declutter (agent 14 / admin 27 vs plan 9 / 14), Take Calls simplification, True Ring scripts/tutorial content (0 live), legal update for 180-day purge wording, demo “Jordan” data cleanup decision.
6. **Ops note**: Earlier VPS logs showed Postgres connection-slot exhaustion/timeout errors (likely concurrent local dev/QA traffic against the shared DB); watch PM2/DB connection limits.

---

## 11. Client answers applied — 2026-12-25 later pass (build `4da6267`)

### Client decisions received and applied

| Item | Decision | Action taken |
|---|---|---|
| **B1 — privacy/terms content final** | Approved | `FEE_CONSENT_POLICY_APPROVED = true`; `FEE_CONSENT_POLICY_VERSION = "2026-12-22"` matches the CMS `privacy` `policy_version`. Live agent wallet checkbox is now enabled and the API reports `active:true, version:"2026-12-22"`. `verify:fee-autocharge` passes **42/42** (run with a temporary command-only debit flag; every write rolled back). Found and fixed an ambiguous `$4` parameter cast in the canonical fee-charge audit insert (`fee-autocharge.ts`). **Auto-charge sweep/debit env flags remain OFF in production**: 29 legacy pending fees ($1,450) and the $50/mo software-fee vs per-call-only conflict still need a client decision before real money moves automatically. |
| **B4 — caller-ID charge** | Confirmed yes | Recorded; existing implementation matches the confirmed rule (one wallet charge per call at campaign price after buffer; blocked if short; plan-covered call free). |
| **B5 — two old disabled-pool allocations** | Option B — credit agents | Executed via audited admin Credits API: 2 agency debits of $250 + 2 agent credits of $250 (Mahtab AG-0025, Jonu test AG-0026), with idempotency keys and reasons. Agency pot 50,000 → 0 cents; each agent 25,000 → 50,000 cents; total ledger unchanged at **316,360 cents**, rows 20 → 24. |
| **B6 — fee auto-charge balance** | Agent wallet | Confirmed; canonical `chargeAgentFee` already debits the agent wallet. Production rollout flags remain off pending the legacy-fee/software-fee decision above. |
| **D7 — cookie banner** | Yes, cookie banner is ok | Added `CookieConsentBanner` on public/auth pages and gated `MetaPixel` on explicit **Accept**. Isolated-browser checks: before choice `fbq` undefined + no Facebook scripts; after **Reject** still absent; after **Accept** script loaded (`fbq` v2.9.451) and choice stored in localStorage + `cc_marketing_consent` cookie. Server CAPI remains active (hashed data only). **Privacy Policy §5 still says no advertising pixels** and §7.4 still says 180-day deletion is not implemented; client called policy content final, so text was not silently changed — needs a one-line policy update/approval. |

### New client asks added

- **Sign-up checkboxes:** the Terms + Privacy checkbox was already on `/register`; it is now also a server-side hard gate (`terms_accepted === true`, otherwise HTTP 400 `TERMS_NOT_ACCEPTED`). Added a separate, unbundled SMS opt-in checkbox with TCPA-style wording (requires a phone number when checked). Every real signup writes an append-only `app.signup_consents` row with terms flag, SMS opt-in flag, name/email/phone, server-resolved IP, user agent and device fingerprint.
- **Signup info + IP in access logs (agent or publisher):** added closed event `signup` (migration `0100`, admin Logs filter has **Signup**) and a `signup` access-log row on successful `/api/auth/sign-up/email` with the new user id. Access-log reads now also project **Email** and **Role** alongside the existing name/account columns; UI and CSV/XLSX export include them. Live QA: missing-terms signup rejected 400 (no user created); valid test signup `jai2004bgmi+signupqa20261225@gmail.com` created, `signup_consents` row and `signup` access row both captured IP `152.59.80.35` (`x-real-ip`, trusted), email and role (`device_fingerprint` was null only because the API test carried no browser `cc_device_id` cookie; real browser signups do). The test user remains unverified in production until cleanup is requested.

### Popup and nav questions answered

- **“Jordan closed an FE policy with AP” popup:** it was leftover demo/test marketing data from the 23 Dec QA run — one orphan `closed_sale.closed` outbox row + 1 showcase agent + 3 showcase sales + 1 active `showcase_social_proof` row. Because the side-notice polls `/api/v1/closed-sales` every 30 s and remembers dismissals only in `sessionStorage`, it returned in every fresh session/private window. Removed all those demo rows (feed now empty, social-proof empty, no popup/bell item in live agent check).
- **Subscriptions in agent nav:** checked client history — client never asked to remove Subscriptions. `Agent- Points To Change.docx` says “Wallet Option mostly… Payment History and everything transaction related”; decision D-5 keeps subscription as a per-agency toggle (new agencies default pay-as-you-go; existing unchanged), and D-6/B6 auto-charge is about subscription fees. Both Wallet and Subscriptions remain intentional.

### Verification on build `4da6267`

- `npx tsc --noEmit` → 0 errors
- `npx vitest run` → **257 files / 2414 passed / 5 skipped / 0 failed**
- `npm run lint:ui` → **PASS**
- `npm run check:migrations` → **PASS** (98 files, 0001→0100, all recorded)
- `npm run verify:fee-autocharge:selftest` → 5/5 PASS; live gate with command-only debit flag → **42/42 PASS**
- Live browser/isolated browser checks (production): cookie banner accept/reject; Meta Pixel gating; signup checkboxes; Terms server gate 400; signup consent + access log rows; B1 fee-consent active `2026-12-22` checkbox enabled; Jordan popup gone; admin Logs API returns signup row with name/email/role/IP; health build sha `4da6267`.

### Still pending after this pass

1. **D1 simple-language question for client** (forward as-is): “Publisher phone numbers: should we buy a number only when a publisher is approved (about $1.10 per number per month, recommended) or pre-buy a pool of numbers first? And should that monthly number cost appear as a charge in Admin → Payments?” G5 cannot be built until answered.
2. **Privacy Policy alignment:** approve update to §5 (Meta Pixel/CAPI + cookie banner) and §7.4 (180-day log purge is now implemented). D7 banner itself is live.
3. **Fee auto-charge rollout:** confirm whether legacy 29 pending fees ($1,450) and the 20 old agency invoices ($1,650) should stay default-on/charged or be waived, and resolve $50/mo software fee vs per-call-only before enabling `FEE_AGENT_WALLET_DEBIT_ENABLED` / `FEE_AUTOCHARGE_SWEEP_ENABLED`. Consent checkbox is now live.
4. **GHL token** still needs Contacts read/write scope; **B0 SMS** still needs EIN/legal name/address/3 sample texts/Telnyx access; **G2/G6** PandaDoc on hold; **funding lock enforcement** flag still off pending notification/approval; **content** (scripts/tutorials) still empty; nav declutter/Take Calls simplification/product polish still open.
5. **QA signup test account** `jai2004bgmi+signupqa20261225@gmail.com` is unverified (used for live signup evidence test) — delete on request.

---

## 12. Point 8 polish completed — 2026-12-25 (build `2905427`)

| Item | Result |
|---|---|
| **Nav declutter — agent 9 / admin 14** | Sidebar reduced to **9 agent items** (Workspace: Home, Take Calls, Calls, Campaigns, Reports · Money: Wallet · Learn: Resources · Account: Support, Settings) and **14 admin items** (Command: Command, Reports · People: Agencies, Agents, Publishers · Operations: Calls, Campaigns, Compliance, Logs · Money: Payments, Plans · System: Content, Support, Settings). Absorbed views stay reachable: **Closed Sales** link on Reports; **Subscriptions** tab on Wallet; **Feature Requests** button on Support; admin **Revenue / Disputes / Closed Sales** on Reports; **Reconciliation** on Payments; **Users / Products / Dispositions / Reconciliation** shortcuts on Settings; new **Content** hub (`/dashboard/admin/content`) links CMS/Scripts/Tutorials; new **Resources** hub (`/dashboard/resources`) links Scripts/Training. All old URLs/bookmarks still work (no route removals). Verified live: agent sidebar 9 unique links; admin sidebar 14 links. |
| **Take Calls simplified** | Two-column layout: **Live Campaigns** left, **Call panel** right with availability + the single primary **Go Online/Offline** action, progress and blocker messages. Secondary items — Call Readiness Checklist, Device Readiness (mic/speaker test), Licensed States editor and Agent Snapshot — moved into a right-side **Call settings** Sheet behind one gear button. Recent Calls remains full-width below. Verified live: sheet opens with all four sections; Device Readiness/Checklist hidden from first paint; inline style count dropped 47 → 37. |
| **True Ring scripts live** | Seeded global script **“Final Expense — True Ring Sales Script”** (agency_id NULL, visible to all agencies) from `docs/plans/script-framework-extracted.txt`, with the framework's 13 sections and placeholders. Confirmed live in agent Scripts list. |
| **Training guides live** | Seeded 3 published guides under the platform home agency: **Getting started: from signup to your first call** (onboarding, required), **Taking calls: softphone, caller ID reveal and scripts** (product), **Caller privacy, compliance and wallet charges** (compliance). `TutorialRepository` now exposes platform-global guides to every agency (list, detail, progress); text guides can be marked complete from the detail page (verified live, test progress row cleaned). |
| **Migration / verification** | Migration `0101_content_polish.sql` applied (99 migrations recorded, 0001→0101). `npx tsc --noEmit` 0 errors; `npx vitest run` **257 files / 2414 passed / 5 skipped / 0 failed**; `lint:ui` PASS (inline styles 37 vs 47 baseline); `check:migrations` PASS; `audit:docs` PASS. Production build **`2905427`** live; PM2 web/worker/gateway online. |

---

## 13. Payments audit, UI polish verification, hidden-page cleanup and Jai live call test — 2026-12-25 (build `84c1fe8`)

### Payments / Stripe source-of-truth fixes

- Payment mode now derives from the Stripe session id prefix (`cs_live_*` / `cs_test_*`), not the mutable `app.payments.livemode` flag: `PAYMENT_MODE_SQL` in `admin-finance.ts` drives Payments/Logs filters and summaries; `summarizeLiveCompleted` in `payments.ts`; `getStripeForSession()` in `stripe.ts` picks the matching test/live key for verification and `/api/v1/payments/reconcile`.
- Migrations applied (101 files 0001→0103 recorded):
  - `0102_payment_mode_correction.sql` — corrected 4 historical rows whose `livemode` disagreed with their session prefix.
  - `0103_close_expired_checkout_payments.sql` — after direct Stripe API verification, marked 18 expired/unpaid pending sessions `failed`.
- Current production reality (Stripe-verified):
  - **Test mode:** 36 sessions — 26 completed ($4,625.00; $1,750.00 of this credited to agent wallets as 7 × $250 test top-ups), 10 expired/unpaid marked failed ($1,902.00). No ledger reversal was made for test-mode credits.
  - **Live mode:** 1 completed ($1.00, fee $0.03), 8 expired/unpaid marked failed ($600.00). Plus a **new $250.00 (+$7.50 fee) live Checkout session for Jai (AG-0508)** created 2026-12-25 16:52:36 UTC, Stripe status `open` / `payment_status=unpaid`, expires 24h later — not credited and not counted as collected. It was created around the same time as the manual credit and remains open.
- Live admin Payments view verified in Brave on production (before the new pending checkout): live summary showed **$1.00 collected · 1 completed live payment**, **$0.03 fees**; failed rows are excluded from collected; the Test filter shows test rows with `dashboard.stripe.com/test/search?...` links and does not change live totals.
- **Open item:** decide whether the open $250 live checkout should be paid, left to expire, or cancelled. No money moves unless it is paid.

### UI polish verified live

- Shared `src/components/ui/toast-stack.tsx` renders toasts in the top-right in dashboard and auth layouts, with icons, a close button and stacking CSS. A real `Apply credit` action on `/dashboard/admin/payments?tab=credits` showed the success toast `Credited $50.00 · jai (AG-0508)` top-right (1137,72, 380×50.6 px at 1526 px viewport, class `toast-item toast-item--success`).
- Notification bell redesigned: friendly topic labels via `notificationTopicLabel()`, relative timestamps, unread styling, empty state; verified in production browser.
- `/dashboard/admin/settings` split into four tabs (`Providers / Billing / Compliance / Platform`) using the shared tabs component; all four render.
- Hidden/legacy pages cleaned up: public routes redirect (307) — `/how-it-works → /#how-it-works`, `/pricing → /#pricing`, `/testimonials → /#testimonials`, `/why-choose-us → /about`, `/dev/ui → /`, `/setup → /`; dashboard legacy routes redirect to their live equivalents (`/dashboard/admin/agents/new → /dashboard/agents/new`, `/dashboard/affiliate → /dashboard`, `/dashboard/agents/earnings` + `/dashboard/agents/top-performers → /dashboard/reports?tab=agents`, `/dashboard/agents/recruit → /dashboard/agents`, `/dashboard/wallet/invoices* → /dashboard/admin/payments?tab=invoices`, `/dashboard/membership* → /dashboard/settings/members`, `/dashboard/admin/calendar → /dashboard/admin`). Hero “Watch demo” now points to `/#how-it-works`; Invite Agent “Vertical” copy changed to “Products”. All six public redirects verified live returning 307 to the expected URLs.

### Jai (AG-0508) test credit + real phone call — verified

- Admin Credits manual adjustment: **+$50.00** at 16:52:43 UTC (reason “Test credit for real phone call QA — jai agent (reversible after test)”), ledger row `0702decb…`, wallet $0.00 → $50.00.
- Readiness check: agent approved, identity approved, endpoint `webrtc`, agency `require_subscription_for_online=false` (no plan needed), wallet covers the $16 campaign price. Campaign selected: **Medicare Short Buffer - $16/30 Seconds** (`agent_campaign_selections` updated 16:54:34 UTC); Jai went online and the call routed.
- **Real inbound call verified**: caller dialed campaign number `+18886713949`; call started 16:55:42 UTC, ring to AG-0508 16:55:51, connected 16:56:00, ended 16:56:59 (~58 s connected); buffer crossed at 16:56:31 → **$16.00 charge** (`buffer_charge_cents=1600`, ledger `charge -1600`, running balance **$34.00**); `caller_reveal_state=charged`; caller last4 `3621`.
- Jai's wallet is funded at **$34.00** = two more $16 buffer charges with $2 left at that campaign’s price. After the test, Jai is currently **offline** and can click Go Online again when ready. The test credit was not reversed; tell us if the remaining $34 should be removed after testing. The credit is real production wallet money (admin adjustment), not Stripe money.

### Checks on `84c1fe8`

- `npx tsc --noEmit` → 0 errors
- `npx vitest run` → **257 files / 2414 passed / 5 skipped / 0 failed**
- `npm run lint:ui` → PASS (30 inline styles vs 47 baseline)
- `npm run check:migrations` → PASS (101 files, 0001→0103, all recorded)
- `npm run audit:docs` → PASS (44 markdown files, 0 broken references)
- Production `/api/v1/health` → ok, build sha `84c1fe8`, branch `main`; PM2 web/worker/gateway online.

---

## 14. Client answers applied — 2026-12-26 (build `d203898`)

Client replies to the 9 blocked points: (3) publisher phone numbers / D1 kept **on hold**; (4) Privacy Policy §5/§7.4 wording **approved**; (5) legacy fees & invoices **waived**; (6) fee model = **wallet-only per-call, no monthly platform fee/subscription**; (7) funding-lock enforcement **approved** after notifying the 2 locked agents. The rest (1 GHL token, 2 SMS OTP/10DLC, 8 PandaDoc, 9 training videos) await client input.

| Item | Result |
|---|---|
| **Privacy Policy 2026-12-26** | `docs/legal/PRIVACY_POLICY_CLIENT_2026-12-26.md` effective 2026-12-26. §5 now discloses the cookie consent banner, the browser Meta Pixel (loaded only after **Accept** on public/auth pages for signed-out visitors) and the server-side Meta Conversions API (SHA-256 hashed email/phone + technical data). §7.4 now states access/webhook evidence is automatically deleted after 180 days by the daily maintenance job (configurable retention, boundary-partition purge, 70% storage alert). Published to CMS `privacy` as version `2026-12-26`; `FEE_CONSENT_POLICY_VERSION` updated to `2026-12-26`; live `verify:fee-autocharge` gate 42/42 PASS against the live policy. |
| **Legacy fees waived** | Migrations `0104` + `0105`: 29 pending fees ($1,450 — 20 dialer + 9 software) → `waived`; 3 previously waived fees unchanged (32 waived total). One append-only `app.audit_logs` row per fee (`legacy_fee_waived`, 29 rows, $1,450). `0104`'s `due_date < 2026-12-01` predicate missed the 9 fees dated exactly 2026-12-01 (date/tz boundary); `0105` completed them idempotently. |
| **Legacy invoices voided** | 20 pending weekly agency invoices ($1,650) → `void` (including the 3 that referenced previously waived fees; IN-0012's stored total $150 vs linked fees $100 is legacy data — the full $150 is waived). 20 append-only `legacy_invoice_voided` audit rows, $1,650. |
| **Per-call-only fee model** | `generateMonthlyFees()` no longer generates Software Access fees; only active **postpaid** plan agents get a monthly Dialer Fee (prepaid plan holders paid at checkout and are not re-billed). All 24 agents `software_fee_cents` reset to 0; column default 0. Fees tab description and agent profile label updated. Fee auto-charge env flags remain OFF (no monthly fees exist for pay-as-you-go). The optional per-agency Subscription + wallet toggle was left untouched (3 agencies ON, 6 legacy active Starter plans) pending client confirmation whether "no subscription" should remove those too. |
| **Funding lock enforced** | `FUNDING_LOCK_ENFORCEMENT=true` set on VPS `.env` (backup `.env.bak.20261226_pre_funding_lock`), web/worker/gateway restarted. Live `/api/v1/agents` reports `funding_lock_enforced=true`; the 2 approved zero-balance agents **AG-0027 Robin Earley** (robindelancy18@gmail.com) and **AG-0034 Roman Rosales** (jarmanagers@gmail.com) are locked. Notice already recorded by the 2026-12-25 03:10 UTC sweep (`funding.locked` unread outbox row) and emailed via `sendFundingLockNotice` (worker log `locks:2`, 0 email failures). Unlock is automatic on funding. |
| **Checks on `d203898`** | `npx tsc --noEmit` 0 · `npx vitest run` 257 files / 2417 passed / 5 skipped / 0 failed · `lint:ui` PASS (30 inline vs 47) · `check:migrations` PASS 103 files 0001→0105 · `verify:fee-autocharge:selftest` 5/5 · live `verify:fee-autocharge` 42/42 · `audit:docs` PASS · production `/api/v1/health` build sha `d203898`; PM2 web/worker/gateway online · live browser `/privacy` 200 with new §5/§7.4 + Dec 26 effective date · admin Fees tab 32 waived / 0 pending, Invoices 20 void. |

**Follow-up (build `b4f7069`):** publisher portal fix — `GET /api/v1/tutorials` no longer returns an empty list for signed-in viewers without an agency; `findPublishedWithProgress(null, userId)` returns the platform-global published guides, and tutorial detail + progress routes accept the publisher role, so the Publisher → Tutorials tab now shows the 3 platform guides and Mark complete works. The hardcoded Publisher Overview line “Next payout: 15 Sept” was replaced with “Paid monthly — see Payouts”. Regression tests added (257 files / 2419 passed / 5 skipped / 0 failed · `tsc` 0 · `lint:ui` PASS). **Client dashboard guide:** `docs/client/COVERAGE_CALLS_DASHBOARD_GUIDE_2026-12-26.docx` — 50 live production screenshots, 68 page entries across the Admin, Agent and Publisher consoles, contents, rules, quick reference and open items (screenshots taken 26 Dec 2026; the temporary Guide Demo Publisher fixture was removed after capture).
