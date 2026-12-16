# Coverage Calls — Phase-by-Phase Delivery Report

**Date:** 15 December 2026
**Status:** **39 of 54 core tasks shipped (72%).** Phases 0, 0.8, A and C are complete. Phase B is complete except the one item that needs your paperwork. Phase D is 5 of 8 done — the money foundation is live, three money tasks remain. Phases E and F have not started. Phase G is deliberately deferred.

> This is the **phase-wise** view: for every phase, exactly what is done, what is left, and what it is waiting on. The day-to-day client update is `CLIENT_UPDATE_2026-12-12.md`; the technical queue is `../WORKPLAN.md`.

---

## 1. At a glance

| Phase | What it covers | Tasks | Status |
|---|---|---|---|
| **0** | Design system — one set of colours, spacing, text sizes and components | 6/6 | ✅ Done |
| **0.8** | Codemod + theme hardening — the whole console on the design system, real light/dark | 6/6 | ✅ Done |
| **A** | Declutter — fewer menu items, merged screens, old links still redirect | 10/10 | ✅ Done |
| **B** | Sign-up + first run — two-step sign-up, setup checklist, onboarding call, SMS OTP | 5/6 | 🟡 **B0 waiting on your 10DLC business data** |
| **C** | Calls Hub — 9 filters, saved views, export, recording player, masked caller ID, the caller-ID charge | 7/7 | ✅ Done & verified |
| **D** | Money — single wallet, running balance, admin credits, reconciliation view, 14-day funding lock, fee consent | 7/8 | 🟡 **D5 + D7 + D8 shipped · D6's consent half shipped, the fee debit waits on you** |
| **E** | Logs & Agent 360 — admin log centre, full single-screen agent profile | 0/5 | ⏸️ Not started — the build plan is being written |
| **F** | Reports + polish — report tabs, empty states, mobile pass, Closed Sale feed | 0/6 | ⏸️ Not started |
| **G** | Deferred integrations — identity verification, e-sign, Meta Pixel, GHL, publisher provisioning | 0/6 | ⏸️ Deferred on purpose |

**Shipped: 41 / 54 core tasks (76%). Remaining: 13** — B0 (1), D6's second half (1), E1–E5 (5), F1–F6 (6). Phase G is a separate, deliberately deferred batch of 6.

> **Four independent final reviews came back this week.** The reconciliation view (D7) and the caller-ID charge (C7) each had defects that would have produced **false mismatches** — a screen crying wolf — rather than wrong money; both rounds are now closed. The new Payments centre (D5) came back **clean**, with five smaller issues found and fixed. The newest review (the funding lock and the consent machinery) is in flight. Details in §12.

---

## 2. Phase 0 — Design System Foundation ✅ DONE (6/6)

**What it was.** Every screen used its own colours, spacing and card styles, so nothing matched and anything new had to re-invent the look.

**Done**
- One token set: type scale 13–32px, 8 spacing steps, 3 radii, 2 shadows — light and dark both defined.
- One card component (3 variants), replacing five ad-hoc card classes. Nested cards are now impossible by the gate.
- Shared primitives built once: Page Header, Stat Card, Form Field, Badge, Tabs, Filter Bar — each with its own loading, empty, error and disabled states.
- A right-side detail sheet with ESC-to-close and a focus trap.
- A `/dev/ui` gallery page that shows every primitive and every state on one screen.
- The `lint:ui` gate: the build now **fails** on new inline styles, hard-coded colours, text under 13px, or nested cards.

**Left:** nothing.

---

## 3. Phase 0.8 — Codemod + theme hardening ✅ DONE (6/6)

**What it was.** The console looked finished but was layered over an older stylesheet, so the "new" design was being overridden in places and light mode was an afterthought.

**Done**
- **1,588 inline style attributes converted** to utility classes (1,899 → 266 remaining, and Phase F5 drives that toward zero on the pages we touch).
- **236 hard-coded colours** centralised into one file, so a theme change is one edit.
- Real theme tokens (`--surface-*`, `--shadow-card`, `--capsule-bg`) — light mode is now a genuine theme, not a filter.
- Console rail de-duplicated (there were two nested sidebars), 42px touch targets, duplicated labels and a floating collapse button removed.
- **Role redirects happen on the server**, so admins and publishers land on their own dashboard before the first paint — no "Redirecting to…" flash.

**Left:** nothing.

---

## 4. Phase A — Declutter ✅ DONE (10/10)

**What it was.** Too many menu items, duplicated screens, and links that went nowhere.

**Done**
- New navigation for both roles (admin 14 groups, agent 9) — and **every old URL still redirects**, so no bookmark breaks.
- Leads and Recordings are now **tabs inside Calls**, not separate screens.
- Campaign Updates deleted. Pool Wallet deleted — not hidden, deleted (it is replaced by the single wallet in Phase D).
- Skills moved to Settings › Products, shown as three configurable rows.
- Fees removed from the Payments menu (the route is kept and returns in Phase D5).
- Copy fix: "Create Your Sales script".
- The sidebar rebuilt on the Phase 0 primitives — one rail, one logo, 42px targets, correct active state.

**Left:** nothing.

---

## 5. Phase B — Sign-up + First Run 🟡 5 of 6 done

**What it was.** A new agent landed on an empty dashboard with no idea what to do, and the SMS verification step did not exist.

**Done**
- **B1 — Two-step sign-up.** Step 1: name, email, phone, password, terms. Step 2: pick products, licensed states (optional multi-select). The agent's picked products and states survive even when the agent row is created lazily.
- **B2 — A setup status API** plus the Go-Online blocker rules, so the platform knows exactly what each agent is still missing.
- **B3 — The "Getting set up" card** with five steps: Identity, Wallet, Onboarding Book, Training Watch, Go Live (locked or ready).
- **B4 — A first-login onboarding-call sheet** that opens once, persists that it was booked, and links to the booking.
- **B5 — Phone OTP.** Send, confirm, verify. 6 digits, 10-minute expiry, 5 attempts, 3 sends per hour, and a fallback when one carrier does not deliver.

**Left — B0, and it is waiting on you**
> **10DLC registration:** confirm/create the brand, register the `2FA` messaging campaign, and assign a local number. The code is complete and tested; only the *live carrier approval* is missing.

To register the brand, Telnyx needs four things from you:

1. Your **EIN** (Employer Identification Number)
2. Your **exact legal business name**, exactly as registered
3. Your **registered business address**
4. **Three sample SMS messages** you would send to a customer (the carriers use these to verify the texts are genuine)

Plus access to the Telnyx account to register the brand and the messaging campaign.

Everything else in this phase works today and can be tested while that paperwork is in flight.

---

## 6. Phase C — Calls Hub ✅ DONE (7/7)

**What it was.** The Calls screen could not be trusted or used on a phone, and the caller ID was visible to agents with no payment attached to it.

**Done**
- **C1 — Nine filters** on the calls list (campaign, agent, state, date, price, source and more) with the joins to support them.
- **C2 — The filter bar is shareable.** Filters live in the URL, so a view can be bookmarked or sent to a colleague, and saved views work.
- **C3 — Three tabs** (All / Leads / Recordings) inside Calls.
- **C4 — Caller ID is masked by default.** Admins can always see it; an agent sees it only after the buffer elapses; **every reveal is written to an audit trail**.
- **C5 — Export respects the filters** and carries every column.
- **C6 — Recordings play inline.** The player streams and seeks properly (HTTP range requests), and the recording can still be downloaded.
- **C7 — The caller-ID charge, as you specified.** The reveal and the payment are **one atomic event** at the buffer crossing, priced at the campaign's per-call price, and **if the wallet is short the number stays masked** — no partial charges, ever. Full detail in §7 below.

**Left:** nothing.

---

## 7. Phase D — Money 🟡 7 of 8 done

**What it was.** Money lived in three places at once (an agent's own ledger, the agency's ledger, and a pool allocation), so balances did not reconcile, a top-up could look like it landed twice, and the same call could be charged twice.

### Done

**D1 — The running balance** — every ledger line now shows the balance *after* that line, so `previous + amount = current` is visible on the page. It is maintained by the database itself, so it cannot drift.

**D2 — One wallet per agent.** The agency pool is gone as a thing — not hidden, gone.
- The pool's money became **agency money** in the ledger (it had no trail of its own before, so it was invisible on screen).
- **No agent's spendable balance changed by a single cent** — verified line by line against the live database.
- **No money was created or lost.** The total across all ledgers rose by exactly the amount that was sitting in the pool, to the cent. A check inside the migration aborts the whole change if it would ever move more than the pool held.
- A real **double-charge bug disappeared** with it: the old pool path wrote both an allocation deduction *and* a personal charge for one call.
- The ledger is now **append-only at the database level** — the database itself refuses edits, deletes and even a `TRUNCATE … CASCADE`.

**D3 — Admin › Payments › Credits.** Money you move by hand, with the paperwork attached.
- One screen, both directions (credit or debit), against an account or an individual agent. Amounts are converted to cents by the database, never through a floating-point number.
- **The money and its paperwork are written in the same transaction.** If the audit line cannot be written, the money does not move. There is no path that changes a balance without leaving a record.
- **Every entry is stamped with the admin's IP address**, the browser's user agent, the reason, and who did it — plus *which header* the IP came from, so an auditor can judge it rather than take it on trust.
- **A debit can never overdraw a wallet.** The balance is read while the database holds the wallet's lock, so the check and the write are one atomic step.
- **Bulk CSV import — all or nothing.** A typo on line 9 cannot leave lines 1–8 applied. The format is explicit (`kind,target,amount,direction,reason`), the file is checked in full before anything is written, and the result tells you exactly what happened to each line.
- **Re-importing the same file can never double-credit.** The same file twice applies nothing the second time; a *different* file with the same rows is refused and asks you to confirm.
- The older ledger endpoint was a second, unlogged way to move money — **that is now closed**.

**D4 — The agent wallet page** shows the "Balance after" column, so an agent can verify their own ledger without opening a spreadsheet.

**D5 — The Payments centre, rebuilt as five tabs.** The admin Payments page is one place with five tabs — **Payments** (the Stripe card payments, unchanged) · **Fees** (dialer + software access) · **Credits** (the hand-made movements) · **Ledger** (every movement, every pot) · **Invoices** (what was billed, per call).
- **Shipped and independently reviewed** (the backend review came back clean — no serious problems; the five smaller issues it found are fixed).
- Every tab has **filters and an export** (CSV or Excel, up to 5,000 rows). **If a download was cut at the limit, the file says so** rather than looking complete.
- **The Ledger tab shows the balance after every line**, so `previous + amount = current` is checkable on the screen.
- **The filters are honest.** An impossible filter (a bad date, an unknown type, a status the database cannot hold) is **refused with the allowed values** — never silently ignored, so a narrowed list always means what it says.
- **One rule worth knowing:** an agent's wallet is **one pot**, keyed by the agent. Choosing an agent shows their **whole** wallet, even the lines that came from another agency; choosing an agency shows **only that agency's own money**.
- These screens are for platform admins only — an agent can never load the platform-wide ledger, even with a valid link.
- **The export is safe to open.** A cell whose text could be read as a spreadsheet formula is neutralised, and a negative amount stays a negative amount rather than being turned into text.

**D7 — The reconciliation view.** One screen that answers the only question that matters about money: *for this call, who was supposed to pay what, who actually paid it, and does the number on the wallet still add up?*
- It shows the **sum of the ledger lines next to the displayed balance** for every wallet. They must be equal.
- It judges each call against **the same rules the system charges by**, stated once as one function and unit-tested.
- **Five verdicts, and only one of them is red:** `reconciled`, `not_charged` (nothing moved, and the row says **why**), `short` (the wallet held less than the call was worth), `unknown` (the state at that instant cannot be reconstructed from an append-only ledger — reported, never guessed), and `mismatch` (the numbers disagree — the row an admin sees first).
- **It knows which charging rule was live when each call happened.** Our rules changed twice while the platform was running. The screen does not judge an old call by today's rules, and each row shows which set of rules was applied to it. (Getting this wrong produced **15 false mismatches** for calls from 4–13 October; the live gate caught it and it was fixed.)
- Verified against the live history: the last 20 calls, the numbers re-computed with an independent query, and **every call in the database that ever moved money**. Zero mismatches.
- **Both review findings are now fixed** — the screen judges a C7 charge against **the amount actually charged** (recorded on the call at the time), and it accepts the **one-or-two charge lines** the old pool-era writer could have produced. **The money itself was never wrong — only the screen's reading of it.**

**D8 — The 14-day funding lock.** An agent who has not had money added for 14 days is taken out of the call rota, with a warning on day 10.
- **The lock is not a stored flag — it is worked out from the ledger every single time.** There is no "locked" column anywhere. The moment a top-up lands, the lock lifts by itself: **no admin step, no unlock job, no second place where the answer could live.**
- **The clock only moves when money arrives.** A deposit counts; a charge, a refund or a payout does not. An agent who has never been paid in starts their clock on the day their account was created.
- **A wallet that still holds money is never locked** — however long ago the last deposit was. That is your "skip if balance > 0" rule, and it is checked separately from the 14 days.
- **The day boundary is exact.** 13 days and 23 hours is not locked; exactly 14 days is.
- **It is enforced in three places, all from the same rule:** the Go Online button, the router that picks who answers, and the Retreaver ping that decides whether a publisher's call is accepted. A locked agent cannot slip in through any of them.
- **If the system cannot read the clock, it does not lock anyone.** An unknown clock must never take a working agent off the rota.
- **The notices go out once and only once.** A daily job writes the day-10 warning, the day-14 notice and the "you are back" notice; each has a unique id, so a repeated run cannot send a duplicate. The job **never moves money**.
- **Where you see it:** the agent's Take Calls checklist, the setup checklist, and a new **Funding** column on the admin Agents roster (the balance, a warning badge, or a "Locked" badge).
- ⚠ **One deliberate safeguard:** the *enforcement* is switched off by default and the warning notices go out regardless. We measured the live data — **2 of the 9 approved agents have never been paid in and hold $0.00**, so switching the lock straight on would have taken them off the rota on day one without ever having seen a warning. The lock is switched on only after a full 10-day notice window has passed.

**D6 (first half) — The consent machinery and the per-agency default.** The part of the fee work that touches no money is shipped.
- **New agencies default to pay-as-you-go.** Existing agencies are **untouched** — verified on the live database after the change: every existing agency kept the setting it had.
- **Consent is recorded per agent, as an append-only event** — agent, person, yes/no, the policy version, the exact words they agreed to, the policy link, the IP address and where it came from, the browser, the device, and the time. **Nothing is ever edited or deleted.** Turning consent off is a *new* entry saying "off", not an erasure.
- **The current consent is the most recent entry at the version of the policy that is live today.** Consent given under an older policy is not valid.
- **It fails closed, on purpose.** Until the revised privacy policy is published and its version matches, **no fee can be auto-charged and no consent can be recorded.** That is the safe behaviour, not a bug — and it is why we still need your answer on the privacy policy.
- **The evidence table is protected in the database, not just in the code.** Edits, deletes and even a truncate are refused by the database itself, and the table is locked down to agency scope — the same rule as the wallet ledger. (The first draft used a more open rule that would have let anyone read every agent's IP address or write a forged consent; we caught that in review and fixed it.)
- **In the app:** the agent's wallet page has the consent checkbox (off by default, and disabled while the policy is not published), and the admin Plans page has a per-agency switch between "Subscription + wallet" and "Pay-as-you-go".

### Also shipped inside this phase — C7, the caller-ID charge (your 10 December rule)
- **The reveal and the payment cannot come apart.** One database transaction; the outcome is recorded on the call itself (`charged` / `blocked` / `free` / `not_crossed`), and the screen that shows the number reads that recorded outcome — so the two can never tell different stories.
- **A shortfall blocks the reveal; it never charges a fraction.**
- **The price is the campaign's per-call price**, and the "Go Online" check uses the **same price function** as the charge — so the button can never let an agent go live that the charge would then refuse.
- **"Go Online" is now honest.** A balance of $1 no longer unlocks Go Online when every live campaign costs $35. It requires enough for **at least one** live campaign, with your wording: *"Not enough funds in the wallet. Please add funds to go live."*
- **Routing eligibility is per campaign, as you asked.** $30 in the wallet allows a $20 campaign and excludes a $35 one.
- **One payment per call.** The charge used to happen at the end of the call, separately from the reveal; there is now exactly one place money moves for a call.
- **A plan covers the call.** If the agent's subscription covers the call, no wallet charge is made, the number is still revealed, and the call is counted against the plan's allowance in the same transaction. This is the one place where we deliberately changed an existing money rule, because it is what your contract requires.
- **Three independent triggers, one outcome** — the scheduled job at the buffer crossing, the agent opening the call, and a 30-second sweep. All idempotent: the same call can never be charged twice, however many times they fire.

### Left

| Task | What remains | Waiting on |
|---|---|---|
| **D6 (second half)** | **The fee debit and the automatic charge.** The consent machinery, the per-agency default and the screens are shipped; what is left is the part that actually moves money: one canonical "charge this fee" service used by both the admin button and the automatic sweep, the overdraft refusal, and the audit trail. | **You, two things:** (1) do you want to write the revised privacy policy, or shall we draft it for your review? (2) **which balance does the auto-charge debit — the agent's wallet, or do we keep the current agency-pays model?** We found that today's "Charge" button moves no money at all, so the auto-charge needs a pot to debit. Our recommendation is the agent's own wallet. |

> **D8 is done** — nothing further is waiting on you.

---

## 8. Phase E — Logs & Agent 360 ⏸️ Not started (0/5)

**What it is.** A single admin log centre, and a full one-screen profile for any agent.

| Task | What it will deliver |
|---|---|
| **E1** | An access-log table with fraud-prevention fields — a login from a new IP appears in the log within 5 seconds |
| **E2** | A webhook-events table with writers for Stripe, Retreaver and Didit — a bad Stripe signature is recorded as `status = error` |
| **E3** | Admin › Logs with four tabs (Access, Webhooks, Payments, Calls), a filter bar and export |
| **E4** | Agent 360 — `/dashboard/agents/[id]` with six tabs and a fraud dashboard: login history, calls taken, session timeline and risk flags on one screen |
| **E5** | A 180-day purge worker and a storage guard (monthly partitions, table-size monitoring, a 70% alert) |

**Waiting on:** nothing from you. It depends on migrations 0081–0085 and the proxy work from Phase A, both of which are in place. **The build plan is being written now**, so it starts as soon as Phase D's last half is done or in parallel with it.

---

## 9. Phase F — Reports + Polish ⏸️ Not started (0/6)

**What it is.** The reporting layer and the last pass of polish across the new screens.

| Task | What it will deliver |
|---|---|
| **F1** | Reports with five tabs — Overview / Calls / Revenue / Agents / Publishers — each with filters, persistent filter state and export |
| **F2** | A training video on the Command screen with completion tracking (marks step 4 of the setup card done) |
| **F3** | An empty-state and copy pass across every new page — no bare "No data"; each gets an icon, copy and a call to action |
| **F4** | A mobile pass at 375px on Command, Calls and Wallet — no horizontal scroll, and the filter bar collapses into a sheet |
| **F5** | A final design gate sweep — drive inline styles to zero on every touched page; no hard-coded colours, no text under 13px, no nested cards |
| **F6** | Closed Sale: a congratulations toast, an in-app notification feed, and a Main Admin "Closed Sale" entry — plus agent-recorded sales and a leaderboard |

**F6 waiting on you — two short answers:**
1. **Leaderboard — yes or no?** It is a ranked list of agents by closed sales and total annual premium, visible to everyone.
2. **Timestamp disclosure — confirmed?** You asked for each sale to show as "2 minutes ago … 7 hours ago" with a randomised time so the feed looks active. We will only ship that with a one-line disclosure in the privacy policy/terms ("activity timestamps on the leaderboard are approximate").

**F6 is otherwise fully specified** by your 10 December answer: *both* a new admin entry *and* a status change on an existing lead, plus agent-recorded sales, plus a platform-wide notification feed ("Congratulations to <agent>…") visible to every agent on next login.

---

## 10. Phase G — Deferred integrations ⏸️ 0/6 (deliberately deferred)

None of these block or roll back Phases 0–F; each is behind its own flag.

| Task | What it is | Needs |
|---|---|---|
| **G1** | Didit identity verification + a compliance queue + a settings toggle | Internal |
| **G2** | A PandaDoc e-signature gate before the first card is entered, with the signature evidence (agreement version, signer, timestamp, IP/device, document reference) linked to the funding record — **you confirmed this is a hard gate** | API key, template ID, agreement doc |
| **G3** | Meta Pixel / Conversion API | Pixel ID, CAPI token, test event code |
| **G4** | GoHighLevel sign-up workflow | GHL API key + location ID |
| **G5** | Publisher provisioning — Retreaver campaign + Telnyx number + tracking link, on one screen | Your answer on numbers-per-publisher vs a pool (~$1.10/number/month) |
| **G6** | The agreement evidence trail (signature + access logs + call tracking) | Depends on G2 |

---

## 11. Quality checks

Everything below was run on the current build against the **live database**, not estimated:

| Check | Result |
|---|---|
| Type checking | **0 errors** |
| Automated tests | **1,577 passed, 5 skipped, 0 failures** (176 test files) |
| Production build | **Clean** — 185 pages |
| Design/UI gate | **Passed** — no text under 13px, no hard-coded colours in the console, no nested cards |
| Documentation links | **Passed** — 0 broken references |
| Database migrations | **Up to date** — 90 files, nothing pending; 0090 (caller-reveal state), 0091 (the truncate guard), **0092 (the funding lock)** and **0093 (the consent log + the per-agency default)** all applied to the live database |
| Money verification | **Passed** — **40/40** checks: balances, conservation, append-only ledger, running balance, concurrent writers, and the repair of the historical multi-row corruption |
| Money migration replay | **Passed** — **42/42** checks: the 0078 → 0079 → 0087 → 0088 → 0091 chain replayed **verbatim** against a fresh pool shape (multi-allocation pool, one agent funded by three agencies, an over-allocated pool, a disabled pool), inside a rolled-back transaction |
| Admin-credits verification | **Passed** — **43/43** checks: the real service run against the live database inside one rolled-back transaction — the bulk import, the running balance, the audit trail with the admin's IP, the idempotency, the overdraft refusal and the all-or-nothing rule |
| Ledger reconciliation verification | **Passed** — **29/29** checks: the 20-call gate, the charge and balance numbers recomputed independently, and every call in the database that ever moved money reconciled |
| Browser testing | Checked in both light and dark mode, desktop and mobile, as admin and as an agent (the 12 December round; the C7, D8 and D6 changes since then are covered by the automated gates and the live money checks above) |

**Note on the test count.** It reads lower than the original baseline (1,021 → 1,143 → 1,376 → **1,577**) at one point in the story because the tests for the retired pool wallet were deleted along with the pool wallet itself, and new tests for the single wallet took their place. The number of *files* and the pass rate of everything that still exists are what matters, and both are healthy.

---

## 12. Bugs the verification actually caught

The quality checks are not a formality — each of these was a real defect that a live, independent check found and that is now fixed:

| What was wrong | Why it mattered |
|---|---|
| The pool path wrote **both** an allocation deduction and a personal charge for the same call | An agent could be charged twice for one call |
| The pool's money had **no ledger trail of its own** | That money was invisible on screen and invisible to an auditor |
| A multi-row ledger insert could leave **running balances corrupted** (every row but the last counted twice) | The displayed balance could disagree with the ledger sum. It was repaired, and the repair is now replayed against a fresh database on every verification run |
| The reconciliation query had a **SQL syntax error** and had therefore never actually run | A check that has never run is not a check. It runs now, and it found three more defects |
| The first version of the era rules reported **15 false mismatches** for calls from 4–13 October | A screen that cries wolf is worse than no screen |
| The admin-credit trail recorded the **IP source header as array text** instead of the header name | The trail was technically present but wrong. Only the live check could see it |

### The two independent final reviews (15 December)

Two fresh-context reviewers read the Money phase and the caller-ID charge end to end with no knowledge of the build. Both came back **FAIL** — and both found things the automated gates had missed. This is exactly what they are for.

**The caller-ID charge (C7) — 6 MAJOR + 3 MINOR in the first review (all fixed), then 3 MAJOR + 3 MINOR in a second review (all fixed).** The two worst:

- **`finalizeCall` rounded the call duration to whole seconds.** A call lasting 30.1 seconds became "30 seconds", which the old code compared as `<= 30` and wrote off as *"never crossed the buffer"* — so the call was **never charged, and the caller's number would have stayed hidden forever.** The buffer service itself was already correct; the two disagreed, and the wrong one could win the race.
- **Agents could write three fields on their own call** — including the field that says *when the call connected* and *which agent handled it*. An agent could therefore backdate the connect time and be charged and shown the number early, suppress their own legitimate charge, or — by changing the agent id — have the charge land on **another agent's wallet**.

**The reconciliation view (D7) — 2 MAJOR + 9 MINOR + 1 NIT (all fixed).** The two MAJORs:

- **The screen judged a call against *today's* price instead of the price that was actually charged.** The charge amount is recorded on the call, but the screen read the live campaign price instead. Change a campaign's price and every past call using it suddenly showed as a mismatch — a **false alarm that blocks a release**. (The money was never wrong. Only the screen's reading of it.)
- **The screen assumed one charge line per call, but the old pool-era writer could write two.** A call charged partly from the agent's own money and partly from the agency pool was reported as an extra line — again a false alarm.

**Why this matters to you:** none of these moved money wrongly. They were cases where the platform might have **told you the wrong thing** — and a reconciliation screen that cries wolf gets switched off, which is worse than not having one. Every finding now has a regression test, and the whole money gate is re-run against the live database after each round of fixes.

**A third review — of the new Payments centre — came back clean.** The reviewer checked the whole money API and export end to end and found **no serious problems** (a "PASS"). It did catch five smaller things, all now fixed: a formatted negative amount (`-$5.00`) was being mangled in the CSV export; export dates were written in the server's own timezone rather than the universal ISO format; a status the database cannot hold returned an empty list instead of an error naming the valid values; the 5,000-row export limit was silent, so a partial download could look complete (it now carries a "truncated" flag); and one filter could have triggered a server error if it had ever been used. We also found three defects ourselves in the same slice: money amounts arriving in **two different formats** depending on the screen, so a total could have been shown as "250003000"; a spreadsheet **formula** embedded in a free-text cell could have executed when an admin opened the file; and the agent filter hiding everyone past the first 100 agents.

**A fourth review round found twelve more issues in the credits and reconciliation work** (2 serious, 9 minor, 1 nit) — all now fixed with regression tests. The two serious ones were both in the reconciliation screen: judging a caller-ID charge against the campaign's *current* price instead of the amount actually charged, and assuming one charge line per call when the old pool-era writer could write two. The minors were things like an unvalidated filter turning into a server error instead of a clear message, an amount too large for the system to store being accepted, and the reconciliation export not carrying the address an auditor needs. The same round also caught a trap in our own verification script: it was passing the database connection to the service in the wrong place, so two of its reads were quietly running **outside** the transaction it thought it was in.

**And a fifth review — of the funding lock and the consent machinery — is running now.** It has already earned its keep once: our own check found that the consent table had been given the same open database rule as the public website content, which would have let anyone read every agent's IP address or write a **forged consent record**. We changed it to the same rule as the wallet ledger before it was applied.

---

## 13. What we need from you

> The same list, in the form the build queue tracks it (with the exact task each item blocks), is in `../WORKPLAN.md` → **"Client-side asks"**.

### Urgent — the only hard blocker

**The 10DLC business data** (Phase B0): EIN, exact legal business name, registered business address, three sample SMS messages — plus Telnyx account access to register the brand and the `2FA` campaign. This is the only thing that is genuinely stopped; everything else continues in parallel.

### Three short answers

| # | Question | What it affects |
|---|---|---|
| 1 | **Privacy policy revision** — will you write it, or shall we draft it for your review? | Auto-charge consent (D6, Money). The consent machinery is built and **fails closed** — no fee can be auto-charged until the policy is published and its version matches. |
| 2 | **Closed Sale leaderboard** — yes or no? | Reports / polish (F6) |
| 3 | **Closed Sale timestamps** — confirmed, with the one-line disclosure? | Reports / polish (F6) |

### One new question we found while building the fee auto-charge

The **"Charge" button on the Fees tab currently moves no money.** It marks the fee as charged and marks the invoice paid, but it never takes anything out of a balance — because the weekly invoice is an **agency** invoice, so today's model is *"the agency pays the fee"*.

Your instruction was to *"auto-charge their card automatically, with a consent checkbox."* To turn that into a real charge we need to know **whose balance is debited**:

- **We suggest the agent's own wallet.** It is the only balance we can charge automatically today (there is no saved-card or recurring-card mechanism in the app), and it is the balance the agent already funds and sees.
- **The alternative** is to keep the agency-pays model and make the consent an agency-level consent — a different build, and one we would not start until you confirm it.

Either way, **no fee is charged without an explicit consent**, and every charge records the IP, the device and the privacy-policy version that was agreed to, so it can be defended if it is ever disputed.

### One line to confirm

For the caller-ID charge you chose a **fixed price**. Your own examples priced it at the campaign price ("buying calls at $35/60 seconds"), so we implemented it that way: **one wallet charge per call, equal to the campaign's per-call price, at the moment the buffer crosses.** Please confirm — one sentence is enough.

### One deployment setting (not a decision)

**Set `TRUSTED_PROXY_HEADER`** to the header your edge actually overwrites (normally `x-forwarded-for`). The admin-credit trail records your IP address; a proxy-set header is only as trustworthy as the proxy that sets it, so the app trusts exactly one configured header and records **which** one it used. If it is unset, the address is `unknown`, the rate limiter falls back to the shared `unknown` bucket, and the trail says `unknown` rather than recording a forged address. Nothing is blocked until this is set — but until it is, the IP column is honest and empty rather than wrong.

### One judgement call still open

Two agents had money allocated to them from a pool that had since been switched off — so that allocation could never be spent, and was not part of what they could actually use. We left it with the agency rather than handing it to the agents, because the rule we are applying is *"nobody's spendable balance changes on the day we switch."* If you would rather those two agents received their allocation as a straight credit, say so and we will move it in one line.

### Later, with the deferred batch (no rush)

- Publisher phone numbers: buy per publisher as needed (about $1.10 per number per month), or hold a pool?
- PandaDoc: which template, which API key, and does an agency admin sign as well as an agent? *(Your answer makes e-signature a hard gate before a first-time signer can add a card.)*

---

## 14. What happens next, in order

1. **D5** — the Payments tabs (Payments · Fees · Credits · Ledger · Invoices) — ✅ **shipped and independently reviewed.**
2. **D8** — the 14-day auto-lock, the day-10 warning, automatic unlock on funding — ✅ **shipped, applied to the live database and verified.** The warnings go out from today; the lock itself switches on after a full 10-day notice window.
3. **D6, second half** — the fee debit and the automatic charge. *The consent machinery, the per-agency default and the screens are already shipped; this half needs your privacy-policy answer **and** the new fee-balance question above.*
4. **Phase E** — the log centre and Agent 360. *The build plan is being written now.*
5. **Phase F** — reports, empty states, the mobile pass and the Closed Sale feed (needs your two F6 answers).
6. **Phase G** — the deferred integrations, once their keys and decisions are in.

Nothing in steps 1–2 or 4–5 is waiting on you. Step 3 waits only on a one-line privacy-policy preference and the fee-balance question, and B0 waits only on the business paperwork.

> **One thing to know about D8:** of the nine approved agents on the live system, **two have never been funded and hold a zero balance**. Under the agreed rule they would be locked out of calls the moment the feature switches on — with no warning, because the warning has not had its 10 days. So the warning notices go out first and the lock itself is switched on only after a full notice period, rather than locking two live agents without warning. Nothing for you to do; it just explains the order.
---

*Questions on anything above, just reply to this message and we'll pick it up.*
