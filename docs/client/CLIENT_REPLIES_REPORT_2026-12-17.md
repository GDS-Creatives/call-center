# Client replies — 17 December 2026

**From:** the client, in reply to our 2026-12-15 questions.
**Recorded:** 2026-12-17 by the orchestrator.
**Live queue:** `docs/WORKPLAN.md` → "Client-side asks".

---

## 1. What the client answered

| Our question | Their answer | What it means |
|---|---|---|
| **B1** — privacy policy: will you write it, or shall we draft it? | **"Share the draft with me"** | **We draft it.** They review and approve. After approval we publish it to the CMS with a final version string — and only then can an agent's fee-consent be accepted (the consent machinery refuses to accept consent until the published policy version matches). |
| **B2** — closed-sale leaderboard: yes or no? | **"Yes"**, plus: *"apart from agents the admin can add closed sales reports and showcase it to agents as the form of marketing"* and *"we need to make it so the admin can create some agents and put it so it showcases the success of agents."* | The leaderboard ships. **New scope (tracked as F7):** the admin can add a showcase sale by hand, and an agent's success can be showcased to other agents. |
| **B3** — closed-sale timestamps | *"closed sale timestamp should not be shown on the leaderboard. Anyone who closes a sale should [see it]. It should first shown as a Side Notification that example 'John closed an FE policy with AP'… we need to show this on the sign up site as a form of marketing. We need to also show this on agent portal."* | **No timestamp on the leaderboard — at all.** We had proposed showing an approximate time with a disclosure line; the client asked for something simpler, so we will show no time. The sale is announced by a **side notification** in their wording, appears as **social proof on the public sign-up site**, and shows in the **agent portal**. |
| **B4** — the caller-ID charge | *"i don't understand properly the Caller ID charge part"* | **Not answered — and that is our fault.** We described it in implementation words. Re-asked plainly below. Nothing about this feature changes; only the client's confirmation is missing. |
| **B5** — the two old pool allocations | *not mentioned* | Still open. It changes two agents' balances, so we are not guessing. Current behaviour: the money stays with the agency. |

**Still unanswered from the whole message:** the SMS/10DLC paperwork (A1 + A2 — the only hard blocker), `TRUSTED_PROXY_HEADER` (C1), `DEVICE_FINGERPRINT_SECRET` (C2), and **B6** — which wallet the fee auto-charge debits. **B6 was never actually asked** in the message we sent; it must go out with the next note.

---

## 2. The Caller-ID charge, in plain language

This is the section the client did not understand, rewritten without a single implementation word.

> **The scenario.** An insurance agency buys inbound calls from a campaign. That campaign has a price — say **$35 for a 60-second call**. Your agents work those calls, and to do the job they need the caller's phone number.
>
> **The problem.** Showing the number is what the call is worth. The caller has not spoken to anyone yet, so showing their number and then giving it away for free would let anyone drain your campaign without doing the work. So the number stays hidden until the agent has actually taken the call.
>
> **What we built.** When an agent picks up and the call has run past the short buffer window (the first few seconds, which is how long we wait to be sure the call is really connected), the number appears **and the agent's wallet is charged one call's price — once** — at the campaign's own price. If the campaign is $35 for 60 seconds, that call costs $35.
>
> **Three rules that protect the client.**
> 1. **One charge per call.** If the call runs for ten minutes, the agent is still charged **one** $35, not ten. The price buys the call, not the minute.
> 2. **The caller's number only appears if the wallet can pay.** If the agent's balance is empty, the number stays hidden and the call is not connected to a number the agent cannot pay for. The agent keeps a clean balance rather than the client taking a loss.
> 3. **A subscription covers the call.** If the agent is on a plan that includes calls, the call does **not** cost them anything extra — the subscription has already paid for it.
>
> **What it costs the client:** nothing. It costs the **agent's own wallet**, and the agency is paid the campaign price as before.
>
> **What we need:** one line of confirmation — *"Confirmed: one wallet charge per call at the campaign's price, when the call passes the buffer."*

**Why we are asking at all:** this is a money rule, and money rules are agreed in writing rather than assumed. If it is wrong, it is wrong from the first call rather than from the hundredth.

---

## 3. What we are doing about each answer

- **Privacy policy (B1)** — a draft is being written now (`docs/legal/PRIVACY_POLICY_DRAFT_2026-12-17.md`). It will list every place the software records something (sign-in history, the IP address an action came from, a one-way device fingerprint, call recordings, the revealed caller number, wallet and payment records, and the evidence we keep of payment-provider webhooks) in plain language, plus the blanks we need the client to fill (legal entity name, registered address, privacy contact email, jurisdiction). **We are not asking the client to write it — they asked us to.** [archived doc removed in 26 Dec 2026 docs cleanup]
- **Leaderboard + showcase (B2/F6/F7)** — the leaderboard ships with **no timestamps**. The admin can add a showcase sale by hand. The announcement uses the client's own wording: **"John closed an FE policy with AP"** (first name, policy type, carrier). It appears as a side notification when the sale closes, on the public sign-up site as marketing, and in the agent portal.
- **One point we will raise once, then follow the client's call.** Showing an agent's name and that they sold a policy **on the public sign-up site** is marketing, and it is the one place where this feature publishes to the internet rather than to signed-in staff. We will build it with **first name only** (as in the client's own example), **no timestamp**, and an **opt-out** — an agent can ask to be removed and their name stops appearing. We will not block on this; we will implement the safer default and tell the client it is one line to change.
- **Caller-ID charge (B4)** — re-asked above in plain language.
- **Pool allocations (B5)** — one line needed: leave it with the agency (current), or credit it to the two agents?
- **Fee auto-charge balance (B6)** — this one was missing from the message, so it is being asked fresh: **when a fee is auto-charged, whose wallet is debited? Our recommendation is the agent's own wallet**, because that is the only balance that can be charged automatically today (there is no saved card on file, so there is nothing else to charge).

---

## 4. Still needed, in priority order

| # | What | Why it blocks |
|---|---|---|
| **A1 + A2** | EIN, exact legal business name, registered address, three sample SMS messages, and access to the Telnyx account | **The only hard blocker.** The SMS verification code is written and tested but cannot send until the carrier registers the brand. Their reply did not mention it. |
| **B4** | The one-line caller-ID charge confirmation (above) | Closes a money contract that is already built |
| **B6** | Which wallet the fee auto-charge debits | The last thing blocking the fee auto-charge |
| **C1** | `TRUSTED_PROXY_HEADER` (normally `x-forwarded-for`) | Not a decision — a deployment value. Until it is set, the audit trail honestly shows "unknown" instead of a possibly-forged address. |
| **C2** | `DEVICE_FINGERPRINT_SECRET` (32+ random characters) | Not a decision — a deployment value. Without it the app stores **no** device fingerprint at all, so the "several agents on one device" risk signal stays off. |
| **B5** | Leave the two pool allocations with the agency, or credit the agents? | Changes two agents' balances |
| **D1–D7** | The seven Phase G answers | Phase G is last and not urgent |
