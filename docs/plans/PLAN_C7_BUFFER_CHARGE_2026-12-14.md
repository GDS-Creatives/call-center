# PLAN — C7: post-buffer caller-ID deduction + per-campaign routing affordability

**Date:** 2026-12-14
**Phase:** C (Calls Hub) — task C7, unblocked by D2 (2026-12-12).
**Contract:** `docs/client/CLIENT_DECISIONS_2026-12-10.md` §2 (D-18 / D-35 / D-36 / D-37 / D-38).
**Gate:** `caller-reveal.test.ts` + `caller-reveal-privileged.test.ts` + the money gates + the D7 reconciliation gate.

---

## 1. What the client asked for (the contract, verbatim)

> "Caller ID will only be revealed after the buffer time crosses. If the wallet is short — let's say the customer is buying calls at $19 on 30 seconds, then the 19 dollars will only be deducted from the wallet after the 30 seconds crossed and the caller ID will be revealed."
>
> "Let's say if a customer has 45 dollars left in his wallet, and he is buying calls at $35/60 seconds and after the buffer the customer's wallet deducts the money, reveals the caller ID, AND customer has $10 remaining and at that pricing he cannot buy anymore, then we put the customer out of routing."
>
> "Under any circumstances if the client has less balance — let's say the client has 30 dollars left and the campaign requires $35/60 seconds, then he should be out of routing, but there is another campaign where the pricing is $20 and buffer is 20 seconds, then that campaign is available to go live."
>
> "We can do this by making the 'Go Online' option not clickable and when he tries to go live then we say something like 'not enough funds in the wallet. Please add funds to go live.'"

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

---

## 2. Where the code is today (the analysis)

| Today | File | What it does |
|---|---|---|
| The reveal is **time-gated only** | `src/server/services/caller-reveal.ts:31` `callerRevealFor()` | `connectedSecondsOf(call) <= buffer` → masked. **No money is involved.** |
| The agent is charged at **call end** | `src/server/services/call-orchestrator.ts:955` `deductAgentForCall()` | Charges `min(balance, price)` — a **partial** charge; a short wallet pays what it has and the agent still sees the number. Idempotency key `agent_charge_<callId>`. |
| The charge amount | `call-orchestrator.ts:902` | `marketplace.qualified ? marketplace.revenue_cents : null` → `bidOverride.price_cents ?? campaign.price_cents` (the campaign price). Unqualified calls fall back to a flat **$1** (`!sub ? 100 : 0`). |
| The routing gate is **already per campaign** | `call-orchestrator.ts:461,502,512` | `walletEligible = priceCents <= 0 \|\| walletFunded \|\| hasSub \|\| agencyPostpaid`, where `walletFunded = balance >= priceCents`. Because `routeCall` runs per campaign, **$30 in the wallet already allows a $20 campaign and excludes a $35 one.** ✅ Already satisfies the client's routing rule. |
| The Go-Online gate is **global, not campaign-aware** | `src/server/services/agent-funding.ts:28` `fundingStatus()` | `funded = agencyPostpaid \|\| (balance > 0 && (hasSubscription \|\| !requireSubscription))` — a balance of **$1** unlocks Go Online, even if every campaign the agent is live for costs $35. ❌ Does not satisfy the client's rule. |
| The reveal is computed at **read time** | `src/app/api/v1/calls/route.ts:60`, `src/app/api/v1/calls/[id]/route.ts:67`, `src/app/api/v1/calls/export/route.ts:57` | Three read paths each call `callerRevealFor()`. |
| The worker's job queue | `src/worker/index.ts`, `src/server/services/finalize-queue.ts` | pg-boss, `boss.send(name, data, opts)`. `sendAfter` is available for a delayed send. |

**The gap:** the reveal and the money are two independent things, at two different times, with two different rules. The client wants **one atomic event** at the buffer crossing, where a shortfall **blocks** the reveal instead of charging a partial amount.

---

## 3. The decisions (and why)

### D1 — The buffer-crossing charge REPLACES the finalize-time charge. There is one payment per call, and it is the reveal.

The client says the deduction happens *at the reveal*, and "a blocked reveal writes no ledger row". A second, end-of-call charge would mean paying twice for one call. So `finalizeCall` stops charging the agent, and the charge moves to the buffer crossing.

*Consequence:* the subscription's allowance counting (`incrementCallsUsed`) moves with it — the call still counts against the plan.

### D2 — A shortfall BLOCKS. There are no partial charges.

`min(balance, price)` (today) becomes "the full price, or nothing". This is the client's rule: "Under any circumstances if the client has less balance … then he should be out of routing." A partial charge is neither a clean payment nor a clean refusal, and it leaves the agent's balance at zero with no explanation.

*Consequence:* the legacy flat **$1** for an unpriced call also becomes all-or-nothing (balance ≥ $1 → charged $1; balance < $1 → blocked). A call with no campaign price and a subscription remains free.

### D3 — The atomic event is ONE TRANSACTION that also PERSISTS THE VERDICT.

The reveal must never be possible without the deduction, and the deduction must never happen without the reveal. Both are guaranteed by making the **persisted state** the single source of truth:

```
one transaction:
    lock the agent's pot            (app.wallet_pot_lock — the same lock every money path takes)
    read the balance                (SUM(amount_cents) over the agent's pot)
    decide: charged | blocked | free
    if charged: INSERT the wallet_entries row (type='charge', amount=-price, call_id, idempotency_key)
    UPDATE app.calls SET caller_reveal_state = <decision>
commit
```

The reveal then reads `caller_reveal_state`: the number is revealed to the agent **iff** the state says the payment succeeded. The reveal and the payment are the same fact, so they cannot disagree.

### D4 — TWO TRIGGERS, both idempotent: a delayed job (the truth) and an on-demand ensure (the promptness).

- **The delayed job** (primary): when the call connects, enqueue a pg-boss job for `now + buffer_seconds`. It is the event the contract describes — the money moves at the buffer crossing whether or not anyone is looking. No polling, no scan.
- **The on-demand ensure** (secondary): the single-call read path calls `ensureBufferCharge(callId)` before deciding the reveal, so the agent sees the number the moment they open the call instead of waiting for the job.

Both call the same function, which is idempotent (a `caller_reveal_state` guard + a unique `idempotency_key`), so double execution is safe.

### D5 — The amount is the campaign's per-call price — the value the agent already pays today.

`bidOverride.price_cents ?? campaign.price_cents`. **There is no separate "agent per-call price" column in this schema**, and inventing one is a pricing decision (D5/D6), not C7. The value used is exactly what `deductAgentForCall` charges today, so C7 changes *when* and *whether* the charge happens, not *what* it is.

### D6 — The subscription covers the call: no wallet charge, reveal allowed.

Today's rule is "qualified calls debit the campaign price **on top of** allowance counting", but the routing gate treats a subscriber as eligible **regardless of the wallet** (`walletEligible = … || hasSub`). If C7 blocked a subscriber's reveal for an empty wallet, an agent could ring a call and be shown nothing — the routing gate and the reveal gate would disagree. So: **the plan pays for the call; the wallet is not charged; the reveal is allowed.** The allowance counting is unchanged.

*This is the one place where C7 changes an existing money rule for subscribers. It is recorded here because it is a decision, not an accident.*

### D7 — Go Online becomes campaign-aware.

`fundingStatus()` gains: *the agent must be able to afford **at least one** campaign they are live for.* The message is the client's exact wording: **"Not enough funds in the wallet. Please add funds to go live."** A balance of $1 with only $35 campaigns live is **not** funded; a balance of $30 with a $20 campaign live **is** funded (and that $35 campaign stays excluded).

### D8 — The D7 reconciliation judge becomes regime-aware.

Calls made **before** C7 were charged by the old rule; calls made **after** are charged by the new rule. The judge must know which regime produced each row, or it would report false mismatches on the history and block a release for nothing. The discriminator is the persisted `caller_reveal_state`: historical calls are backfilled to `'legacy'`.

### D9 — The migration adds state to `app.calls`; it does not add a second ledger table.

One wallet, one ledger, one source of truth. The new columns are the **verdict** of the atomic event, not a second copy of the money.

---

## 4. The design

### 4.1 Migration `0090_caller_reveal_state.sql`

```sql
alter table app.calls add column if not exists caller_reveal_state text not null default 'legacy';
alter table app.calls add column if not exists buffer_charged_at timestamptz;
alter table app.calls add column if not exists buffer_charge_cents integer;
-- states: 'legacy' (pre-C7, judged by the old rules)
--         'pending' (buffer not crossed yet / not decided)
--         'charged' (the wallet paid; the reveal is unlocked)
--         'blocked' (the wallet was short; the number stays masked; NO ledger row)
--         'free'    (nothing to pay — unpriced call, or a subscription covered it)
--         'not_crossed' (the call ended before the buffer — the number stays masked)
update app.calls set caller_reveal_state = 'legacy' where caller_reveal_state = 'legacy';
alter table app.calls alter column caller_reveal_state set default 'pending';
-- CHECK constraint on the allowed states.
-- An index for the sweep / job lookup.
```

The ledger row written by the buffer charge uses:
- `type = 'charge'`
- `amount_cents = -price`
- `call_id = <the call>`
- `idempotency_key = 'agent_buffer_charge_<callId>'` (unique — the idempotency anchor)
- `provider_reference = 'buffer-crossing'` (the regime marker the D7 judge reads)

### 4.2 `src/server/services/buffer-charge.ts` (new)

```ts
export type BufferChargeOutcome =
  | { status: "not_crossed" }          // the buffer has not elapsed yet
  | { status: "ended_before_buffer" }  // the call ended before the buffer
  | { status: "no_agent" }             // nobody was assigned
  | { status: "free"; reason }         // nothing to pay (unpriced / subscription)
  | { status: "charged"; cents; balanceAfter }
  | { status: "blocked"; requiredCents; balanceCents }   // short — NO ledger row
  | { status: "already_decided"; state };

export async function ensureBufferCharge(callId: string, opts?): Promise<BufferChargeOutcome>
```

- **One transaction**, the global lock order respected (it touches **only** the agent's pot → `app.wallet_pot_lock(agency, agent)`; it never takes an AGENCY pot lock, so it cannot deadlock with a path that takes agency-then-agent).
- **Idempotent**: the `caller_reveal_state` guard (`UPDATE … WHERE caller_reveal_state = 'pending'`) plus the unique `idempotency_key`. A second execution reads the state and returns `already_decided`.
- **Never partial**: `balance < price` → `blocked`, no row.

### 4.3 The reveal gate

`callerRevealFor()` gains the persisted state:

| Viewer | Revealed when |
|---|---|
| Privileged (admin / agency head) | always (unchanged — the admin is not the payer) |
| The assigned agent | `caller_reveal_state IN ('charged', 'free')` **and** the buffer has elapsed |
| Anyone else | never (unchanged) |

The agent's reveal therefore **cannot** happen without the payment: the payment is what sets the state.

### 4.4 The trigger points

| Where | What |
|---|---|
| `processProviderEvent` (the `connected` branch) | after `connected_at` is stamped, enqueue the delayed buffer-charge job for `now + buffer_seconds` |
| `src/app/api/v1/calls/[id]/route.ts` (single-call read) | `await ensureBufferCharge(call.id)` before the reveal decision — promptness |
| the worker (`src/worker/index.ts`) | a new pg-boss queue `charge-buffer` handling the delayed job |

### 4.5 `finalizeCall`

The `deductAgentForCall` call is removed from the finalize path (D1). The subscription's allowance counting moves into the buffer charge (D6). The agency's per-second billing, the invoice and the disposition payout are **untouched**.

### 4.6 `fundingStatus()` / `onlineBlockers()` (D7)

```ts
funded = agencyPostpaid
      || (hasSubscription && hasAnyLiveCampaign)          // the plan covers the call
      || (hasAnyLiveCampaign && balance >= cheapestLiveCampaignPrice)
```

The blocker message becomes the client's wording.

### 4.7 The D7 judge (D8)

The judge reads `caller_reveal_state` and `provider_reference` and applies:
- **legacy regime** (`caller_reveal_state = 'legacy'`): today's rules — `min(balanceBefore, bid)` on a qualified call, the flat $1 on an unqualified call without a subscription.
- **C7 regime**: `charged` → the expected charge is the price; `blocked` → the expected charge is 0, with the reason "the wallet was short" (`not_charged`, not a mismatch); `free` → 0; `not_crossed` → 0, with the reason "the call ended before the buffer".

---

## 5. What is explicitly NOT in C7

- **A separate agent per-call price column** — D5/D6 territory.
- **The auto-lock** (D8 in Phase D) — separate task, separate contract.
- **Duration tiers** — the schema has no duration-tier price table; the campaign price is the per-call price (D5).
- **The 14-day auto-lock / Go-Online message wording** for the auto-lock — C7 only owns the **funding** half of the Go-Online gate.

---

## 6. The slices (each one independently checkable)

| # | Slice | Files | Check |
|---|---|---|---|
| 1 | The migration + the service + unit tests | `0090_*.sql`, `src/server/services/buffer-charge.ts` (+test) | `typecheck`, vitest |
| 2 | The reveal gate + the trigger points | `caller-reveal.ts`, `call-orchestrator.ts`, `calls/[id]/route.ts`, `worker/index.ts`, `buffer-queue.ts` | vitest, typecheck |
| 3 | `finalizeCall` stops charging the agent | `call-orchestrator.ts` | vitest, `verify:money` |
| 4 | The campaign-aware funding gate | `agent-funding.ts`, `agents/[id]/route.ts`, `setup-status.ts`, the take-calls page | vitest, typecheck |
| 5 | The regime-aware D7 judge + the gates | `ledger-reconciliation.ts` (+test), `verify-reconciliation.ts` | `verify:reconciliation` |
| 6 | The docs | `docs/WORKPLAN.md`, `docs/PROGRESS.md`, the client update, the shared memory log (`~/.opencode-memory/call-center/SESSIONS.md`) | `audit:docs` |

---

## 7. The risks, and what happens if this is wrong

| Risk | Mitigation |
|---|---|
| **Double charging** — the buffer charge and the finalize charge both fire | The finalize charge is REMOVED (D1), and the buffer charge has a unique `idempotency_key` + a state guard. `verify:money` asserts one charge row per call. |
| **A reveal without a payment** (the client's worst fear) | The reveal reads the persisted state, which is only set by the payment transaction. There is no code path that reveals to an agent without `charged`/`free`. |
| **A payment without a reveal** | The state `charged` means the reveal is unlocked; the read paths reveal on `charged`/`free`. A charged call whose number cannot be decrypted is a decryption failure, not a money failure. |
| **A deadlock** | The buffer charge takes **only** the agent pot lock — it never takes an agency lock, so it cannot form a cycle with the agency-then-agent paths. |
| **The history judged by the wrong rules** → false mismatches → a blocked release | The judge is regime-aware (D8) and the migration backfills `legacy`. `verify:reconciliation` must stay at **0 mismatches**. |
| **A live call's money is charged by a job that runs late** | The delayed job is the trigger; the on-demand ensure covers the read path. Both are idempotent. |
| **An agent is routed to a call they cannot pay for** | The routing gate already requires `balance >= price` per campaign (and subscriptions/postpaid bypass it, which D6 now honours on the reveal side too). |

---

## 8. Definition of done

- `npm run typecheck` → 0 errors.
- `npm run test` → green (the new suites included).
- `npm run build` → clean.
- `npm run lint:ui` → pass.
- `npm run audit:docs` → 0 broken references.
- `npm run check:migrations` → pass.
- `npm run verify:money` → PASS (the money invariants still hold).
- `npm run verify:money:replay` → PASS.
- `npm run verify:credits` → PASS.
- `npm run verify:reconciliation` → PASS (0 mismatches, including the historical calls under the legacy regime).
- An independent reviewer signs off on the money invariants and on the reveal/payment coupling.
