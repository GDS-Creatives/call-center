# Coverage Calls — Platform Update

**Date:** 11 December 2026
**Status:** The Calls Hub has shipped and been verified. The Money phase is the next stage of work.

> This supersedes `CLIENT_UPDATE_2026-12-10.md` (kept as the record of what was sent on 10 December).

---

## 1. Where we are

The Calls screen has been rebuilt into a single working hub, and the money work that follows it has been specified down to the last rule — including the four questions you answered on 10 December.

| Stage | What it covered | Status |
|---|---|---|
| Design system | One set of colours, spacing, text sizes and components used everywhere | ✅ Done |
| Navigation cleanup | Fewer menu items, no duplicate sections, old links still redirect | ✅ Done |
| Sign-up + first run | Two-step sign-up, setup checklist, real onboarding-call booking, SMS verification | ✅ Done (code) |
| Light / dark mode | Every screen switches properly between light and dark | ✅ Done |
| **Calls Hub** | **Nine filters, saved views, filter-aware export, inline recording player, masked caller ID with an audit trail** | ✅ **Done & verified** |
| Money (single wallet, credits, reconciliation, auto-lock) | The next stage of work | 🔜 Next |
| Logs & Agent 360 | Admin log centre + a full single-screen agent profile | 🔜 After Money |
| Reports & final polish | Report tabs, empty-state pass, mobile pass | 🔜 After that |

---

## 2. What changed for you (the Calls Hub)

**Finding a call is now instant**
- One filter bar with nine filters: date range (7 / 30 / 90 days or custom), caller number, campaign, agent, account, publisher, converted or not, whether the caller-ID buffer has crossed, and caller state.
- The filters live in the page address, so a link you copy sends someone to exactly the view you are looking at.
- **Saved views** — save the filter combination you use most and get back to it in one click.
- Each tab (All / Leads / Recordings) now shows how many results it holds, and switching tabs keeps each tab's own filters.

**Export now matches what you see**
- CSV and Excel exports use the **exact filters that are on screen** — no more exporting everything by accident.

**Listen without leaving the screen**
- Recordings play inline in the Calls list, and you can scrub through the audio and download it.

**Caller ID is handled properly now**
- An agent sees a masked number — `+1 . . . . 42` — until the buffer crosses. That is enough to recognise the caller without exposing a full number.
- Admins always see the full number, and **every reveal is written to an audit log** (who, which call, which campaign, when) — never the raw number itself.
- The number is no longer leaked through the live-call popup, the export file, or the call list for people who are not entitled to it.

**Real bugs found and fixed while verifying**
- The Calls screen used to refresh itself in a loop — it fired 19 background requests in 4 seconds. It now fires **one**.
- The detail screen ignored the admin reveal rule and logged reveals to the browser console instead of the audit log. Both fixed.
- A shareable link opened in the same tab used to show stale results and then overwrite the link. Now the link is always the source of truth.
- An inverted date range (end before start) used to show an empty table with no explanation. It now explains the problem.

---

## 3. What is next: Money

One wallet per agent, with a running balance — replacing the old agency pool wallet.

- **Single wallet per agent.** The agency pool is folded into each agent's wallet as an opening credit, so the ledger can finally be reconciled line by line. Agent balances do not change.
- **Admin › Payments › Credits** — manual top-ups and deductions, including bulk CSV import, every entry stamped with the admin's IP.
- **Agent wallet** with a running balance column, so `previous + amount = current` is visible on the page.
- **Payments tabs** — Fees / Credits / Ledger / Invoices, each with filters and export.
- **14-day auto-lock** — an agent with no funding for 14 days is locked out of routing (day-10 warning first). **Funding lifts the lock instantly — no admin step.**
- **Ledger reconciliation** — per call: charge → invoice → payout, checked against 20 historical calls before we call it done.
- **Caller ID charging** — the caller number is revealed *and* the wallet is charged as **one atomic event** at the moment the buffer crosses, priced at the campaign's per-call price. If the wallet is short, the number stays masked and the agent drops out of that campaign only — other campaigns they can afford stay available. This is the rule you specified, now written as an exact contract in `docs/client/CLIENT_DECISIONS_2026-12-10.md`.

**Fees and consent** (your 10 December answer): fees **auto-charge** when a plan starts, behind an explicit "Auto Charge" checkbox that is off until ticked. Ticking it accepts the revised privacy policy and records the IP, device, policy version, timestamp and consent text in an append-only log — the evidence trail a payment dispute would need.

---

## 4. Quality checks

Everything below was run on the current build, not estimated:

| Check | Result |
|---|---|
| Type checking | **0 errors** |
| Automated tests | **1147 passed, 5 skipped, 0 failures** (153 test files) |
| Production build | **Clean** — 180 pages |
| Design/UI gate | **Passed** — no text under 13px, no hard-coded colours in the console, no nested cards |
| Database migrations | **Up to date** — nothing pending |
| Browser testing | Checked in both light and dark mode, desktop and mobile, as admin and as an agent |

The automated test count has grown from **1021 → 1147** during this stage, with no regressions.

---

## 5. What we need from you

### Needed to finish SMS verification (our most urgent item)
1. Your **EIN** (Employer Identification Number)
2. Your **exact legal business name** — exactly as registered
3. Your **registered business address**
4. **Three sample SMS messages** you would send to a customer (so the carrier can approve them as verification texts)

Also needed: access to the Telnyx account to register the brand and the messaging campaign.

### Three short answers
| # | Question | What it affects |
|---|---|---|
| 1 | **Privacy policy revision** — do you want to write it, or shall we draft it for your review? | Auto-charge consent (Money) |
| 2 | **Closed Sale leaderboard** — you asked us to explain it. It is a ranked list of agents by closed sales and total annual premium, visible to everyone. **Yes or no?** | Reports / polish |
| 3 | **Closed Sale timestamps** — you asked us to show each sale as "2 minutes ago … 7 hours ago" with a randomised time so the feed looks active. We will only ship that with a one-line disclosure in the privacy policy/terms ("activity timestamps on the leaderboard are approximate"). **Confirmed?** | Reports / polish |

### One line to confirm
For the caller-ID charge you chose a **fixed price**. Your own examples priced it at the campaign price ("buying calls at $35/60 seconds"), so we are implementing it that way: **one wallet charge per call, equal to the campaign's per-call price, at the moment the buffer crosses.** Please confirm — one sentence is enough.

### Later, with the deferred batch (no rush)
- Publisher phone numbers: buy per publisher as needed (about $1.10 per number per month), or hold a pool?
- PandaDoc: which template, which API key, and does an agency admin sign as well as an agent? *(Your answer makes e-signature a hard gate before a first-time signer can add a card.)*

---

## 6. Summary

The Calls Hub is live and verified: nine filters, saved views, honest exports, inline playback, and caller ID that is masked, audited and safe. The Money phase — one wallet per agent, credits and deductions, reconciliation, auto-lock, and atomic reveal-and-charge — is the next block of work and needs no further decisions from you.

The one item genuinely waiting on you is the business paperwork for SMS verification. Everything else continues in parallel.

---

*Questions on anything above, just reply to this message and we'll pick it up.*
