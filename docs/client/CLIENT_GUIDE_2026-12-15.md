# How Coverage Calls Works Now

**Date:** 15 December 2026 · **updated 16 December 2026** (the 14-day funding lock and the fee-consent record)
**Who this is for:** the client and anyone new to the platform.
**What it covers:** the whole app in plain language — what happens on a call, where the money moves, and what each of the three dashboards is for.

> This is the **diagram guide**. The page-by-page click-through is `CLIENT_HANDOVER_GUIDE.md`. What is done and what is left is `CLIENT_PHASE_REPORT_2026-12-15.md`.

---

## 1. The whole thing in one picture

Coverage Calls connects three parties. **Publishers** send calls in. **Agencies** buy those calls and run campaigns. **Agents** answer the calls. The platform sits in the middle and keeps the money honest.

```
                    ┌──────────────────────────────────────┐
                    │            THE PLATFORM              │
                    │   (Coverage Calls — one app, one     │
                    │    append-only money ledger)         │
                    └──────────────────────────────────────┘
                       ▲            ▲              ▲
          calls in     │            │ calls        │ people
                       │            │              │
      ┌────────────────┘            └──────────────┴───────────────┐
      │                                                            │
┌─────▼──────┐                                             ┌───────▼────────┐
│ PUBLISHER  │  sends a call  ──────────────────────▶      │    AGENCY      │
│  (traffic) │                                             │  (the buyer)   │
│            │                                             │                │
│ • tracking │                                             │ • owns the DID │
│   links    │                                             │ • owns the     │
│ • campaigns│                                             │   campaigns    │
│ • earnings │                                             │ • owns the     │
│ • payouts  │                                             │   agents       │
└────────────┘                                             └───────┬────────┘
                                                                │
                                                                │ agents join
                                                                │ campaigns
                                                                ▼
                                                        ┌───────────────┐
                                                        │     AGENT     │
                                                        │ (answers the  │
                                                        │  calls)       │
                                                        └───────────────┘

   You (the platform owner) sit above all of it in the ADMIN CONSOLE.
```

**One email = one account.** Nobody needs two logins. If someone changes jobs, their role switches on the same account when they accept the new invite.

| Dashboard | Who uses it | What it is for |
|---|---|---|
| **Admin Console** | You (the platform owner) | Run the whole platform: agencies, agents, campaigns, publishers, calls, money, content, settings |
| **Operations Console** | Agents & agency heads | Go online, take calls, get paid, see their own performance |
| **Publisher Portal** | Traffic partners | Send calls, watch them, get paid |

---

## 2. What happens on one call — the full journey

This is the heart of the app. Read it once and the rest of the app makes sense.

```
 ①PUBLISHER          ②CARRIER            ③PLATFORM          ④AGENT
     │                   │                   │                 │
     │  tracking link    │                   │                 │
     │  ───dials────────▶│                   │                 │
     │                   │  webhook         │                 │
     │                   │  ───────────────▶│                 │
     │                   │                   │                 │
     │                   │        ┌──────────▼──────────┐      │
     │                   │        │ "Which agency and   │      │
     │                   │        │  campaign does this │      │
     │                   │        │  number belong to?" │      │
     │                   │        └──────────┬──────────┘      │
     │                   │                   │                 │
     │                   │      unknown number? REJECT IT.      │
     │                   │      never guess — never bill the   │
     │                   │      wrong agency.                   │
     │                   │                   │                 │
     │                   │        ┌──────────▼──────────┐      │
     │                   │        │  Call row created.  │      │
     │                   │        │  Caller number is   │      │
     │                   │        │  ENCRYPTED & HELD   │      │
     │                   │        │  (not shown yet)     │      │
     │                   │        └──────────┬──────────┘      │
     │                   │                   │                 │
     │                   │        ┌──────────▼──────────┐      │
     │                   │        │ "Please hold while  │      │
     │                   │        │  we connect you..." │      │
     │                   │        │  (so they don't hang)│     │
     │                   │        └──────────┬──────────┘      │
     │                   │                   │                 │
     │                   │        ┌──────────▼──────────┐      │
     │                   │        │  ROUTE: find an agent│      │
     │                   │        │  • approved          │      │
     │                   │        │  • available         │      │
     │                   │        │  • right state /     │      │
     │                   │        │    licence / skills  │      │
     │                   │        │  • right endpoint    │      │
     │                   │        │  • CAN AFFORD this   │◀─────┘
     │                   │        │    campaign's price  │  their wallet
     │                   │        └──────────┬──────────┘
     │                   │                   │                 │
     │                   │              ring ─┼────────────────▶│ 🔔
     │                   │                   │                 │
     │                   │        ┌──────────▼──────────┐      │
     │                   │        │  Agent ACCEPTS       │      │
     │                   │        │  → connects          │      │
     │                   │        └──────────┬──────────┘      │
     │                   │                   │                 │
     │                   │                   │  ┌──────────────▼────────────┐
     │                   │                   │  │  THE BUFFER (default 30s) │
     │                   │                   │  │  Caller number stays      │
     │                   │                   │  │  MASKED the whole time    │
     │                   │                   │  └──────────────┬────────────┘
     │                   │                   │                 │
     │                   │                   │    ══════════════════════
     │                   │                   │    ║  THE ONE EVENT THAT  ║
     │                   │                   │    ║  MATTERS (see §3)     ║
     │                   │                   │    ══════════════════════
     │                   │                   │                 │
     │                   │                   │    ┌────────────▼────────────┐
     │                   │                   │    │  Number REVEALED        │
     │                   │                   │    │  (only if the wallet    │
     │                   │                   │    │   paid, or a plan covers │
     │                   │                   │    │   it, or the admin is    │
     │                   │                   │    │   looking)              │
     │                   │                   │    └────────────┬────────────┘
     │                   │                   │                 │
     │                   │                   │    ┌────────────▼────────────┐
     │                   │                   │    │  Agent works the call   │
     │                   │                   │    │  → picks an OUTCOME     │
     │                   │                   │    │  (sold / not sold / …)   │
     │                   │                   │    └────────────┬────────────┘
     │                   │                   │                 │
     │                   │        ┌──────────▼──────────┐      │
     │                   │        │  HANG UP → FINALIZE   │      │
     │                   │        │  • one invoice        │      │
     │                   │        │  • agency charged     │      │
     │                   │        │    (or paid out)      │      │
     │                   │        └──────────┬──────────┘      │
     │                   │                   │                 │
     ▼                   ▼                   ▼                 ▼
```

### The call's life, as a list of states

| State | What it means |
|---|---|
| `received` | The call arrived and we have a row for it |
| `validating` | Checking the number, the campaign, the agency |
| `routing` | Looking for an agent who can take it |
| `ringing` | An agent's phone is buzzing |
| `accepted` | The agent clicked Accept |
| `connecting` | Setting the two legs up |
| `connected` | Both sides are talking |
| `ended` | Finished — this is when the agency gets billed |
| `failed` / `missed` / `cancelled` | It did not work out |
| `disputed` | An agent flagged it; an admin decides |

---

## 3. The one event that matters — the buffer crossing

This is the rule you set on 10 December, and it is now the single most important thing in the app.

> **The caller number is revealed AND the agent's wallet is charged as ONE event. If the wallet is short, the number stays masked. There is never a partial charge.**

```
        The agent has been talking for the buffer time (default 30 seconds)
        ─────────────────────────────────────────────────────────────▶ TIME

        CALLER NUMBER:   ████████████████░░░░░░░░░░░░░░░░░░░░░░░░░░
                         ▲                          ▲
                         │                          │
                    masked                    revealed
                    (nobody                    (the assigned agent
                     sees it)                   can now see it)

        AGENT WALLET:    $250.00                  $215.00
                        ▲                          ▲
                        │                          │
                    unchanged                 −$35.00  ← the campaign's
                                                    per-call price

        WHAT'S ON THE CALL RECORD:  caller_reveal_state = "charged"
```

### The four possible outcomes — and what each one means

| The record says | What happened | Money moved? | Number visible to the agent? |
|---|---|---|---|
| **`charged`** | The wallet paid the full campaign price | **Yes** — one ledger line | **Yes** |
| **`blocked`** | The wallet could not cover the price | **No** — nothing moved at all | **No** — stays masked |
| **`free`** | The agent's subscription covered the call | **No** — but the call is counted against the plan's allowance | **Yes** |
| **`not_crossed`** | The call ended before the buffer elapsed | **No** | **No** |
| `pending` | The buffer has not been crossed yet | — | No |
| `legacy` | The call happened before this rule existed | (old rules) | (old rule) |

### Why the number and the payment can never disagree

```
     ┌─────────────────────────┐              ┌─────────────────────────┐
     │   THE MONEY PATH        │              │   THE REVEAL PATH       │
     │                         │              │                         │
     │  "Did the wallet pay?"  │  WRITES      │  "Should I show the     │
     │   → records the answer  │─────────────▶│   number?"              │
     │   on the call itself    │  the answer  │   → READS that answer   │
     └─────────────────────────┘              └─────────────────────────┘

     One fact. One place it is written. One place it is read.
     There is no second opinion to disagree with.
```

Three things can trigger the charge, and all three are idempotent — the same call can never be charged twice, however many times they fire:

```
     ┌────────────────────────────────┐
     │ the scheduled job at the       │
     │ buffer crossing                │
     └────────────────────────────────┘
     ┌────────────────────────────────┐
     │ the agent opening the call     │  ← so the number appears the
     └────────────────────────────────┘    moment they can see it
     ┌────────────────────────────────┐
     │ a 30-second sweep that        │  ← catches anything missed
     │ catches anything missed        │
     └────────────────────────────────┘
```

---

## 4. The money model — one ledger, one pot each, no shortcuts

### The rule

> **Every movement of money is one line in one append-only ledger. Lines are never edited and never deleted. The database itself refuses a `TRUNCATE` of the ledger.**

### The pots

```
                    ┌───────────────────────────────────────────┐
                    │      THE LEDGER  (app.wallet_entries)      │
                    │                                           │
                    │   Every line is one movement.              │
                    │   Each line carries: who, how much,        │
                    │   what for, when, and the balance after.   │
                    │                                           │
                    │   ● cannot be edited                       │
                    │   ● cannot be deleted                      │
                    │   ● cannot be TRUNCATEd (the DB says no)  │
                    └───────────────────────────────────────────┘
                       │                  │                  │
          ┌────────────┘                  │                  └────────────┐
          │                               │                               │
   ┌──────▼───────┐               ┌───────▼────────┐             ┌───────▼───────┐
   │  AGENT POT   │               │  AGENCY POT    │             │ AGENCY POT    │
   │              │               │                │             │ (another     │
   │ one wallet   │               │ one wallet     │             │  agency)     │
   │ per agent    │               │ per agency     │             │              │
   │              │               │                │             │              │
   │ AG-0002      │               │ Acme Insurance │             │ Other Co     │
   │ AG-0003      │               │                │             │              │
   │ AG-0007 ...  │               │                │             │              │
   └──────────────┘               └────────────────┘             └──────────────┘

   The agency's own money            The agency's own pot
   (their agents' wallets)
```

### The three things that used to go wrong, and how they are fixed now

**Before** — an agent's spendable money was the sum of **three** places, which is why the ledger never quite reconciled and a "top up" could look like it landed twice:

```
   OLD (three pots, one of them invisible)      NEW (one pot, everything visible)

   ┌──────────────┐                             ┌──────────────┐
   │ agent's own  │                             │              │
   │ ledger       │                             │  AGENT POT   │ ← one wallet
   ├──────────────┤                             │              │
   │ agency's     │   ═══+═══▶  the real        │  every line  │
   │ ledger       │             balance was      │  is visible  │
   ├──────────────┤             the SUM of       └──────────────┘
   │ agency POOL  │             all three         ┌──────────────┐
   │ allocation   │             ↑ confusing        │ AGENCY POT   │ ← the pool
   │ (no trail    │                                │              │   became
   │  at all!)    │                                └──────────────┘   agency money
   └──────────────┘
```

- **The pool had no ledger trail of its own** — that money was invisible on screen and invisible to an auditor. It is now visible, owned by the agency.
- **No agent's spendable balance changed by a single cent** on the switch — verified line by line against the live database.
- **No money was created or lost.** The total across all ledgers rose by exactly the amount that was sitting in the pool, to the cent.
- **A real double-charge bug disappeared with it** — the old pool path wrote both an allocation deduction *and* a personal charge for one call.

### One pot per agent — a subtlety worth knowing

An agent's wallet is keyed by **the agent alone**. The agency name on their ledger lines is bookkeeping, not part of who they are.

```
   AG-0022 works for agency A, but was funded by agency B.

   Their ledger:            Their ONE balance:
   ┌────────────────┐       ┌────────────────┐
   │ agency B  +$250│       │                │
   ├────────────────┤       │     $234.00    │
   │ agency A  −$16 │       │                │
   └────────────────┘       └────────────────┘
        ▲                            ▲
        │                            │
   both lines belong to          ONE pot.
   the same agent.               The balance is
   Never split it.               their total.
```

That is why the Ledger filter says *"An agent's wallet is one pot keyed by the agent; the agency filter shows the agency's own pot."*

### Who is charged, when

| Moment | Whose wallet | What happens |
|---|---|---|
| **The buffer crosses** | The **agent's** | Charged the campaign's per-call price — or blocked, if short. One payment per call. |
| **The call ends** | The **agency's** | Charged the per-second bill (or credited a disposition payout). Exactly one invoice per call. |
| **An admin moves money by hand** | Any pot | Credit or debit — and the admin's IP address is written into the trail in the same transaction. |

```
   AGENT'S MONEY (one payment per call)
   ═══════════════════════════════════

      charge ──────────────► ONE ledger line, at the buffer crossing
                              (full price or nothing)

   AGENCY'S MONEY (one invoice per call)
   ═══════════════════════════════════

      finalize ────────────► ONE invoice, created exactly once
                              (a redelivered job can never double-bill)
                                   │
                                   ├── agency pot −$X   (the bill)
                                   └── agency pot +$X   (a disposition payout)

   The one rule that keeps all of it straight
   ══════════════════════════════════════

      Every money writer takes its locks in the SAME order:

            agency funds  →  agency pot  →  agent pot

      Two things happening at the same instant can therefore never
      deadlock each other, and two writers can never both spend the
      same money.
```

---

## 4b. The 14-day funding lock — and why it needs no "unlock" button

**The rule you set:** *an agent with no funding for 14 days is locked out of routing, with a day-10 warning first, and the unlock is automatic on funding.*

```
   THE AGENT'S WALLET LEDGER  (the only source of truth)

        day 0        day 10              day 14
          │             │                   │
          ▼             ▼                   ▼
      ┌────────┐   ┌─────────┐        ┌─────────┐
      │ TOP-UP │──▶│ WARNING │───────▶│  LOCKED │   ← taken out of the rota
      │ $250   │   │ "add    │        │         │      (no admin step needed)
      └────────┘   │  funds" │        └─────────┘
                   └─────────┘
          │
          │  ANY top-up, at ANY time
          ▼
      the lock lifts by itself — no button, no admin, no "unlock" job

   THE CLOCK ONLY MOVES WHEN MONEY ARRIVES
   ─────────────────────────────────────────
   a top-up / transfer / manual credit   ▶ the clock restarts
   a charge / refund / payout            ▶ the clock does NOT move
                                         (money LEAVING is not funding)

   AND: a wallet that still holds money is never locked —
   however long ago the last deposit was.
```

### There is no "locked" flag anywhere

This is the part worth understanding, because it is what makes the unlock automatic:

```
    ┌────────────────────────────────────────────────────────────┐
    │                                                            │
    │   WHERE MOST SYSTEMS WOULD STORE IT        WHAT WE DO      │
    │                                                            │
    │   agents.locked_at   = '2026-12-16'          (nothing)     │
    │   agents.locked_by   = 'admin-7'             (nothing)     │
    │   agents.lock_reason = 'no funding'          (nothing)     │
    │                                                            │
    │   ...and then somebody has to CLEAR those fields when      │
    │   money arrives. If they forget, or the app crashes        │
    │   halfway, the agent stays locked with money in the bank.  │
    │                                                            │
    └────────────────────────────────────────────────────────────┘

    WE INSTEAD ASK ONE QUESTION, EVERY TIME:

        "Given the ledger RIGHT NOW, is this agent locked?"

        balance ≤ 0 ?   AND   14 days since the last funding ?

              YES ──▶ locked            NO ──▶ not locked

    The answer is recomputed on every read. A top-up changes the
    answer by itself. There is no second copy to fall out of date.
```

### Where it is enforced — three doors, one rule

```
    ┌──────────────────────┐
    │  1. GO ONLINE        │  the agent's own button
    │     (Take Calls)     │  → the button stays locked
    └──────────────────────┘
    ┌──────────────────────┐
    │  2. THE ROUTER       │  which agent gets the call
    │     (call routing)   │  → a locked agent is never dialled
    └──────────────────────┘
    ┌──────────────────────┐
    │  3. THE RETREAVER    │  whether a publisher's call is
    │     PING             │  accepted at all
    └──────────────────────┘

    All three read the SAME rule, so a locked agent cannot slip in
    through the back door.

    AND: if the system cannot read the clock, it locks NOBODY.
    An unknown clock must never take a working agent off the rota.
```

### The notices go out once, and only once

A daily job checks every approved agent and writes **notifications** (not money movements — it never touches a balance):

```
    every day, for each agent:

        days since funding   balance   what happens
        ─────────────────    ───────   ─────────────────────────
          under 10           any       nothing
          10 – 13.9          ≤ 0       ONE day-10 warning
          14 or more         ≤ 0       ONE day-14 "you're locked"
          any                > 0       ONE "you're back" notice
                                             (when it was locked before)

    Each notice has a unique id built from the facts it is about,
    so a repeated run cannot send it twice.
```

### What the admin sees

The admin **Agents** roster gained a **Funding** column: the agent's balance, a `Warning · 11d` badge while the notice period runs, and a `Locked` badge once the lock applies.

> **One safeguard worth knowing.** The *warning notices* go out from day one, but the *lock itself* is switched on only after a full 10-day notice window. We measured the live data first: two of the nine approved agents have never been paid in and hold $0.00 — switching the lock straight on would have taken them off the rota on day one, without either of them ever having seen a warning. The order protects them.

---

## 4c. Fee consent — the record that proves an agent agreed

> **The rule:** no fee is ever charged automatically without an explicit, recorded consent.

```
    ┌────────────────────────────────────────────────────────────┐
    │  THE AGENT'S WALLET PAGE                                   │
    │                                                            │
    │  ☐  I agree to the platform charging my Dialer Fee /       │
    │     Software Access fee automatically from my wallet.       │
    │                                                            │
    │     Read the Privacy Policy (version 2026-12-15)           │
    │                                                            │
    │  [ OFF by default ]        ← never pre-ticked             │
    │  [ disabled while the policy is not published ]            │
    └────────────────────────────────────────────────────────────┘

                │  ticked + saved
                ▼
    ┌────────────────────────────────────────────────────────────┐
    │  THE CONSENT LOG  (append-only — never edited, never       │
    │  deleted, even by the database itself)                     │
    │                                                            │
    │  agent · person · yes/no · policy version · the exact      │
    │  words agreed to · policy link · IP address + where it      │
    │  came from · browser · device · when                       │
    │                                                            │
    │  "the current consent" = the MOST RECENT entry             │
    │                         AT THE POLICY VERSION THAT IS      │
    │                         LIVE TODAY                         │
    │                                                            │
    │  ticking it off later = a NEW entry saying "off"           │
    │  (the old entry stays — it is the evidence)                │
    └────────────────────────────────────────────────────────────┘
```

### Why it fails closed

```
    the fee auto-charge is allowed ONLY IF all of these are true:

        ☐  the agent has a current consent
        ☐  at the policy version that is live today
        ☐  and the published privacy policy is active, non-empty
            and its version matches

        any one of them false  ──▶  NO fee is charged.

    Right now the revised privacy policy is not published, so the
    consent machinery is in place but SWITCHED OFF. Nothing can be
    charged by accident. That is the safe behaviour, not a bug.
```

> **One review finding worth passing on.** The consent log stores IP addresses and device fingerprints — that is personal data, and every row is legal evidence. Its first draft used the same open database rule as the public website content, which would have let anyone read every agent's IP address or write a **forged consent record**. We changed it to the same rule as the wallet ledger before it was applied, and the table now refuses edits, deletes and even a truncate.

---

## 5. Dashboard 1 — the Admin Console (your screen)

**Where:** `/dashboard/admin` · **14 groups in the left rail**

```
   ┌──────────────────────────────────────────────────────────────────┐
   │  COMMAND     Overview — revenue, calls, leads, agents online,     │
   │              campaigns + the charts                              │
   ├──────────────────────────────────────────────────────────────────┤
   │  CALLS       The Calls Hub — 9 filters, saved views, export,      │
   │              inline recording player, masked caller ID            │
   │              (you always see the number; every reveal is logged) │
   ├──────────────────────────────────────────────────────────────────┤
   │  CAMPAIGNS   Campaigns, per-call prices, buffer length,           │
   │              qualification rules, bid overrides                  │
   ├──────────────────────────────────────────────────────────────────┤
   │  AGENTS      The roster — approve, fund, transfer, suspend        │
   ├──────────────────────────────────────────────────────────────────┤
   │  AGENCIES    Agencies, their head, their phone numbers            │
   ├──────────────────────────────────────────────────────────────────┤
   │  PUBLISHERS  Publisher accounts, invites, tracking links          │
   ├──────────────────────────────────────────────────────────────────┤
   │  PAYMENTS    ◀── the money centre (see the diagram below)        │
   ├──────────────────────────────────────────────────────────────────┤
   │  PLANS       Subscription plans (call allowances, price)          │
   ├──────────────────────────────────────────────────────────────────┤
   │  REPORTS     *(Phase F — not built yet)*                         │
   │  LOGS        *(Phase E — not built yet)*                         │
   │  COMPLIANCE  *(Phase G — not built yet)*                         │
   ├──────────────────────────────────────────────────────────────────┤
   │  CONTENT     Website content, scripts, tutorials                  │
   │  SUPPORT     Support tickets                                     │
   │  SETTINGS    Your settings · Products · Users · System Settings   │
   │              (Stripe, Telnyx, Retreaver)                         │
   └──────────────────────────────────────────────────────────────────┘
```

### The Payments centre — five tabs, one per question

```
   ┌────────────────────────────────────────────────────────────────────────┐
   │  PAYMENTS                                                                │
   │                                                                        │
   │  ┌──────────┬──────────┬──────────┬──────────┬──────────┐              │
   │  │ PAYMENTS │   FEES   │ CREDITS  │  LEDGER  │ INVOICES │              │
   │  └──────────┴──────────┴──────────┴──────────┴──────────┘              │
   │                                                                        │
   │  PAYMENTS  "Who paid us, by card?"                                     │
   │             Live/Test/All · Collected net · Processing fees · Pending  │
   │             · Recover a missing payment by Stripe session id           │
   │                                                                        │
   │  FEES      "What do we owe the agents?"                                │
   │             Dialer Fee · Software Access · generate monthly/weekly     │
   │             · Charge or Waive each row                                 │
   │                                                                        │
   │  CREDITS   "What did we move by hand, and why?"  ← NEW                │
   │             Credit or Debit · one row or a whole CSV                   │
   │             Every line stamped with the admin's IP + reason            │
   │             Bulk import is ALL-OR-NOTHING                              │
   │                                                                        │
   │  LEDGER    "Does the money add up?"  ← NEW                            │
   │             Every movement, every pot, the balance after each line     │
   │                                                                        │
   │  INVOICES  "What was billed, per call?"  ← NEW                        │
   │             Every invoice with its call, amount and status              │
   │                                                                        │
   │  Each tab: filters + export (CSV / Excel).                             │
   └────────────────────────────────────────────────────────────────────────┘
```

### Reconciliation — the screen that proves the money adds up

```
   ┌────────────────────────────────────────────────────────────────────────┐
   │  RECONCILIATION                                            (NEW)       │
   │                                                                        │
   │   For every call in the history, one row:                              │
   │                                                                        │
   │        ┌───────────┐   ┌───────────┐   ┌───────────┐   ┌───────────┐  │
   │        │   CALL    │   │  WHAT IT  │   │  WHAT IT  │   │  VERDICT  │  │
   │        │           │──▶│ SHOULD    │──▶│  ACTUALLY │──▶│           │  │
   │        │           │   │ HAVE COST │   │   COST    │   │           │  │
   │        └───────────┘   └───────────┘   └───────────┘   └───────────┘  │
   │                                                                        │
   │   Five verdicts, and only ONE of them is red:                          │
   │                                                                        │
   │     reconciled  ✓  everything that should have moved did                │
   │     not_charged ✓  nothing moved — and the row says WHY                │
   │     short       ~  the wallet held less than the call was worth         │
   │     unknown    ?  cannot be reconstructed — reported, never guessed    │
   │     mismatch   ✗  the numbers disagree — the row an admin sees first   │
   │                                                                        │
   │   It also checks each wallet: the sum of the ledger lines next to       │
   │   the balance the screen displays. They must be equal.                  │
   │                                                                        │
   │   It knows WHICH charging rule was live when each call happened, so     │
   │   an old call is never judged by today's rules.                         │
   └────────────────────────────────────────────────────────────────────────┘
```

---

## 6. Dashboard 2 — the Operations Console (the agent's screen)

**Where:** `/dashboard` · **9 items in the left rail**

```
   ┌──────────────────────────────────────────────────────────────────┐
   │  HOME            Your day — the 5-step setup card, "ready to     │
   │                  take calls", today's performance, earnings      │
   │                  trend, call outcomes, recent calls, shortcuts   │
   ├──────────────────────────────────────────────────────────────────┤
   │  TAKE CALLS     ◀── the money screen                             │
   ├──────────────────────────────────────────────────────────────────┤
   │  CALLS          Their calls (All / Leads / Recordings)           │
   │  WALLET         Their own wallet — balance, every line, top up   │
   │  CAMPAIGNS      The campaigns they are on                       │
   │  SCRIPTS        The sales scripts they should use                │
   │  TRAINING       Training videos                                 │
   │  SUPPORT        Support tickets                                 │
   │  SETTINGS       Their settings, products, phone numbers         │
   └──────────────────────────────────────────────────────────────────┘
```

### Take Calls — the screen that decides whether they can earn

```
   ┌────────────────────────────────────────────────────────────────────────┐
   │  TAKE CALLS                                                             │
   │                                                                        │
   │   SIX CHECKS. All six must pass before the button unlocks.            │
   │                                                                        │
   │      ✓ Admin Approval        the admin approved their profile         │
   │      ✓ Funding               their wallet can cover a live campaign   │
   │      ✓ Mic & Speaker         they tested their equipment             │
   │      ✓ Live Campaigns        they are on at least one live campaign  │
   │      ✓ Licensed States       they are licensed where calls come from │
   │      ✓ Call Endpoint         their browser/phone can take a call     │
   │                                                                        │
   │        ┌──────────────────────────────────────┐                        │
   │        │            GO ONLINE                 │                        │
   │        └──────────────────────────────────────┘                        │
   │           "You are live — calls will be routed to your endpoint."      │
   │                                                                        │
   │   While a call is running:                                             │
   │                                                                        │
   │        ┌────────────────────────────────────────────────────────┐      │
   │        │  CALLER:  ████████░░░░░░░░░░░░░░░░░░  (masked)        │      │
   │        │  00:47 connected · 30s buffer · your wallet $250.00     │      │
   │        │                                                        │      │
   │        │  ── at 30s ────────────────────────────────────────    │      │
   │        │  CALLER:  +1 (555) 010-4477      (revealed)           │      │
   │        │  wallet $250.00 → $215.00   (one charge, one line)    │      │
   │        │                                                        │      │
   │        │  [ SOLD ]  [ NOT SOLD ]  [ ... ]   ← pick an outcome  │      │
   │        └────────────────────────────────────────────────────────┘      │
   │                                                                        │
   │   If the wallet is short, the number NEVER appears — and the agent    │
   │   sees why: "Not enough funds in the wallet. Please add funds to      │
   │   go live."                                                           │
   │                                                                        │
   │   If no money has arrived for 10 days, the Funding line reads:          │
   │   "No funding for 11 days — add funds to keep taking calls."            │
   │   After 14 days the button is locked and the agent is out of the rota.  │
   │   A top-up lifts it automatically.                                       │
   └────────────────────────────────────────────────────────────────────────┘
```

### The agent's Wallet

One balance, one ledger, and the balance after every single line — so `previous + amount = current` is visible without a spreadsheet.

```
   ┌────────────────────────────────────────────────────────────────────────┐
   │  MY WALLET                                                             │
   │                                                                        │
   │   $234.00            Money In +$250.00     Money Out −$16.00          │
   │   current balance    Net +$234.00                                    │
   │                                                                        │
   │   DATE        DIRECTION  TYPE        AMOUNT      BALANCE AFTER        │
   │   ──────────  ────────  ──────────  ─────────  ──────────────        │
   │   Oct 12      IN         Top Up      +$250.00   $250.00               │
   │   Oct 20      OUT        Charge       −$16.00   $234.00               │
   │                                                                        │
   │   ─────────────────────────────────────────────────────────────────     │
   │   FEE CONSENT                                                          │
   │   ☐  I agree to the platform charging my fee automatically from my     │
   │      wallet.  Read the Privacy Policy.                                │
   │      (off by default · disabled until the policy is published)        │
   └────────────────────────────────────────────────────────────────────────┘
```

---

## 7. Dashboard 3 — the Publisher Portal (the traffic partner's screen)

**Where:** `/dashboard/publisher` · **6 items in the left rail**

```
   ┌──────────────────────────────────────────────────────────────────┐
   │  OVERVIEW     Earned · Total Calls · Qualified Rate · Avg Payout │
   │               · Campaigns, the earnings chart, the call-quality  │
   │               funnel, today, payout overview, campaign           │
   │               performance, your tracking links                   │
   ├──────────────────────────────────────────────────────────────────┤
   │  CAMPAIGNS    The campaigns they send calls for                  │
   │  CALLS        Their calls                                       │
   │  PAYOUTS      Their money                                       │
   │  TUTORIALS    Training videos                                   │
   │  SETTINGS     Their details + the Retreaver connection          │
   └──────────────────────────────────────────────────────────────────┘
```

**They earn per *qualified* call** — a call that met the campaign's talk-time and qualification rules. A publisher's tracking link is what turns a click into a call that lands on your agency's number.

---

## 8. The money rules in nine sentences

1. **Top-ups go through Stripe**, with a 3% processing fee shown before you pay. Test-mode money never counts as revenue.
2. **Every agent has exactly one wallet.** The agency pool is gone as a thing — not hidden, gone.
3. **The agent is charged once per call**, at the buffer crossing, at the campaign's per-call price. If they cannot pay, the number stays hidden and nothing is charged.
4. **A subscription covers the call** — no wallet charge, the number is still revealed, and the call is counted against the plan's allowance.
5. **The agency is billed once per call**, on an invoice, when the call ends. If the agency cannot pay, the call is recorded but not billed.
6. **Every hand-made movement is audited with the admin's IP**, written in the same transaction as the money. If the audit line cannot be written, the money does not move.
7. **No money in for 14 days means the agent is out of the rota** — with a warning on day 10. The lock is worked out from the ledger every time, so a top-up lifts it automatically.
8. **A wallet that still holds money is never locked**, however old the last deposit was.
9. **No fee is ever charged automatically without a recorded, per-agent consent** — and that consent has to match the privacy policy that is live today.

---

## 9. The three questions each dashboard answers

```
   ┌────────────────────────────────────────────────────────────────────────┐
   │                                                                        │
   │   PUBLISHER        "Are my campaigns producing qualified calls,      │
   │                     and am I getting paid?"                          │
   │                                                                        │
   │        AGENT        "Can I go online, what am I earning, and         │
   │                     which of my calls need attention?"                │
   │                                                                        │
   │           ADMIN     "Is the money adding up, is anything wrong,       │
   │                     and who needs what from me today?"                │
   │                                                                        │
   └────────────────────────────────────────────────────────────────────────┘
```

---

## 10. Quick glossary

| Word | What it means here |
|---|---|
| **Agency** | The company that buys calls. Owns the campaigns, the phone numbers and the agents. |
| **Agent** | The person who answers the calls. One wallet, one pot. |
| **Publisher** | The partner who sends the calls in. Earns per qualified call. |
| **Campaign** | A campaign = a phone number + a price + a buffer + qualification rules. |
| **DID** | The phone number a call comes in on. It maps to exactly one agency + campaign. |
| **Buffer** | How long the caller's number stays hidden (default 30 seconds). |
| **Qualified call** | A call that met the campaign's rules — the only kind that earns a publisher money. |
| **Pot** | One wallet. One per agent, one per agency. |
| **The ledger** | The one append-only list of every money movement. |
| **Reconciliation** | The screen that checks the ledger against the calls. |
| **Funding clock** | The days since money last **arrived** in an agent's wallet. A charge does not reset it. |
| **Funding lock** | 14 days with no money in → the agent is out of the rota. Worked out from the ledger; lifts itself when money arrives. |
| **Consent** | The recorded "yes" an agent gave to automatic fee charging, at a specific version of the privacy policy. |

---

*Questions on anything above, just reply to this message and we'll pick it up.*
