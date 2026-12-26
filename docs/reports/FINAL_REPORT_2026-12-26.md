# Coverage Calls — Final Project Report

**Date:** 26 December 2026
**Platform:** https://coveragecalls.com · live production build **`b4f7069`** (branch `main`)
**Prepared for:** Leads MKTG LLC — Coverage Calls
**Status:** Core platform **complete and live**. Remaining items are client inputs/credentials and a small set of optional polish items.

---

## 1. Executive summary

| Area | Result |
|---|---|
| Core task list | **53 / 55 core tasks complete (96%)**; Phase F complete; the 2 unclosed core tasks are **B0** (SMS OTP / 10DLC — blocked on client paperwork) and **D6 rollout** (fee auto-charge flags deliberately remain **OFF** after the client chose wallet-only per-call billing — there is no monthly platform fee to auto-charge) |
| Phase G deferred integrations | **G1 Didit identity — shipped** (live, webhook verified, sandbox flow tested); **G3 Meta Pixel + Conversions API — shipped** (browser Pixel gated on cookie consent; server CAPI hashed); **G4 GoHighLevel sync — code deployed, disabled pending a Contacts-scope token**; **G2/G6 PandaDoc — on hold**; **G5 publisher provisioning — on hold (D1)** |
| Consoles live | Admin console (14 sidebar items), Agent / Agency-head console (9 items), Publisher portal (6 items) — all three verified in the live browser on 26 Dec 2026 |
| Database | **103 migrations applied**, `0001 → 0105` (0094 and 0096 reserved for Phase G); all recorded in `public.schema_migrations` |
| Automated checks | `tsc --noEmit` **0 errors** · `vitest` **257 files / 2419 passed / 5 skipped / 0 failed** · `lint:ui` **PASS** (30 inline styles vs 47 baseline) · `check:migrations` **PASS** · `audit:docs` **PASS** |
| Money / evidence live gates | `verify:fee-autocharge` **42/42 PASS** (26 Dec, command-only flag, all writes rolled back) + selftest **5/5**; previous live gates on record: `verify:money` 40/40, `verify:money:replay` 42/42, `verify:credits` 43/43, `verify:reconciliation` 29/29, `verify:consent-rls` 53/53, `verify:access-log` 33/33, `verify:webhook-log` 64/64, `verify:admin-logs` 35/35, `verify:agent-360` 44/44 |
| Latest client decisions (26 Dec) | Privacy Policy §5/§7.4 **approved & published (2026-12-26)** · legacy fees & invoices **waived** ($1,450 + $1,650) · **per-call-only** fee model (no monthly Software Access fee) · **14-day funding lock enforcement ON** · publisher numbers (D1) **on hold** |
| Client deliverable | **`docs/client/COVERAGE_CALLS_DASHBOARD_GUIDE_2026-12-26.docx`** — 50 live production screenshots, 68 page entries across all three consoles, ~9,600 words, 17 tables |
| Post-report clean-up (26 Dec) | **Test-mode wallet credits removed:** 7 canonical debit adjustments totalling **–$1,734.00** (the 7 × $250 test top-ups = $1,750, of which $16.00 had already been spent on a call) → ledger **33 rows · 146,360 cents ($1,463.60)**; **QA signup test account deleted** (user + credential + 1 signup-consent row; append-only signup access-log row retained); report updated per client instruction |
| Production health | `/api/v1/health` → `ok`, build sha `b4f7069`, branch `main`; PM2 `web`, `worker`, `gateway` all **online** |

**Bottom line:** all agreed platform phases and the 26 December client decisions are implemented, tested and deployed. Nothing is blocked on engineering alone — the remaining items need client paperwork, credentials or confirmations (section 10).

---

## 2. Platform scope delivered

**Stack:** Next.js 16 (App Router) + PostgreSQL (shared production database) + Redis + pg-boss worker + Socket.IO realtime gateway, deployed on the VPS with PM2 (web on :30001, worker, gateway) and nginx. Integrations: Telnyx (voice + WebRTC softphone, SMS OTP ready), Retreaver (publisher tracking / routing), Stripe (live mode), SMTP email, Didit (identity), Meta Pixel + Conversions API, GoHighLevel (code complete, pending token), Supabase Storage for CMS uploads.

**Three role-based consoles:**

- **Admin Console** — Command overview, Reports, Agencies, Agents + Agent 360, Publishers, Calls, Campaigns, Compliance, Logs, Payments (Payments / Fees / Credits / Ledger / Invoices tabs + Reconciliation), Plans, Content hub (CMS, Scripts, Tutorials), Support, Settings (Providers / Billing / Compliance / Platform tabs + Users / Products / Dispositions / Reconciliation shortcuts), Closed Sales, Revenue, Disputes.
- **Agent / Agency-head Console** — Home setup checklist, Take Calls (two-column Live Campaigns + Call panel with Call settings Sheet), Calls, Campaigns, Reports, Wallet (Balance / Payment history / Subscriptions), Subscriptions, Resources hub, Scripts, Training, Support (+ Feature Requests), Settings, Identity, Notifications, Closed Sales, Onboarding.
- **Publisher Portal** — Overview, Campaigns, Calls, Payouts, Tutorials, Settings, tracking links (`/t/<affid>?cid=<campaignId>`), Retreaver details.

**Core flows live:** public site → signup with Terms + SMS consent evidence → email/identity verification → wallet top-up or optional plan → Go Online gate (approval, identity, funding, device test, live campaign, licensed states, WebRTC) → inbound routing (Retreaver ping/post or Telnyx) → browser softphone → buffer-crossing atomic caller-ID reveal + per-call wallet charge → disposition/lead/invoice → wallet ledger, reconciliation, reports, logs, Agent 360, payouts.

---

## 3. Phase-by-phase delivery (Phases 0 → F + G)

| Phase | Name | Status | Highlights |
|---|---|---|---|
| 0 | Design System | ✅ Done | Tokens, UI primitives, shared components, theme system |
| 0.8 | Codemod + theme hardening | ✅ Done | Dashboard converted to shared primitives; light/dark theme hardened |
| 0.9 | Calls loop fix + sidebar declutter + light/dark | ✅ Done | Calls loop fixes, navigation cleanup, theme QA |
| A | Declutter | ✅ Done | Signup/first-run cleanup, Products replacing Skills, public content cleanup |
| B | Signup + First-Run | 🟡 **B1–B5 done & verified; B0 blocked on 10DLC data** | Setup checklist, phone-OTP code, Telnyx messaging adapter, onboarding bookings, responsive sheet a11y; e-mail verification enforced; SMS OTP code complete and tested — live sending awaits client EIN/legal name/address/3 sample texts/Telnyx access |
| C | Calls Hub | ✅ C1–C7 done & verified | Calls hub tabs (All Calls / Leads / Recordings), filters + saved views, exports, caller reveal gate, **C7 atomic buffer-crossing caller-ID charge** (one wallet charge at campaign price, blocked when short, free when plan-covered, audited) |
| D | Money | 🟡 **D1–D5, D7, D8 done & verified; D6 slice 1 + slice 2 code-complete** | Single-pot wallet with append-only ledger & running balance; pool retired; audited admin credits incl. bulk CSV; ledger reconciliation; payments tabs; fee consent evidence + canonical `chargeAgentFee()` + hourly sweep + 42-check live gate; 14-day funding lock (D8) — enforcement switched ON 26 Dec 2026 |
| E | Logs & Agent 360 | ✅ **E1–E5 done** | Access evidence, webhook evidence (two-dimensional redaction), Admin Logs centre (Access / Webhooks / Payments / Calls), **Agent 360** six-tab view with risk signals, 180-day purge + partition maintenance + storage guard (migrations 0081, 0082, 0097, 0098) |
| F | Reports + Polish | ✅ **F1–F7 done & verified** | Five-tab Reports host with canonical service and exports; training surface; empty states; per-file UI lint gate; **Closed Sale** contract/feed/toast/side notice/leaderboard with no timestamps; marketing showcase with opt-in public projection; mobile + public content polish |
| G | Deferred integrations | 🟡 **G1 + G3 shipped; G4 code-complete; G2/G5/G6 on hold** | G1 Didit verification (live + webhook verified + sandbox flow tested, Compliance queue/override); G3 Meta Pixel + CAPI (consent-gated browser Pixel + hashed server CAPI, launch events); G4 GHL sync code + migration 0095 + worker retry job deployed, awaiting Contacts-scope token; G2/G6 PandaDoc on hold; G5 publisher provisioning on hold pending D1 |

---

## 4. Change log — 25 December 2026

**Applied client answers (earlier pass):**
- **B1** — fee-consent policy approved and enabled in production; agent wallet consent checkbox became active (policy version later bumped to 2026-12-26 on 26 Dec). Live `verify:fee-autocharge` gate passed 42/42 (rolled back) after fixing an ambiguous `$4::text` cast in the canonical fee-charge audit insert (`fee-autocharge.ts`).
- **B4** — caller-ID charge confirmed; implementation matches the confirmed rule (one wallet charge per call at campaign price after buffer; blocked if short; plan-covered calls free).
- **B5** — two old disabled-pool allocations ($250 × 2) moved to agents AG-0025 / AG-0026 via audited admin Credits (agency pot $500 → 0; each agent $250 → $500; ledger total unchanged at that point).
- **B6** — fee auto-charge payer = agent wallet confirmed.
- **D7** — cookie consent banner on public/auth pages; Meta Pixel gated until explicit **Accept**; choice stored in localStorage + `cc_marketing_consent` cookie.

**New signup consent & evidence (migration `0100_signup_consents_and_signup_event.sql`):**
- Separate unbundled SMS opt-in checkbox + server-side Terms hard gate on `/register` (`TERMS_NOT_ACCEPTED` 400).
- Append-only `app.signup_consents` row per real signup (terms flag, SMS opt-in, name/email/phone, server IP, user agent, device fingerprint).
- New closed access-log event `signup`; Admin Logs filter/display/export include Signup + Email/Role.
- QA verified live: missing-terms signup 400 (no user created); valid test signup wrote consent + access-log row with IP `152.59.80.35` (x-real-ip trusted), email and role.

**Data & content cleanup / polish:**
- Removed leftover demo “Jordan closed an FE policy with AP” data (1 orphan outbox row, 1 showcase agent, 3 showcase sales, 1 social-proof row) — side notice/feed now empty.
- **Nav declutter:** agent sidebar → **9 items**, admin sidebar → **14 items**; absorbed links stay reachable (Reports → Closed Sales/Revenue/Disputes; Wallet → Subscriptions tab; Support → Feature Requests; Payments → Reconciliation; Settings → Users/Products/Dispositions/Reconciliation; new Content and Resources hubs).
- **Take Calls simplified:** two-column Live Campaigns + Call panel; Call Readiness Checklist, Device Readiness, Licensed States and Agent Snapshot moved into a right-side **Call settings** Sheet behind one gear.
- **Content seeded (migration `0101_content_polish.sql`):** global **“Final Expense — True Ring Sales Script”** (13 sections, placeholders) + **3 published training guides** (onboarding, product, compliance) exposed platform-wide; text guides can be marked complete.
- **Hidden/legacy routes** redirect (307) to live pages: `/how-it-works`, `/pricing`, `/testimonials`, `/why-choose-us`, `/dev/ui`, `/setup`, legacy dashboard earnings/top-performers/recruit/invoices/membership/calendar/affiliate/agents-new.
- Shared top-right toast stack; redesigned notification bell (friendly labels, relative times, empty state); `/dashboard/admin/settings` split into Providers / Billing / Compliance / Platform tabs; HeroV5 copy updates; “Vertical” → “Products”.

**Payments / Stripe source-of-truth fixes (migrations `0102` + `0103`):**
- Payment mode now derives from the Stripe session id prefix (`cs_live_*` / `cs_test_*`) via `PAYMENT_MODE_SQL` in `admin-finance.ts`, `summarizeLiveCompleted`, `getStripeForSession`; no longer trusts the stale `livemode` flag.
- `0102_payment_mode_correction.sql` corrected 4 historical rows; `0103_close_expired_checkout_payments.sql` marked 18 Stripe-verified expired/unpaid pending sessions `failed`.
- Verified live: test mode 36 sessions (26 completed $4,625; 10 failed $1,902); live mode 1 completed $1.00 + $0.03 fee; failed rows excluded from collected; Payments summary clean; test filter links to Stripe test search.

**Earlier 25 Dec pass (recovered commits + `bb5cda2`):**
- Didit webhook secret configured on the VPS from the client’s existing Didit webhook destination; signed Didit webhook accepted; agent identity gate operational.
- `TRUSTED_PROXY_HEADER=x-real-ip`, random `DEVICE_FINGERPRINT_SECRET`; new access rows carry real IPs and device fingerprints; wallet export shows IP with trusted marker.
- `logs.retention_days=180`, `logs.storage_budget_bytes=1 GiB` in `app.system_settings`; storage guard armed.
- Meta Pixel + CAPI configured on VPS (Pixel `2525335971206879`, CAPI token, graph v21.0); browser Pixel verified in a clean Chromium context; server CAPI test event accepted by Meta (`events_received:1`); browser kill-switch `NEXT_PUBLIC_META_PIXEL_ENABLED`.
- GHL sync code + migration `0095_integration_sync_log` deployed; VPS env has API key + location id, `GHL_SYNC_ENABLED` OFF because the supplied token returns 401 “not authorized for this scope” on Contacts.
- Fixes: Calls Billing column; Products route exposure to agents redirected; Scripts empty-state copy; Skills → Products labels; first-run verticals modal removed; ping evaluator uses shared 100¢ unpriced fallback; Calls buffer filter uses shared `>=` boundary; wallet Payment history + export; Go Online live test with temporary fixtures (cleaned up).

**Jai live call test (25 Dec):**
- Admin credit **+$50.00** to `jai2004bgmi@gmail.com` (AG-0508) at 16:52:43 UTC (reason: reversible test credit; ledger row `0702decb…`).
- Real inbound call to campaign number `+18886713949` (Medicare Short Buffer — $16/30s): started 16:55:42, rang 16:55:51, connected 16:56:00, ended 16:56:59 (~58 s); buffer crossed 16:56:31 → **$16.00 charge**, running balance **$34.00**, caller reveal state `charged`.
- Success toast `Credited $50.00 · jai (AG-0508)` verified top-right in production Brave; Jai left offline with $34 wallet balance; test credit not reversed.

---

## 5. Change log — 26 December 2026 (final client decisions)

### 5.1 Privacy Policy §5 / §7.4 — approved → published as version `2026-12-26`

| Item | Detail |
|---|---|
| Legal document | New **`docs/legal/PRIVACY_POLICY_CLIENT_2026-12-26.md`** — effective and last updated **26 December 2026** (supersedes the 2026-12-22 version) |
| §5 — Cookies, Browser Storage and Advertising Measurement | Discloses the cookie consent banner (`Accept` / `Reject non-essential`), the first-party `cc_marketing_consent` choice (180 days), the **Meta Pixel** (browser-side, loads only after explicit Accept, public/sign-up pages, signed-out visitors only) and the **Meta Conversions API** (server-side conversion events Lead / CompleteRegistration / Purchase using SHA-256 hashed email/phone plus technical data such as IP, user agent, browser/click identifiers, event value and currency). States signed-in dashboard users are not tracked by the browser pixel and that no optional script loads before Accept |
| §7.4 — Access and Webhook Evidence | States that access and webhook evidence is automatically deleted after **180 days** by a daily maintenance process; retention is configurable by the platform administrator; the job drops old partitions and purges the boundary partition; storage usage is monitored against a configured budget with a **70% alert** |
| CMS publication | `app.cms_sections` slug `privacy` updated atomically via migration `0104`: `content = { body, policy_version: "2026-12-26" }`, `updated_at = now()`, active unchanged |
| Server alignment | `src/domain/fee-consent.ts`: `FEE_CONSENT_POLICY_VERSION = "2026-12-26"` (was `2026-12-22`), `FEE_CONSENT_POLICY_APPROVED = true`; comment updated. Agent wallet consent checkbox now shows policy version `2026-12-26` |
| Live verification | `https://coveragecalls.com/privacy` returned 200 and rendered the new §5/§7.4 text, effective date **December 26, 2026**, in a real browser; `verify:fee-autocharge` precondition confirmed `cms=2026-12-26 server=2026-12-26` and `FEE_CONSENT_POLICY_APPROVED true` |

### 5.2 Legacy fees & invoices — waived

| Item | Detail |
|---|---|
| Fees waived | **29 pending legacy fees = $1,450** (20 Dialer @ $50 = $1,000; 9 Software Access @ $50 = $450) → status `waived`. All fee rows are now waived: **32 waived** (23 dialer + 9 software, $1,600 total) and **0 pending** |
| Invoices voided | **20 pending legacy weekly agency invoices = $1,650** → status `void`; 0 pending invoices remain. (Includes the 3 invoices linked to previously waived fees; IN-0012 stored total $150 vs linked $100 is legacy data — the full $150 was voided) |
| Migrations | `0104_client_decisions_2026_12_26.sql` waived fees due before 2026-12-01 and voided pending invoices created before 2026-12-08; its date predicate missed the 9 fees dated exactly 2026-12-01 (date/timezone boundary), so `0105_complete_legacy_fee_waiver.sql` completed all pending fees due on or before 2026-12-01, idempotently |
| Audit evidence | One append-only `app.audit_logs` row per item, written in the same statement as the update: **`legacy_fee_waived` ×29 ($1,450)** and **`legacy_invoice_voided` ×20 ($1,650)**, actor `admin@coveragecalls.com`, source `client_decision_2026-12-26`, reason text and original amounts/due dates/invoice ids in metadata |
| Wallet impact | **None** — the ledger was not touched by the waivers (26 rows / 319,760 cents before and after) |
| Live verification | Admin → Payments → Fees: **32 filtered fees, all waived, no pending**; Invoices: 20 void; audit counts match ($145,000 + $165,000) |

### 5.3 Fee model — per-call only (wallet only, no monthly platform fee)

| Item | Detail |
|---|---|
| Monthly generator | `src/server/services/agent-fees.ts` → `generateMonthlyFees()` rewritten: no monthly **Software Access** fee is ever generated. Only active **postpaid** plan agents receive a monthly **Dialer Fee** (plan price). The query now selects the latest active plan with remaining allowance via a `LATERAL` join returning `price_cents` and `billing_type`; prepaid plan holders (paid at Stripe checkout) are not re-billed |
| Agent fees data | Migration `0104`: all agent rows reset `software_fee_cents = 0` (24 rows incl. deleted; 0 non-zero remaining) and the column default changed to `0` |
| UI copy | Admin → Payments → Fees description: “Per-call only: pay-as-you-go agents pay per call from their wallet and are not charged a monthly Software Access fee. Postpaid plan agents: Dialer Fee (plan price)…”; Agent profile field relabelled **“Software Access (legacy)”** / “not charged (per-call only)”; worker schedule comment updated |
| Tests | `src/server/services/agent-fees.test.ts` candidate-gate tests rewritten (5 cases): postpaid plan generates a Dialer Fee; pay-as-you-go never generates a Software Access fee; prepaid plan holder not re-billed; zero-amount postpaid skipped; NULL-agency/soft-deleted excluded |
| Env flags | `FEE_AGENT_WALLET_DEBIT_ENABLED` and `FEE_AUTOCHARGE_SWEEP_ENABLED` remain **OFF** — under pay-as-you-go there are no monthly fees to auto-charge. `.env.example` documents both plus `FUNDING_LOCK_ENFORCEMENT` |
| Subscription mode | Left untouched and documented as open for confirmation: **3 agencies** currently have `require_subscription_for_online = true` and **6 legacy active Starter Platform Access plans** remain (AG-0002, AG-0003, AG-0007, AG-0013, AG-0025, AG-0026). The Plans page and optional per-agency “Subscription + wallet” toggle remain available |

### 5.4 Funding lock — enforcement switched ON after notification

| Item | Detail |
|---|---|
| Environment | VPS `/var/www/call-center/.env` → appended **`FUNDING_LOCK_ENFORCEMENT=true`** (backup `.env.bak.20261226_pre_funding_lock`, permissions kept `600 root:root`); `web`, `worker`, `gateway` restarted |
| Notification of the 2 locked agents | Already sent by the **2026-12-25 03:10 UTC** daily funding sweep: unread **`funding.locked`** notice in `app.outbox` for each agent (“Locked — add funds to unlock automatically.”, href `/dashboard/wallet/agent`) plus **`sendFundingLockNotice`** email. Worker log: `{"event":"funding_locks_swept","scanned":9,"warnings":0,"locks":2,"unlocks":0}`; zero `[email] send failed` entries |
| Locked approved agents | **AG-0027 Robin Earley** (`robindelancy18@gmail.com`, Coverage Calls Public Leads, 0 balance, 74.6 days since clock start) and **AG-0034 Roman Rosales** (`jarmanagers@gmail.com`, 0 balance, 42.3 days). Both are the only approved locked agents; unlock is automatic on any funding (top-up / transfer / manual credit) |
| Live verification | `GET /api/v1/agents` (admin session) returned **`funding_lock_enforced: true`** for every row, with `funding_locked: true` on AG-0027 and AG-0034; outbox notice rows present with `dispatched_at = null` (unread) and matching user emails |
| Other points | **D1** (publisher phone numbers) kept **on hold**; points 1 (GHL token), 2 (SMS OTP/10DLC) and 8 (PandaDoc) left for client input |

### 5.5 Publisher portal fixes (build `b4f7069`)

- **Publisher → Tutorials was empty** because `GET /api/v1/tutorials` returned `[]` whenever a signed-in user had no agency (publisher accounts). Fixed:
  - `src/server/repositories/tutorials.ts` — `findPublishedWithProgress(agencyId: string | null, userId)`; null agency matches only platform-global guides in SQL.
  - `src/app/api/v1/tutorials/route.ts` — managers with an agency keep full list; everyone else (agents, publishers, no-agency viewers) gets published guides with progress via `agencyId ?? null`.
  - `src/app/api/v1/tutorials/[id]/route.ts` — GET accepts the publisher role (and no-agency viewers) so guide detail opens.
  - `src/app/api/v1/tutorials/[id]/progress/route.ts` — removed the “Agency required” gate so no-agency viewers can mark platform-global guides complete; `findById` with undefined agency matches platform-global rows only.
  - Regression tests added in `src/app/api/v1/tutorials/route.test.ts` and `src/app/api/v1/tutorials/[id]/progress/route.test.ts` → full suite **2419 passed**.
- **Publisher Overview stale copy:** hardcoded “Next payout: 15 Sept” in `src/app/dashboard/publisher/page.tsx` replaced with **“Paid monthly — see Payouts”**.
- Live verification: publisher tutorials API returns **3** platform guides; Publisher → Tutorials lists all three; tutorial detail renders and Mark complete works. Build `b4f7069` deployed to production (health sha matches).

### 5.6 Client dashboard guide (documentation deliverable)

**`docs/client/COVERAGE_CALLS_DASHBOARD_GUIDE_2026-12-26.docx`** — 3.28 MB, ~9,600 words, **50 live production screenshots**, 68 page entries, 17 tables:
- Cover, “About this guide” + sample-data note, contents table.
- Getting started: sign-in (with cookie banner), cookie choices, the three consoles, common controls, menu structure.
- What changed on 26 Dec 2026 (privacy, waivers, per-call-only model, funding lock ON).
- **Admin console**: Command, Reports, Agencies, Agency details, Agents, Agent 360, Publishers, Calls, Campaigns, Compliance, Logs, Payments (Payments / Fees / Credits / Ledger / Invoices tabs), Reconciliation, Plans, Content, CMS, Support, Settings, Closed Sales, Revenue + folded-page map.
- **Agent console**: Home, Take Calls + Call settings sheet, Calls, Campaigns, Reports, Wallet, Subscriptions, Resources, Scripts, Training, Support, Settings, Identity, Notifications, Closed Sales, Onboarding.
- **Publisher console**: Overview, Campaigns, Calls, Payouts, Tutorials (+ guide detail), Settings, tracking-link/attribution explanation.
- Key rules & money (caller-ID reveal & charge, wallet/ledger, 14-day funding lock, fees, Didit, logs/privacy, notifications); Quick reference (URLs, navigation map, 16-term glossary, help); Open items page.
- Screenshots captured from https://coveragecalls.com on 26 Dec 2026 in Playwright Chromium (1440×900, light theme) using: admin session, AG-0013 “Test Live Calls” agent account, and a temporary demo publisher PB-0025. **The temporary publisher fixture was deleted after capture** (4 `campaign_publishers` links, publisher row, sessions, account, user; verified 0 residual rows).
- Structural audit: 50 inline shapes (49 media, admin-command used on cover + section 3.1), 17 tables, 9 H1 sections, 68 H2, valid OOXML parts; footer fields for page X of Y; running header; hyperlinked URLs.

### 5.7 Post-report clean-up — 26 December 2026 (client instruction)

| Item | Detail |
|---|---|
| Test-mode credits removed from agent wallets | The 7 Stripe **test-mode $250 top-ups** (7 × 25,000¢ = **$1,750.00**) credited to agent wallets on 24 Sep – 12 Oct 2026 were reversed with 7 canonical admin wallet **debit** adjustments (`manual_adjustment`, idempotency `test_credit_removal_20261226_<AG-code>`, one `wallet_adjustment` audit row per debit, total **–173,400¢ = –$1,734.00**): **AG-0002** −$250.00 (leaves $2.00 non-test funds), **AG-0003** −$250.00, **AG-0007** −$250.00, **AG-0013** −$250.00, **AG-0025** −$250.00 (leaves the $250.00 B5 credit), **AG-0026** −$250.00 (leaves the $250.00 B5 credit), **AG-0022** −$234.00 (balance → $0.00; its full $250 test credit less $16.00 already spent on a 15 Oct 2026 call charge that had already left the wallet). No wallet went negative. Six debits were applied through `POST /api/v1/admin/credits` with the admin session (audit IP trusted `x-real-ip`); the 7th (AG-0022 — the agent is soft-deleted, so the admin Credits API cannot resolve it as a target) was applied through the same canonical `applyWalletAdjustments()` service with explicit ids. Ledger after: **33 rows · 146,360 cents ($1,463.60)**; 7 audit rows `wallet_adjustment` total **–$1,734.00**. |
| Agent balances after | AG-0002 **$2.00** · AG-0025 **$250.00** · AG-0026 **$250.00** · AG-0508 **$34.00** (Jai’s live test credit, left as-is) · AG-0003, AG-0007, AG-0013, AG-0022 **$0.00**. Because funding-lock enforcement is ON, the three now-zero approved agents **AG-0003, AG-0007 and AG-0013** compute as funding-locked alongside AG-0027 and AG-0034 until they receive funding — unlocking is automatic on any top-up, transfer or admin credit. |
| QA signup test account deleted | `jai2004bgmi+signupqa20261225@gmail.com` (id `mdh6k6A1Hp9tVpX3zDl6QUp2n9ZbSdPe`, unverified) deleted: user row + its credential `account` row (cascade) + its 1 `app.signup_consents` row removed; total user accounts **27 → 26**, `signup_consents` **1 → 0**. The append-only `signup` access-log row remains as evidence (cannot be deleted by design). |
| Report edits | Client-requested edits applied: the waiting-on-client list, confirmations, small-polish list and decisions register were trimmed as instructed; the test-mode credits confirmation is removed from open items because it is now completed above. |

---

## 6. Database & migration register (recent additions)

| Migration | Purpose | Effect / evidence |
|---|---|---|
| `0100_signup_consents_and_signup_event.sql` (25 Dec) | Signup consent evidence + signup access-log event | `app.signup_consents` append-only table; `signup` added to closed access-log event vocabulary; admin Logs filter |
| `0101_content_polish.sql` (25 Dec) | Content seeds | Global True Ring Final Expense script + 3 published platform training guides |
| `0102_payment_mode_correction.sql` (25 Dec) | Payment mode source of truth | Corrected 4 payment rows whose `livemode` disagreed with the Stripe session id prefix |
| `0103_close_expired_checkout_payments.sql` (25 Dec) | Pending checkout cleanup | Marked 18 Stripe-verified expired/unpaid pending sessions `failed` |
| `0104_client_decisions_2026_12_26.sql` (26 Dec) | Privacy + waivers + fee model | Published Privacy Policy body/version 2026-12-26; reset `software_fee_cents = 0` + default 0; waived 20 fees ($1,000) + voided 20 invoices ($1,650) with 40 audit rows |
| `0105_complete_legacy_fee_waiver.sql` (26 Dec) | Complete 0104 waiver | Waived remaining 9 pending fees due 2026-12-01 ($450) with 9 audit rows → 29 fees / $1,450 total |

**Migration status:** 103 files, `0001 → 0105` (0094, 0096 reserved for Phase G) — `check:migrations` PASS, all 103 recorded in `public.schema_migrations`.

---

## 7. Deployment & configuration

**Production VPS:** `45.132.242.23` · app at `/var/www/call-center` · PM2 processes `web` (`npm run start -- -p 30001`), `worker` (`tsx src/worker/index.ts`), `gateway` · nginx site `coverage` → https://coveragecalls.com · deploy sequence: `git pull --ff-only origin main` → `npm run migrate` → `npm run build` → `pm2 restart web worker gateway` → check `/api/v1/health` and PM2.

**Build / commit timeline (latest):**

| Build / commit | Date | Content |
|---|---|---|
| `bb5cda2` | 25 Dec | Recovered commits + finished pass (Didit secret, IP/fingerprint, log budget, Meta Pixel/CAPI, GHL sync code, fixes) |
| `4da6267` | 25 Dec | B1/B5/B6/D7 + signup consents/access logs (0100) + fee-audit cast fix; `verify:fee-autocharge` 42/42 |
| `2905427` | 25 Dec | Nav declutter 9/14, simplified Take Calls + settings Sheet, True Ring script + tutorials (0101) |
| `84c1fe8` | 25 Dec | Top-right toasts, redesigned bell, tabbed admin settings, payment mode fixes (0102/0103), hidden-page redirects, live call test |
| `d203898` | 26 Dec | Client decisions: Privacy Policy 2026-12-26, legacy fee/invoice waiver (0104/0105), per-call-only fee model |
| `c48ba0c` | 26 Dec | Docs update (PROGRESS, README, alignment report) |
| **`b4f7069`** | 26 Dec | **Current live build** — publisher tutorials fix + stale next-payout copy |
| `a88c505` | 26 Dec | Docs: client dashboard guide + fix notes |

**VPS `.env` state (keys present; values not repeated here):**
- Set: `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEXT_PUBLIC_APP_URL`, `APP_BASE_URL`, realtime/gateway vars, `REDIS_URL`, `TELEPHONY_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, Telnyx (API key, connection id, public key, WebRTC SIP user/password/realm/connection), SMTP + `EMAIL_FROM`, Retreaver (API key, company id, webhook secret), `ENCRYPTION_KEY`, `SEED_ADMIN_*`, `DIDIT_WEBHOOK_SECRET`, `IDENTITY_VERIFICATION_ENABLED`, `DIDIT_API_KEY`, `DIDIT_WORKFLOW_ID`, `TRUSTED_PROXY_HEADER=x-real-ip`, `DEVICE_FINGERPRINT_SECRET`, Meta Pixel/CAPI vars (`META_PIXEL_ENABLED`, `NEXT_PUBLIC_META_PIXEL_ENABLED`, `META_PIXEL_ID`, `NEXT_PUBLIC_META_PIXEL_ID`, `META_CAPI_TOKEN`, `META_GRAPH_API_VERSION`), `GHL_API_KEY`, `GHL_LOCATION_ID`, **`FUNDING_LOCK_ENFORCEMENT=true`** (26 Dec).
- Off / unset by decision: `GHL_SYNC_ENABLED` (token scope), `FEE_AGENT_WALLET_DEBIT_ENABLED`, `FEE_AUTOCHARGE_SWEEP_ENABLED`, `PHONE_VERIFICATION_REQUIRED`, `TELNYX_MESSAGING_FROM` / `TELNYX_MESSAGING_PROFILE_ID`.
- Backups kept on VPS: `.env.bak.20261226_pre_funding_lock` (and earlier `.env.bak.20261224204430`).

**`app.system_settings`:** `logs.retention_days = 180`, `logs.storage_budget_bytes = 1073741824` (1 GiB), `identity_verification` enabled + `require_before_go_live: true` + workflow `4b8d6f9d-86e2-4e6c-a31a-423916a8ca63`, `platform_agency_id = 00000000-0000-0000-0000-0000000000a1`, `stripe_mode = "live"`, `allow_agent_agency_creation = true`.

---

## 8. Verification & QA evidence

**Automated (26 Dec 2026, final code `b4f7069`):**
- `npx tsc --noEmit` → **0 errors**
- `npx vitest run` → **257 files / 2419 passed / 5 skipped / 0 failed**
- `npm run lint:ui` → **PASS** (30 inline styles vs 47 baseline; no per-file regression; no hex/rgba; no sub-13px; no nested cards; ≤4 cards per page)
- `npm run check:migrations` → **PASS** (103 files, 0001→0105, all recorded)
- `npm run audit:docs` → **PASS** (45 markdown files, 0 broken references)
- `npm run verify:fee-autocharge:selftest` → **5/5 PASS**; live `npm run verify:fee-autocharge` (command-only debit flag, single rolled-back transaction) → **42/42 PASS**, with live CMS policy version `2026-12-26` = server version
- Production `npm run build` on VPS → clean (206 static pages, exit 0); `/api/v1/health` → `ok`, sha `b4f7069`, branch `main`

**Live verification performed in production on 25–26 Dec:**
- Privacy page `/privacy` (real browser via browse + HTTP): 200, new §5 Meta Conversions API / consent text and §7.4 180-day purge text present, effective date December 26, 2026; cookie banner shows on a clean context; browser pixel not loaded before Accept.
- Admin → Payments → Fees: 32 filtered fees, all `waived`, none pending; new per-call-only description renders; Invoices: 20 `void`, 0 pending.
- `/api/v1/agents`: `funding_lock_enforced = true` on all rows; AG-0027 and AG-0034 locked; `/api/v1/me` admin session verified.
- Publisher portal (temporary demo account): Overview shows 4 assigned campaigns and the new “Paid monthly — see Payouts” line; Campaigns/Calls/Payouts render; Tutorials API returns 3 guides and the list/detail pages render; Mark complete available.
- Didit: webhook secret configured, signed Didit webhook accepted and recorded in webhook_events; identity toggle/requirement active; Compliance queue reachable.
- Payments live summary: live mode collected $1.00 + $0.03 fees (before the open $250 session); test-mode totals separated from live; expired sessions marked failed.
- Real call test (25 Dec): AG-0508 Jai went online with a temporary +$50 credit, received a real inbound call to `+18886713949`, buffer crossed at 30 s → $16.00 charge, running balance $34.00, caller reveal `charged`, audit/webhook evidence recorded.
- Signup gate: missing Terms → 400 no user created; valid signup → `signup_consents` + `signup` access log with IP/email/role.

**Client guide QA:** 50 screenshots captured 26 Dec 2026 (1440×900 light theme) — 49 embedded media, 50 inline figures, 17 tables, 9 H1 sections, 68 H2 page entries, valid OOXML; temporary publisher fixture cleaned up (verified 0 residual user/publisher/link rows).

**Earlier live-gate baseline (23 Dec 2026, unchanged money paths):** `verify:money` 40/40 · `verify:money:replay` 42/42 · `verify:credits` 43/43 · `verify:reconciliation` 29/29 · `verify:consent-rls` 53/53 · `verify:access-log` 33/33 · `verify:webhook-log` 64/64 · `verify:admin-logs` 35/35 · `verify:agent-360` 44/44.

---

## 9. Production state snapshot — 26 December 2026

| Fact | Value |
|---|---|
| Production build | `b4f7069` (`main`), health `ok`, PM2 web/worker/gateway online |
| Migrations recorded | 103 (`0001 → 0105`) |
| Agencies (not deleted) | **6** — 3 with `require_subscription_for_online = true` (Zeke Testing, Testing MortgageAttraction, Senior Services) and 3 pay-as-you-go |
| Agents (not deleted) | **21** — 9 approved, 10 pending, 1 suspended, 1 rejected |
| User accounts | **26** (QA signup test account deleted 26 Dec) |
| Active subscriptions | **6** legacy Starter Platform Access plans (AG-0002, AG-0003, AG-0007, AG-0013, AG-0025, AG-0026) |
| Agent fees | **32 waived** (23 dialer + 9 software = $1,600), **0 pending** |
| Invoices | **20 void** ($1,650 legacy weekly invoices), 0 pending; 25 paid, 25 failed (call invoices) |
| Wallet ledger | **33 rows · 146,360 cents ($1,463.60)** — after removing $1,734.00 of test-mode credits ($1,750 test top-ups less $16.00 already spent on a call); includes Jai’s $50 credit and $16 call charge from 25 Dec |
| Agent wallet balances | AG-0025 $250.00 · AG-0026 $250.00 · AG-0508 $34.00 · AG-0002 $2.00 · all other agents $0.00 (no negative pots) |
| Funding lock | Enforced (`FUNDING_LOCK_ENFORCEMENT=true`); **5 approved agents compute locked**: AG-0027, AG-0034 (originally locked 26 Dec) plus AG-0003, AG-0007, AG-0013 (zeroed by the test-credit removal) — unlock automatic on funding |
| Active campaigns | 15 |
| Calls | 156 total (incl. legacy historical + Jai live test) |
| Publishers | 3 active undeleted (after removing the temporary guide fixture) |
| Closed Sales | 0 real records; showcase cleared of demo data |
| Content | 1 live script (True Ring Final Expense), 3 published tutorials |
| Fee consent events | 0 (consent checkbox live at policy version 2026-12-26; auto-charge flags OFF) |
| Signup consents | 0 (deleted with the QA test signup account; the append-only `signup` access-log row remains) |
| Privacy Policy in CMS | active, `policy_version = 2026-12-26` |
| System settings | `logs.retention_days = 180`, `logs.storage_budget_bytes = 1 GiB`, identity verification enabled + required, `stripe_mode = live` |
| Open Stripe Checkout | $250.00 live session for Jai created 25 Dec 16:52:36 UTC (unpaid; expires 26 Dec ~16:52 UTC) |

---

## 10. Decisions register — 26 December 2026

Client replies to the blocked points:

| # | Point | Client answer | What was done |
|---|---|---|---|
| 1 | GoHighLevel connection (token lacks Contacts scope) | Awaiting client decision | No change — `GHL_SYNC_ENABLED` stays OFF; code deployed; needs new token with Contacts read/write |
| 2 | SMS OTP / 10DLC | Awaiting client decision | No change — code complete; needs EIN, exact legal business name, registered address, 3 sample OTP texts, Telnyx access |
| 3 | Publisher phone numbers (D1) | **Keep on hold** | No code change; documented in guide and report |
| 4 | Privacy Policy §5 / §7.4 wording | **Approved** | Policy version 2026-12-26 published in CMS; server constant aligned; §5/§7.4 live |
| 5 | Old fees & invoices | **Waive** | 29 pending fees ($1,450) waived; 20 pending invoices ($1,650) voided; 49 audit rows; migrations 0104 + 0105 |
| 6 | Fee model conflict ($50/mo software fee vs per-call only) | **Yes — only wallet; no subscription** | Per-call-only implemented: software fees no longer generated, `software_fee_cents = 0` + default 0, UI copy updated; legacy fees waived; auto-charge flags OFF. Optional Subscription + wallet mode left for confirmation (3 agencies ON, 6 legacy plans) |
| 7 | 14-day funding lock | **OK** | Enforcement ON via VPS env after the 2 agents were notified (in-app + email); verified live |
| 8 | PandaDoc e-signature (G2/G6) | Awaiting client decision | On hold; needs template, API key, signing-scope decision |

**Earlier decisions already applied:** B1 (privacy/terms approved), B4 (caller-ID charge confirmed), B5 (pool allocations credited to agents), B6 (agent wallet pays fees), D7 (cookie banner yes), C1 (`x-real-ip`), C2 (device fingerprint secret).

---

## 11. What remains open / next steps

**Waiting on the client (no engineering work can complete these alone):**
1. **GHL token** with Contacts read/write → we set `GHL_SYNC_ENABLED=true`, restart, verify one contact sync and licensed-state push.
2. **B0 SMS OTP / 10DLC** — EIN, exact legal business name, registered business address, 3 sample OTP texts, Telnyx account access → we register the brand/2FA campaign/number, set `TELNYX_MESSAGING_FROM` (+ profile), add SMS opt-in copy next to the phone field, make phone required, set `PHONE_VERIFICATION_REQUIRED=true`, run live OTP test.
3. **PandaDoc (G2/G6)** — agreement document/template, PandaDoc API key, decision whether agency admins also sign → build ~3 dev-days + evidence panel.
4. **Publisher phone provisioning (G5 / D1)** — decide buy-on-demand (~$1.10/number/month) vs pre-bought pool, and whether the cost shows in Admin → Payments → build ~4 dev-days.

**Confirmations requested:**
- **Subscription + wallet mode / legacy plans** — the platform now runs pay-as-you-go as per-call only. The optional per-agency Subscription + wallet mode remains: **3 agencies ON** and **6 legacy active Starter Platform Access plans**. Confirm whether to switch these off platform-wide (and what happens to those agents’ plan-covered calls — they would move to per-call wallet charges).
- **Open $250 live Stripe Checkout for Jai** (created 25 Dec 16:52 UTC) — pay, cancel, or let it expire; the $7.50 processing fee applies only if paid.
- **Didit overrides** — existing agents without an approved identity are blocked from Go Online while the requirement is ON; they must complete Didit or receive an Admin → Compliance override (needed where Didit does not support a country/document). Only AG-0508 (jai) is currently approved.

**Small our-side polish (non-blocking, can be scheduled):**
- Access-log page-navigation rows carry no actor (agent access history shows API calls but not page views).
- Privacy Policy §9 still mentions SMS for login/2FA/password recovery — only signup phone verification exists today; align the text when SMS goes live (client approved §5/§7.4 now).

---

## 12. Artifacts & references

| Artifact | Location |
|---|---|
| **Client Dashboard Guide (Word, 50 screenshots)** | `docs/client/COVERAGE_CALLS_DASHBOARD_GUIDE_2026-12-26.docx` |
| This final report | `docs/reports/FINAL_REPORT_2026-12-26.md` |
| Privacy Policy (current, 2026-12-26) | `docs/legal/PRIVACY_POLICY_CLIENT_2026-12-26.md` · live: https://coveragecalls.com/privacy |
| Terms of Service (2026-12-22) | `docs/legal/TERMS_OF_SERVICE_CLIENT_2026-12-22.md` · live: https://coveragecalls.com/terms |
| Client requirements traceability & 25–26 Dec updates | `docs/reports/CLIENT_REQUIREMENTS_ALIGNMENT_2026-12-24.md` |
| Latest status report (23 Dec) | `docs/reports/STATUS_REPORT_2026-12-23.md` |
| QA calling/publisher/wallet report (24 Dec) | `docs/reports/QA_CALLING_PUBLISHER_WALLET_2026-12-24.md` |
| QA full sweep (23 Dec) | `docs/reports/QA_FULL_SWEEP_2026-12-23.md` |
| Flow & dashboards report | `docs/reports/PLATFORM_FLOW_AND_DASHBOARDS_2026-12-23.md` |
| Session log (append-only) | `docs/PROGRESS.md` |
| Work queue | `docs/WORKPLAN.md` |
| Master spec | `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` |
| Migration 26 Dec | `supabase/migrations/0104_client_decisions_2026_12_26.sql`, `supabase/migrations/0105_complete_legacy_fee_waiver.sql` |
| Fee-consent version | `src/domain/fee-consent.ts` |
| Fee generator | `src/server/services/agent-fees.ts` (+ `src/server/services/agent-fees.test.ts`) |
| Publisher tutorial fix | `src/app/api/v1/tutorials/route.ts`, `src/app/api/v1/tutorials/[id]/route.ts`, `src/app/api/v1/tutorials/[id]/progress/route.ts`, `src/server/repositories/tutorials.ts`, `src/app/dashboard/publisher/page.tsx` |
| Env reference | `.env.example` |
| Live platform | https://coveragecalls.com/login · health: https://coveragecalls.com/api/v1/health |

---

## 13. Sign-off

All core phases (0 → F) are complete and verified, the latest client decisions (privacy policy wording, legacy waivers, per-call-only fee model, funding-lock enforcement) are implemented and live on production build **`b4f7069`**, and the client dashboard guide is ready to send. Remaining work is limited to the client inputs/confirmations in section 11 and minor optional polish.

*Report prepared 26 December 2026 by the Coverage Calls engineering assistant.*
