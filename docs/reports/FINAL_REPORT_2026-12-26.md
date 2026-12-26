# Coverage Calls — Final Project Report

**Date:** 26 December 2026
**Website:** https://coveragecalls.com
**Live version:** build `b4f7069` (branch `main`)
**Prepared for:** Leads MKTG LLC — Coverage Calls

> **Status:** The platform is **live and complete** for all agreed work. All planned phases are finished, the latest client decisions are applied, and the client guide is ready to send. What remains open needs client paperwork, credentials or confirmations (section 9).

---

## 1. In one minute

Coverage Calls is a complete call-management platform for insurance agencies, agents and publishers. It has three separate dashboards — **Admin**, **Agent** and **Publisher** — and covers the full journey: signup, identity check, wallet, taking calls in the browser, per-call billing, reports, logs and payouts.

| At a glance | Result |
|---|---|
| Core tasks | **53 of 55 planned tasks complete (96%)**. The two open ones need client input: SMS/10DLC paperwork and the final decision on subscription mode |
| Deferred integrations | Identity check (Didit) and Meta Pixel/Conversion tracking are **built and live**. GoHighLevel sync is **built and waiting for a valid token**. PandaDoc e-sign and publisher phone provisioning are **on hold** |
| Database | **103 database updates applied** (migrations `0001` to `0105`) |
| Code health | TypeScript **0 errors** · **2,419 tests passed**, 5 skipped, 0 failed · UI lint **PASS** · docs check **PASS** |
| Live version | `b4f7069` · health check OK · all 3 background services (web, worker, gateway) online |
| Client guide | **`docs/client/COVERAGE_CALLS_DASHBOARD_GUIDE_2026-12-26.docx`** — 50 live screenshots, 68 page walkthroughs across all three dashboards |

**What we delivered, in plain words:**

- Three working dashboards with every page documented and screenshotted.
- A browser phone system: agents take calls in the browser, no extra hardware.
- Transparent money: one wallet per agent, an append-only ledger, per-call charges after the call buffer, admin credits with an audit trail, fees and invoices, Stripe payments and a reconciliation view.
- Evidence and safety: access logs, webhook logs, Agent 360, 180-day log retention, identity verification, data privacy.
- Reports, closed-sale leaderboard and public showcase.
- All latest client decisions applied: updated Privacy Policy (26 Dec 2026), legacy fees and invoices waived, per-call-only fee model, 14-day funding lock enforced.
- Extras beyond the plan: see **section 4**.

---

## 2. What the platform does

**Three dashboards, one login page:**

| Dashboard | Who uses it | What it is for |
|---|---|---|
| **Admin Console** | Platform owner | All agencies, agents, publishers, campaigns, calls, payments, plans, logs, content and settings |
| **Agent Console** | Agents and agency heads | Take calls in the browser, manage the wallet, scripts, training, reports, support and settings |
| **Publisher Portal** | Traffic partners | Tracking links, campaign results, calls and monthly payouts |

**Main flows that are live:**

- Public website → signup with terms acceptance and optional SMS consent → email verification → identity verification (Didit) → wallet top-up or optional plan → Go Online checklist → inbound call routed → browser softphone → after the call buffer, caller ID is revealed and one wallet charge is applied → disposition, lead, invoice → reports and logs.
- Admin can see the full caller number; an agent sees it only after the buffer charge is processed. Every reveal is audited.
- Wallet balances are never stored separately — every balance is the sum of an append-only ledger, so the balance can always be proven.

---

## 3. Planned work completed (by phase)

| Phase | What it covered | Status |
|---|---|---|
| **0 / 0.8 / 0.9** | Design system, theme support, calls-loop fix, sidebar cleanup | ✅ Done |
| **A — Declutter** | Removed unnecessary options, replaced “Skills” with “Products”, cleaned up signup and first-run screens | ✅ Done |
| **B — Signup & first run** | Setup checklist, email verification, phone OTP code, onboarding bookings, mobile-friendly panels | ✅ Code complete — live SMS awaits client 10DLC paperwork (B0) |
| **C — Calls Hub** | Calls / Leads / Recordings tabs, rich filters, saved views, exports, caller reveal rule, **atomic buffer-crossing caller-ID charge** | ✅ Done |
| **D — Money** | Single wallet per agent, running balance, admin credits (single + bulk), fee consent, fee auto-charge engine, 14-day funding lock, reconciliation | ✅ Done — auto-charge switches remain off; pay-as-you-go is per-call only |
| **E — Logs & Agent 360** | Access evidence, webhook evidence, Admin Logs centre, Agent 360 (6 tabs), 180-day purge and storage alert | ✅ Done |
| **F — Reports & polish** | 5-tab Reports with exports, training area, empty states, UI lint gate, Closed Sale leaderboard, public showcase, mobile polish | ✅ Done |
| **G — Deferred integrations** | Didit identity, Meta Pixel + Conversions API, GoHighLevel sync, PandaDoc e-sign, publisher provisioning | 🟡 G1 (Didit) and G3 (Meta) **live**; G4 code deployed awaiting token; G2/G5 on hold |

---

## 4. Extra work completed beyond the original scope (took extra time)

These items were **not part of the original 55-task plan** (or were deferred to Phase G / added later by the client). We completed them anyway because the platform needed them for launch and quality. They took real additional time outside the planned estimate.

### 4.1 Deferred Phase G integrations — pulled forward and built

| Item | What we did | Why it mattered |
|---|---|---|
| **Didit identity verification (G1)** | Built the full integration, recovered the webhook secret from the client’s Didit account via API, configured production keys/webhook, verified a signed webhook, tested the sandbox flow, added the admin Compliance queue and override | Agents can be identity-verified before going online; only the verdict is stored, never documents |
| **Meta Pixel + Conversions API (G3)** | Built the browser Pixel (loads only after cookie Accept), server-side CAPI with SHA-256 hashed email/phone, Lead / CompleteRegistration / Purchase events, kill switches, clean-browser verification | Advertising measurement for the client’s marketing while respecting consent and privacy |
| **GoHighLevel contact sync (G4)** | Built sync code, migration `0095`, worker retry job and environment config; deployed (switch off only because the supplied token lacks Contacts permission) | When the client sends a new token, the sync is one switch away from live |

### 4.2 New client requests added after the plan was set

- **Cookie consent banner (D7)** on public/auth pages, with the Meta Pixel blocked until the visitor clicks Accept.
- **Signup consent evidence:** separate SMS opt-in checkbox, server-side Terms gate, append-only `signup_consents` table, new `signup` access-log event, and Admin Logs filter/export by Signup, Email and Role (migration `0100`).
- **B5 pool correction:** moved two old $250 disabled-pool allocations to agents AG-0025 and AG-0026 with 4 audited admin credit/debit entries.
- **Per-call-only fee model (26 Dec decision):** stopped generating the monthly $50 Software Access fee, kept only postpaid plan Dialer Fees, reset all agents’ software fee to $0 and updated the UI copy.
- **Legacy fees and invoices waived:** 29 pending fees ($1,450) marked waived and 20 pending agency invoices ($1,650) marked void, with 49 audit rows (migrations `0104` + `0105`).
- **Funding lock enforcement turned on:** notified the locked agents, enabled enforcement in production, verified the two affected agents (AG-0027, AG-0034) are locked and unlock automatically when funded.
- **True Ring content seeded ahead of client content:** the “Final Expense — True Ring Sales Script” and 3 published training guides (migration `0101`).

### 4.3 Audits, live QA fixes and cleanups beyond the task list

- **Payments / Stripe audit:** payment mode now comes from the Stripe session ID prefix (not the old unreliable flag); corrected 4 historical rows (migration `0102`); checked 22 expired/unpaid sessions directly with Stripe and marked 18 as failed (migration `0103`); test and live totals are cleanly separated.
- **Live QA defect batch (24 Dec):** fixed 8 real bugs found during live testing — wallet/ledger totals displayed as $20,012,310 instead of $13.23 (number-formatting bug), calls left stuck in “ringing” after a claim failure, agent Reject button returning 403, admin cross-agency scoping mistakes, switching an agency member to publisher left their agent availability online, unprotected mock telephony webhook, publisher tracking ID missing from the overview, and a stale-session redirect loop.
- **Publisher portal fixes:** publisher Tutorials page was empty even though 3 guides existed — fixed the API/repository/detail/progress paths and added tests; replaced the stale hardcoded “Next payout: 15 Sept” with “Paid monthly — see Payouts” (build `b4f7069`).
- **Smaller fixes along the way:** ping evaluator unpriced-campaign fallback (10¢ → 100¢ matching the real charge), Calls buffer filter boundary (`>=`), wallet export/payment history with IP, Calls Billing column, hidden legacy route redirects.
- **Production setup / security hardening:** Didit webhook secret, trusted proxy IP capture (`x-real-ip`), device fingerprint secret, log retention 180 days + 1 GiB storage budget with a 70% alert, Meta Pixel/CAPI environment, IP/device evidence verified live.
- **Data cleanups:** removed leftover demo “Jordan closed an FE policy” data; deleted the unverified QA signup test account (`jai2004bgmi+signupqa20261225@gmail.com`, including its 1 signup-consent row; the append-only signup access-log row stays by design); removed the 7 Stripe **test-mode $250 credits** from agent wallets with 7 canonical admin debits totalling **–$1,734.00** (full breakdown in section 5.3); deleted the temporary demo publisher used for screenshots.

### 4.4 Deliverables outside the build plan

| Extra deliverable | What it is |
|---|---|
| **Client Dashboard Guide (Word)** | `docs/client/COVERAGE_CALLS_DASHBOARD_GUIDE_2026-12-26.docx` — 50 live production screenshots, 68 page walkthroughs for all three dashboards, 17 tables, quick reference and glossary (~9,600 words) |
| **Requirements traceability audit** | `docs/reports/CLIENT_REQUIREMENTS_ALIGNMENT_2026-12-24.md` — every client ask checked against code, database, server config and UI |
| **QA reports & final report** | QA calling/publisher/wallet report, QA full sweep, platform flow diagrams, status report, this final report |
| **Live gates & proof scripts** | 9 live-database verification gates (money, credits, reconciliation, consent RLS, access log, webhook log, admin logs, Agent 360, fee auto-charge) + a self-test for the fee gate |

> These extras are **on top of** the planned work and are not included in the 53/55 task count. They are the main reason the timeline extended beyond the original estimate.

---

## 5. Client decisions applied — 25 & 26 December 2026

### 5.1 25 December: answers, consent, content and polish

- **B1** — fee-consent policy approved; the agent wallet consent checkbox became active.
- **B4** — caller-ID charge rule confirmed (one wallet charge per call at the campaign price after the buffer; blocked if balance is short; free when a plan covers the call).
- **B5** — two old pool allocations credited to AG-0025 and AG-0026 (agency pot $500 → $0; each agent +$250; ledger total unchanged).
- **B6** — fees are debited from the **agent wallet**.
- **D7** — cookie banner added; Meta Pixel only loads after Accept.
- **Signup consents** — separate SMS opt-in checkbox, server-side Terms gate, consent evidence table and signup access-log event (migration `0100`).
- **Menu cleanup** — Agent sidebar reduced to **9 items**, Admin sidebar to **14 items**; absorbed pages stay reachable.
- **Take Calls simplified** — two columns (Live Campaigns + Call panel); checklist, device test, licensed states and snapshot moved into one **Call settings** panel.
- **Content** — True Ring Final Expense script + 3 training guides published (migration `0101`).
- **UI polish** — top-right toast messages, redesigned notification bell, tabbed Admin Settings (Providers / Billing / Compliance / Platform), legacy URL redirects.
- **Payments audit** — Stripe mode and expired-session cleanup (migrations `0102` + `0103`).
- **Real phone call test** — Jai (AG-0508) was given a $50 test credit and took a real inbound call: 58 seconds connected, buffer crossed at 30 seconds, **$16 charged**, balance **$34.00**, caller ID revealed and audited.

### 5.2 26 December: client answers to the blocked points

| Point | Client answer | Result |
|---|---|---|
| 3. Publisher phone numbers (D1) | **Keep on hold** | No change; existing publisher tracking links keep working |
| 4. Privacy Policy wording (§5 and §7.4) | **Approved** | Published as **version 2026-12-26**, effective 26 Dec 2026. §5 now explains the cookie banner, Meta Pixel (only after Accept) and server-side Conversions API (hashed data). §7.4 now states 180-day automatic log deletion is implemented. Server consent version matches 2026-12-26 |
| 5. Old fees and invoices | **Waive** | 29 pending fees (**$1,450**) → waived; 20 pending agency invoices (**$1,650**) → void; 49 audit rows written; no wallet money touched |
| 6. Fee model conflict | **Wallet only, no subscription** | Pay-as-you-go is **per-call only** — the $50/month Software Access fee is gone; only active postpaid plan agents can get a monthly Dialer Fee. Optional Subscription + wallet mode still exists on the Plans page (3 agencies on, 6 legacy plans) pending confirmation |
| 7. 14-day funding lock | **OK** | Enforcement switched **ON** after the 2 locked agents were notified (in-app notice + email). Both are now locked and unlock automatically when they add funds |
| 1, 2, 8 | Awaiting client | GoHighLevel token, SMS OTP / 10DLC paperwork, PandaDoc details |

### 5.3 Post-report cleanup (26 December)

- **Test-mode credits removed from agent wallets.** The 7 Stripe test-mode $250 top-ups (7 × $250 = **$1,750.00**) were reversed with 7 canonical admin wallet debits:

| Agent | Debit | Balance now |
|---|---|---|
| AG-0002 | −$250.00 | $2.00 (keeps non-test money) |
| AG-0003 | −$250.00 | $0.00 |
| AG-0007 | −$250.00 | $0.00 |
| AG-0013 | −$250.00 | $0.00 |
| AG-0025 | −$250.00 | $250.00 (B5 credit remains) |
| AG-0026 | −$250.00 | $250.00 (B5 credit remains) |
| AG-0022 | −$234.00 | $0.00 |

  Total debited **$1,734.00** — AG-0022’s original $250 test credit had $16.00 already spent on a call charge on 15 Oct 2026, so only the remaining $234 was in the wallet. No wallet went negative. 7 audit rows written (one per debit). The ledger is now **33 rows · $1,463.60** (146,360 cents). AG-0003, AG-0007 and AG-0013 now have zero balances and show as funding-locked (enforcement is on) until they receive funding. Jai’s $34 live test credit was left as-is.

- **QA signup test account deleted.** `jai2004bgmi+signupqa20261225@gmail.com` (unverified) was removed along with its login credential and its 1 signup-consent row. User accounts: **27 → 26**; signup consents: **1 → 0**. The append-only signup access-log row remains as evidence (by design).

---

## 6. Database updates and deployment

**Database updates added recently (all applied and recorded):**

| Migration | Simple description |
|---|---|
| `0100` | Signup consent table + new `signup` access-log event |
| `0101` | True Ring sales script + 3 training guides |
| `0102` | Corrected 4 payment rows to match their real Stripe mode |
| `0103` | Marked 18 expired/unpaid Stripe sessions as failed |
| `0104` | Published Privacy Policy version 2026-12-26; reset agent software fee to 0; waived 20 fees + voided 20 invoices with audit rows |
| `0105` | Waived the remaining 9 legacy fees (due 2026-12-01) with audit rows |

Total: **103 migration files, `0001` → `0105`**, all recorded in the database. (Numbers `0094` and `0096` are reserved for future Phase G work.)

**Deployment:** production runs on the VPS in `/var/www/call-center` with PM2 managing three processes — `web` (port 30001), `worker` and `gateway` — behind nginx at https://coveragecalls.com. Deploy steps: pull code → run migrations → build → restart the three processes → check health.

**Recent live builds:**

| Build | Date | What changed |
|---|---|---|
| `bb5cda2` | 25 Dec | Recovered lost commits + Didit secret, IP/fingerprint, log budget, Meta Pixel/CAPI, GHL sync code, fixes |
| `4da6267` | 25 Dec | B1 / B5 / B6 / D7, signup consents, fee-audit fix |
| `2905427` | 25 Dec | Menu cleanup (9 / 14 items), Take Calls settings panel, True Ring script + training guides |
| `84c1fe8` | 25 Dec | Toast messages, notification bell, tabbed settings, payment-mode fixes, legacy redirects |
| `d203898` | 26 Dec | Client decisions: Privacy Policy 2026-12-26, legacy waivers, per-call-only fee model |
| **`b4f7069`** | **26 Dec** | **Live build** — publisher Tutorials fix + payout wording fix |
| `a88c505` / `e547862` / `dc98d66` | 26 Dec | Documentation: client guide, final report, cleanup record |

**Server settings of note:** log retention 180 days; log storage budget 1 GiB with 70% alert; identity verification enabled and required before going live; Stripe in live mode; funding lock enforcement **ON**; GHL sync **OFF** (waiting for token); fee auto-charge switches **OFF**; SMS OTP **OFF** (waiting for 10DLC).

---

## 7. Testing and proof

**Automated checks (final code):**

| Check | Result |
|---|---|
| TypeScript type check | **0 errors** |
| Test suite | **257 files · 2,419 passed · 5 skipped · 0 failed** |
| UI lint (`lint:ui`) | **PASS** — 30 inline styles vs 47 baseline; no hard-coded colours, no tiny text, no nested cards |
| Database migration check | **PASS** — 103 files, all recorded |
| Documentation check | **PASS** — 46 markdown files, 0 broken references |

**Live verification gates:** fee auto-charge gate **42/42 PASS** (26 Dec, test run rolled back), self-test **5/5**; earlier gates on record: money 40/40, money replay 42/42, credits 43/43, reconciliation 29/29, consent RLS 53/53, access log 33/33, webhook log 64/64, admin logs 35/35, Agent 360 44/44.

**Live checks done in production:**

- Privacy page `/privacy` loads with the new §5 and §7.4 text and effective date 26 Dec 2026; cookie banner appears for new visitors; Meta Pixel does not load before Accept.
- Admin → Payments → Fees shows **32 waived, 0 pending**; Invoices shows **20 void, 0 pending**.
- Admin agents API reports `funding_lock_enforced = true`; AG-0027 and AG-0034 locked.
- Publisher portal shows 3 platform tutorials, tutorial detail opens, and the new payout wording displays.
- Real call test on 25 Dec (Jai): buffer crossed at 30s → $16 charged → balance $34 → caller revealed.
- Post-report cleanup verified in the database: ledger 33 rows / 146,360 cents; 7 reversal entries (−173,400 cents); 7 audit rows (−173,400 cents); no negative wallets; QA user/account gone; signup consents 0.
- Client guide checked: 50 images embedded (49 media files, one screenshot reused on the cover), 17 tables, 9 main sections, 68 page entries, valid Word document.

---

## 8. Current live state (26 December 2026)

| Item | Value |
|---|---|
| Live build | `b4f7069` — health OK, all services online |
| Agencies | 6 (3 on optional Subscription + wallet mode, 3 pay-as-you-go) |
| Agents | 21 — 9 approved, 10 pending, 1 suspended, 1 rejected |
| User accounts | 26 |
| Active plan subscriptions | 6 legacy “Starter Platform Access” plans |
| Agent fees | 32 waived ($1,600 total), 0 pending |
| Invoices | 20 void ($1,650 legacy), 0 pending; call invoices: 25 paid, 25 failed |
| Wallet ledger | **33 rows · 146,360 cents ($1,463.60)** |
| Agent wallet balances | AG-0025 $250 · AG-0026 $250 · AG-0508 $34 · AG-0002 $2 · all other agents $0 |
| Funding lock | Enforced; 5 approved agents currently compute locked (AG-0027, AG-0034, AG-0003, AG-0007, AG-0013) — unlock automatically on funding |
| Campaigns / Calls | 15 active campaigns · 156 calls recorded |
| Publishers | 3 active |
| Closed Sales | 0 real records; demo showcase data cleared |
| Content | 1 live script (True Ring Final Expense) · 3 published training guides |
| Fees consent / signup consent | 0 fee-consent events · 0 signup-consent rows |
| Privacy Policy | active in CMS, version `2026-12-26` |
| Open Stripe Checkout | one $250 live session for Jai, unpaid (created 25 Dec 16:52 UTC, expires ~26 Dec 16:52 UTC) |

---

## 9. What is still left

**Waiting on the client (we cannot finish these without client input):**

1. **GoHighLevel token** with Contacts read/write permission → we turn the already-built sync on and test one contact sync.
2. **SMS OTP / 10DLC** — EIN, exact legal business name, registered business address, 3 sample OTP texts and Telnyx access → we register the number/campaign and switch phone verification on.
3. **PandaDoc e-sign** — agreement template, PandaDoc API key, and whether agency admins also sign → build and enable.
4. **Publisher phone numbers** — decide buy-on-demand (~$1.10/number/month) vs pre-bought pool, and whether the cost shows in Admin Payments → build publisher provisioning.

**Confirmations requested:**

- **Subscription + wallet mode / legacy plans** — the platform runs pay-as-you-go as per-call only now. Should the 3 agencies currently on Subscription + wallet mode and the 6 legacy active plans also be switched off platform-wide?
- **Open $250 Stripe Checkout for Jai** — pay, cancel, or let it expire.
- **Didit overrides** — existing agents without approved identity cannot go online until they verify with Didit or an admin records a Compliance override (needed for countries Didit does not support).

**Small optional polish on our side:**

- Page-navigation access-log rows currently have no user attached (API calls are logged with the user, page views are not).
- Privacy Policy §9 mentions SMS for login, 2FA and password recovery; only signup phone verification is built so far — align the wording when SMS goes live.

---

## 10. Files and links

| Item | Where |
|---|---|
| **Client Dashboard Guide (Word, 50 screenshots)** | `docs/client/COVERAGE_CALLS_DASHBOARD_GUIDE_2026-12-26.docx` |
| This final report | `docs/reports/FINAL_REPORT_2026-12-26.md` |
| Privacy Policy (26 Dec 2026) | `docs/legal/PRIVACY_POLICY_CLIENT_2026-12-26.md` · live at https://coveragecalls.com/privacy |
| Terms of Service | `docs/legal/TERMS_OF_SERVICE_CLIENT_2026-12-22.md` · live at https://coveragecalls.com/terms |
| Requirements traceability audit | `docs/reports/CLIENT_REQUIREMENTS_ALIGNMENT_2026-12-24.md` |
| QA reports | `docs/reports/QA_CALLING_PUBLISHER_WALLET_2026-12-24.md`, `docs/reports/QA_FULL_SWEEP_2026-12-23.md`, `docs/reports/PLATFORM_FLOW_AND_DASHBOARDS_2026-12-23.md` |
| Session log (full history) | `docs/PROGRESS.md` |
| Work queue | `docs/WORKPLAN.md` |
| Master specification | `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` |
| 26 Dec migrations | `supabase/migrations/0104_client_decisions_2026_12_26.sql`, `supabase/migrations/0105_complete_legacy_fee_waiver.sql` |
| Live platform | https://coveragecalls.com/login · health: https://coveragecalls.com/api/v1/health |

---

## 11. Sign-off

All planned phases and the latest client decisions are complete, tested and live on production build **`b4f7069`**. The client dashboard guide is ready to send. The only remaining items are the client inputs and confirmations listed in section 9, plus two small optional polish items.

*Report prepared 26 December 2026 by the Coverage Calls engineering assistant.*
