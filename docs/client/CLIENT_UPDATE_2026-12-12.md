# Coverage Calls — Platform Update

**Date:** 12 December 2026 *(updated 16 December 2026)*
**Status:** The single-wallet change is **live and verified**. **Admin credits, the ledger reconciliation view, the atomic caller-ID charge, the Payments centre and the 14-day funding lock are now shipped and verified too.** The fee-consent machinery is built and **deliberately switched off** until the revised privacy policy is published; the fee debit itself is the one thing left in the Money phase.

> A **phase-by-phase** report — for every phase, exactly what is done, what is left and what it is waiting on — is in `CLIENT_PHASE_REPORT_2026-12-15.md`.

> This supersedes `CLIENT_UPDATE_2026-12-11.md` (kept as the record of what was sent on 11 December).

---

## 1. Where we are

The Calls Hub shipped on 11 December. The first and hardest part of the Money phase — turning three pots into one — shipped yesterday.

| Stage | What it covered | Status |
|---|---|---|
| Design system | One set of colours, spacing, text sizes and components used everywhere | ✅ Done |
| Navigation cleanup | Fewer menu items, no duplicate sections, old links still redirect | ✅ Done |
| Sign-up + first run | Two-step sign-up, setup checklist, real onboarding-call booking, SMS verification | ✅ Done (code) |
| Light / dark mode | Every screen switches properly between light and dark | ✅ Done |
| Calls Hub | Nine filters, saved views, filter-aware export, inline recording player, masked caller ID with an audit trail | ✅ Done & verified |
| **Money — single wallet** | **One wallet per agent, running balance, pool retired** | ✅ **Done & verified** |
| **Money — admin credits** | **Manual top-ups / deductions, bulk CSV import, every entry stamped with the admin's IP** | ✅ **Done & verified** |
| **Money — ledger reconciliation** | **Per call: charge → invoice → payout, checked against the live history** | ✅ **Done & verified** |
| **Money — caller-ID charge** | **The reveal and the wallet charge are one atomic event at the buffer crossing** | ✅ **Done & verified** |
| **Money — Payments centre** | **One screen with five tabs: Payments · Fees · Credits · Ledger · Invoices, each with filters and export** | ✅ **Done & reviewed** |
| **Money — 14-day auto-lock** | **No funding for 14 days → out of the rota, with a day-10 warning; a top-up lifts it automatically** | ✅ **Done & live-verified** |
| **Money — fee consent** | **The consent record, the per-agent checkbox, the per-agency default** | ✅ **Done** — deliberately **switched off** until the privacy policy is published |
| Money — the fee debit | **The automatic charge itself** | 🔜 Waiting on your privacy-policy answer + the fee-balance question |
| Logs & Agent 360 | Admin log centre + a full single-screen agent profile | 🔜 After Money — the build plan is being written |
| Reports & final polish | Report tabs, empty-state pass, mobile pass | 🔜 After that |

---

## 2. What changed for you: one wallet, and money that adds up

Until yesterday an agent's spendable money was the sum of **three** places: their own ledger, the agency's ledger, and the agency pool allocation. That is why the ledger never quite reconciled and why a "top up" could look like it landed twice.

**There is now exactly one wallet per agent.** The agency pool is gone as a thing — not hidden, gone. Every movement is one line in one ledger, and the ledger now shows the balance after every single line.

- **The pool balance became agency money.** The pool had no ledger trail of its own, so that money was invisible on screen. It is now visible, owned by the agency, and the head can move it to an agent as a credit.
- **Agent balances did not change.** Not one cent. Every agent's balance before the change is their balance after it. This was checked against the live database line by line.
- **No money was created or lost.** The total across all ledgers went up by exactly the amount of money that was sitting in the pool — to the cent. A check inside the migration aborts the whole change if it would ever move more than the pool held.
- **The running balance is now on the page.** Every transaction shows "Balance after", so `previous + amount = current` is visible without opening a spreadsheet. It is maintained by the database itself, so it cannot drift.
- **The balance is now proven under concurrency, not just checked once.** Two agents taking calls at the same instant can no longer both spend the same money — the database serialises writes to each wallet, and a live test proves the balance never goes negative and never drifts from the ledger total.
- **The ledger is now append-only.** A transaction's amount, type, date or reference can no longer be quietly edited or deleted — the database refuses. Corrections are made by adding a new line, which is what an auditor expects.
- **A real double-charge bug disappeared with it.** The old pool path wrote both an allocation deduction *and* a personal charge for the same call, so an agent could be charged twice for one call. There is now one charge, and it can never take an agent below zero.

**One judgement call you should know about.** Two agents had money allocated to them from a pool that had since been switched off — so that allocation could never be spent, and was not part of what they could actually use. We left it with the agency rather than handing it to the agents, because the rule we are applying is *"nobody's spendable balance changes on the day we switch"*. If you would rather those two agents received their allocation as a straight credit, say so and we will move it in one line.

---

## 3. Admin › Payments › Credits — money you move by hand, with a trail

Sometimes an agent's wallet needs a correction that no call explains: a good-will credit, a charge for work that was never billed, a refund, a manual top-up after a card failed. That is now a first-class screen, and it is built so that the trail cannot be separated from the money.

- **One screen, both directions.** Add money or take money out, against a **single account** or a **single agent**. The amount is typed in dollars and converted to cents by the database, never through a floating-point number, so no amount is ever off by a fraction.
- **The money and its paperwork are written together.** Every adjustment writes the ledger line **and** the audit line in the *same transaction*. If the audit line cannot be written, the money does not move. There is no path that changes a balance without leaving a record.
- **Every entry is stamped with the admin's IP address**, the browser's user agent, the reason, and who did it. The trail also records *which header* the IP came from (`x-forwarded-for` or `x-real-ip`), because a proxy-set header is only as trustworthy as the proxy that set it — an auditor should be able to see that for themselves rather than take it on trust.
- **A debit can never overdraw a wallet.** The balance is read *while the database holds the wallet's lock*, so the check and the write are one atomic step. A debit that would take the wallet below zero is refused and writes nothing at all.
- **Bulk CSV import — all or nothing.** Upload a file of adjustments and either every line applies or none does. A typo on line 9 cannot leave lines 1–8 applied. The format is explicit (`kind,target,amount,direction,reason`), the file is checked in full before anything is written, and the result tells you exactly what happened to each line.
- **Re-importing the same file can never double-credit.** The same file uploaded twice applies nothing the second time. A *different* file containing the same adjustments is refused with a 409 that asks you to confirm — we ask the honest question ("have I done this already?") rather than guessing.
- **The older ledger endpoint was a second, unlogged way to move money — that is now closed.** It writes through the same service, so it cannot be used to skip the trail or the overdraft check.

---

## 4. The reconciliation view — does the money add up?

A ledger is only useful if you can trust it. This screen answers one question for every call: *who was supposed to pay what, who actually paid it, and does the number on the wallet still add up?*

- **It checks the wallet, not just the call.** For every wallet it shows the **sum of the ledger lines** next to the **balance the screen displays**, side by side. They must be equal. That is the check that catches a corrupted running balance before an agent notices it.
- **It checks the call against the same rules the system charges by.** The invoice says what the account owes; the campaign's bid says what the agent earns; the rules that write the charge are the rules that judge it. They are stated once, as one function, and unit-tested.
- **Five verdicts, and only one of them is red.** `reconciled` (everything that should have moved did), `not_charged` (nothing moved, and the row says **why** — below the minimum connected time, an unfunded account, an unfunded agent), `short` (the agent's wallet held less than the call was worth, so the wallet was charged what it had), `unknown` (the balance at that instant cannot be reconstructed from an append-only ledger — reported, never guessed), and `mismatch` (the numbers disagree — the row an admin must see first). A call with no movement is not a discrepancy when there is a reason for it.
- **It knows which rule was live when each call happened.** Our charging rules changed twice while the platform was running. The screen does not judge an old call by today's rules: a call from before 15 October is judged by the rule that was live then, a call from 15 October onwards by the next rule, and a new call by the current one. Each row shows which set of rules was applied to it. (Getting this wrong produced **15 false mismatches** for calls from 4–13 October; the live gate caught it and it was fixed.)
- **It never guesses.** The agent's balance at the moment of the charge is reconstructed from the ledger. If the wallet moved after the call ended, the state at that instant is unknowable from an append-only ledger — the screen says exactly that instead of inventing a verdict.
- **Verified against the live history.** The gate covers the last 20 historical calls, re-computes the numbers with an independent query (so a bug in the screen cannot hide a bug in the data), and reconciles **every call in the database that ever moved money**. It passes with zero mismatches.

---

## 5. The caller-ID charge — one atomic event, the price you specified

This was the rule you set on 10 December: **the caller number is revealed *and* the wallet is charged as one event**, priced at the campaign's per-call price, and **if the wallet is short the number stays masked**. It is now built that way.

- **The reveal and the payment cannot come apart.** They happen in one database transaction, and the outcome is recorded on the call itself: `charged` (the wallet paid), `blocked` (the wallet was short — no money moved and the number stays masked), `free` (nothing to pay), `not_crossed` (the call ended before the buffer elapsed). The screen that shows the number reads that recorded outcome, so the two can never tell different stories.
- **A shortfall blocks the reveal — it never charges a partial amount.** The wallet is checked *while the database holds the wallet's lock*, so the check and the charge are one atomic step. A priced call costs the campaign price **or nothing**.
- **The price is the campaign's per-call price**, and the "Go Online" check uses **the same price function** as the charge — so the button can never let an agent go live that the charge would then refuse.
- **"Go Online" is now honest.** A balance of $1 no longer unlocks Go Online when every live campaign costs $35. It requires enough for **at least one** live campaign, with your wording: *"Not enough funds in the wallet. Please add funds to go live."*
- **Routing eligibility is per campaign, as you asked.** $30 in the wallet allows a $20 campaign and excludes a $35 one — that part was already correct and is unchanged.
- **One payment per call.** The charge used to happen at the end of the call, separately from the reveal. There is now exactly one place money moves for a call, and it is the buffer crossing.
- **A plan covers the call.** If the agent's subscription covers the call, no wallet charge is made, the number is still revealed, and the call is counted against the plan's allowance in the same transaction. This is the one place where we deliberately changed an existing money rule, because it is what your contract requires.
- **Three independent triggers, one outcome.** The charge is triggered by the scheduled job at the buffer crossing, by the agent opening the call (so the number appears the moment they can see it), and by a 30-second sweep that catches anything missed. All three are idempotent — the same call can never be charged twice, however many times they fire.
- **The ledger is now append-only at the database level.** Not just "we do not edit rows" — the database itself refuses a `TRUNCATE` of the ledger, including a `TRUNCATE … CASCADE`.

**It was independently reviewed before it shipped, and the review found nine real defects — all fixed.** An independent reviewer read the whole path with fresh eyes and found six serious problems and three minor ones. The two worth naming: a call with **no agent assigned** could be written off as "never crossed the buffer" (it now waits until an agent is assigned), and the **routing check and the charge could disagree about the price** — routing thought an unpriced campaign cost 10¢ while the charge took $1, so an agent could be routed to a call the charge would then refuse (one shared price function now serves both, and a regression test proves they agree). Every one of the nine has a test, and the whole money gate was re-run against the live database afterwards: 40 + 42 + 43 + 29 checks, all green.

---

## 6. The Payments centre — five tabs, one place

The admin Payments page used to be a list of card payments with everything else hidden behind other menus. It is now **one screen with five tabs**: **Payments** (the Stripe card payments, unchanged) · **Fees** (dialer + software access) · **Credits** (the hand-made movements) · **Ledger** (every movement, every pot) · **Invoices** (what was billed, per call).

- **Every tab has filters and an export** (CSV or Excel, up to 5,000 rows). **If a download was cut at the limit, the file says so** rather than looking complete.
- **The Ledger tab shows the balance after every line**, so `previous + amount = current` is checkable on the screen.
- **The filters are honest.** An impossible filter (a bad date, an unknown type, a status the database cannot hold) is **refused with the allowed values** — never silently ignored, so a narrowed list always means what it says.
- **One rule worth knowing:** an agent's wallet is **one pot**, keyed by the agent. Choosing an agent shows their **whole** wallet, even the lines that came from another agency; choosing an agency shows **only that agency's own money**.
- **Platform admins only.** An agent can never load the platform-wide ledger, even with a valid link.
- **The export is safe to open.** A cell whose text could be read as a spreadsheet formula is neutralised, and a negative amount stays a negative amount rather than being turned into text.

**It was independently reviewed before it shipped, and the review came back clean** — no serious problems. It did find five smaller things, all fixed: a formatted negative amount (`-$5.00`) was being mangled in the CSV; export dates were written in the server's own timezone rather than the universal ISO format; a status the database cannot hold returned an empty list instead of an error naming the valid values; the 5,000-row limit was silent; and one filter could have triggered a server error if it had ever been used. We found three more ourselves: money amounts arriving in **two different formats** depending on the screen, so a total could have been shown as "250003000"; a spreadsheet **formula** embedded in a free-text cell could have executed when an admin opened the file; and the agent filter hiding everyone past the first 100 agents.

---

## 7. What is next in Money

- ✅ **14-day auto-lock — shipped and live.** An agent with no funding for 14 days is locked out of routing, with a day-10 warning first. **Funding lifts the lock instantly — no admin step.**
- ✅ **The fee-consent machinery — shipped, and deliberately switched off.** The agent's wallet page has the consent checkbox (off by default, disabled while the policy is not published), the admin Plans page has the per-agency switch, and every consent is recorded as append-only evidence.
- 🔜 **The fee debit itself** — the one piece of Money left. It needs your privacy-policy answer and the fee-balance question below.

### The 14-day auto-lock, as built

- **There is no "locked" flag anywhere in the system.** The lock is worked out from the ledger every single time it is asked for, so a top-up lifts it automatically — there is no unlock button, no unlock job and no second copy of the answer that could fall out of date.
- **The clock only moves when money arrives.** A deposit counts; a charge, a refund or a payout does not. An agent who has never been paid in starts their clock on the day their account was created.
- **A wallet that still holds money is never locked** — however long ago the last deposit was. That is your "skip if balance > 0" rule, and it is checked separately from the 14 days.
- **The day boundary is exact.** 13 days and 23 hours is not locked; exactly 14 days is.
- **It is enforced in three places from one rule:** the Go Online button, the router that picks who answers, and the Retreaver ping that decides whether a publisher's call is accepted. A locked agent cannot slip in through any of them. If the system cannot read the clock, it locks **nobody** — an unknown clock must never take a working agent off the rota.
- **The notices go out once and only once.** A daily job writes the day-10 warning, the day-14 notice and the "you are back" notice; each has a unique id built from the facts it is about, so a repeated run cannot send a duplicate. The job **never moves money**.
- **Where you see it:** the agent's Take Calls checklist, the setup checklist, and a new **Funding** column on the admin Agents roster (the balance, a warning badge, or a "Locked" badge).
- ⚠ **One deliberate safeguard.** The *warning notices* go out from day one, but the *lock itself* is switched on only after a full 10-day notice window. We measured the live data first: two of the nine approved agents have never been paid in and hold $0.00 — switching the lock straight on would have taken them off the rota on day one, without either of them ever having seen a warning. The order protects them.

### The fee consent, as built

- **Consent is per agent and append-only.** Each entry records the agent, the person, yes or no, the policy version, the exact words agreed to, the policy link, the IP address and where it came from, the browser, the device and the time. **Nothing is ever edited or deleted** — the database itself refuses edits, deletes and even a truncate.
- **The current consent is the most recent entry at the version of the policy that is live today.** Consent given under an older policy is not valid.
- **It fails closed.** Until the revised privacy policy is published, active and version-matched, **no fee can be auto-charged and no consent can be recorded.** That is the safe behaviour, not a bug — and it is exactly why we still need your answer on the privacy policy.
- **The per-agency default has changed for new agencies only.** Existing agencies are untouched — verified on the live database after the change: every existing agency kept the setting it had.

> **One review finding worth passing on.** The consent log stores IP addresses and device fingerprints — that is personal data, and every row is legal evidence. Its first draft used the same open database rule as the public website content, which would have let anyone read every agent's IP address or write a **forged consent record**. We changed it to the same rule as the wallet ledger before it was applied.

---

## 8. Quality checks

Everything below was run on the current build against the live database, not estimated:

| Check | Result |
|---|---|
| Type checking | **0 errors** |
| Automated tests | **1609 passed, 5 skipped, 0 failures** (179 test files) |
| Production build | **Clean** — 185 pages |
| Design/UI gate | **Passed** — no text under 13px, no hard-coded colours in the console, no nested cards |
| Documentation links | **Passed** — 0 broken references |
| Database migrations | **Up to date** — 90 files, nothing pending; 0090 (caller-reveal state), 0091 (the truncate guard), **0092 (the funding lock)** and **0093 (the consent log + the per-agency default)** all applied to the live database |
| Money verification | **Passed** — **40/40** checks: balances, conservation, append-only ledger, running balance, concurrent writers, and the repair of the historical multi-row corruption |
| Money migration replay | **Passed** — **42/42** checks: the 0078 → 0079 → 0087 → 0088 → 0091 chain replayed **verbatim** against a fresh pool shape (multi-allocation pool, one agent funded by three agencies, an over-allocated pool, a disabled pool), inside a rolled-back transaction |
| Admin-credits verification | **Passed** — **43/43** checks: the real admin-credit service run against the live database inside one rolled-back transaction — the bulk import, the running balance, the audit trail with the admin's IP, the idempotency, the overdraft refusal and the all-or-nothing rule |
| Ledger reconciliation verification | **Passed** — **29/29** checks: the spec's 20-call gate, the charge and balance numbers recomputed independently, and every call in the database that ever moved money reconciled |
| Browser testing | Checked in both light and dark mode, desktop and mobile, as admin and as an agent |

> **On the money checks.** The four live money gates above **were re-run, one at a time, against the current build with the two new migrations applied** — all four are green (40 + 42 + 43 + 29). They run inside a transaction that is rolled back, so the live ledger is never touched by a check.

> **On the test count.** It reads lower than yesterday's (1147 → 1143) because the tests for the retired pool wallet were deleted along with the pool wallet itself, and new tests for the single wallet took their place. The number of *files* and the pass rate of everything that still exists are what matters, and both are healthy.

---

## 9. What we need from you

Nothing new has been added to this list since 11 December, except one question we found while building the fee auto-charge. The same items are still open.

### Needed to finish SMS verification (our most urgent item)
1. Your **EIN** (Employer Identification Number)
2. Your **exact legal business name** — exactly as registered
3. Your **registered business address**
4. **Three sample SMS messages** you would send to a customer (so the carrier can approve them as verification texts)

Also needed: access to the Telnyx account to register the brand and the messaging campaign.

### Three short answers
| # | Question | What it affects |
|---|---|---|
| 1 | **Privacy policy revision** — do you want to write it, or shall we draft it for your review? | Auto-charge consent (Money). The consent machinery is built and **fails closed** — no fee can be auto-charged and the checkbox stays disabled until the policy is published and its version matches. |
| 2 | **Closed Sale leaderboard** — you asked us to explain it. It is a ranked list of agents by closed sales and total annual premium, visible to everyone. **Yes or no?** | Reports / polish |
| 3 | **Closed Sale timestamps** — you asked us to show each sale as "2 minutes ago … 7 hours ago" with a randomised time so the feed looks active. We will only ship that with a one-line disclosure in the privacy policy/terms ("activity timestamps on the leaderboard are approximate"). **Confirmed?** | Reports / polish |

### One new question — which balance does the fee auto-charge debit?

The **"Charge" button on the Fees tab currently moves no money**: it marks the fee as charged and marks the invoice paid, but it never takes anything out of a balance, because the weekly invoice is an *agency* invoice. Your instruction was to *"auto-charge their card automatically, with a consent checkbox"* — so to make that real, we need to know whose balance is debited:

- **We suggest the agent's own wallet.** It is the only balance we can charge automatically today (there is no saved-card or recurring-card mechanism in the app), and it is the balance the agent already funds and sees.
- **The alternative** is to keep the agency-pays model and make the consent an agency-level consent — a different build, and one we would not start until you confirm it.

Either way, **no fee is charged without an explicit consent**, and every charge records the IP, the device and the privacy-policy version that was agreed to, so it can be defended if it is ever disputed.

### One deployment setting (not a decision)

**Set `TRUSTED_PROXY_HEADER`** to the header your edge actually overwrites (normally `x-forwarded-for`). The admin-credit trail records your IP address; a proxy-set header is only as trustworthy as the proxy that sets it, so the app trusts **exactly one** configured header and records **which** one it used. If it is unset, the address is `unknown`, the rate limiter falls back to the shared `unknown` bucket, and the trail says `unknown` rather than recording a forged address. Nothing is blocked until this is set — but until it is, the IP column is honest and empty rather than wrong.

### One judgement call still open

Two agents had money allocated to them from a pool that had since been switched off — so that allocation could never be spent, and was not part of what they could actually use. We left it with the agency rather than handing it to the agents, because the rule we are applying is *"nobody's spendable balance changes on the day we switch."* If you would rather those two agents received their allocation as a straight credit, say so and we will move it in one line.

### One line to confirm
For the caller-ID charge you chose a **fixed price**. Your own examples priced it at the campaign price ("buying calls at $35/60 seconds"), so we are implementing it that way: **one wallet charge per call, equal to the campaign's per-call price, at the moment the buffer crosses.** Please confirm — one sentence is enough.

### Later, with the deferred batch (no rush)
- Publisher phone numbers: buy per publisher as needed (about $1.10 per number per month), or hold a pool?
- PandaDoc: which template, which API key, and does an agency admin sign as well as an agent? *(Your answer makes e-signature a hard gate before a first-time signer can add a card.)*

---

## 10. Summary

Every agent now has one wallet, the ledger shows the balance after every line, the ledger cannot be quietly edited or truncated, and the money in the old agency pool has been moved into the agency account without a cent appearing or disappearing. **Admin credits now ship with their trail attached** — every hand-made movement is audited with the admin's IP, in the same transaction as the money, and a bulk import is all-or-nothing. **The reconciliation view now proves the numbers add up**, per wallet and per call, with the real history as the test — and it knows which charging rule was live when each call happened. **The caller-ID charge now ships as the single atomic event you specified**: the reveal and the payment happen together or not at all, at the campaign's price, and a short wallet blocks the reveal instead of charging a fraction of it. **The Payments centre now ships as one screen with five tabs**, each with filters and an export, and it was independently reviewed before it shipped. **The 14-day auto-lock now ships with no "locked" flag anywhere** — it is worked out from the ledger every time, so funding lifts it automatically — and **the fee-consent machinery now ships as an append-only, fail-closed record** with the per-agency default changed for new agencies only.

The one thing left in the Money phase is the fee debit itself, and it needs no further decisions from you beyond the two answers in §9.

---

*Questions on anything above, just reply to this message and we'll pick it up.*
