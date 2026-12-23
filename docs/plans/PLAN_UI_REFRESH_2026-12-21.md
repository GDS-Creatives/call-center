# Plan — UI refresh: dashboard + about + contact (2026-12-21)

**Status (updated 2026-12-23):** ✅ **Implemented and browser-verified** — shared UI primitives, regrouped sidebars, mobile 68px rail, layout/CTA fixes (`c5ad9a3`), and Phase F follow-ups (`633ed21`). Browser QA at 1280/375 is recorded in `docs/reports/QA_FULL_SWEEP_2026-12-23.md`.

**The ask (owner, 2026-12-21):** the dashboard looks "not that good" — it needs a fresh look so it is **easy to use and organised**. The **font is good — keep it**. The **about** and **contact** pages get the same fresh look.

**Scope:** every dashboard surface (agent console, admin console, publisher portal) and the public `/about` + `/contact` pages. The visual-QA fixes from 2026-12-20 (`5548b83`) already removed the overlap/collision bugs — this plan is the **next step**: hierarchy, consistency, information architecture, usability.

**Deliverable:** `docs/reports/UI_REFRESH_QA_2026-12-21.md` (not yet written — before/after screenshots at 1280 + 375, a checklist per page) + the code.

---

## 1. What is wrong today (verified in the browser)

| Area | Problem |
|---|---|
| **Navigation** | Sidebar labels are inherited from old features (`Command`, `OPERATIONS CONSOLE` / `CONSOLE` / `ADMIN CONSOLE`); the agent list mixes Work, Billing and Account items under one `BILLING` heading; admin has many flat groups; icon choices don't match the words; collapsed/expanded states are inconsistent; the page title often differs from the nav label (`Wallet` vs "My Wallet", `Command` vs the greeting page). |
| **Page header** | Each page invents its own header: some put the search + CTA in the header, some below it; the eyebrow `ADMIN / AGENCIES` is repeated everywhere; headings wrap (`User Management`, `OPERATIONS / CAMPAIGNS`); descriptions vary in length; the one primary action isn't obvious. |
| **Cards / hierarchy** | Everything is the same glass card; every card has an uppercase micro-label; there is no clear "what matters first"; stat cards' sparklines are hard to read; cards are packed unevenly (some pages 1 wide column, some 4). |
| **Duplicate controls** | "Go online" exists in the top bar AND in the agent home card; "Take Call" duplicates the top action; some pages repeat the same link twice. |
| **Tables** | Dense, low-contrast headers; filter placement differs per page; status badges differ; rows don't show a hover target; the pager is inconsistent; some cells wrap (fixed codes are nowrap, but the layout is still cramped). |
| **Empty / loading / error** | "No data found" bare text; stuck "Loading…" (fixed on wallet); skeletons differ per page. |
| **Forms / settings** | Long lists of integration rows; fields without a clear grouping or a sticky save. |
| **About** | Huge hero with a lot of empty space; the story sections have no clear rhythm; the type scale jumps. |
| **Contact** | Hero fixed (contrast), but the two-column layout is unbalanced and the form fields are not clearly labelled; the success state is minimal. |
| **Mobile** | Not verified at 375px (F4). |

**Keep (the owner said so):** the typeface, the dark purple palette, the glass-card feel, the density, the eyebrow-labels as a *restrained* accent.

---

## 2. The target look — "easy to use and organised"

1. **One page anatomy** everywhere:
   `PageHeader` (eyebrow optional · title · one-line description · **one primary action** + secondary) → optional `Tabs` → `FilterBar` (one row) → content (`DataTable` / cards) → pager.
2. **One primary action per page**; secondary actions as ghost/icon buttons; no duplicated CTA (the top-bar "Go online" becomes the only online control).
3. **Sidebar IA** — grouped, consistent, matching page titles:
   - **Agent**: Workspace (Home, Take Calls, Calls, Campaigns, Campaign Updates) · Money (Wallet, Subscriptions) · Resources (Scripts, Training) · Account (Notifications, Support, Settings, Feature Requests) — **same 9 items**, regrouped.
   - **Admin**: Command (Overview, Reports) · People (Agencies, Agents, Users, Leads) · Operations (Campaigns, Publishers, Calls, Disputes, Recordings, Compliance, Logs) · Money (Payments, Reconciliation, Fees, Plans, Revenue) · System (CMS, Settings, Support, Skills, Calendar) — **same items**, clear headings, one matching icon language.
   - Keep the Phase A nav gate (admin 14 groups / agent 9 items) — this is a regroup, not additions.
   - Active state is the one most-specific match (already fixed) — verify every page.
4. **Tokens for consistency** (no new library): page gap 24, card padding 20–24, section title 15, eyebrow 11 with tracking, body 13–14, table row 44px; one `Badge` component with semantic variants (active/pending/rejected/online/offline); one `StatCard` (label, value, sub, optional sparkline) — the same on every dashboard.
5. **Reading order**: each overview answers *status → what to do next → numbers → detail*: greeting + status pill + primary action → 3–4 KPI stats → 2 main panels.
6. **Hierarchy**: fewer micro-labels; card titles are the heading; use the eyebrow only on the page header; values large, labels quiet; consistent contrast.
7. **Tables**: header uppercase 11px muted; row hover; a single status-badge style; filters always in the same bar; nowrap codes; pager bottom-right; empty state = icon + copy + CTA (F3).
8. **About / Contact** follow the public design language: the same header/footer, a clear section rhythm (label → headline → short body), generous but consistent spacing; Contact = balanced two columns (left: channels + expectations, right: a properly labelled form with inline errors + a real success state), 44px targets.

---

## 3. Slices (build order)

| Slice | What | Gate |
|---|---|---|
| **S1 — Design system pass** | New `PageHeader`, `SectionHeader`, `StatCard` unification, `Badge` variants, `EmptyState` (F3 icon), `DataTable` header/row/pager restyle, `FilterBar` one-row layout, spacing/typography tokens in `styles/dashboard.css` + `globals.css` | `lint:ui` PASS; every existing page still renders; screenshots |
| **S2 — Sidebar + top bar** | Regroup the nav (agent + admin + publisher), consistent icons/labels, one online control in the top bar (remove the card duplicate), user menu, collapse state | all pages reachable, active state correct, no overlap at 1280/1024/768 |
| **S3 — Agent console** | Command (hero status + next action, KPI row, panels), Take Calls, Calls, Wallet (My Wallet + Ledger), Campaigns, Scripts, Training, Support, Settings — each against the S1 primitives | every page uses `PageHeader`; one primary action; no duplicate CTA |
| **S4 — Admin console** | Overview, Agencies, Agents, Users, Leads, Payments, Reconciliation, Fees, Plans, Revenue, CMS, Settings, Compliance, Logs (incl. storage panel), Support, Skills, Calendar, Disputes, Recordings, Campaigns, Publishers, Calls | same; + the 44-check live gate untouched |
| **S5 — Public About + Contact** | About: section rhythm + typography; Contact: two-column balance, labelled form, validation, success state | contrast, tap targets, 375px |
| **S6 — Polish + 375** | The F4 mobile pass on the refreshed layout (Command, Calls, Wallet, Reports at 375/768/1280); F5 per-file inline-style zero on touched files; final browser pass | the `UI_REFRESH_QA` report (not yet written) + full gate |

**Use the design worker** for the visual craft (design-worker subagent) and the **browser** for every screenshot; iterate the worst pages first (Command, Calls, Payments, Agent 360, Compliance, Settings).

---

## 4. Acceptance checklist (done = all true)

- Every dashboard page uses the one `PageHeader` anatomy and shows **one** clear primary action.
- Sidebar: grouped, consistent labels that match page titles, correct active item on every route; no dead `CONSOLE` label flash; the Phase A nav count is preserved.
- The top bar has the single "Go online" control; no page-level CTA overlaps anything at 1280 / 1024 / 768.
- One `StatCard`, one `Badge`, one `DataTable` look across agent + admin.
- Empty, loading and error states use the shared primitives (F3) — no bare "No data".
- About and Contact: consistent section rhythm, readable contrast, labelled form fields, real success state, no horizontal scroll at 375.
- `npm run lint:ui` PASS (and **zero inline styles** in every touched file); `tsc` 0; vitest green (baseline never drops); `build` clean; `audit:docs` 0 broken; migrations untouched.
- No behaviour changed: no money paths, no permissions, no data shapes — **UI only**.
- The QA sheet has a before/after screenshot per page.
