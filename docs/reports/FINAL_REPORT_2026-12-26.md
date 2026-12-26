# Coverage Calls — Final Project Report

**Date:** 26 December 2026
**Website:** https://coveragecalls.com · **Live build:** `b4f7069` (branch `main`)
**Prepared for:** Leads MKTG LLC — Coverage Calls

> **Status:** All planned work and the latest client decisions are complete and live. This report lists what our team did — the planned phases, the **extra work completed outside the original scope** (which took extra time), the database/deployment changes, the proof, the current live state and what is still left.

---

## 1. Our work at a glance

| Item | Result |
|---|---|
| Original plan | **53 of 55 core tasks complete (96%)**. The 2 open ones need client input: SMS/10DLC paperwork and the subscription-mode confirmation |
| Extra work completed outside the original scope | Deferred integrations (Didit, Meta Pixel/CAPI, GoHighLevel sync code) pulled forward and built; multiple later client-message requests delivered; audits, live-QA fixes and cleanups done — **see section 3** |
| Database updates | **103 migrations applied** (`0001` → `0105`) |
| Code checks | TypeScript **0 errors** · **2,419 tests passed**, 5 skipped, 0 failed · UI lint **PASS** · docs check **PASS** |
| Live build | `b4f7069` · health check OK · all 3 background services (web, worker, gateway) online |
| Client deliverable | **`docs/client/COVERAGE_CALLS_DASHBOARD_GUIDE_2026-12-26.docx`** — 50 live screenshots, 68 page walkthroughs across all three dashboards |
| Post-report cleanup | Test-mode wallet credits removed (**$1,734.00** deleted across 7 agents); QA signup test account deleted; docs folder cleaned (30 stale markdown files removed) |

---

## 2. Scope: what was in the original documents vs what came later (out of scope)

**Original scope — the two client documents sent at the start:**

- `docs/Admin - Points To Change.docx` — **13 admin points** (A1–A13).
- `docs/Agent- Points To Change.docx` — **11 agent points** (G1–G11).
- These were turned into the agreed **55-task plan** (Phases 0 → F, plus deferred Phase G) in `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md`.

**Out of scope — client messages that arrived after those doc files were sent.** The requirements audit (`docs/reports/CLIENT_REQUIREMENTS_ALIGNMENT_2026-12-24.md`) records them in two groups:

1. **The client's later file `currentProgress on call center.docx`** — labelled the **“outside doc file new points” list**: **PandaDoc e-sign, Meta Pixel/CAPI, GoHighLevel sync, publisher phone provisioning, 10DLC/SMS OTP**.
2. **Later client messages and decisions** — §3 of the same audit (“Later client messages, new-points list and decisions”): billable/non-billable caller-ID behaviour, licensed states at signup, 6-month logs + IP + storage capacity, postpaid/prepaid default, 14-day auto-lock + day-10 warning, Closed Sale entry/feed/leaderboard/showcase, True Ring scripts, simplified Take Calls, Meta Pixel/CAPI, GHL signup workflow, publisher one-screen provisioning, PandaDoc gate, SMS OTP, auto-charge consent + privacy policy, caller-ID reveal/charge rule refinements, and the deployment values C1/C2. Follow-up asks followed later: cookie banner, signup consents + SMS opt-in, fee-model switch, legacy waivers, funding-lock enforcement.

**We went ahead and completed most of these out-of-scope items** because they were needed for launch and quality, which added extra work beyond the original plan. A few remain on hold pending client credentials or decisions (listed in section 3.4).

---

## 3. Extra work completed outside the original scope (took extra time)

### 3.1 Deferred integrations pulled forward and built

| Item | What we delivered | Status |
|---|---|---|
| **Didit identity verification (G1)** | Full integration, Compliance queue with Approve/Override, admin setting toggle, webhook verification; recovered the webhook secret from the client’s Didit account via API, configured production keys and webhook, verified a signed webhook and tested the sandbox flow | ✅ **Live** — identity verification is ON and required before going live |
| **Meta Pixel + Conversions API (G3)** | Consent-gated browser Pixel (loads only after cookie Accept), server-side CAPI with SHA-256 hashed email/phone, Lead / CompleteRegistration / Purchase events, event-ID matching, kill switches; live Pixel/CAPI configured and verified (`events_received: 1`) | ✅ **Live** |
| **GoHighLevel contact sync (G4)** | Sync code, migration `0095`, worker retry job, environment config, 5 unit tests; deployed | 🟡 **Code deployed, switch OFF** — the current GoHighLevel token does not yet include Contacts read/write permission; the sync can be switched on once a new token is provided |

### 3.2 Later client-message requests we completed (out of scope)

| Client ask (from later messages) | What we built / did |
|---|---|
| **Billable / Non-billable caller-ID visibility** | Added the Billing column in Calls (Billable · Non-billable · Blocked — low balance · Not crossed · Pending · Legacy) and surfaced caller-reveal state |
| **Caller-ID reveal & charge rule refinements** | Atomic buffer-crossing charge, low-balance block, exact “add funds” Go Online message, additive top-up, campaign-price-aware routing, Retreaver no-route handling — all verified in live QA (100/100 calling checks) |
| **Licensed states at signup** | Optional multi-select on the signup products step, saved through signup preferences and stored on the agent profile |
| **6-month access/webhook logs + IP + storage capacity** | 180-day retention, daily purge/partition job, `TRUSTED_PROXY_HEADER=x-real-ip` IP capture, device fingerprint secret, 1 GiB storage budget with 70% alert, admin storage panel — all verified live (new rows carry real IPs and fingerprints) |
| **Retain postpaid, default prepaid / Plans optional** | New agencies default pay-as-you-go (migration `0093`), per-agency billing-mode toggle; later switched to **per-call only** with no monthly Software Access fee |
| **14-day no-funding auto-lock + day-10 warning + auto-unlock** | Ledger-derived lock, daily sweep, in-app notice + email, automatic unlock on any funding; **enforcement switched ON 26 Dec** after notifying the two locked agents |
| **Closed Sale: admin + agent entry, congrats side notice, leaderboard, marketing showcase** | Full Closed Sale service, side notice, leaderboard (count only, no timestamps per later client reply), announcements, public showcase with per-agent opt-in and admin showcase management |
| **True Ring scripts + training content** | Seeded the “Final Expense — True Ring Sales Script” (13 sections, placeholders) + 3 published training guides (onboarding, product, compliance); text guides can be marked complete (migration `0101`) |
| **Simplified Take Calls** | Two-column layout (Live Campaigns + Call panel) with a right-side **Call settings** panel holding the checklist, device test, licensed states and agent snapshot |
| **Auto-charge consent + updated privacy policy + IP/consent evidence** | Fee-consent checkbox on the agent wallet, append-only consent table, canonical fee-charge service + 42-check live gate; Privacy Policy updated and published as **version 2026-12-26** (client approved §5 & §7.4) |
| **Cookie consent banner (D7)** | Cookie banner on public/auth pages; Meta Pixel blocked until explicit Accept; choice stored for 180 days |
| **Signup consents + signup access logs** | Separate SMS opt-in checkbox, server-side Terms gate, append-only `app.signup_consents` table, new `signup` access-log event, Admin Logs filter/export by Signup, Email and Role (migration `0100`) |
| **26 Dec decisions** | Per-call-only fee model, legacy fees & invoices waived ($1,450 + $1,650), funding-lock enforcement ON, Privacy Policy version 2026-12-26 — detailed in section 5 |

### 3.3 Extra work we did proactively (reliability, quality and polish)

- **Payments / Stripe audit:** payment mode now comes from the Stripe session ID prefix (`cs_live_` / `cs_test_`) instead of the unreliable flag; corrected 4 historical rows (migration `0102`); checked 22 expired/unpaid sessions directly with Stripe and marked 18 failed (migration `0103`); test and live totals cleanly separated.
- **Live QA defect batch (8 real bugs fixed):** wallet/ledger totals displayed as $20,012,310 instead of $13.23; calls stuck in “ringing” after a claim failure; agent Reject returning 403; admin cross-agency scoping errors; switching a member to publisher left agent availability online; unsigned mock telephony webhook exposed; publisher tracking ID missing from overview; stale-session redirect loop.
- **Publisher portal fixes (build `b4f7069`):** publisher Tutorials page was empty despite 3 guides — fixed API/repository/detail/progress paths with regression tests; replaced stale hardcoded “Next payout: 15 Sept” with “Paid monthly — see Payouts”.
- **Smaller fixes:** ping evaluator unpriced fallback (10¢ → 100¢), Calls buffer filter boundary (`>=`), wallet export/payment history with IP, hidden legacy route redirects (6 public + dashboard legacy URLs).
- **Production hardening:** Didit webhook secret setup, trusted-proxy IP capture, device fingerprint, log retention + storage budget, Meta Pixel/CAPI environment, live server checks.
- **Extra deliverables:** the **50-screenshot Client Dashboard Guide (Word)**; the **requirements traceability audit**; QA reports; 9 live verification gates + fee-gate self-test (fixed an ambiguous cast found by the live gate).
- **Data cleanups:** removed leftover “Jordan closed an FE policy” demo data; removed **$1,734.00** of Stripe test-mode wallet credits with 7 canonical debits (section 5.3); deleted the unverified QA signup test account; deleted the temporary demo publisher used for guide screenshots.
- **Docs folder cleanup (26 Dec):** removed 30 stale markdown files (old updates, drafts, superseded legal versions, completed phase plans, old QA/progress/status reports, research notes). Kept the workplan, live log, client messages, decisions, current legal documents, current dashboard guide, requirements alignment audit and final report.

### 3.4 Out-of-scope items still on hold (awaiting client details)

| Item | What is built | What we need |
|---|---|---|
| **PandaDoc e-sign (G2/G6)** | Not built (on hold) | Agreement template/document, PandaDoc API key, decision whether agency admins also sign |
| **Publisher one-screen provisioning (G5)** | Tracking links, Retreaver details and publisher portal are live; one-screen DID purchase/attach is not built | Decision: buy numbers on demand (~$1.10/number/month) vs pre-buy a pool, and whether the cost shows in Admin Payments (D1) |
| **SMS OTP / 10DLC (B0)** | Phone-OTP code complete + tested; API fails closed until configured | EIN, exact legal business name, registered business address, 3 sample OTP texts, Telnyx account access |
| **GoHighLevel sync live (G4)** | Code + migration + worker retry deployed | Token with Contacts read/write permission |

---

## 4. Planned work completed (original scope, by phase)

| Phase | What it covered | Status |
|---|---|---|
| **0 / 0.8 / 0.9** | Design system, theme support, calls-loop fix, sidebar cleanup | ✅ Done |
| **A — Declutter** | Removed unnecessary options, renamed Skills → Products, cleaned signup/first-run screens | ✅ Done |
| **B — Signup & first run** | Setup checklist, email verification, phone-OTP code, onboarding bookings, mobile-friendly panels | ✅ Code complete — live SMS awaits B0 paperwork |
| **C — Calls Hub** | Calls/Leads/Recordings tabs, filters, saved views, exports, caller reveal rule, atomic buffer-crossing caller-ID charge | ✅ Done |
| **D — Money** | Single wallet per agent, running balance, admin credits (single + bulk), fee consent, fee auto-charge engine, 14-day funding lock, reconciliation | ✅ Done — auto-charge switches off; pay-as-you-go per-call only |
| **E — Logs & Agent 360** | Access evidence, webhook evidence, Admin Logs centre, Agent 360 (6 tabs), 180-day purge + storage alert | ✅ Done |
| **F — Reports & polish** | 5-tab Reports with exports, training area, empty states, UI lint gate, Closed Sale leaderboard, public showcase, mobile polish | ✅ Done |
| **G — Deferred integrations** | Didit, Meta Pixel/CAPI, GoHighLevel, PandaDoc, publisher provisioning | 🟡 G1 + G3 **live**; G4 code deployed; G2/G5 on hold |

---

## 5. Client decisions applied — 25 & 26 December 2026

### 5.1 25 December 2026

- **B1** — fee-consent policy approved; agent wallet consent checkbox went live.
- **B4** — caller-ID charge rule confirmed (one wallet charge per call at the campaign price after the buffer; blocked if short; free when plan covers the call).
- **B5** — two old $250 pool allocations credited to agents AG-0025 and AG-0026 via 4 audited admin entries (agency pot $500 → $0; each agent +$250; ledger total unchanged).
- **B6** — fee auto-charge pays from the **agent wallet**.
- **D7** — cookie consent banner live; Meta Pixel loads only after Accept.
- **Signup consents** — separate SMS opt-in, server-side Terms gate, consent evidence table, `signup` access-log event (migration `0100`).
- **Menu cleanup** — Agent sidebar → **9 items**, Admin sidebar → **14 items**; absorbed pages stay reachable.
- **Take Calls simplified** — two-column screen; checklist, device test, licensed states and snapshot moved into the **Call settings** panel.
- **Content** — True Ring Final Expense script + 3 training guides published (migration `0101`).
- **UI polish** — top-right toasts, redesigned notification bell, tabbed Admin Settings, legacy URL redirects.
- **Payments audit** — Stripe mode + expired-session cleanup (migrations `0102` + `0103`).
- **Real phone call test** — Jai (AG-0508) with a $50 test credit took a real inbound call: 58 s connected, buffer crossed at 30 s, **$16.00 charged**, balance **$34.00**, caller ID revealed and audited.

### 5.2 26 December 2026 — client answers to the blocked points

| Point | Client answer | Result |
|---|---|---|
| 3. Publisher phone numbers (D1) | **Keep on hold** | No change; existing publisher tracking links keep working |
| 4. Privacy Policy §5 / §7.4 wording | **Approved** | Published as **version 2026-12-26**, effective 26 Dec 2026: §5 describes cookie banner + Meta Pixel (after Accept) + server Conversions API (hashed data); §7.4 confirms 180-day automatic deletion is implemented. Server consent version aligned to 2026-12-26 |
| 5. Old fees and invoices | **Waive** | 29 pending fees (**$1,450**) → waived; 20 pending agency invoices (**$1,650**) → void; 49 audit rows; wallet money untouched |
| 6. Fee model conflict | **Wallet only, no subscription** | Pay-as-you-go is **per-call only** — the $50/month Software Access fee removed; only active postpaid plan agents can get a monthly Dialer Fee. Optional Subscription + wallet mode still exists (3 agencies ON, 6 legacy plans) pending confirmation |
| 7. 14-day funding lock | **OK** | Enforcement **ON** after the 2 locked agents were notified (in-app + email); they unlock automatically when they add funds |
| 1, 2, 8 | Awaiting client | GoHighLevel token, SMS OTP / 10DLC paperwork, PandaDoc details |

### 5.3 Post-report cleanup — 26 December 2026

**Test-mode credits removed from agent wallets.** The 7 Stripe test-mode $250 top-ups (7 × $250 = **$1,750.00**) were reversed with 7 canonical admin wallet debits:

| Agent | Debit | Balance now |
|---|---|---|
| AG-0002 | −$250.00 | $2.00 (keeps non-test funds) |
| AG-0003 | −$250.00 | $0.00 |
| AG-0007 | −$250.00 | $0.00 |
| AG-0013 | −$250.00 | $0.00 |
| AG-0025 | −$250.00 | $250.00 (B5 credit remains) |
| AG-0026 | −$250.00 | $250.00 (B5 credit remains) |
| AG-0022 | −$234.00 | $0.00 |

Total debited **$1,734.00** — AG-0022’s original $250 test credit had $16.00 already spent on a 15 Oct 2026 call charge, so only the remaining $234.00 was in the wallet. No wallet went negative; 7 audit rows written (one per debit). Ledger now **33 rows · 146,360 cents ($1,463.60)**. AG-0003, AG-0007 and AG-0013 now have zero balances and compute funding-locked (enforcement ON) until funded. Jai’s $34 live test credit was left as-is.

**QA signup test account deleted.** `jai2004bgmi+signupqa20261225@gmail.com` (unverified) removed along with its login credential and its 1 signup-consent row. User accounts: **27 → 26**; signup consents: **1 → 0**. The append-only signup access-log row remains as evidence (by design).

---

## 6. Database updates and deployment

**Recent migrations (all applied and recorded):**

| Migration | What it did |
|---|---|
| `0100` | Signup consent table + new `signup` access-log event |
| `0101` | True Ring sales script + 3 training guides |
| `0102` | Corrected 4 payment rows to match their real Stripe mode |
| `0103` | Marked 18 expired/unpaid Stripe sessions as failed |
| `0104` | Published Privacy Policy version 2026-12-26; reset agent software fee to 0; waived 20 fees + voided 20 invoices with audit rows |
| `0105` | Waived the remaining 9 legacy fees (due 2026-12-01) with audit rows |

Total: **103 migration files, `0001` → `0105`**, all recorded. (`0094` and `0096` are reserved for future Phase G work.)

**Deployment:** VPS `/var/www/call-center`; PM2 runs `web` (port 30001), `worker` and `gateway`; nginx → https://coveragecalls.com. Deploy steps: pull → migrate → build → restart the three services → health check.

**Recent live builds:**

| Build | Date | What changed |
|---|---|---|
| `bb5cda2` | 25 Dec | Recovered lost commits + Didit secret, IP/fingerprint, log budget, Meta Pixel/CAPI, GHL sync code, fixes |
| `4da6267` | 25 Dec | B1 / B5 / B6 / D7, signup consents, fee-audit fix |
| `2905427` | 25 Dec | Menu cleanup (9 / 14), Take Calls settings panel, True Ring script + training guides |
| `84c1fe8` | 25 Dec | Toast messages, notification bell, tabbed settings, payment-mode fixes, legacy redirects |
| `d203898` | 26 Dec | Client decisions: Privacy Policy 2026-12-26, legacy waivers, per-call-only fee model |
| **`b4f7069`** | **26 Dec** | **Current live build** — publisher Tutorials fix + payout wording fix |
| `a88c505` / `e547862` / `dc98d66` / `2621139` | 26 Dec | Docs: client guide, final report, cleanup record, simple-report rewrite |

**Server settings of note:** log retention 180 days; log storage budget 1 GiB (70% alert); identity verification enabled + required; Stripe live mode; funding lock enforcement **ON**; GHL sync **OFF** (token); fee auto-charge switches **OFF**; SMS OTP **OFF** (10DLC).

---

## 7. Testing and proof

**Automated checks (final code):**

| Check | Result |
|---|---|
| TypeScript type check | **0 errors** |
| Test suite | **257 files · 2,419 passed · 5 skipped · 0 failed** |
| UI lint | **PASS** — 30 inline styles vs 47 baseline; no hard-coded colours, no tiny text, no nested cards |
| Database migration check | **PASS** — 103 files, all recorded |
| Documentation check | **PASS** — 0 broken references |

**Live verification gates:** fee auto-charge gate **42/42 PASS** (26 Dec, rolled back) + self-test **5/5**; earlier gates on record: money 40/40, money replay 42/42, credits 43/43, reconciliation 29/29, consent RLS 53/53, access log 33/33, webhook log 64/64, admin logs 35/35, Agent 360 44/44.

**Live checks done in production:**
- Privacy page `/privacy` shows the new §5 and §7.4 text with effective date 26 Dec 2026; cookie banner shows for new visitors; Meta Pixel does not load before Accept.
- Admin → Payments → Fees: **32 waived, 0 pending**; Invoices: **20 void, 0 pending**.
- Admin agents API reports `funding_lock_enforced = true`; AG-0027 and AG-0034 locked.
- Publisher portal lists 3 platform tutorials; tutorial detail opens; new payout wording visible.
- Real call test (25 Dec, Jai): buffer crossed at 30 s → $16 charged → balance $34 → caller revealed.
- Cleanup verified: ledger 33 rows / 146,360 cents; 7 reversal entries (−173,400 cents); 7 audit rows (−173,400 cents); no negative wallets; QA user/account gone; signup consents 0.
- Client guide checked: 50 images embedded (49 media files, one screenshot reused on cover), 17 tables, 9 main sections, 68 page entries, valid Word file.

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
| Funding lock | Enforced; 5 approved agents compute locked (AG-0027, AG-0034, AG-0003, AG-0007, AG-0013) — unlock automatically on funding |
| Campaigns / Calls | 15 active campaigns · 156 calls recorded |
| Publishers | 3 active |
| Closed Sales | 0 real records; demo showcase data cleared |
| Content | 1 live script (True Ring Final Expense) · 3 published training guides |
| Fee consent / signup consent | 0 fee-consent events · 0 signup-consent rows |
| Privacy Policy | active in CMS, version `2026-12-26` |
| Open Stripe Checkout | one $250 live session for Jai, unpaid (created 25 Dec 16:52 UTC, expires ~26 Dec 16:52 UTC) |

---

## 9. What is still left

**Waiting on client details (these cannot be completed until they are provided):**
1. **GoHighLevel token** with Contacts read/write → switch GHL sync ON and test one contact sync.
2. **SMS OTP / 10DLC** — EIN, exact legal business name, registered business address, 3 sample OTP texts, Telnyx access → register the number/campaign and switch phone verification on.
3. **PandaDoc e-sign** — agreement template, PandaDoc API key, decision whether agency admins also sign → build and enable.
4. **Publisher phone numbers** — decide buy-on-demand (~$1.10/number/month) vs pre-bought pool, and whether the cost shows in Admin Payments → build publisher provisioning.

**Confirmations requested:**
- **Subscription + wallet mode / legacy plans** — the platform runs pay-as-you-go as per-call only now. Should the 3 agencies on Subscription + wallet mode and the 6 legacy active plans also be switched off platform-wide?
- **Open $250 Stripe Checkout for Jai** — pay, cancel, or let it expire.
- **Didit overrides** — existing agents without approved identity cannot go online until they verify with Didit or an admin records a Compliance override (needed for countries Didit does not support).

**Small optional polish on our side:**
- Page-navigation access-log rows have no user attached (API calls do; page views do not).
- Privacy Policy §9 mentions SMS for login, 2FA and password recovery; only signup phone verification is built — align wording when SMS goes live.

---

## 10. Files and links (current docs folder)

| Item | Where |
|---|---|
| **Client Dashboard Guide (Word, 50 screenshots)** | `docs/client/COVERAGE_CALLS_DASHBOARD_GUIDE_2026-12-26.docx` |
| This final report | `docs/reports/FINAL_REPORT_2026-12-26.md` |
| Requirements traceability audit (incl. §3 out-of-scope later client messages) | `docs/reports/CLIENT_REQUIREMENTS_ALIGNMENT_2026-12-24.md` |
| Client message replies | `docs/client/CLIENT_REPLIES_REPORT_2026-12-07.md`, `docs/client/CLIENT_REPLIES_REPORT_2026-12-17.md` |
| Client decisions | `docs/client/CLIENT_DECISIONS_2026-12-10.md` |
| Client testing guide | `docs/client/CLIENT_TESTING_GUIDE_2026-12-23.md` |
| SMS OTP client note | `docs/client/US_OTP_VERIFICATION_CLIENT_NOTE.md` |
| Original client ask documents | `docs/Admin - Points To Change.docx`, `docs/Agent- Points To Change.docx` |
| Privacy Policy (current, 2026-12-26) | `docs/legal/PRIVACY_POLICY_CLIENT_2026-12-26.md` · live at https://coveragecalls.com/privacy |
| Terms of Service (current, 2026-12-22) | `docs/legal/TERMS_OF_SERVICE_CLIENT_2026-12-22.md` · live at https://coveragecalls.com/terms |
| Work queue | `docs/WORKPLAN.md` |
| Session log (full history) | `docs/PROGRESS.md` |
| Master plan | `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` |
| Pending Phase G plan | `docs/plans/PLAN_PHASE_G_DEFERRED_INTEGRATIONS_2026-12-16.md` |
| Docs index | `docs/README.md` |
| 26 Dec migrations | `supabase/migrations/0104_client_decisions_2026_12_26.sql`, `supabase/migrations/0105_complete_legacy_fee_waiver.sql` |
| Live platform | https://coveragecalls.com/login · health: https://coveragecalls.com/api/v1/health |

---

## 11. Sign-off

All planned work and the 26 December client decisions are complete, tested and live on production build **`b4f7069`**. The client dashboard guide is ready to send and the docs folder has been cleaned of stale files. The only remaining items are the client inputs and confirmations in section 9 plus two small optional polish items.

*Report prepared 26 December 2026 by the Coverage Calls engineering assistant.*
