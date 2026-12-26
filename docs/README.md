# Docs Index

Single index of every document in this repo. If a file is not listed here, it does not exist —
this index is the authority, and it is kept free of dangling links.

**Folder layout**

```
docs/
├── README.md                          ← you are here (index)
├── WORKPLAN.md                        ← the live queue (Phases 0→F + G)
├── PROGRESS.md                        ← the append-only log
├── client/                            ← client-facing documents
├── legal/                             ← legal documents (privacy policy draft)
├── plans/                             ← specs & design records
├── reports/                           ← technical progress reports
└── research/                          ← reference research
```

---

## Active (repo root)

- `../ROADMAP.md` — **older lifecycle roadmap** (Phases 0–7, Aug–Sep 2026). Phases 6 (RTB marketplace) and 7 (CMS) are deferred behind the Phase 0→F cleanup. Kept for history — **not** the active queue.
- `../AGENTS.md` — agent instructions (do not move)

## Active (this folder)

| File | What it is |
|---|---|
| `WORKPLAN.md` | **THE LIVE QUEUE.** Phases 0→F + G, task tables, dependencies, test gates, open questions. Every task carries a ✅ or a pending marker. Phase F is complete (53/55 core tasks); only B0 + D6 rollout remain and both wait on the client. See `reports/STATUS_REPORT_2026-12-23.md` for today's status. |
| `PROGRESS.md` | **THE LOG.** Append-only session history — newest entry at the bottom. Never rewritten. |
| `README.md` | This index. |

## `client/` — client-facing

| File | What it is |
|---|---|
| `client/COVERAGE_CALLS_DASHBOARD_GUIDE_2026-12-26.docx` | **Client dashboard guide (26 Dec 2026, build `b4f7069`) — the Word document to send to the client.** 68 step-by-step page entries covering all three consoles (Admin, Agent/Agency head, Publisher) with **50 live production screenshots**, a contents page, key rules & money, quick reference (URLs, navigation map, glossary), and a short open-items page. |
| `client/DRAFT_CLIENT_ASK_2026-12-15.md` | **Ready-to-send message asking the client for everything we need from their side** — the 10DLC business paperwork (EIN, legal name, address, 3 sample SMS) + Telnyx access, the five one-line confirmations, the `TRUSTED_PROXY_HEADER` setting, and the four Phase G credentials |
| `client/DRAFT_CLIENT_MESSAGE_2026-12-18.md` | **The current ready-to-send message to the client** — built from their 2026-12-17 replies. It shares the **privacy policy draft** for review with the four blanks and the 11 TBC questions spelled out, **re-explains the caller-ID charge in plain language** (no implementation words — their complaint was ours), asks the **new B6 question** (whose balance a monthly fee is charged from), re-asks the **urgent 10DLC paperwork** their reply skipped, lists the two deployment values (**C1 `TRUSTED_PROXY_HEADER`**, **C2 `DEVICE_FINGERPRINT_SECRET`**), and confirms what changed because of their answers (leaderboard ships, **no timestamp**, the side-notification format, and the opt-in safety default on the public sign-up site) |
| `client/CLIENT_REPLIES_REPORT_2026-12-17.md` | **The client's 2026-12-17 answers, recorded and explained** — B1 (we draft the privacy policy), B2 (leaderboard yes + the new showcase scope), B3 (**no timestamp at all**), B4 (**the caller-ID charge re-explained in plain language** — the client did not understand the implementation wording, so it is re-asked without a single implementation word), B5/B6 still open, plus the plain-language re-ask of A1, A2, C1 and C2 |
| `client/CLIENT_TESTING_GUIDE_2026-12-23.md` | **Current simple step-by-step guide for the client to test the new changes** — public pages, Admin/Agent/Publisher dashboards, Reports, Logs, Calls, Closed Sales + Showcase, Products fix, Didit (when enabled), and what is not ready yet. Plain language, checklists, expected results. |
| `client/CLIENT_GUIDE_2026-12-15.md` | **How Coverage Calls works now — the diagram guide.** The whole app in plain language: the call journey end to end, the buffer-crossing reveal-and-charge, the money model (one append-only ledger, one pot per agent/agency), and a walkthrough of all three dashboards (Admin, Agent, Publisher) with ASCII diagrams |
| `client/CLIENT_PHASE_REPORT_2026-12-15.md` | **Phase-by-phase delivery report** — for every phase (0 → G), exactly what is done, what is left and what it is waiting on; the 72% progress table, the quality-check table, the bugs the verification caught, and the full client ask list |
| `client/CLIENT_UPDATE_2026-12-12.md` | **Current client update** (Phase D1/D2/D3/D7 shipped — single wallet per agent, running balance, pool retired; audited admin credits incl. bulk CSV import; the ledger reconciliation view; **Phase C7 — the atomic caller-ID reveal-and-charge**; what is still needed) |
| `client/CLIENT_UPDATE_2026-12-11.md` | Previous client update (Phase C Calls Hub shipped + what is next: Money, and what we still need) |
| `client/CLIENT_UPDATE_2026-12-10.md` | Previous client update (Phases 0–B) — kept as the record of what was sent on 10 December |
| `client/CLIENT_DECISIONS_2026-12-10.md` | **The client's 2026-12-10 answers turned into exact implementation contracts** (caller-ID reveal + wallet, auto-lock, Closed Sale, fees/consent/PandaDoc) + the short list of what is still needed |
| `client/CLIENT_REPLIES_REPORT_2026-12-07.md` | What the client approved, what ships now vs Phase G |
| `client/CLIENT_HANDOVER_GUIDE.md` | Platform handover guide (all three dashboards, every page, test scripts, money rules, FAQ, glossary) |
| `client/US_OTP_VERIFICATION_CLIENT_NOTE.md` | 10DLC / SMS OTP context — the client input needed to unblock B0 |

## `legal/` — legal documents

| File | What it is |
|---|---|
| `legal/PRIVACY_POLICY_CLIENT_2026-12-26.md` | **Current Privacy Policy (effective 2026-12-26)** — client approved the §5 wording (Meta Pixel/CAPI + cookie consent banner) and §7.4 wording (180-day access/webhook evidence purge is implemented). Published to the CMS with policy version `2026-12-26`; matches `FEE_CONSENT_POLICY_VERSION`. Supersedes the 2026-12-22 version. |
| `legal/PRIVACY_POLICY_CLIENT_2026-12-22.md` | **The client's earlier Privacy Policy (effective 2026-12-22)** — the document the client shared (Google Doc), superseded by the 2026-12-26 wording update (its §5 said no advertising pixels and §7.4 said 180-day deletion was not implemented). |
| `legal/TERMS_OF_SERVICE_CLIENT_2026-12-22.md` | **The client's Terms of Service (effective 2026-12-22)** — the document the client shared (Google Doc), published to the CMS. Replaces the 2026-12-19 version live at `https://coveragecalls.com/terms`. |
| `legal/PRIVACY_POLICY_PUBLISHED_2026-12-19.md` | **The Privacy Policy as published (2026-12-19)** — the version live at `https://coveragecalls.com/privacy` for the Telnyx 10DLC registration (operated by **Leads MKTO LLC**, privacy contact `team@coveragecalls.com`, policy version `2026-12-19`). Published to the CMS (active). The fee-consent gate stays fail-closed (`FEE_CONSENT_POLICY_APPROVED = false`) until the client approves the version. |
| `legal/TERMS_OF_SERVICE_2026-12-19.md` | **The Terms of Service as published (2026-12-19)** — the version live at `https://coveragecalls.com/terms` for the Telnyx 10DLC registration (includes the SMS verification-code terms: opt-in, STOP/HELP, message frequency, rates, no sale of opt-in data). Published to the CMS (active). |
| `legal/PRIVACY_POLICY_DRAFT_2026-12-17.md` | **The privacy policy DRAFT, written for the client to review.** The client asked us to draft it ("Share the draft with me"), so this is the B1 deliverable. Plain language, 10 numbered sections, 2,252 words. It lists **every** place the software records something (sign-in history, the action's IP address, a one-way device fingerprint, call recordings, the revealed caller number, wallet and payment records, the payment-provider webhook evidence), the four placeholders the client must fill (`[LEGAL_ENTITY_NAME]`, `[REGISTERED_ADDRESS]`, `[PRIVACY_EMAIL]`, `[JURISDICTION]`), and **11 explicit TBC items** (TBC-01…TBC-11). **It is a draft — not a published policy.** The consent machinery stays fail-closed (`FEE_CONSENT_POLICY_APPROVED = false`) until the client approves a final version and we publish that exact version string to the CMS. |

## `plans/` — specs & design records

| File | What it is |
|---|---|
| `plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` | **The master spec.** Decisions, flows, Phases 0–F + G, §10 decisions register. This is what `WORKPLAN.md` implements. |
| `plans/PLAN_C7_BUFFER_CHARGE_2026-12-14.md` | **The Phase C7 plan** — the atomic buffer-crossing caller-ID charge: the client's contract, decisions D1–D9 (D6 = a subscription covers the call), the slices, and the risks. |
| `plans/PLAN_D6_FEE_AUTOCHARGE_2026-12-18.md` | **The Phase D6 slice 2 build plan** — the canonical agent-wallet fee debit, the admin Charge path, the bounded-retry pg-boss sweep, the exact consent/version gate, default-off rollout flags, the no-migration decision, and the 42-check rolled-back live gate. |
| `plans/PLAN_REMAINING_2026-12-21.md` | **The remainder plan (2026-12-21)** — what was left from the workplan at that date: F2–F7, the D6 rollout sequence, B0, public content, deploy, G2–G6. **Update 2026-12-23:** F2–F7, public content, QA and Didit sandbox testing are complete; see `reports/STATUS_REPORT_2026-12-23.md` for what remains (deploy, B0, D6 rollout, Didit go-live, G2–G6). |
| `plans/PLAN_UI_REFRESH_2026-12-21.md` | **The UI refresh plan (2026-12-21)** — the fresh look for the dashboard + about + contact: what is wrong today, the target page anatomy (one `PageHeader`, one primary action, grouped sidebar, one StatCard/Badge/DataTable), the 6 slices, and the acceptance checklist. Keeps the font. |
| `plans/PLAN_E4_AGENT_360_2026-12-18.md` | **The Phase E4 Agent 360 build plan** — the six-tab agent evidence screen, the canonical Calls/finance/access/webhook reader map, five pure read-time risk signals with honest unavailable states, the G1 identity-verification seam and flag-off behaviour, agent-scoped compliance evidence, safe exports, and the proposed 44-check live gate. |
| `plans/PLAN_PHASE_E_LOGS_AND_AGENT_360_2026-12-16.md` | **The Phase E plan** — the log centre and Agent 360: the `access_logs` and `webhook_events` migrations (0081, 0082), the honest IP resolver, the one canonical writer per evidence kind, the four Admin Logs tabs, Agent 360's six tabs and the derived fraud rules, and the 180-day purge + storage guard. **Four reviewable slices.** §16 records the E3 review round (3 MAJOR + 1 MINOR) and the new **24-check** live gate `verify:admin-logs`. |
| `plans/PLAN_PHASE_F_REPORTS_AND_POLISH_2026-12-17.md` | **The Phase F plan** — the five-tab report host, the training video, the empty-state/copy pass, the 375px mobile pass, the per-file inline-style sweep, **Closed Sale (F6 — the leaderboard ships with NO timestamp, per the client's 2026-12-17 answer)** and **the Closed Sale marketing showcase (F7 — admin-added showcase sales, the three-field side notification, the public sign-up-page social proof with a per-agent opt-in, the agent portal display)**. It also carries the live finding that the Admin Reports export returns **an empty file to an admin**, ignores the selected range and sums **every** invoice status while the screen counts only paid ones. |
| `plans/PLAN_PHASE_G_DEFERRED_INTEGRATIONS_2026-12-16.md` | **The Phase G plan** — the six deferred integrations (Didit identity, PandaDoc e-sign, Meta Pixel/CAPI, GoHighLevel, publisher provisioning, the agreement evidence trail): the four governing rules, the build order, the exact migrations (0083, 0094, 0095, 0096), the flags, the risks, and the client asks. **Runs last, after Phase F.** |
| `plans/script-framework-extracted.txt` | Raw text extraction of the client's Final Expense sales-script framework (source material, not a spec) |

## `reports/` — technical progress reports

| File | What it is |
|---|---|
| `reports/FINAL_REPORT_2026-12-26.md` | **FINAL PROJECT REPORT (26 Dec 2026, build `b4f7069`) — simple-language version.** Easy-to-read wrap-up: at-a-glance summary, what the platform does, phase-by-phase delivery, **extra work completed beyond the original scope** (deferred Phase G integrations pulled forward, new client requests, audits/live-QA fixes, extra deliverables and cleanups), 25–26 Dec client decisions (privacy 2026-12-26, $1,450 fees + $1,650 invoices waived, per-call-only fee model, funding lock enforced, test-mode credits −$1,734 removed, QA account deleted), database/deployment, testing proof, live snapshot, what's left and file index |
| `reports/CLIENT_REQUIREMENTS_ALIGNMENT_2026-12-24.md` | **Client requirements traceability & gap audit (24 Dec 2026, updates 25 Dec through build `2905427`, plus 26 Dec build `d203898`)** — every admin/agent/new-point ask checked against deployed code, live database, VPS config and UI; status matrix, contradictions/overlaps, open client inputs, fixes, 25 Dec resolution updates (Didit, IP/fingerprint/log budget, Meta Pixel/CAPI, GHL code pending token scope, B1/B5/B6/D7 applied, signup consent/SMS checkboxes + signup access-log evidence, Jordan cleanup, nav declutter 9/14, Take Calls settings Sheet, True Ring script + training guides) and 26 Dec client answers (privacy policy §5/§7.4 version 2026-12-26, legacy fees/invoices waived, per-call-only fee model, funding lock enforced, publisher tutorials fix build `b4f7069`) |
| `reports/QA_CALLING_PUBLISHER_WALLET_2026-12-24.md` | **QA report (24 Dec 2026)** — calling logic (100/100), publisher portal (42/42), agencies/wallet/ledger (34/35), browser pass; all test fixtures cleaned; ledger 16 rows / 316,360 cents |
| `reports/STATUS_REPORT_2026-12-23.md` | **Current status report (23 Dec 2026)** — 53/55 core tasks done (96%), Phase F complete, QA + Didit sandbox flow verified, updated legal docs live, what is done, what is left (deploy, B0 OTP, D6 rollout, Didit go-live, Phase G), exact go-live configuration checklists, and links |
| `reports/QA_FULL_SWEEP_2026-12-23.md` | **Full QA sweep report (23 Dec 2026)** — every page and API route, role matrix, Reports/Logs/Calls/Leads/Closed Sale/Showcase/OTP flows, real Didit sandbox flow test, three bugs fixed at source with regression tests, cleanup and final gate |
| `reports/PLATFORM_FLOW_AND_DASHBOARDS_2026-12-23.md` | **How the whole platform and the three dashboards work** — flow diagrams (full visitor→call→money lifecycle, Admin/Agent/Publisher dashboards, Didit flow, Closed Sale + showcase flow, OTP flow, reports/scope matrix) with plain-language explanation |
| `reports/PHASE_B_PROGRESS_REPORT.md` | **Technical progress report** (Phases 0→B: every file, every test, every bug fixed) |
| `reports/PROGRESS_REPORT_2026-12-18.md` | **The 2026-12-18 progress report** — where the platform stands (**44/55 core tasks, 80%**): the E3 admin log centre shipped with its **3 MAJOR + 1 MINOR** review-fix round closed, the client's 2026-12-17 answers turned into shipped deliverables, the D6 fee-debit build plan written and its implementation in build, E4's plan in flight, the full verification gate, the untouched money state, the client blockers, and what was deliberately **not** done |
| `reports/VISUAL_QA_2026-12-20.md` | **The 2026-12-20 visual QA pass** — the live site reviewed in a browser at 1280 px (public, agent dashboard, admin dashboard): the top-bar overlap, the dark-on-dark Contact heading, the `/why-choose-us` "Blog Posts" title, five "Content coming soon" pages, nav crowding, sidebar skeleton/active-state issues, the Wallet titled "Ledger", the "Session expired" toast, and the 404 admin logs/compliance (deploy is behind the repo) |
| `reports/PROGRESS_REPORT_2026-12-19.md` | **The 2026-12-19 progress report** — **D6 slice 2 built and reviewed** (FAIL 2 MAJOR + 7 MINOR, all closed at source) with its **42-check live gate** refusing cleanly until B1; **E3's second review-fix round closed** (3 MAJOR + 1 MINOR + 1 NIT) including the **marker-based** rollback proofs, the **controlled tied rows**, and the canonical **resolved-agency** expression; the E4 build plan landed; the money state untouched (**0 cents moved**) |

## `research/` — reference only, no code was built from these

| File | What it is |
|---|---|
| `research/retreaver-research.md` | Retreaver integration research (full; feeds G5 publisher provisioning) |
| `research/ringelo-research.md` | Ringelo platform reference (closest comparable implementation) |

---

## How the three sources of truth relate

```
docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md   ← WHAT to build (the spec)
                    ↓ implements
docs/WORKPLAN.md                                    ← WHAT is done / next (the queue)
                    ↓ records
docs/PROGRESS.md                                    ← WHEN it shipped (the log)
```

Read the spec when you need the "why" or a client decision; read `WORKPLAN.md` when you need to know
what is next; read `PROGRESS.md` when you need the history or a verification result.

---

## Removed 2026-12-10 (superseded)

Deleted during the Phase B close-out, to avoid two competing sources of truth. Recover any tracked file with `git checkout <sha> -- <path>`.

- `CLIENT_MESSAGE_2026-12-07.md` → superseded by `client/CLIENT_UPDATE_2026-12-10.md`, then by `client/CLIENT_UPDATE_2026-12-11.md`, then by `client/CLIENT_UPDATE_2026-12-12.md`
- `DEVELOPMENT_PLAN_2026-12-03.md` → superseded by `WORKPLAN.md` (same phase/task/gate structure, kept live)
- `research/retreaver-research-simple.md` → duplicate of `research/retreaver-research.md`; also pointed at a non-existent `docs/build-plan.md`

## Removed 2026-12-07 (superseded)

- `CLIENT_RESPONSE_2026-12-04.md` → replaced by `client/CLIENT_REPLIES_REPORT_2026-12-07.md`
- `CLIENT_WHATSAPP_MESSAGE_2026-12-04.md` → replaced by `CLIENT_MESSAGE_2026-12-07.md` (since removed 2026-12-10)
- `START_NOW_PLAN_2026-12-05.md` → obsolete, no blockers remain
- `CLIENT_CHANGES_BRIEF_2026-12-02.md` → superseded by report + message
- `plans/P1_5_ACCEPTANCE.md` → marketplace acceptance complete, summarised in `PROGRESS.md`
- `plans/PLAN_AUTH_NAV_MODERN_2026-09-09.md` → completed, superseded by Phase 0/A
- `plans/PLAN_CLIENT_FEEDBACK_PLUS_2026-09-09.md` → completed, superseded by PLAN_V2
- `plans/RTB_MARKETPLACE_AND_CMS_PLAN.md` → marketplace track superseded by Phase 0–G cleanup
- `plans/StateWiseRouting.md` → old routing decisions superseded by PLAN_V2 §10

> **Note:** `docs/PROGRESS.md` is append-only. It still mentions files deleted later on — those entries
> are a historical record of what was true on that date, not a broken link to fix.
