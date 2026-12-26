# Client Decisions — 2026-12-10

**Received:** 2026-12-10, in reply to the four open configuration questions from the 2026-12-07 message.
**Status:** All four questions are now answered. This document turns each answer into an exact implementation contract and records what is still needed from the client.

**Register:** this extends `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` §10 (decisions). Old decision numbers are reused where they were previously open, so nothing is duplicated.

---

## 1. Summary table

| # | Was | Now | Effect |
|---|---|---|---|
| **D-18** | Caller ID reveal rate + insufficient-balance behaviour — OPEN | ✅ **Fixed price. Block the reveal when underfunded.** | Unblocks **C7** |
| **D-35** | (new) | ✅ **Deduction happens AFTER the buffer crosses**, not when the call starts | C7, routing |
| **D-36** | (new) | ✅ **The amount deducted is the campaign's per-call price** — the amount the agent pays for that call — not the publisher's raw bid | C7, wallet ledger |
| **D-37** | (new) | ✅ **Routing eligibility is PER CAMPAIGN.** Underfunded for one campaign ≠ out of routing everywhere | C7, routing, Go Online |
| **D-38** | (new) | ✅ **"Go Online" is disabled when no affordable campaign exists**, with a "not enough funds" message | Agent console |
| **D-15** | Auto-lock after 14 days — locked, unlock mode open | ✅ **Unlocks automatically the moment funding arrives** (no admin step) | D8 |
| **D-19** | Closed Sale — new entry or status change? What output? — OPEN | ✅ **BOTH**, plus agents record their own sales, plus a platform-wide notification feed, plus a leaderboard | F6 |
| **D-40** | (new) | ✅ **The Closed Sale feed shows a relative time randomised within 2 minutes – 7 hours** | F6 |
| **D-41** | (new) | ⏳ **Leaderboard requested but the client asked us to explain it** — awaiting confirmation | F6 |
| **D-6** | Fees tab — auto-charge or hide? — OPEN | ✅ **Auto-charge**, with an explicit consent checkbox, an updated privacy policy, and IP + consent capture for dispute defence | D6, G2 |
| **D-43** | (new) | ✅ **PandaDoc e-sign is required before a first-time signer adds a card** — a hard gate, not a nicety | G2 |

---

## 2. D-18 / D-35 / D-36 / D-37 / D-38 — Caller ID reveal and wallet

### What the client said
> "Caller ID will only be revealed after the buffer time crosses. If the wallet is short — let's say the customer is buying calls at $19 on 30 seconds, then the 19 dollars will only be deducted from the wallet after the 30 seconds crossed and the caller ID will be revealed."
>
> "Let's say if a customer has 45 dollars left in his wallet, and he is buying calls at $35/60 seconds and after the buffer the customer's wallet deducts the money, reveals the caller ID, AND customer has $10 remaining and at that pricing he cannot buy anymore, then we put the customer out of routing."
>
> "Under any circumstances if the client has less balance — let's say the client has 30 dollars left and the campaign requires $35/60 seconds, then he should be out of routing, but there is another campaign where the pricing is $20 and buffer is 20 seconds, then that campaign is available to go live."
>
> "We can do this by making the 'Go Online' option not clickable and when he tries to go live then we say something like 'not enough funds in the wallet. Please add funds to go live'."

### The contract

**Reveal and deduction are one atomic event, triggered by the buffer crossing.**

| Rule | Behaviour |
|---|---|
| **When** | Not at call start. **At the moment the call crosses the campaign's `buffer_seconds`.** Both the reveal and the deduction happen then — never one without the other. |
| **How much** | The **campaign's per-call price** — the amount the agent pays for that call at that duration tier. Not the publisher's raw bid. This is the "fixed price" the client chose. |
| **If underfunded** | The reveal is **BLOCKED**. The caller number stays masked, no money is deducted, and the agent is excluded from routing for that campaign. |
| **If funded** | Deduct → then reveal. The agent sees the number only after the deduction succeeded. |
| **Recharge** | Top-ups are **additive**. $250 into a wallet that already has $10 gives $260. There is no resetting, no "new pot", no loss of the remainder. |
| **Routing scope** | Eligibility is evaluated **per campaign**. $30 in the wallet means: a $20 campaign is fine, a $35 campaign is not. The agent is **not** globally blocked. |
| **Retreaver** | The platform must not let Retreaver route to an agent who cannot afford that campaign's price. |
| **Go Online** | Disabled when the agent cannot afford **any** campaign they are eligible for. Message: *"Not enough funds in the wallet. Please add funds to go live."* |
| **Ledger** | Every deduction writes a wallet ledger row (append-only). A blocked reveal writes **no** ledger row. |
| **If the agent's plan covers the call** | *(Implementation note — not a client quote, but the one deliberate change to an existing money rule.)* A call that an agent's **subscription covers** is **not charged to the wallet**: the reveal is allowed, the call is counted against the plan's allowance, and the allowance is counted **in the same transaction** as the verdict. The client said "the 19 dollars will only be deducted from the wallet after the 30 seconds crossed" for a *wallet* payment; a prepaid plan has already paid for the call, so charging the wallet as well would take the same money twice. This restores the platform's pre-C7 behaviour (a plan covered a call) and is recorded as decision **D6** in `docs/plans/PLAN_C7_BUFFER_CHARGE_2026-12-14.md`. | [archived doc removed in 26 Dec 2026 docs cleanup]

### Worked example to implement against
Wallet $45. Campaign at $35 / 60s buffer.
1. Call connects. **Nothing is deducted yet.** Number stays masked.
2. At 60 seconds the buffer crosses → check the wallet.
3. Wallet has $45 ≥ $35 → deduct $35 → wallet is $10 → reveal the caller number.
4. The $35 campaign is now unaffordable ($10 < $35), so the agent drops out of that campaign's routing.
5. If a $20 campaign exists, the agent **stays in routing** for it (a $20 call leaves $10 → $0... and at $0 with a $20 price they would drop out of that one too on the next call).

### One ambiguity — flagged, not blocking
The client chose "fixed price" for the reveal. Their own examples all price the deduction at **the campaign's price** ("buying calls at $35/60 seconds"), so this document implements it that way: **one wallet charge per call, equal to the campaign price, at buffer crossing.** If the client actually meant a *separate flat platform fee* for revealing the ID (in addition to the campaign price), that is a second configuration value and we need one sentence from them. **Everything else in this contract is unambiguous.**

---

## 3. D-15 — Auto-lock

### What the client said
> "After funding it should automatically unlock."

### The contract
- Unfunded for 14 days → agent is locked out of routing (day-10 warning first).
- **The moment funding lands, the lock lifts automatically.** No admin action, no support ticket.
- The existing rule stands: the lock is skipped entirely when the balance is greater than zero.
- The platform enforces the lock server-side. GoHighLevel only sends the day-10 warning and the day-14 notice — a GHL outage must never accidentally unlock an account.

---

## 4. D-19 / D-40 / D-41 — Closed Sale

### What the client said
> "We need both options, let's say the admin enters a Sale then it should show up on every agent's account as like a notification that So and So closed a sale…"
>
> "Let's say the sale admin put was 9am, and someone logged in at 4pm then they should see 'So and So closed a sale (2 minutes to 7 hours ago)'."
>
> "We need to pick a random time so the customers think that it is working for everyone and they improve themselves."
>
> "We need this to be real where agents can record their sales and whenever we do that everyone receives a Notification Message saying something 'Congratulations to agent, he closed a final expense or Medicare policy with an Annual Premium of (Amount) with (Carrier)'."

### The contract

**Two entry paths (the client asked for both):**
1. **Main Admin records a Closed Sale** directly — agent, product (Final Expense / Medicare / ACA), annual premium amount, carrier, and a sale timestamp.
2. **An agent records their own sale** — same fields. This makes the feed real rather than admin-authored marketing.

**The feed:**
- Every recorded sale becomes a **platform-wide notification** — visible to **every agent**, not just the seller's agency.
- The message: *"Congratulations to <agent>, they closed a <product> policy with an annual premium of <amount> with <carrier>."*
- An agent who was offline when it was posted still sees it **the next time they log in**.
- A **Closed Sale** recorded on an existing lead also flips that lead's status to Closed, and triggers the existing congrats toast + in-app notification (decision D-16).
- A **leaderboard** of closed sales (by premium, by agent) is included on the sales/leaderboard view.

**The relative timestamp (D-40):**
- Shown as a **relative** time — "2 minutes ago" … "7 hours ago".
- The value is **randomised within that window**, so the feed reads as constantly active rather than as a quiet ledger.
- **The randomised value must be stable per sale** — derived deterministically from the sale id (a hash), so it does not re-roll on every page load or flicker between refreshes.
- ⚠️ **Flag:** this deliberately displays a time that is not the real event time. That is a marketing effect the client asked for, but it means an agent can see a timestamp that is up to 7 hours off. **We are asking the client to confirm this is intentional and to accept a one-line disclosure in the privacy policy / terms** ("activity timestamps on the leaderboard are approximate"). We will not ship a misleading timestamp without that disclosure.

### Still open
- **D-41 — the leaderboard.** The client replied *"Leaderboard? Explain"*, so they have not actually approved it yet. A leaderboard is a ranked list — in this case, agents ranked by closed sales and total annual premium, visible to everyone. **We need a yes/no before we build the ranking view.** We will build the sale feed and the notification either way, so this does not block the rest of F6.

---

## 5. D-6 / D-43 — Fees, consent and PandaDoc

### What the client said
> "Have an option checkbox for Auto Charge and attach our privacy policy and we need to update our privacy policy, attach it in such a way where they give us consent to charge their card automatically and we need a way to capture their IP and consent if they try to put a dispute later."
>
> "Remember we need the PandaDoc whenever someone signs up for the first time and he is going to add his card."

### The contract

**Auto-charge:**
- Subscription fees **auto-charge** when a plan starts. The Fees tab is **not** hidden.
- There is an explicit **"Auto Charge" checkbox** in the plan/payment flow. It is **off until ticked** — auto-charge never happens silently.
- Ticking it means agreeing to a **revised privacy policy** that explains automatic recurring charges. The policy link sits next to the checkbox, not buried.

**Consent evidence (for chargeback defence):**
- When the checkbox is ticked we capture and store, append-only: **the IP address, the user agent / device fingerprint, the exact privacy-policy version shown, the timestamp, the user id, and the consent text they agreed to.**
- That record is linked to the funding record and sits alongside access logs and call tracking, so a disputed charge has a full evidence trail.
- This is deliberately modelled as an **append-only consent event** — a historical consent record must never be overwritten.

**PandaDoc (D-43):**
- **Required before a first-time signer can add a card.** Not optional, not a Phase G nice-to-have.
- The agent signs the billing agreement in the portal first. We record: agreement version, signer, timestamp, IP/device details, and the PandaDoc document reference. Only then does card entry unlock.
- The signature evidence links to the funding record, available alongside access logs and call tracking for chargeback defence (this also serves decision G2).

**Needed from the client:** the agreement document, the PandaDoc template ID, the API key, and a decision on whether agency admins also sign or only agents.

---

## 6. What we still need from the client

| # | Item | Blocks | Urgency |
|---|---|---|---|
| 1 | **EIN** | B0 — SMS OTP live testing | 🔴 **Only hard blocker.** Client said *"I'll get that to you"* |
| 2 | **Exact legal business name** | B0 | 🔴 |
| 3 | **Registered business address** | B0 | 🔴 |
| 4 | **3 sample OTP SMS texts** | B0 | 🔴 |
| 5 | Telnyx portal access | B0 | 🔴 |
| 6 | **Privacy policy revision** — client writes it, or we draft it for their review? | D6 consent | 🟡 |
| 7 | **Leaderboard — yes or no?** (they asked us to explain it) | F6 ranking view | 🟡 |
| 8 | **Closed Sale randomised timestamp — confirmed intentional + accept the disclosure line?** | F6 | 🟡 |
| 9 | **"Fixed price" = the campaign's per-call price?** (one sentence) | C7 | 🟡 |
| 10 | PandaDoc agreement + template + API key + who signs | G2 | 🟢 |
| 11 | GHL API key + location ID | G4 | 🟢 |
| 12 | Meta Pixel ID + CAPI token + test event code | G3 | 🟢 |
| 13 | Publisher DID model — buy per publisher on demand, or pre-buy a pool? | G5 | 🟢 |

> **Nothing on this list blocks Phases C, D, E or F.** Items 1–5 block only the *live* SMS send test; the OTP code, UI, API, webhook and fail-closed behaviour are all already built and tested. Items 6–9 are small answers that we can fold into the phase they belong to. Items 10–13 are the deferred Phase G integrations.

---

## 7. What this unlocks

| Phase | Item | Was | Now |
|---|---|---|---|
| **C** | C7 — billable Caller ID → wallet deduction | 🔴 Blocked on rate + insufficient-balance behaviour | ✅ **Unblocked** — implement to §2 |
| **D** | D6 — fees auto-charge vs hide | 🔴 Blocked | ✅ **Unblocked** — implement to §5 |
| **D** | D8 — auto-lock unlock mode | 🔴 Blocked | ✅ **Unblocked** — auto-unlock on funding |
| **F** | F6 — Closed Sale toast + notification + admin entry | 🔴 Blocked | ✅ **Unblocked** — implement to §4 |
| **G** | G2 — PandaDoc e-sign gate | Deferred | ⚠️ **Elevated** — now a hard gate before first card entry |
