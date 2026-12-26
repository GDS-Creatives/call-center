# Docs Index

**Last updated:** 26 December 2026 · **Live build:** `b4f7069`

This folder holds the documents that matter day to day: the **workplan**, the **live log**, the **client messages and decisions**, the **current legal documents**, the **client dashboard guide**, the **requirements alignment audit** and the **final report**. Old drafts, superseded plans, superseded legal versions, old client updates and stale QA/progress reports were removed in the 26 December 2026 cleanup (see the bottom of this file).

## Root

| File | What it is |
|---|---|
| `docs/Admin - Points To Change.docx` | Client's original admin ask document (13 points) — original scope source |
| `docs/Agent- Points To Change.docx` | Client's original agent ask document (11 points) — original scope source |
| `docs/WORKPLAN.md` | **The live work queue** — phases 0→F + G, tasks, statuses and test gates |
| `docs/PROGRESS.md` | **The append-only session log** — what shipped and when |
| `docs/README.md` | This index |

## `client/` — client messages, decisions and guides

| File | What it is |
|---|---|
| `docs/client/CLIENT_REPLIES_REPORT_2026-12-07.md` | Client answers from 7 Dec 2026 — what was approved, what shipped, what waited |
| `docs/client/CLIENT_DECISIONS_2026-12-10.md` | Client decisions from 10 Dec 2026 turned into implementation contracts |
| `docs/client/CLIENT_REPLIES_REPORT_2026-12-17.md` | Client answers from 17 Dec 2026 — leaderboard/showcase rules, privacy draft, open items |
| `docs/client/CLIENT_TESTING_GUIDE_2026-12-23.md` | Step-by-step guide for the client to test the platform |
| `docs/client/US_OTP_VERIFICATION_CLIENT_NOTE.md` | 10DLC / SMS OTP context and the client inputs needed to switch SMS on |
| `docs/client/COVERAGE_CALLS_DASHBOARD_GUIDE_2026-12-26.docx` | **Client Dashboard Guide (Word)** — 50 live production screenshots, 68 page walkthroughs across the Admin, Agent and Publisher dashboards |

## `legal/` — current legal documents

| File | What it is |
|---|---|
| `docs/legal/PRIVACY_POLICY_CLIENT_2026-12-26.md` | Current Privacy Policy (effective 26 Dec 2026, version `2026-12-26`) — live at https://coveragecalls.com/privacy |
| `docs/legal/TERMS_OF_SERVICE_CLIENT_2026-12-22.md` | Current Terms of Service (effective 22 Dec 2026) — live at https://coveragecalls.com/terms |

## `reports/` — reports that matter

| File | What it is |
|---|---|
| `docs/reports/FINAL_REPORT_2026-12-26.md` | **Final project report** — our work done: planned phases, extra out-of-scope work, 25–26 Dec decisions, database/deployment changes, verification, live snapshot and what is left |
| `docs/reports/FINAL_REPORT_2026-12-26.docx` | **Final project report (Word version)** — same content, formatted for sharing, with clickable links and page numbers |
| `docs/reports/CLIENT_REQUIREMENTS_ALIGNMENT_2026-12-24.md` | **Requirements traceability audit** — every client ask checked against code, database and live config. §3 lists the client messages that arrived after the original doc files (out of scope) |

## `plans/` — reference plans

| File | What it is |
|---|---|
| `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` | **Master plan** — the agreed 55-task cleanup plan (phases 0→F + G) built from the client's two ask documents |
| `docs/plans/PLAN_PHASE_G_DEFERRED_INTEGRATIONS_2026-12-16.md` | Spec for the remaining deferred integrations: G2 PandaDoc e-sign, G5 publisher phone provisioning, G6 agreement evidence |
| `docs/plans/script-framework-extracted.txt` | Raw extracted Final Expense sales-script framework (source for the seeded True Ring script) |

---

## Documentation cleanup — 26 December 2026

Removed 30 stale/duplicate markdown files: old client updates, old client guides, drafts, superseded legal versions, completed phase plans, old QA/progress/status reports and research notes. Old references in the append-only log/workplan are annotated as removed; the history remains in git.

**Removed files:**

- `docs/client/CLIENT_UPDATE_2026-12-10.md` — old client update
- `docs/client/CLIENT_UPDATE_2026-12-11.md` — old client update
- `docs/client/CLIENT_UPDATE_2026-12-12.md` — old client update
- `docs/client/CLIENT_PHASE_REPORT_2026-12-15.md` — old phase report
- `docs/client/CLIENT_GUIDE_2026-12-15.md` — old guide (replaced by the dashboard guide docx)
- `docs/client/CLIENT_HANDOVER_GUIDE.md` — old handover guide (replaced by the dashboard guide docx)
- `docs/client/DRAFT_CLIENT_ASK_2026-12-15.md` — draft client message
- `docs/client/DRAFT_CLIENT_MESSAGE_2026-12-18.md` — draft client message
- `docs/legal/PRIVACY_POLICY_CLIENT_2026-12-22.md` — superseded by the 2026-12-26 Privacy Policy
- `docs/legal/PRIVACY_POLICY_DRAFT_2026-12-17.md` — privacy draft
- `docs/legal/PRIVACY_POLICY_PUBLISHED_2026-12-19.md` — superseded legal version
- `docs/legal/TERMS_OF_SERVICE_2026-12-19.md` — superseded legal version
- `docs/plans/PLAN_C7_BUFFER_CHARGE_2026-12-14.md` — completed phase plan
- `docs/plans/PLAN_D6_FEE_AUTOCHARGE_2026-12-18.md` — completed phase plan
- `docs/plans/PLAN_E4_AGENT_360_2026-12-18.md` — completed phase plan
- `docs/plans/PLAN_PHASE_E_LOGS_AND_AGENT_360_2026-12-16.md` — completed phase plan
- `docs/plans/PLAN_PHASE_F_REPORTS_AND_POLISH_2026-12-17.md` — completed phase plan
- `docs/plans/PLAN_REMAINING_2026-12-21.md` — old remainder plan
- `docs/plans/PLAN_UI_REFRESH_2026-12-21.md` — old UI refresh plan
- `docs/reports/PHASE_B_PROGRESS_REPORT.md` — old progress report
- `docs/reports/PROGRESS_REPORT_2026-12-18.md` — old progress report
- `docs/reports/PROGRESS_REPORT_2026-12-19.md` — old progress report
- `docs/reports/STATUS_REPORT_2026-12-23.md` — old status report
- `docs/reports/QA_FULL_SWEEP_2026-12-23.md` — old QA report
- `docs/reports/QA_CALLING_PUBLISHER_WALLET_2026-12-24.md` — old QA report
- `docs/reports/UI_QA_2026-12-22.md` — old QA report
- `docs/reports/VISUAL_QA_2026-12-20.md` — old QA report
- `docs/reports/PLATFORM_FLOW_AND_DASHBOARDS_2026-12-23.md` — old flow report
- `docs/research/retreaver-research.md` — research note
- `docs/research/ringelo-research.md` — research note
