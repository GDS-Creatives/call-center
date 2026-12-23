# PLAN — Phase F: Reports + Polish

**Date:** 17 December 2026
**Status:** ✅ **COMPLETE** — F1–F7 shipped and verified 2026-12-23 (F1 `ef4c795`; F2/F3/F5 `a5e788b`; F6/F7 `0c58a55`; fixes/public content/QA `633ed21`; QA fixes `f47a833`, `62a29d7`). See `docs/reports/STATUS_REPORT_2026-12-23.md` and `docs/reports/QA_FULL_SWEEP_2026-12-23.md`.
**Live queue:** `docs/WORKPLAN.md` → "Phase F" (F1–F7).
**Master spec:** `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` §F (F1–F6) + `docs/client/CLIENT_DECISIONS_2026-12-10.md` (the F6 decisions) + `docs/client/CLIENT_REPLIES_REPORT_2026-12-17.md` (the 2026-12-17 answers that closed D-40/D-41 and created F7).
**Effort:** ~5 dev-days.

> **The headline finding.** Phase F is not "polish". Underneath F1's five-tab report host there is a **live money-reporting defect**: the Admin Reports export returns **an empty file to a platform admin**, because the query filters `WHERE c.agency_id = $1` with an admin's `agencyId = null` — and `c.agency_id = NULL` matches no row. Worse, the same export **ignores the range the user selected** (it hard-codes 30 days), **sums invoice totals across every invoice status** while the screen counts only *paid* ones, and has **no row cap and no truncation signal** — so the file an admin downloads can disagree with the numbers on the screen. Phase F fixes that first, because a report that contradicts the ledger is the one defect this phase must never ship.

---

## 1. What Phase F is for

The client asked for the reporting to be a **real product**: five tabs, filters that stay put, a download on every tab, and the same quality of finish everywhere else (empty states, mobile, no inline styles).

Three things make it hard:

1. **A report must not become a second money truth.** Today four different surfaces compute "revenue" four different ways: the Reports summary (paid invoices only), the Reports export (all invoice statuses), Agent Earnings (pending invoice totals) and Top Performers (invoice totals with no status filter and **no agency scoping**). Phase F converges them on the canonical D5 finance service and the D7 reconciliation judge.
2. **The export must match the screen.** Same range, same filters, same definitions, same cap — or the download is a lie.
3. **The polish items are the visible ones.** An empty table that says "No data found", a training checkbox that ticks itself, a phone-width page that scrolls sideways.

---

## 2. What exists today (verified 2026-12-17)

| Surface | State today |
|---|---|
| `src/app/dashboard/reports/page.tsx` | **One undifferentiated page.** A 7/30/90-day range, four stat cards, four charts, one CSV/XLSX export link. **No tab host, no per-tab export, no persistent filters.** |
| `src/components/reports-charts.tsx` | Call Volume, Revenue, Conversion Rate, Avg Duration. Each empty state is literally **"No data yet."** — no icon, no CTA. |
| `src/app/api/v1/reports/*/route.ts` | Five routes (`summary`, `calls-volume`, `revenue`, `conversion`, `duration`). Each takes only `days` and **issues its own SQL directly**. |
| `src/app/api/v1/reports/export/calls/route.ts` | **The broken one.** See §3. |
| `src/server/services/admin-finance.ts` | **The canonical money read.** D5 shipped it: filters, `normaliseMoneyColumns()`, the 5,000-row cap and `X-Export-Truncated`. Phase F reuses it rather than writing a second money query. |
| `src/server/services/ledger-reconciliation.ts` | **The settlement judge.** The UI reads its verdicts; it never recalculates. Phase F must not recompute settlement either. |
| `src/server/services/publisher-portal.ts` | Publisher Overview + Payouts aggregate the persisted `retreaver_calls.payout_cents`. The payout CSV is assembled **in the browser** — no XLSX, no truncation contract. |
| `src/app/api/v1/agents/earnings/route.ts` | Sums **pending** invoice totals. |
| `src/app/api/v1/agents/top-performers/route.ts` | Sums invoice totals **with no invoice-status filter and no agency scoping**. |
| `src/app/dashboard/admin/dispositions/page.tsx` | The admin disposition review. The `sold` disposition already exists (`src/server/constants.ts`) and maps a lead to `converted` — but there is **no Closed Sale contract, entry path, feed, toast or leaderboard**. |
| `src/server/services/setup-status.ts` | `trainingDone = tutorialCount === 0 \|\| completed >= total` — so an agency with **no published tutorials** reports training as **complete**. The `required` badge is badge-only and is excluded from the denominator. |
| `src/components/empty-state.tsx` | Has **no icon** prop. |
| `src/components/data-table.tsx` | Defaults to a bare **"No data found."** |
| `src/server/services/permission-data.ts` | `admin → reports: ["manage"]`, `agent → reports: ["view"]`, `publisher → none`. |
| `src/app/dashboard/layout.tsx` | **Only the admin nav has a Reports item.** Agents hold `reports:view` but have **no nav item** and cannot find the surface; publishers are excluded entirely. |

---

## 3. F1 — The five-tab report host

### The tabs

**Overview · Calls · Revenue · Agents · Publishers**, with the URL carrying the tab and the filters, so a link is shareable and the back button works.

### The defect that must be fixed first: the export

The current export route (`src/app/api/v1/reports/export/calls/route.ts`) has **four** problems, all confirmed by reading the code:

| # | Problem | Consequence |
|---|---|---|
| 1 | `WHERE c.agency_id = $1` with an admin's `agencyId = null` | **A platform admin downloads an empty file.** `c.agency_id = NULL` matches nothing. |
| 2 | `c.started_at >= NOW() - interval '30 days'` — hard-coded | **The export ignores the range the user picked** on the screen (7/30/90). |
| 3 | `COALESCE(SUM(i.total_cents), 0)` over a `LEFT JOIN app.invoices` with **no status filter** | The export **sums every invoice status** while the summary screen counts **paid** invoices only — **the download and the screen disagree.** |
| 4 | No row cap, no `X-Export-Truncated` | A large range produces an unbounded file. D5 already fixed this pattern for the Payments centre. |

**The fix:** every tab's export is generated from **the same service call the tab's table uses**, with **the same filters**, so the two cannot diverge. The canonical machinery is already in the repo:

- `src/lib/csv.ts` → `csvCell()` (formula-injection neutralisation) + `toCsv()`
- `src/lib/excel.ts` → `toExcelBuffer()`
- the D5 pattern → the **5,000-row cap** and the **`X-Export-Truncated`** response header

**One money definition, used everywhere.** F1 introduces a single `src/server/services/reports.ts` (not yet written) that owns the metric definitions (calls, revenue, conversion, avg duration, per-agent, per-publisher) and reads them from the **canonical sources**: `admin-finance.ts` for money, the D7 judge's persisted verdicts for settlement, and `publisher-portal.ts`'s persisted `payout_cents` for publisher earnings. **A report never recomputes a charge.** The D7 three-era rule and the persisted `app.calls.buffer_charge_cents` stay authoritative — a report must never disagree with the reconciliation verdict.

### The scope rules (this is where the current code is unsafe)

| Caller | What they may see |
|---|---|
| Platform admin | **Every agency.** Today the admin gets nothing from the export — that is the bug. |
| Agency head | **Their own agency.** |
| Ordinary agent | **Their own calls only.** Today the agent holds `reports:view` and the route filters by `agency_id` — so an agent can read **agency-wide call counts and revenue**. That is an information leak and Phase F closes it. |
| Publisher | **Their own calls and payouts only.** The publisher role has no `reports` permission today; F1 adds a scoped read, never a management one. |

### The navigation gap

Agents hold `reports:view` but have **no Reports nav item**, so the surface is undiscoverable. F1 adds the item for the agent role (and keeps the admin's). **The nav stays at 14 admin groups** — Reports is already one of them, so this is a new item inside an existing group, not a new group.

### F1 acceptance

- Five tabs; the tab and every filter survive a page reload and are shareable by URL.
- **Every tab exports**, and the exported numbers **equal** the numbers on screen — proven by a test that renders the same fixture through both paths and compares them.
- An admin's export is **not empty**; an agent's export contains **only their own** calls.
- A report never contradicts the reconciliation verdict.

---

## 4. F2 — The training video

**The defect:** `trainingDone = tutorialCount === 0 || completedTutorialCount >= tutorialCount`. An agency with **no published tutorials** therefore reports training as **complete** — the step ticks itself. A training gate that can be satisfied by having no training is not a gate.

**The fix:**

1. **Zero tutorials is NOT "done."** With no published tutorial the step is **"not started"**, not "done", and the copy says the agency has not published training yet.
2. The Command page gains the training video surface (the spec's F2), with the progress recorded through the existing `app.tutorial_progress` machinery — `src/app/api/v1/tutorials/[id]/progress/route.ts` already persists it.
3. Completing the video marks **setup step 4** done in `src/components/ui/setup-card.tsx`, and `setup-status.ts` keeps the one definition of "training done".

**The `required` badge stays badge-only.** The existing comment in `setup-status.ts` is explicit: `required` is excluded from both the denominator and the go-live gate. That decision is not revisited here.

---

## 5. F3 — Empty states and copy

The shared primitives are the fix, not a per-page patch.

| File | Change |
|---|---|
| `src/components/empty-state.tsx` | Add an **icon** prop (the spec asks for icon + copy + CTA). |
| `src/components/data-table.tsx` | The default empty state stops being the bare **"No data found."** — it becomes the shared `EmptyState` with an icon and a CTA. |
| `src/components/reports-charts.tsx` | Each chart's empty state becomes a real one, not **"No data yet."** |
| Command / Calls / Wallet | The remaining non-icon, non-CTA states are converted. |

**Acceptance:** no surface ships a bare "No data" string. The rule is enforced by a test that walks the dashboard TSX for the banned strings, so it cannot regress.

---

## 6. F4 — The mobile pass (375px)

The responsive groundwork exists (`FilterBar` becomes a sheet below 1023px; the Calls grid collapses; the console rail and wallet grid respond), but **nothing has been verified in a browser at 375px** — the claims are from reading the CSS, not from a rendered page.

**F4 therefore starts with a browser pass, not a code change.** `test-worker` drives the real app at **375 / 768 / 1280px** on Command, Calls, Wallet and the new Reports host, and reports the real numbers: horizontal scroll, tap-target size, console/rail behaviour.

**Acceptance:** no horizontal scroll at 375px on any of the four surfaces; the FilterBar collapses to a sheet; every tap target is ≥44px.

---

## 7. F5 — The inline-style sweep

The committed baseline is **266** inline styles; the tree is at **250**. F5 drives the inline styles to **zero on every file Phase F touches** — not the whole repository (that is not F5's job, and the baseline gate stays).

**The lint script's blind spot, fixed as part of F5.** `scripts/lint-ui.mjs` enforces an **aggregate repository baseline** (`lint-ui-baseline.json`), so a file can gain ten inline styles while another loses ten and the gate still passes. Its comment mentions a two-chart limit but the implementation only checks the four-Card limit. F5 makes the gate able to say **"this file regressed"**, which is the only way a per-file zero is enforceable.

**Also fixed in the same pass:** `src/app/dashboard/reports/page.tsx:145` still carries an inline style.

**Acceptance:** every Phase F file is at **zero** inline styles, and the gate fails on a per-file regression.

---

## 8. F6 — Closed Sale

This is the largest F item and the one with the most client decisions attached.

### What exists

The `sold` disposition already exists (`src/server/constants.ts`) and maps a lead to `converted`. The admin disposition review page exists. The outbox + notification infrastructure exists. What does **not** exist: a Closed Sale contract, an entry path, a feed, a toast, a timestamp disclosure, or a leaderboard.

### What the client answered

**On 2026-12-10:** **Both** a **new admin entry** *and* a **status change on an existing lead**, plus **agent-recorded sales**, a **platform-wide notification feed** — *"Congratulations to \<agent\>…"*, visible to **every agent on next login** — with **relative timestamps randomised within 2 min – 7 h** (stable per sale), **plus a leaderboard**.

**On 2026-12-17 (the latest answers, which override parts of the above):**

| Decision | Status | Consequence for the build |
|---|---|---|
| **D-41 — the leaderboard** | **CLOSED — the client said "Yes."** | The leaderboard **ships** in F6. It is no longer held back as a switch. |
| **D-40 — the timestamp disclosure** | **CLOSED — "closed sale timestamp should not be shown on the leaderboard."** | **No timestamp appears anywhere on the leaderboard.** The randomised 2 min – 7 h mechanism is **not used there**, and **no disclosure line is needed** — there is no time to disclose. |

The client's exact wording on the announcement: *"Anyone who closes a sale should [see it]. It should first shown as a Side Notification that example 'John closed an FE policy with AP'… we need to show this on the sign up site as a form of marketing. We need to also show this on agent portal."*

**The announcement format is therefore fixed:** **first name + policy type + carrier, and nothing else.** No time, no amount, no agency name, no policy number. The canonical shape is `"John closed an FE policy with AP"`.

> **Why the format is a security rule, not a copy preference.** A Closed Sale announcement is built from a lead, and a lead carries PII (caller number, name, premium, carrier, notes). The format is the boundary that decides what leaves the system: **three non-identifying fields**, so a public surface can show it safely. The build must render the announcement from **those three fields only** and must never interpolate the rest of the lead.

### The build

1. **The contract.** The existing `sold` disposition is mapped explicitly to the client's "Closed" — rather than inventing a parallel concept. The disposition row gains the missing facts the client's model needs: the **product (policy type)**, the **carrier**, and the **sale timestamp**.
   - The sale timestamp is **recorded** (it is the fact the leaderboard orders by, and the admin needs it) but it is **never displayed** on the leaderboard, the side notification, the sign-up site, or the agent portal.
2. **Two entry paths.** The **admin entry** (new) and the **status change on an existing lead** — plus **agent-recorded sales**, which is a third path and needs its own permission: an agent may record a sale for **their own** lead, never for another agent's.
3. **The feed.** A platform-wide feed row ("Congratulations to \<agent\>…"), delivered through the **existing outbox** so it is exactly-once and viewer-scoped — and visible to every agent **on next login**.
4. **The toast.** Fires on the disposition becoming Closed.
5. **The side notification.** The client's format: *"John closed an FE policy with AP"*. It appears as a side notification when the sale closes, on the **public sign-up site**, and in the **agent portal**. It is rendered from the **three-field announcement**, never from the raw lead.
6. **The leaderboard.** Ranks agents by closed sales. **No timestamp column, no time filter, no "closed 3h ago"** — the client was explicit. The ranking basis must be stated on the surface (count of closed sales), and the ordering must be stable (ties broken by name, so the order does not jitter between reloads).

**Money:** a Closed Sale **does not move money**. It is a disposition and a notification. The invoice/ledger paths are untouched.

---

## 8b. F7 — Closed Sale marketing showcase (NEW, from the client's 2026-12-17 reply)

F7 is the **new scope** the client added alongside the leaderboard "yes":

> *"apart from agents the admin can add closed sales reports and showcase it to agents as the form of marketing"* … *"we need to make it so the admin can create some agents and put it so it showcases the success of agents."*

### The four capabilities

| # | Capability | What it means |
|---|---|---|
| **F7-a** | **Admin-added showcase sale** | The admin can add a showcase sale **by hand** — not tied to a real sale event. This is the client's "admin can add closed sales reports". It is a **marketing record**, not a lead and not a disposition. |
| **F7-b** | **The side notification** | The client's format fires on close: *"John closed an FE policy with AP"*. (This is the shared mechanism with F6 — F7 defines it, F6 consumes it.) |
| **F7-c** | **Public social proof on the sign-up site** | The same line appears on the **public** sign-up page as marketing. **This is the one place in the whole platform where a real person's name leaves the signed-in perimeter.** |
| **F7-d** | **Admin-created agents showcasing success** | The admin can create an agent and put it on the showcase, so the leaderboard and the public page can show a success story. |

### The rule that governs F7

**A real agent's name is never published without an explicit opt-in.**

The client asked for the showcase to be marketing on the sign-up site, and we are not blocking on it — we are implementing the **safer default** and telling the client it is one line to change:

- The announcement carries **first name only** (the client's own example), **policy type**, and **carrier**. **No timestamp**, no amount, no agency, no last name, no image.
- A **showcase entry is opt-in per agent** and **removable on request** — an agent can ask to be removed and their name stops appearing.
- The **admin-added showcase sale (F7-a)** is an **admin-created marketing record**, so it is **not a real person's data** and needs no opt-in — but it still renders through the **same three-field formatter**, so it cannot smuggle a free-text string into the public surface.
- The **public surface reads a dedicated, denormalised projection** — never a lead, never a disposition, never a wallet row. The projection holds exactly the three display fields plus the opt-in flag.

### F7's own risks

| Risk | Why it matters | What we do |
|---|---|---|
| **A public page leaks an agent's name** | It is the only surface that publishes to the internet. | **Opt-in required**, first name only, three fields only, removable. |
| **An admin "showcase sale" becomes a way to publish arbitrary text** | A free-text field on a public page is an injection and a liability. | The admin entry is **structured** (agent, policy type, carrier) and is **rendered through the same formatter** — no free-text field reaches the public page. |
| **A showcase sale is mistaken for a real sale** | It would corrupt the leaderboard and any conversion reporting. | Showcase entries are **flagged as showcase** in the source of truth and are **excluded from money, conversion rates and the closed-sale counts** unless the client explicitly asks otherwise. |
| **The showcase becomes a second source of truth for sales** | Two writable truths for "how many sales did we close" is exactly the pattern this project forbids. | The **leaderboard counts real closed sales only**. Showcase entries are a **separate, clearly-labelled** marketing set. |

### F7 acceptance

- The public sign-up page shows a showcase line in exactly the client's format, and **shows no agent's name** without an opt-in.
- **No timestamp** appears on the sign-up page, the leaderboard, the side notification, or the agent portal.
- A showcase entry the admin adds by hand renders correctly and is **not counted** as a closed sale in the leaderboard.
- An agent removed from the showcase **stops appearing** on the public page and in the agent portal.
- The announcement is built from **three fields only** — proven by a test that asserts a lead containing a phone number, a name and notes produces an announcement containing **none** of them.

---

## 9. The build order — seven slices

| Slice | What | Why it is its own slice |
|---|---|---|
| **F1a** | The reporting service (one metric definition) + the export defect + the scope rules | The money definitions and the export correctness must be right **before** any chart is drawn. |
| **F1b** | The five-tab host, the panels, the per-tab exports, the nav items | A UI layer over a service that is already proven. |
| **F2 + F3** | The training video + the shared empty-state/copy pass | Independent of each other; both are small and share the primitives. |
| **F4 + F5** | The browser mobile pass + the per-file inline-style sweep | Both need the finished screens, and both are verified in a real browser. |
| **F6** | The Closed Sale contract, the entry paths, the feed, the toast, the leaderboard | The largest item. **D-41 and D-40 are both closed**, so the leaderboard ships with **no timestamp**. |
| **F7** | The showcase set: the admin-added showcase sale, the three-field formatter, the public sign-up projection, the opt-in | It **depends on F6's announcement format**, and it is the only slice that publishes to the internet — so it gets its own gate. |

**Nothing in Phase F moves money.** The four live money gates are re-run after Phase F, **one at a time**.

---

## 10. Tests

| Suite | What it proves |
|---|---|
| `reports.test.ts` | The metric definitions; **the exported rows equal the displayed rows** for every tab and every filter combination. |
| `reports-export.test.ts` | An admin's export is **not empty**; an agent's export contains **only their own** calls; the range and filters are honoured; the 5,000-row cap and `X-Export-Truncated` work; the CSV is formula-injection safe. |
| `reports-scope.test.ts` | An agent cannot read another agent's or the agency's aggregate numbers; a publisher sees only its own. |
| `setup-status.test.ts` (extended) | **Zero published tutorials is NOT "training done"**; completing the video marks step 4 done. |
| `empty-state.test.ts` | No dashboard surface ships a bare "No data" string; `EmptyState` renders the icon; `DataTable`'s default empty state is the shared one. |
| `closed-sale.test.ts` | The disposition contract; the agent may record a sale **only for their own** lead; the feed row is written **once**; the **leaderboard ships** and shows **no timestamp**; the announcement is exactly *"John closed an FE policy with AP"*; the leaderboard order is **stable** across reloads. |
| `showcase.test.ts` (new, F7) | The **three-field formatter** emits only first name + policy type + carrier — a lead containing a phone number, a full name and notes produces an announcement containing **none** of them; a **showcase entry is not counted** as a closed sale; the public projection returns **only opted-in** agents; an agent removed from the showcase **disappears** from the public page and the agent portal; the admin-added showcase sale **never renders free text**. |
| `lint-ui` (extended) | A per-file inline-style regression **fails** the gate. |
| Playwright (375/768/1280px) | No horizontal scroll; the FilterBar collapses to a sheet; tap targets ≥44px. |

---

## 11. The Phase F gate

```
npm run typecheck          # 0 errors
npx vitest run             # green — baseline 1636 passed / 5 skipped / 180 files, never below
npm run build              # clean
npm run lint:ui            # PASS, and every Phase F file at ZERO inline styles
npm run audit:docs         # 0 broken references
npm run check:migrations   # PASS
npm run migrate:dry-run    # PASS
npm run verify:money       # PASS — 40 checks
npm run verify:money:replay# PASS — 42 checks
npm run verify:credits     # PASS — 43 checks
npm run verify:reconciliation # PASS — 29 checks
Lighthouse a11y ≥ 95       # Command, Calls, Wallet (+ the new Reports host)
Client QA                  # passes
python scripts/graphify-update.py
```

---

## 12. The risks worth naming now

| Risk | Why it matters | What we do about it |
|---|---|---|
| **A report that disagrees with the screen** | The client downloads a file that does not match what they were looking at. | **One service, one definition.** The export is generated from the same call the table uses, and a test compares them row for row. |
| **A second money truth** | Four surfaces already compute "revenue" four ways. | The canonical D5 finance service and the D7 judge own the numbers; F1 reads them and **never recomputes a charge**. |
| **An agent reading agency-wide money** | The `agent` role holds `reports:view`, and the current route filters by agency. | The scope rules in §3 are enforced server-side and tested. |
| **An unbounded export** | A large range produces a file with no cap. | The D5 pattern — 5,000-row cap + `X-Export-Truncated`. |
| **A training gate that passes itself** | Zero tutorials currently reads as "training complete". | Zero tutorials is **"not started"**, and the setup card says so. |
| **A lint gate that cannot see a regression** | An aggregate baseline lets one file regress while another improves. | The gate learns to fail **per file**. |
| **A leaderboard with a time on it** | The client said plainly that the timestamp **should not be shown**. | The leaderboard ships with **no timestamp column and no relative time**; a test asserts the string never reaches the surface. |
| **Publishing a real agent's name without consent** | The sign-up page is the only surface that leaves the signed-in perimeter, and it is marketing. | **Opt-in per agent**, **first name only**, **three fields only**, removable on request, and the public surface reads a **denormalised projection** rather than a lead. |
| **A showcase sale becoming a second sales truth** | Two writable truths for "how many sales did we close" is the pattern this project forbids. | The leaderboard counts **real closed sales only**; showcase entries are a **separate, labelled** marketing set that never enters money or conversion counts. |

---

## 13. Explicit non-goals for Phase F

- **No money moves.** Phase F reads and reports; it never writes a ledger row, an invoice or a wallet entry.
- **No settlement recalculation.** The D7 judge owns the verdict, the three eras stay authoritative, and the persisted `buffer_charge_cents` still wins over a mutable current price.
- **No new admin nav group.** Reports already exists; F1 adds an item inside it and keeps the admin at 14 groups.
- **No Phase E or Phase G work.** The Admin Logs slot (`/dashboard/admin/logs`) is Phase E's; the Compliance slot (`/dashboard/admin/compliance`) is Phase G1's. **Both stay dead links until their own phase ships** — F does not fill either.
- **No timestamp on any Closed Sale surface.** The sale timestamp is **recorded** but **never displayed** on the leaderboard, the side notification, the sign-up site, or the agent portal. The randomised-relative-timestamp mechanism from the 2026-12-10 plan is **not used** — the client's 2026-12-17 answer replaced it.
- **No free text on the public sign-up page.** The admin-added showcase sale is **structured** (agent, policy type, carrier), not a text box, so nothing arbitrary can reach the internet.
- **No publication without consent.** A real agent's name appears on the public sign-up site **only** with an explicit opt-in, and only as a first name.

---

## 14. Where this plan lives

| File | What it holds |
|---|---|
| **this file** | The full Phase F build plan. |
| `docs/WORKPLAN.md` → "Phase F" | The live queue: the task table, the gate, the effort. |
| `docs/PROGRESS.md` | The append-only log — one line per slice as it ships. |
| `docs/plans/PLAN_PHASE_E_LOGS_AND_AGENT_360_2026-12-16.md` | The Phase E plan (runs before this one). |
| `docs/plans/PLAN_PHASE_G_DEFERRED_INTEGRATIONS_2026-12-16.md` | The Phase G plan (runs last, after this one). |
