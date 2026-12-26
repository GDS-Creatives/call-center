# Plan V2 — Client Feedback Round (Admin + Agent) → "Make It Feel Like True Ring"

**Date:** 2026-12-02
**Project:** Coverage Calls / call-center (`C:\Users\jaisi\Documents\GDS Creatives\call-center`)
**Sources:**
- `Downloads/Admin - Points To Change.pdf` (13 points)
- `Downloads/Agent- Points To Change.pdf` (11 points)
- Google Docs `19x7twA-Zv99NgOovYN3i053pogInHwIHTtfs9OGjKoY` (Admin) and `1kCaK3zPWBLklGkiNX5jS4dzo9dJU_dFjTxPOGrzAqmE` (Agent) — **byte-identical to the PDFs**, verified via `export?format=txt`
- Reference: `https://trueringleads.com/agent` (signed-in agent console captured 2026-12-02)
- Code audit: `src/app/dashboard/layout.tsx`, `src/app/(auth)/register|verify`, `src/server/services/{caller-reveal,agent-funding,payment-credit,skills.service}.ts`, `src/domain/routing.ts`, `supabase/migrations/0001–0077`

**Verdict:** The client is not asking for 24 features. They are asking for **one thing**: *fewer concepts*. Four root causes generate ~90% of the complaints — nav sprawl, three money pots, two competing "what can this agent do" systems (Skills vs. Campaign selection), and crowded screens that were made to fit by shrinking the text instead of removing elements (1,549 inline styles). Fix those four and most of the 24 points collapse on their own.

> **Scope note:** IA work alone fixes *navigation* clutter. It does **not** fix *in-page* clutter — that needs §7 (UI System) and Phase 0. Both are required to make the console actually feel clean. And the in-page fix is **structural** (remove, group, tab), not typographic: type goes **up** to a normal readable size, never down.

---

## 1. Client asks — normalized

### 1.1 Admin (13 → 8 themes)

| # | Raw ask | Theme | Type |
|---|---|---|---|
| A1 | Add didit.me verification for fraud | Identity | New |
| A2 | Remove "Leads", everything under "Calls" | IA | Delete |
| A3 | Calls filters: dates, caller ID, campaign, agent name, agent account, publisher, converted, buffer crossed | Calls | Build |
| A4 | Call recordings under Calls, kill Recordings section | IA | Merge |
| A5 | Admin must see + filter caller ID unmasked; mask only agents pre-buffer | Security/UX | Fix |
| A6 | Scripts: "+ Create Final Expense script →" → "Create Your Sales script" | Copy | 1-line |
| A7 | "Skills — I hate this option… we need to figure this out" | IA | Redesign |
| A8 | Plans: option to remove plans entirely; no platform fee, per-call fee only | Billing | Config |
| A9 | "Fees" option does nothing | Billing | Merge |
| A10 | Payments/Payment History: show Account Name, filter by agent | Billing | Build |
| A11 | "Fix this Ledger problem. I will not test it again." | Billing | Redesign |
| A12 | Reports: empty, no export, no function | Reports | Fix |
| A13 | Access logs + IP export; webhook logs; per-agent 360 (access, payments, calls/leads, webhooks) with export | Audit | New |

### 1.2 Agent (11 → 7 themes)

| # | Raw ask | Theme | Type |
|---|---|---|---|
| G1 | Verify phone + email with SMS code / email | Identity | Build |
| G2 | Remove Campaign Updates | IA | Delete |
| G3 | Tutorial option on how to use platform | Onboarding | Improve |
| G4 | Remove Skill option + all unnecessary options | IA | Redesign |
| G5 | Wallet + payment history + transactions + export with IP | Billing | Build |
| G6 | Get rid of Pool Wallet | Billing | Delete |
| G7 | Admin can add credits manually for agents/agencies | Billing | Build |
| G8 | Fix call masking by minimum duration — caller ID shows only after buffer | Security | Verify |
| G9 | Text message verification | Identity | Build |
| G10 | didit.me identity verification ON/OFF toggle | Identity | New |
| G11 | Use True Ring Leads as reference | — | Benchmark |

---

## 2. Verified current state (what the code actually does)

| # | Claim | Reality | Evidence |
|---|---|---|---|
| 1 | "Leads shouldn't be separate" | **Correct — Leads is derived.** A lead row is only created *inside* the disposition transaction when the outcome is qualified. `/dashboard/leads` is a second view of the same data. | `src/app/api/v1/calls/[id]/disposition/route.ts` → `leads.createFromCall()` |
| 2 | "Recordings separate" | `recordings` is 1:1 with `calls` (`call_id unique`). Separate nav is pure clutter. | `supabase/migrations/0001` L43 |
| 3 | "Why is caller ID masked for admin?" | **Real bug.** `callerRevealFor()` gates on `connected_seconds > buffer_seconds` for *everyone*. Admin/head are never exempt. No admin override exists. | `src/server/services/caller-reveal.ts:21-33`, `calls/[id]/route.ts:63-91` |
| 4 | "Skills is too complicated" | **Two competing systems.** `agents.skills[]` + `campaigns.required_skills[]` gate routing (`skill_missing`), *and* `agent_campaign_selections` gates routing separately. An agent must satisfy both. | `src/domain/routing.ts:45`, `agent-campaign-selections.ts`, `skills.service.ts` |
| 5 | "Pool Wallet must go" | Pool is a **third money pot**. `sumEffectiveByAgent()` = personal ledger + pool allocation (only if pool enabled). Three pots = untestable. | `src/server/repositories/wallet-entries.ts` `sumEffectiveByAgent` |
| 6 | "Ledger is broken" | The Sept double-credit bug **is fixed** (single-pot rule + `FOR UPDATE` lock + unique idempotency key). The remaining problem is *comprehensibility*: 3 pots × 4 tables (`wallet_entries`, `agency_wallets`, `agency_wallet_allocations`, `payments`, `invoices`, `agent_fees`). | `src/server/services/payment-credit.ts:97-171` |
| 7 | "Fees does nothing" | `agent_fees` rows are only created on a subscription-start path. For pay-as-you-go agencies → permanently empty table. | `supabase/migrations/0031`, `admin/fees/page.tsx` |
| 8 | "Plans should be optional" | **Already possible in DB, not in UI.** `agencies.require_subscription_for_online` (default `true`) already lets wallet-only agents go online. Exposed only on the agency detail page. | `0076_agency_subscription_optional.sql`, `agent-funding.ts:23-46` |
| 9 | "Reports empty" | Endpoints exist and are wired. Empty state is the admin `agencyId = null` path + zero data + only one export button (calls CSV/XLSX) with no per-tab export. | `reports/page.tsx`, `api/v1/reports/*` |
| 10 | "Access logs / IP / webhook logs" | **Does not exist at all.** No `ip_address` or `user_agent` column anywhere in 77 migrations. `app.audit_logs` exists since `0001` and is **referenced by zero files** — a dead table. No webhook event log. | `grep ip_address` → 0 hits; `grep audit_logs` in `src/` → 0 hits |
| 11 | "Verify phone at signup" | Email verification is enforced **only when SMTP is configured** (`requireEmailVerification: smtpConfigured()`) — it is configured in `.env`, so email works. Phone is collected as an **optional** free-text field and never verified. No OTP table, no SMS sender. | `src/server/auth.ts:31`, `register/page.tsx:205-223` |
| 12 | "didit.me" | **Zero references** in `src/`, `supabase/`, `docs/`. Net-new integration. | `grep didit` → 0 hits |
| 13 | "Onboarding call on first login" | Exists only as a nav item `/dashboard/onboarding`; booked state is `localStorage` only — never persisted, never gates anything, and the admin can't see who booked. | `onboarding/page.tsx:8` |
| 14 | "Campaign Updates remove" | Page + nav + `campaign-slots.tsx` feed component. Data is `agent_feed`-ish; removal is a nav + route delete. | `layout.tsx:259`, `campaign-slots.tsx` |
| 15 | "Tutorial option" | `/dashboard/tutorials` + `tutorial_progress` table exist. No training video on the home page, no completion gate. | `0049_tutorials_plus.sql` |

**Nav size today:** admin **26 items** (4 groups + Command + Admin), agent **14 items**, publisher 6.

---

## 3. Root causes (fix these, not the symptoms)

### RC-1 — Nav sprawl
26 admin items across 4 groups, 14 agent items. Every feature added since Sept became a top-level nav entry. The client's own words: *"I'm confused while checking the flow."*

### RC-2 — Three money pots
A dollar can live in: **agent ledger** → **agency pool** → **agency ledger**. Plus `payments`, `invoices`, `agent_fees`, `dispositions`, `disposition_payouts`. To answer "did this agent get charged correctly?" you must join 5 tables and know which pot is enabled. That is why the client *"will not test it again"*.

### RC-3 — Two capability systems
`skills[]` (agent capability tags) **and** `agent_campaign_selections` (live campaigns) **and** `campaigns.required_skills[]`. Three overlapping answers to "who gets this call". The first-run "pick your verticals" modal on Command exists *only* because signup doesn't capture it.

### RC-4 — Crowded screens were "fixed" by shrinking the text
A token file exists, but nothing enforces it: **1,549 inline style props** across 57 dashboard files, **106 hardcoded hex + 137 rgba** values, **11 font sizes** (300+ text nodes at 12px or less, down to 8px), **9 border radii**, and **two competing card systems**. Every time a page ran out of room the font got smaller and the padding tighter — the layout never changed. That is why the *navigation* can be simplified and the console can still feel cramped and inconsistent: the clutter is inside the pages, and the response to it was typographic. Full audit and fix in §7.

> **The True Ring lesson:** they have exactly **one** capability input — three checkboxes at signup ("What do you want to sell? Final Expense / Medicare / ACA"). No skills page, no admin skills CRUD, no first-run modal. And their console has **one** card style, **one** type scale, and **zero** inline styling.

---

## 4. Benchmark — what to copy from trueringleads.com/agent

Captured live 2026-12-02 (signed-in agent console).

**Sidebar (10 items, one flat list, no groups):**
`Welcome · Dashboard · Take Calls · Call Logs · Script · Billing · Referrals · Activity · Settings · Support` + `Create Agency` / `Logout` pinned at bottom.

**Header:** one capsule — `BALANCE · Pay-as-you-go $0.00 [No Credits]` · `Get Subscription` · theme · bell · `Offline` toggle.

**Signup (`/agent/signup`):** single card, no steps, `Free account. No card required.`
`Agent | Agency` tab → Full Name · Email · Phone · *Where did you hear about us?* · **What do you want to sell? (FE / Medicare / ACA)** · Password · Confirm → **Create Account**.

**First login (`Welcome` page) = the model for our new agent home:**

```
┌ Getting set up ─────────────────────────────────────────────────────┐
│ 01 Licensed states  [Done]   02 Balance  [No Credits]               │
│    50 on file                    $0.00                              │
│ 03 Onboarding call  [Done]   04 Training video  [To do]             │
│    Done                          Watch before your first call       │
└─────────────────────────────────────────────────────────────────────┘
┌ Agent Training ─────────────────────────────────────────────────────┐
│  [ embedded video: "how to take calls and make the sale" ]          │
└─────────────────────────────────────────────────────────────────────┘
```

Plus a persistent sidebar banner: `● Calls Inactive — Mon–Sat, 9 AM–9 PM ET · Opens in 49m`.

**Billing page:** `Account Balance $0.00 [+ Add Credits]` → `Plan: Pay-as-you-go [Current] | Subscription (Pro)` with a per-call price table. One pot. No pool. No ledger.

---

## 5. Target information architecture

### 5.1 Agent nav — 14 → 9

| New | Route | Change |
|---|---|---|
| Home | `/dashboard` | Rebuilt as Welcome-style setup + today |
| Take Calls | `/dashboard/take-calls` | unchanged |
| Calls | `/dashboard/calls` | absorbs Leads + Recordings tabs |
| Wallet | `/dashboard/wallet/agent` | absorbs Payments history + Subscriptions |
| Campaigns | `/dashboard/agent-campaigns` | browse / join / go live |
| Scripts | `/dashboard/scripts` | copy fix |
| Training | `/dashboard/tutorials` | + video on Home |
| Support | `/dashboard/support` | absorbs Feature Requests |
| Settings | `/dashboard/settings` | absorbs Products (ex-Skills) |

**Removed:** `Campaign Updates`, `Book Call` (→ first-login sheet), `Subscriptions` (→ Wallet tab), `Notifications` (→ header bell only), `Feature Requests` (→ Support tab).
**Pool Wallet:** deleted for heads.

### 5.2 Admin nav — 26 → 14

| New | Route | Absorbs |
|---|---|---|
| Command | `/dashboard/admin` | — |
| Calls | `/dashboard/calls` | Leads, Recordings |
| Campaigns | `/dashboard/campaigns` | — |
| Agents | `/dashboard/agents` | — |
| Agencies | `/dashboard/admin/agencies` | — |
| Publishers | `/dashboard/admin/publishers` | — |
| Payments | `/dashboard/admin/payments` | **Fees**, Credits, Ledger |
| Plans | `/dashboard/admin/plans` | hidden when billing mode = pay-as-you-go |
| Reports | `/dashboard/reports` | Revenue, Disputes |
| Logs | `/dashboard/admin/logs` | **new** — Access / Webhooks |
| Compliance | `/dashboard/admin/compliance` | **new** — didit queue |
| Content | `/dashboard/admin/content` | Scripts, Tutorials, CMS |
| Support | `/dashboard/admin/support` | — |
| Settings | `/dashboard/admin/settings` | Users, **Products (ex-Skills)**, System, Dispositions |

**Removed:** `Leads`, `Recordings`, `Skills`, `Fees`, `Ledger`, `Revenue`, `Disputes`, `Users`, `Scripts`, `Tutorials`, `CMS`, `Notifications`, `Feature Requests`, `System Settings` (all absorbed).

### 5.3 Redirects (never break a bookmark)

`/dashboard/leads` → `/dashboard/calls?tab=leads` · `/dashboard/recordings` → `/dashboard/calls?tab=recordings` · `/dashboard/wallet` → `/dashboard/admin/payments?tab=ledger` · `/dashboard/wallet/pool` → `/dashboard/wallet/agent` · `/dashboard/admin/fees` → `/dashboard/admin/payments?tab=fees` · `/dashboard/admin/skills` → `/dashboard/admin/settings?tab=products` · `/dashboard/campaign-updates` → `/dashboard`.

---

## 6. Flow designs

### F1 — Signup (2 steps, ≤ 60 seconds)

**Step 1 — Account** (one screen, no wizard chrome)

```
Start taking calls.
Free account. No card required.

[ Agent ] [ Agency ]              ← account type tab

Full name      ______________________
Email          ______________________
Phone          ______________________   ← now REQUIRED (SMS OTP next step)
Password       ______________________  👁

☐ I agree to Terms & Privacy
            [ Create account ]
```

**Step 2 — About you** (same card, slides in; skip for invite-token signups)

```
One quick thing.
Tell us what you sell so we only send you those calls.

What do you sell? *          ← replaces ALL of Skills
☐ Final Expense   ☐ Medicare   ☐ ACA

How did you hear about us? *   [ dropdown — 14 options, same as reference ]
Licensed states                [ multi-select, optional ]

            [ Finish ]
```

Then → `/verify-email` → `/verify-phone` (6-digit OTP) → `/dashboard` (F2).

**Rules**
- No skills page, no verticals modal, no card required.
- `products[]` writes to `agents.skills` (see §8.1) — routing logic untouched.
- Marketing attribution writes to a new `"user".signup_source` (useful for Reports later).

**Acceptance:** new agent completes signup + email + phone in < 2 min; DB has `"user".signup_source`, `"user".phone_verified_at`, `agents.skills` populated; zero modal on Command.

---

### F2 — First login → "Getting set up" (replaces the confusion)

**Detection:** `agents.setup_completed_at IS NULL` (new column) **and** role = agent.

**Command page, top card:**

```
┌ Getting set up ───────────────────────────────── 3 of 5 done ──────┐
│ 01 Identity      [✓ Done]      02 Wallet        [! Add funds]      │
│    email + phone + ID            $0.00 — add credits to go live    │
│                                                                    │
│ 03 Onboarding    [! Book]      04 Training      [To do]            │
│    Book your 1:1 call            Watch the 6-min setup video        │
│                                                                    │
│ 05 Go live       [Locked]                                          │
│    Pick a campaign in Take Calls                                   │
└────────────────────────────────────────────────────────────────────┘
```

**Step sources (all already exist except the two new ones):**

| Step | Source | Existing code |
|---|---|---|
| Identity | `"user"."emailVerified"`, `"user".phone_verified_at`, `identity_verifications.status` | new |
| Wallet | `fundingStatus().needsTopup` | `agent-funding.ts` |
| Onboarding call | `onboarding_bookings` for this agent | table exists, unused |
| Training | `tutorial_progress` completion | `0049_tutorials_plus.sql` |
| Go live | `onlineBlockers()` — approval, live campaign, endpoint | `agent-funding.ts:onlineBlockers()` |

> **Key reuse:** `onlineBlockers()` already returns human-readable blockers for exactly this. Do not build a parallel checklist engine — surface its output.

**New endpoint:** `GET /api/v1/me/setup` → `{ steps: [{id,label,status,action,href}], done, total }`. One call, no waterfalls.

**Onboarding-call booking (the client's explicit reference ask):** on first arrival, if `onboarding_bookings` has no row for this agent, open a **sheet** (not a nav item) with the GHL calendar inline. Dismissible → becomes step 03 in the card. Persisted server-side, so admin can see it.

**Acceptance:** fresh agent sees 5-step card; each step links to its fix; card disappears when `setup_completed_at` is set; admin sees booked/pending in Agents list.

---

### F3 — Calls hub (admin's biggest functional ask)

**One page, three tabs, one filter bar.**

```
Calls                                   [ Export CSV ] [ Export Excel ]

[ All Calls ] [ Leads ] [ Recordings ]                        (counts)

Date [ 7d | 30d | 90d | Custom ▾ ]   Caller ID [__________]
Campaign [All ▾]   Agent [All ▾]   Account [All ▾]   Publisher [All ▾]
Converted [All ▾]  Buffer crossed [All ▾]   State [All ▾]   [ Clear ]

┌──────────────────────────────────────────────────────────────────┐
│ Started   Call ID   Caller      Campaign  Agent   Account  Pub…   │
│ 12:04     CL-0126   +1 555…     FE-TV     AG-0007 Acme     Ring…  │
│           [ ▶ recording ]  [ Converted ✓ ]  [ Buffer ✓ ]          │
└──────────────────────────────────────────────────────────────────┘
```

**Filter → implementation map**

| Filter | Implementation |
|---|---|
| Date from/to | `calls.started_at` range (new params `from`,`to`) |
| Caller ID | **needs a searchable column** — see §8.3 (`caller_number_hash` + `caller_number_last4`) |
| Campaign | `calls.campaign_id` |
| Agent | `calls.agent_id` |
| Agent Account | `calls.agency_id` → join `agencies.name` |
| Publisher | `COALESCE(rc.publisher_id, campaigns.publisher_id)` via `calls.retreaver_call_id → retreaver_calls` |
| Converted | `EXISTS (disposition with qualified outcome)` / `leads` row |
| Buffer crossed | `EXTRACT(EPOCH FROM (COALESCE(ended_at,now()) - connected_at)) > campaigns.buffer_seconds` |
| State | existing `state` param (comma-separated) |

**Masking rule (A5 / G8) — the fix**

```
admin  | head  → always revealed, always filterable, every reveal written to access_logs
assigned agent → revealed only when connected_seconds > campaign.buffer_seconds
other agent    → never revealed
```

`callerRevealFor(call, bufferSeconds, { privileged })` gains a third arg. Audit log line already exists at `calls/[id]/route.ts:68-75` — extend it to the list endpoint and persist to `access_logs` instead of `console.info`.

**Recordings tab:** reuse the existing `/api/v1/recordings` list, add `call_id` link back to the call, inline `<audio>` player, download via existing `/api/v1/recordings/[id]/download`.

**Leads tab:** the existing `/dashboard/leads` table, re-hosted. No new API.

**Acceptance:** all 9 filters compose; admin sees full numbers; agent sees `+1 555 ••• 42` until buffer; export respects active filters; `/dashboard/leads` + `/dashboard/recordings` redirect.

---

### F4 — Money: 3 pots → 1 pot + 1 history

**Target model**

```
AGENT WALLET (single pot, app.wallet_entries)
  ↑ top-up (Stripe)      ↑ admin credit (manual_adjustment)
  ↓ per-call debit (charge)   ↓ subscription (separate, revenue)
  = balance_cents  →  drives fundingStatus() AND routing eligibility

AGENCY (billing identity only — no spendable balance)
  invoices, payments, fees → read-only history for admin
```

**What gets deleted**
- `app.agency_wallets`, `app.agency_wallet_allocations` (migration drops, after backfill)
- `/dashboard/wallet/pool`, `/api/v1/agency/wallet`, `/api/v1/agency/wallet/allocations`
- `/api/v1/wallet/transfer`, `/api/v1/wallet/transfers` (agent↔agent transfers)
- `sumEffectiveByAgent()` → `sumByAgent()` (personal ledger only)
- `agent-funding.ts`: drop the `allocationForAgent` + `enabled` branches
- `payment-credit.ts`: `TopupKind` drops `"agency-pool"`; `creditTopupPayment` drops the pool branch

> **Backfill first, delete second.** Any positive pool allocation must be written as a `manual_adjustment` credit into each funded agent's ledger, with `provider_reference = 'pool-migration'`, then the pool tables are dropped. This keeps every agent's spendable balance identical on cutover day.

**New: Admin › Credits (G7)**

```
Payments › Credits                         [ + Add credits ]

Agent / Account [ search ▾ ]   Amount $ [____]   Reason [____________]
                                        [ Credit ]  [ Debit ]

Recent adjustments
Date       Account        Agent      Amount   Reason        By      IP
12-02      Acme Agency    AG-0007    +$50.00  Goodwill      admin   1.2.3.4
```

Writes `wallet_entries` (`type='manual_adjustment'`, `idempotency_key='manual_<uuid>'`) **and** `access_logs` in one transaction. Bulk mode: paste `agent_code,amount,reason` CSV.

**New: Wallet page (agent, G5)**

```
My Wallet
┌ Balance ────────────────┐  ┌ This month ────────────────┐
│ $124.50                 │  │ Spent $48.00 · 12 calls    │
│ [ + Add funds ]         │  │ Avg $4.00 / call           │
└─────────────────────────┘  └────────────────────────────┘

[ Transactions ] [ Payments ] [ Subscriptions ]

Date       Type        Amount    Balance after   Call    IP
12-02      Charge      -$4.00    $124.50         CL-0126 1.2.3.4
12-01      Top up      +$50.00   $128.50         —       1.2.3.4
                                                        [ Export CSV ]
```

`Balance after` = running sum → this is what makes the ledger *testable*. One column, one arithmetic check.

**Payments page (admin, A10)**

Columns: `Date · Account Name · Agent Name · Type (Top-up/Fee/Charge/Adjustment) · Amount · Method · Status · IP · Stripe ref`. Filter by account + agent + date. Export CSV/XLSX. **Fees tab** re-hosts `agent_fees`; when billing mode = pay-as-you-go the tab shows a clear "no fees configured" state instead of an empty table.

**Plans optional (A8)**

Agency Settings gains a `Billing mode` radio:
- `Pay-as-you-go` → `require_subscription_for_online = false`, `Plans` nav hidden, `Subscriptions` tab hidden, no platform fee, per-call price only.
- `Subscription + wallet` → current behaviour.

**Acceptance:** one balance number per agent; `wallet_entries` running sum equals displayed balance at every row; pool tables gone; manual credit appears in agent wallet + admin payments + access log; pay-as-you-go agency never sees Plans.

---

### F5 — Logs, audit & per-agent 360 (A13)

**Two new tables**

```sql
app.access_logs
  id, user_id, membership_id, agent_id, agency_id,
  ip inet, user_agent text, method text, path text,
  status int, duration_ms int, created_at timestamptz
  indexes: (agent_id, created_at desc), (ip), (created_at desc)

app.webhook_events
  id, source text ('stripe'|'retreaver'|'didit'|'telnyx'),
  event_type text, provider_event_id text,
  status text ('ok'|'error'|'ignored'|'duplicate'),
  request_ip inet, response_code int,
  headers_redacted jsonb, payload_redacted jsonb,
  related_id uuid, created_at timestamptz
  unique (source, provider_event_id)
```

**Writer 1 — middleware** (`src/middleware.ts` is absent today; create it): after auth resolves, `void logAccess({...})` fire-and-forget for `/dashboard/*` and `/api/v1/*`. Never blocks the request; skips static assets; redacts nothing because it stores no bodies.

**Writer 2 — webhook routes**: wrap `stripe`, `retreaver`, `retreiver/ping`, `didit` handlers to insert one `webhook_events` row per delivery (including duplicates and signature failures — that's the fraud signal the client wants).

**Admin › Logs** — 4 tabs, one filter bar (`Agent · Account · Date · IP · Type`), export CSV/XLSX on every tab:
1. **Access** — who hit what, from which IP, when
2. **Webhooks** — every provider delivery, incl. failed signatures
3. **Payments** — links to Payments tab, IP included
4. **Calls** — links to Calls hub, filtered

**Agent 360** (`/dashboard/agents/[id]`) gains tabs: `Overview · Calls · Payments · Access Logs · Webhooks · Compliance`. This is the single screen the client described in A13.

**Retention:** 180-day default purge job (worker), configurable in System Settings. Access logs are append-only — no updates, no deletes except the purge job.

**Acceptance:** a login from a new IP shows up in Access within 5s; a bad Stripe signature shows as `status='error'` in Webhooks; every tab exports; agent 360 answers "what did this person do, from where, and what did it cost them" without leaving the page.

---

### F6 — Identity verification (A1 / G10)

**Settings** (`System Settings › Compliance`):
```
Identity verification (didit.me)   [ ● ON ]
  Require before going live        [ ✓ ]
  Workflow ID                      [ wf_xxxxxxxx ]
  API key                          [ •••••••• ]  (encrypted at rest)
  Webhook secret                   [ •••••••• ]
```

**Agent flow:** step 01 of "Getting set up" → `Verify identity` → `POST /api/v1/me/identity/session` → server creates a Didit session (`POST https://verification.didit.me/v3/session/` with `x-api-key`, `workflow_id`, `vendor_data = user.id`, `callback`) → redirect to returned `url` → webhook `status.approved|declined` → `app.identity_verifications` row → Command step flips.

**Table**
```sql
app.identity_verifications
  id, user_id, agent_id, agency_id,
  provider text default 'didit',
  session_id text unique, workflow_id text,
  status text ('pending'|'approved'|'declined'|'review'|'expired'),
  decision jsonb,                    -- redacted: no document images
  ip inet, created_at, decided_at
```

**Admin › Compliance:** queue of `pending|review`, approve/override with reason (logged). Fraud signals (multiple agents, same IP/device, declined + retried) surface as a badge on the agent row.

**Toggle OFF** → step 01 shows only email + phone; no didit call is made; existing approved rows are preserved.

> **Do not store document images or raw PII.** Store `status` + redacted decision only. Didit holds the artifacts; we hold the verdict.

**Acceptance:** ON + require → agent cannot go live until approved; OFF → no didit traffic at all; declined agent sees a clear reason and a support link; admin can override with an audit entry.

---

### F7 — Phone verification (G1 / G9)

#### F7.1 The US equivalent of India's DLT

The client's mental model is India: DLT registration with TRAI, then an SMS gateway (Amaze/Textlocal). The US has no DLT, but it has a **stricter** sender-registration regime for application-to-person (A2P) SMS. The analogue is:

| India | US |
|---|---|
| DLT entity + header registration (TRAI) | **A2P 10DLC brand registration** with The Campaign Registry (TCR) |
| DLT template approval per message | **Campaign registration** — use case + 3 sample messages + opt-in description, reviewed by Telnyx then the carriers |
| Sender ID / header | **10-digit local long code (10DLC)** or **toll-free number** |
| TRAI penalty | Carrier blocking + pass-through fines **up to $10,000 per violation** |

**Hard rule since 3 Feb 2025: unregistered 10DLC traffic is blocked outright by the carriers.** There is no "send first, register later" window. This is the single biggest schedule risk in Phase B — it is an external approval, not code.

> **Verify first:** log into the Telnyx portal and check whether a 10DLC brand and campaign already exist on the account (the voice numbers in use today do **not** imply SMS registration — voice is outside 10DLC). If a brand exists, skip to campaign creation and save ~1 week.

#### F7.2 Three routes — pick one

| Route | Upfront | Monthly | Approval | Fit |
|---|---|---|---|---|
| **10DLC local number** (recommended) | ~$50–65 | ~$11 + usage | Telnyx review same/next business day, carrier review **≤3 business days**, optional vetting 1–7 days | Cheapest compliant path at our volume; one number, OTP only |
| **Toll-free number** | $0 registration | ~$1.10 | **1–3 weeks**, and since **17 Feb 2026** requires Business Registration Number fields unless sole proprietor | Fallback only — slower, and needs a public opt-in screenshot |
| **Short code** | high | ~$1,000/mo | 6–12 weeks | Not justified — we send a few hundred OTPs a month |

**Decision: 10DLC, use case `2FA`, one dedicated local number.** `2FA` is the simplest use case to get approved (short, transactional, no marketing, no links) and costs $10/mo. Do **not** register a special/vetted use case — Telnyx explicitly flags those as the #1 rejection cause.

#### F7.3 Verified 2026 costs (pass-through, no Telnyx markup)

| Line | Amount |
|---|---|
| Brand registration, EIN brand (TCR, one-time) | $4.50 |
| Campaign review (carriers, per submission — incl. resubmissions) | $15.00 |
| Campaign fee, standard `2FA` use case (TCR, monthly) | $10.00 |
| Telnyx local number with SMS (monthly) | $1.10 |
| Outbound SMS (per part) | $0.004 |
| Carrier pass-through (AT&T $0.0035 / T-Mobile $0.0045 / Verizon $0.005) | ~$0.004 |
| **Telnyx Verify API** (code generation, delivery, validation, rate limiting) | **$0.03 per successful verification + SMS** |

Telnyx collects the **first three months** of campaign fees up front, so budget **≈$50–65 to go live**, then **≈$11/month + ~$0.04 per OTP**. At 500 signups/month that is ~$31/month all-in. Optional brand vetting is $41.50 (standard) or $101.50 (enhanced) — **not needed** at our volume; skip it.

#### F7.5 API choice — Verify API vs. hand-rolled OTP

| | Telnyx Verify API (recommended) | Hand-rolled on Messages API |
|---|---|---|
| Cost | $0.03 + SMS per verification | $0.004 + carrier (~$0.008 total) |
| Code generation, expiry, attempts | Handled by Telnyx | We build and store it |
| Fraud controls | Built-in: enumeration protection, toll-fraud limits, retry caps | We build them |
| Multi-channel | SMS / voice / WhatsApp / flash call from one call | SMS only |
| Effort | ~1 day | ~2–3 days + our own abuse surface |

At our volume the $0.03 is noise; the built-in abuse protection is worth more than the delta. **Use Verify API (SMS channel).** Revisit only above ~50k verifications/month.

> Twilio Verify and Firebase Phone Auth are the common alternatives. Neither avoids 10DLC/toll-free registration — the carrier rule attaches to the **sender number**, not the vendor. Staying on Telnyx avoids a second vendor, a second invoice, and a second set of credentials.

#### F7.6 Data model and flow

```sql
app.phone_verifications
  id, user_id, phone_e164 text, code_hash text,
  provider_verification_id text,      -- Telnyx Verify id
  attempts int default 0, expires_at timestamptz,
  consumed_at timestamptz, ip inet, created_at
```

Flow: signup submits → `/verify-phone` → `POST /api/v1/auth/phone/send` (rate limit 3/hour/number, 10/hour/IP) → 6-digit input → `POST /api/v1/auth/phone/confirm` → sets `"user".phone_verified_at`.

Rules: max 5 attempts per code; 10-min expiry; one active verification per user; sender = the 10DLC number stored in `SYSTEM_SETTINGS`. If Verify API is used, the code is never stored by us — only the provider `verification_id` and the verdict.

**Message copy** (must satisfy carrier review — brand name, expiry, opt-out):
> `Acme: your verification code is 847291. Expires in 10 min. Reply STOP to opt out.`

No links, no marketing, under 160 characters. Three sample messages go into the campaign registration verbatim.

#### F7.7 Opt-in copy for the campaign submission

The signup form must carry SMS-specific consent, separate from the Terms checkbox (carrier reviewers reject bundled consent):

> By entering your phone number, you agree to receive one-time verification codes from Acme via SMS. Message frequency varies. Message and data rates may apply. Reply STOP to opt out.

Terms and Privacy URLs must be live and linked **next to** the field (not in a pop-up), and the Privacy Policy must state that mobile opt-in data is not sold or shared with third parties.

**Acceptance:** unverified agent cannot reach `/dashboard` (redirect to `/verify-phone`); wrong code 5× invalidates; resend throttled; verified flag visible in admin Users; OTP delivers on the three major US carriers; STOP is honoured.

---

## 7. UI System — clean, modern, easy to find

**Short answer to "will this fix the clutter?"** — The IA work fixes **navigation** clutter. It does **not** fix **in-page** clutter. Those are two different problems, and the second one needs its own phase.

**And one thing this section deliberately does not do: shrink text.** Reducing font size to fit more on a screen is what created the current problem. The fix is to remove what doesn't belong, group what does, and give the remaining content room to breathe.

### 7.1 What we measured (this is why some screens look off)

| Signal | Count | What it means |
|---|---|---|
| Inline `style={{}}` props in dashboard TSX | **1,549 across 57 files** | The design system is bypassed at page level |
| Hardcoded `#hex` in dashboard TSX | **106** | Colors bypass `tokens.css` |
| Hardcoded `rgba()` in dashboard TSX | **137** | Borders/glows invented per page |
| Distinct `fontSize` values | **11** (9,10,11,12,13,14,15,16,20,22,24) | No type scale |
| Text at **≤ 12px** | **300+ uses**, down to **8px** in `globals.css:133` | Text was shrunk to make dense screens fit |
| Distinct `borderRadius` values | **9** (0,2,6,8,9,10,12,999,9999) | Corners disagree between cards |
| Competing card systems | **2** + 5 bespoke | `.card` = 21px pad / 12px radius · `.cc-card` = 16px pad / 14px radius |
| Light/dark mode support | **0** | `color-scheme: dark` hardcoded in `globals.css:9` |
| Overlapping CSS | `dashboard.css` 41.5KB/1,133 lines + `components.css` 20KB/936 lines | Same selectors redefined twice |

**Worst offenders by inline-style count:** `publisher/page.tsx` (118), `take-calls/page.tsx` (98), `dashboard/page.tsx` (97), `settings/page.tsx` (96), `admin/settings/page.tsx` (77), `campaigns/new/page.tsx` (75).

### 7.2 Root cause — we've been shrinking instead of subtracting

A design system *exists* (`src/styles/tokens.css`), but nothing enforces it. When a page ran out of room, the fix was to drop the font to 11px, then 9px, then tighten the padding — instead of asking whether all of it needed to be on that screen.

That is the whole reason the console feels cramped and inconsistent: **the layout never changed, only the type got smaller.** Two screens built a week apart also made different decisions, so they look like two different products.

> **Rule going forward:** when a screen doesn't fit, the answer is **remove it, group it, or move it behind a tab** — never a smaller font.

### 7.3 The rule: layout before density

Every screen is fixed in this order. Steps 1–3 do the actual de-cluttering; step 4 is cosmetics.

1. **Does this element need to be on this screen at all?** If it's informational only, it belongs in a detail view. If it's rarely used, it belongs in a menu. Delete first — most clutter is things nobody asked for.
2. **Can it move behind a tab, a sheet, or a disclosure?** One screen = one job. A page with 6 unrelated cards is 6 pages pretending to be one.
3. **Can it group under one heading?** Three related controls under one label read as one thing. Three unlabelled controls read as three things.
4. **Only now adjust spacing.** And if it still doesn't fit, go back to step 1 — don't touch the font size.

**Page budget** (hard limits, checked in review):

| Per screen | Limit |
|---|---|
| Primary actions | **1** (everything else is secondary or in a menu) |
| Filter bars | **1** |
| Top-level cards in the main column | **4** |
| Card nesting depth | **1** — no card inside a card inside a card |
| Competing charts | **2** |
| Tabs before a page is split | **7** — past that, split into sub-pages |
| Scroll length at 1280×800 | **2 screens** — past that, tab it |

**Progressive disclosure is the default**, not an afterthought: summary on the page, detail in a sheet, full history behind "View all". The agent's first screen shows 5 steps and one action, not a dashboard of 12 metrics.

### 7.4 Type — normal sizes, fewer of them

We are **raising** the type, not lowering it. The goal is comfortable reading at 100% zoom on a laptop, with fewer sizes to keep it coherent.

| Token | Size / line-height | Use |
|---|---|---|
| `--text-xs` | 13px / 18px | captions, badges, table meta — **the floor** |
| `--text-sm` | 14px / 20px | secondary text, form hints, helper copy |
| `--text-base` | 15px / 24px | **body default** — tables, nav, paragraphs |
| `--text-md` | 16px / 26px | form inputs, primary list rows (also stops iOS zoom-on-focus) |
| `--text-lg` | 18px / 28px | card titles |
| `--text-xl` | 22px / 30px | section headers |
| `--text-2xl` | 28px / 36px | page H1 |
| `--text-stat` | 32px / 40px | stat card numbers |

**Hard rule: nothing renders below 13px.** The 8px/9px/10px/11px tiers are deleted, not replaced. Uppercase eyebrow labels sit at 13px with `letter-spacing: .08em` — they read as labels without being tiny.

**What pays for the extra space:** steps 1–3 above. Roughly 300 text nodes get larger, and several hundred elements get removed or moved behind tabs in the same pass, so net vertical length does not grow.

### 7.5 Spacing and rhythm

- 4px base grid. Allowed values: **4 / 8 / 12 / 16 / 24 / 32 / 48**. Nothing else.
- Card padding: **24px** (currently 16 or 21 — pick one).
- Gap between cards: **16px**. Gap between page sections: **32px**.
- Page max-width: **1280px**, centered, `padding: 32px`.
- Table row height: **52px** (up from ~36 — this is where the "cramped" feeling lives).
- Touch/click targets: **≥ 44×44px**.
- Default density: **comfortable**. Tables get an optional `Compact` toggle that drops rows to 40px — never the default.

### 7.6 One card, three variants

Replace `.card`, `.cc-card`, `.chart-card`, `.admin-chart-card`, `.stat-card`, `.settings-card` with a single primitive:

```tsx
<Card>                     // 24px padding, 12px radius, 1px border, 1 shadow
<Card variant="spacious">  // 32px padding — page-level containers
<Card variant="flush">     // 0 padding — wraps tables, header gets its own padding
```

Card surface becomes **flat**: `background: var(--panel)` + `1px solid var(--line)` + `--shadow-sm`. No `linear-gradient(135deg, rgba…)` on cards — that gradient is the main reason cards look muddy and slightly different on every screen.

**No cards inside cards.** If content needs a boundary inside a card, use a divider or a section heading.

### 7.7 New primitive layer — `src/components/ui/`

| Primitive | Replaces | Notes |
|---|---|---|
| `<PageHeader>` | 20+ hand-rolled `<div className="dashboard-page-header">` blocks | title + subtitle + **one** primary action slot + optional breadcrumb |
| `<StatCard>` | `.stat-card` inline variants | label, value, delta, trend spark, accent stripe |
| `<FilterBar>` | ad-hoc filter rows | search, selects, date range, clear, saved views — collapses to a "Filters" sheet under 1024px |
| `<Tabs>` | 4 different tab implementations | URL-synced, keyboard-navigable — the main de-cluttering tool |
| `<DataTable>` | existing `data-table.tsx` (keep, extend) | sort, paginate, empty, loading, row actions, export |
| `<Sheet>` | `modal.tsx` (keep for dialogs) | right-side sheet for detail/edit — used by onboarding booking |
| `<FormField>` | 60+ raw `<div className="form-group">` blocks | label, hint, error, required marker, consistent 44px control |
| `<Badge>` | 5 existing badge classes | single component, 5 semantic tones |
| `<EmptyState>` | exists — standardize copy + icon + CTA | never a bare "No data" |
| `<Skeleton>` | exists — apply consistently | every async page, no layout shift |

### 7.8 Visual language

Adapted from the reference, kept inside our brand:

- **One accent per role** (already correct: purple admin / blue agent / amber publisher). Never two accents in one card.
- **Radius: 3 values only** — 12px cards, 10px inputs/buttons, 999px pills. Delete 0/2/6/8/9.
- **Elevation: 2 levels only** — `--shadow-sm` (resting), `--shadow-md` (hover/overlay). Delete the 5 bespoke shadows.
- **Borders do the work, not glows.** `1px var(--line)` resting → `1px var(--line-strong)` hover. Remove `backdrop-filter: blur()` from cards (it costs GPU and looks soft).
- **Hover = 2px lift + border shift.** Not a 12px shadow jump.
- **Icons: one stroke set, 20px, `currentColor`.** Currently mixed emoji/unicode/svg.
- **No gradient text, no gradient buttons.** Solid accent, one subtle gradient allowed only on the sidebar brand mark.
- **Numbers are tabular** (`font-variant-numeric: tabular-nums`) in every table and stat — makes money columns line up, which reads as "clean" more than anything else.

### 7.9 Accessibility that also looks better

| Rule | Fix |
|---|---|
| Contrast | `--muted #B9B2CC` on `--ground #12071E` ≈ 9.5:1 — fine. The problem was **size**, not contrast. Fixed by §7.4. |
| Focus | `:focus-visible` 2px accent ring + 2px offset on **every** control. Today many controls have none. |
| Targets | ≥ 44×44px. Current sidebar icons and table action buttons are ~28px. |
| Status | Never color-only — badge always carries a label. |
| Motion | 150ms micro / 250ms layout, no bounce, `prefers-reduced-motion` respected. |
| Forms | Every input has a visible label (not placeholder-only), `aria-describedby` on errors. |

### 7.10 The six worst screens — what moves where

The "after" column is about **structure**, not styling. This is the pattern every other screen follows.

| Screen | Today | After — what changes |
|---|---|---|
| **Command** (`dashboard/page.tsx`, 97 inline styles) | 6+ dense cards, 9–11px labels, competing charts | **Getting set up** card + 4 `StatCard`s + 2 charts. Three secondary cards move to a "More" row. Font goes 11 → 15px. |
| **Take Calls** (`take-calls/page.tsx`, 98 inline styles) | Dense control cluster, cramped toggles | Two columns: live campaign list + call panel. Secondary settings move into a `Sheet` behind one gear icon. One primary action. |
| **Settings** (`settings/page.tsx`, 96 inline styles) | Long single column of mixed cards | `Tabs`: Profile · Products · Phone · Notifications · Security. Page height drops ~70%. |
| **Campaign detail** (`campaigns/[id]`) | 6+ stacked right-hand cards | `Tabs`: Overview · Routing · Pricing · Publishers · Numbers · RTB. Only Overview is on first paint. |
| **Publisher overview** (118 inline styles) | Highest inline-style count in the app | `StatCard` row + 2 charts + recent calls table. Detail moves to the publisher page. |
| **Admin settings** (77 inline styles) | Wall of toggles, no grouping | `Tabs` by domain: Billing · Telephony · Compliance · System. Each tab ≤ 6 controls. |

### 7.11 Enforcement (so it doesn't rot again)

1. `npm run lint:ui` — a small script that fails the build if:
   - inline `style={{` count increases over a committed baseline (1,549 → 0 over time),
   - any `#hex` or `rgba(` appears in `src/app/dashboard/**/*.tsx`,
   - any `font-size` below **13px** appears anywhere,
   - a card primitive is nested inside another card primitive.
2. **`/dev/ui` gallery route** — every primitive rendered in every state (default/hover/focus/disabled/loading/empty/error). One screen to eyeball the whole system.
3. **Codemod pass**, not hand-editing: a script converts the top-10 files' inline styles to utility classes in one commit, reviewed visually.
4. Every phase gate in §9 includes: *no new inline styles, no new hex, no text below 13px, one card primitive, no nested cards, page budget respected.*

---

## 8. Data model changes

Migration numbering continues at **0078**.

### 8.1 Products replace Skills (no routing change)

```sql
-- 0078_products_and_signup_source.sql
ALTER TABLE app.skills RENAME TO products;              -- table rename only
ALTER TABLE app.products ADD COLUMN IF NOT EXISTS key text;
UPDATE app.products SET key = lower(regexp_replace(name,'[^a-zA-Z0-9]+','_','g'));
ALTER TABLE app.products ALTER COLUMN key SET NOT NULL;
ALTER TABLE app.products ADD CONSTRAINT products_key_uniq UNIQUE (key);
-- Identity lives in better-auth's public "user" table (camelCase columns),
-- see better-auth_migrations/2026-07-11T14-41-48.554Z.sql and 0071.
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS signup_source text;
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS phone_verified_at timestamptz;
ALTER TABLE app.agents ADD COLUMN IF NOT EXISTS setup_completed_at timestamptz;
```

- `agents.skills` **stays** as the column name (routing reads it) — only the UI label becomes "Products".
- `campaigns.required_skills` stays; the campaign editor shows it as a **single** "Product" select, not a multi-tag picker.
- Admin `Skills` CRUD page → `Settings › Products`: 3 rows, name + active. Delete/rename = soft (routing safety).
- **Nothing in `src/domain/routing.ts` changes.** That is the point.

### 7.2 Money simplification

```sql
-- 0079_pool_migration.sql   (two-step: backfill script, then this)
-- 1) scripts/migrate-pool-to-wallet.ts writes manual_adjustment credits
-- 2) then:
DROP TABLE IF EXISTS app.agency_wallet_allocations;
DROP TABLE IF EXISTS app.agency_wallets;
ALTER TABLE app.payments DROP COLUMN IF EXISTS pool_credited;  -- if present
```

### 8.3 Caller ID searchability

```sql
-- 0080_caller_searchable.sql
ALTER TABLE app.calls ADD COLUMN IF NOT EXISTS caller_number_hash text;
ALTER TABLE app.calls ADD COLUMN IF NOT EXISTS caller_number_last4 text;
-- backfill: decrypt existing escrow, write hmac_sha256(digits) + last 4
CREATE INDEX calls_caller_hash_idx ON app.calls (agency_id, caller_number_hash);
CREATE INDEX calls_caller_last4_idx ON app.calls (agency_id, caller_number_last4);
```

Exact-match search uses the hash (constant-time, no decryption); partial search uses last-4. Never a `LIKE` on plaintext.

### 7.4 Audit & identity

```sql
-- 0081_access_logs.sql
-- 0082_webhook_events.sql
-- 0083_identity_verifications.sql
-- 0084_phone_verifications.sql
-- 0085_onboarding_bookings_agent_link.sql  (agent_id, status on onboarding_bookings)
```

**Migration order is strict:** 0078 → 0079(backfill+drop) → 0080 → 0081..0085. 0079 must never run before its backfill script is verified on a snapshot.

---

## 9. Execution plan

**Sequencing rule:** tokens and primitives before pages. Delete before build. Every removed nav item is one less thing to design around.

### Phase 0 — Design system (6 dev-days) · *must run first*

Every later phase builds pages. If the primitives don't exist yet, each phase re-invents them inline — which is exactly how the current 1,549 inline styles happened.

| ID | Task | Files | Done when |
|---|---|---|---|
| 0.1 | Token v2: type scale (§7.4), spacing (§7.5), 3 radii, 2 shadows | `src/styles/tokens.css` | 8 type tokens, 6 spacing steps, 3 radii, 2 shadows — nothing else referenced |
| 0.2 | `<Card>` primitive, 3 variants; delete `.cc-card` / `.chart-card` / `.admin-chart-card` | `src/components/ui/card.tsx` | one card class in the codebase |
| 0.3 | `<PageHeader>`, `<StatCard>`, `<FormField>`, `<Badge>`, `<Tabs>`, `<FilterBar>` | `src/components/ui/*` | every primitive has loading/empty/error/disabled states |
| 0.4 | `<Sheet>` (right-side detail panel) | `src/components/ui/sheet.tsx` | used by onboarding booking (B4) |
| 0.5 | `/dev/ui` gallery route | `src/app/dev/ui/page.tsx` | every primitive, every state, one screen |
| 0.6 | `npm run lint:ui` gate + baseline file | `scripts/lint-ui.mjs` | fails on new inline styles / hex / sub-13px text / nested cards |
| 0.7 | Codemod top-10 worst files (1,549 → <400 inline styles) | `publisher`, `take-calls`, `dashboard`, `settings`, `admin/settings`, `campaigns/new` | visual diff reviewed at 375 / 768 / 1280 |

**Gate:** `lint:ui` passes · `/dev/ui` reviewed · zero text below 13px · one card primitive · page budget respected on every file touched · Lighthouse a11y ≥ 95 on `/dev/ui`.

---

### Phase A — Declutter (5 dev-days) · *unblocks everything*

| ID | Task | Files | Done when |
|---|---|---|---|
| A1 | New nav arrays + redirects | `dashboard/layout.tsx:254-323` | admin 14, agent 9, all old routes redirect |
| A2 | Leads → Calls tab | `leads/page.tsx` → tab component | `/dashboard/leads` redirects, tab renders |
| A3 | Recordings → Calls tab | `recordings/page.tsx` → tab | same |
| A4 | Delete Campaign Updates | `campaign-updates/page.tsx`, `campaign-slots.tsx` | nav gone, route redirects |
| A5 | Delete Pool Wallet UI | `wallet/pool/page.tsx`, `layout.tsx:721-725` | no Pool link anywhere |
| A6 | Skills → Settings › Products | `admin/skills/page.tsx`, `settings/page.tsx:72-170` | one 3-row config screen |
| A7 | Book Call → first-login sheet | `onboarding/page.tsx` | nav gone, route kept |
| A8 | Fees → Payments tab | `admin/fees/page.tsx` | tab renders, nav gone |
| A9 | Scripts copy | `scripts/page.tsx:165` | "Create Your Sales script" |
| A10 | Rebuild sidebar with Phase 0 primitives | `layout.tsx` | 44px targets, single active style, no inline styles |

**Gate:** `npx tsc --noEmit` 0 · `vitest` green · every old URL 302s correctly · `lint:ui` not worse.

### Phase B — Signup + first-run (7 dev-days) · *the client's #1 confusion*

> **Start B0 on day 1, before anything else.** 10DLC brand + campaign approval is an external dependency with a 1–3 business day carrier review. It is the only task in this plan that can't be compressed by adding developers. See §6 F7.1–F7.5.

| ID | Task | Depends |
|---|---|---|
| B0 | **Telnyx: confirm/create 10DLC brand, register `2FA` campaign, assign one local number.** Store number + profile in `SYSTEM_SETTINGS`. External approval — start immediately. | Telnyx portal access |
| B1 | 2-step signup (account → products) | A6 |
| B2 | `GET /api/v1/me/setup` + `onlineBlockers()` wiring | — |
| B3 | Command "Getting set up" card | B2 |
| B4 | First-login onboarding-call sheet + persistence | 0085 |
| B5 | Phone OTP (send/confirm/verify screen, SMS) | 0084, B0 |

**Gate:** full new-agent run on staging — signup → email → SMS OTP → dashboard → book call → add funds → go live. Time it. Target < 10 min. OTP must deliver on AT&T, T-Mobile and Verizon.

> **Didit identity verification (B6/B7) moved to Phase G.** The client's instruction on 2026-12-07 is to ship the agreed core plan first. Until Phase G lands there is no identity check and no toggle — so nothing blocks an agent going live. When it ships, the approved behaviour applies unchanged: toggle ON + require → block go-live until approved.

### Phase C — Calls hub (9 dev-days)

| ID | Task | Depends |
|---|---|---|
| C1 | Extend `GET /api/v1/calls` with 9 filters + joins | 0080 |
| C2 | Filter bar + URL state + saved views | C1 |
| C3 | 3 tabs (All / Leads / Recordings) | A2, A3 |
| C4 | `callerRevealFor(..., {privileged})` + admin unmask + audit write | 0081 |
| C5 | Export respects filters, all columns | C1 |
| C6 | Inline recording player + download | C3 |

**Gate:** filter matrix test — 9 filters × (admin, head, agent) × (empty, 1 row, 500 rows).

### Phase D — Money (10 dev-days)

| ID | Task | Depends |
|---|---|---|
| D1 | Pool → wallet backfill script + dry-run report | — |
| D2 | Drop pool tables + strip pool branches from funding/credit/routing | D1 verified |
| D3 | Admin › Credits (single + bulk) | D2 |
| D4 | Wallet page: transactions / payments / subscriptions + running balance | D2 |
| D5 | Payments: Account Name, agent filter, export, Fees tab | A8 |
| D6 | Billing mode toggle (pay-as-you-go) | A1 |
| D7 | Ledger reconciliation view (per-call: charge → invoice → payout) | D4 |

**Gate:** for 20 historical calls, `SUM(wallet_entries) == displayed balance` and `charge == campaign bid`. Any mismatch blocks release.

### Phase E — Logs & 360 (8 dev-days)

| ID | Task | Depends |
|---|---|---|
| E1 | `access_logs` + middleware writer | 0081 |
| E2 | `webhook_events` + 4 webhook writers | 0082 |
| E3 | Admin › Logs (4 tabs, filters, export) | E1, E2 |
| E4 | Agent 360 tabs | E3 |
| E5 | 180-day purge worker + storage guard | E1, E2 |

**Gate:** inject a bad Stripe signature → row appears with `status='error'`; export contains IP.

### Phase F — Reports + polish (5 dev-days)

| ID | Task |
|---|---|
| F1 | Reports tabs (Overview / Calls / Revenue / Agents / Publishers) + per-tab export |
| F2 | Training video on Command + completion tracking |
| F3 | Empty-state + copy pass across all new pages |
| F4 | Mobile pass (375px) on Command, Calls, Wallet |
| F5 | Final `lint:ui` sweep — drive inline styles to zero on every touched page |

**Total:** ~50 dev-days serial (44 + 6 for Phase 0) · **~5 weeks with 2 devs** (0→A→B and C→D are parallel-safe) · **~3.5 weeks with 3**.

**UI acceptance applies to every phase gate** (not just Phase 0): no new inline styles, no hardcoded hex, no text below 13px, single `Card` primitive, no nested cards, page budget respected, `/dev/ui` gallery updated for any new primitive.

---

### Phase G — Deferred integrations (after 0–F) · *client instruction 2026-12-07*

Ship the agreed plan first. Everything below is confirmed scope, deliberately sequenced after the core release.

| ID | Task | Why deferred | Needs |
|---|---|---|---|
| G1 | Didit identity verification + Compliance queue + Settings toggle | Client: core plan first | Nothing — internal |
| G2 | PandaDoc e-sign gate before card entry + signature record | Needs external assets | PandaDoc API key, template ID, agreement document |
| G3 | Meta Pixel / Conversion API (`Lead`, `CompleteRegistration`, `Purchase`) | Client parked it | Pixel ID, CAPI token, test event code |
| G4 | GoHighLevel workflow on signup (`agent.created` + licensed states) | Client parked it | GHL API key + location ID |
| G5 | Publisher provisioning — Retreaver campaign + Telnyx DID + tracking link in one screen | Client: core plan first | DID budget model (~$1.10/number/mo) |
| G6 | Agreement evidence trail (signature + access logs + call tracking join) | Depends on G2 | — |

> **G5 context (verified).** `provisionPublisher()` at `src/server/services/retreaver.ts:68-84` only creates/updates a Retreaver affiliate. Campaign creation, DID purchase, DID-to-campaign attachment and link minting are all manual today — that is the "too many steps" the client reported. No publisher-portal changes, per the client's instruction.

**Gate:** each G item ships behind its own flag. Nothing in Phase G can block or roll back Phases 0–F.

---

## 10. Decisions — status

**Decided 2026-12-02 (owner):**

| # | Question | Decision |
|---|---|---|
| **D-1** | Skills: delete or rename? | ✅ **Rename to "Products", keep 3 verticals** (Final Expense / Medicare / ACA). `agents.skills` column and `routing.ts` untouched — zero routing risk. All skill pickers deleted; admin config collapses to `Settings › Products` (3 rows). |
| **D-2** | Pool Wallet: delete or keep? | ✅ **Delete.** Backfill every positive pool allocation into the agent's wallet as a `manual_adjustment` credit, then drop `agency_wallets` + `agency_wallet_allocations`. Agencies fund agents via **Payments › Credits**. One balance per agent. |

**Confirmed 2026-12-03 (client):**

| # | Question | Decision |
|---|---|---|
| **D-3** | Identity verification: block going live, or informational only? | ✅ **Block** when toggled ON — that's the fraud value. Toggle OFF = no requirement. |
| **D-4** | Phone OTP: required to finish signup, or before first call? | ✅ **Required at signup** — matches the reference and stops dead numbers entering the DB. |
| **D-5** | Plans: default every agency to pay-as-you-go? | ⏳ **Discuss with client** — per-agency toggle, default pay-as-you-go for new agencies recommended. |
| **D-6** | Fees: delete the feature, or auto-charge on subscription start? | ⏳ **Discuss with client** — auto-charge if plans stay; hide if pay-as-you-go only. |
| **D-7** | Log retention: 90 days or 12 months? | ✅ **180 days (6 months)** — client reversed the earlier 90-day answer on 2026-12-07, conditional on a storage guard. **Plus:** fraud-prevention logs — login times, calls taken, session duration, IP/device fingerprint, disposition outcomes — all in access_logs + Agent 360. |
| **D-8** | Do agents keep `Notifications` + `Feature Requests` as separate items? | ✅ **No** — bell in header, Feature Requests inside Support. |
| **D-9** | **Theme:** keep the dark brand, switch to a light console like the reference, or ship both? | ✅ **Both** — dark default, light mode toggle in header. Tokens already use CSS variables; add `[data-theme]` support in Phase 0. |
| **D-10** | **Density:** comfortable (52px rows) or compact (40px rows) by default? | ✅ **Comfortable by default** (52px), with a `Compact` toggle on data tables only. |
| **D-11** | **Type size:** keep the current 9–13px density, or raise to 15px body / 13px floor? | ✅ **Raise it.** Body 15px, floor 13px. Small type was the *compensation* for overcrowded screens. We fix the layout instead, so the text can be readable. |

**Confirmed 2026-12-07 (client — replies to our 2026-12-04 questions):**

| # | Question | Decision |
|---|---|---|
| **D-5** | Plans: default every agency to pay-as-you-go? | ✅ **Yes — pre-paid is the default.** Subscription stays a per-agency toggle. Existing agencies unchanged until an admin switches them. |
| **D-12** | **10DLC path:** Telnyx or Lead Connector? | ✅ **Telnyx.** Note: a brand verified inside Lead Connector **cannot be reused** — Telnyx needs its own brand + `2FA` campaign. Blocker is now business identity data (EIN, legal name, address, 3 sample SMS), not portal access. |
| **D-13** | Caller ID billable/non-billable location | ✅ **Under Calls**, and it must **deduct from the agent's wallet**. Per-call, from the Calls row. Rate and insufficient-balance behaviour still open. |
| **D-14** | Licensed States at signup | ✅ **Yes** — optional multi-select on Step 2 (Products), stored on the agent profile. |
| **D-15** | Auto-lock after 14 days with no funding | ✅ **Yes** — skip if balance > 0; warn day 10; lock day 14. Client builds the automation in GHL. **We enforce the lock server-side**; GHL only sends the messages. |
| **D-16** | Congrats on policy close | ✅ **Yes** — side toast + in-app notification when disposition = Closed. **Plus:** Main Admin can record a Closed Sale directly, for marketing. |
| **D-17** | Log retention follow-up: storage guarantee | ✅ 6 months approved **conditional on a storage guard** — monthly partitions, scoped logging, `pg_total_relation_size` monitor, 70% alert, sized from 30 days of real traffic. |

**Confirmed 2026-12-10 (client — replies to the four remaining configuration questions):**

| # | Question | Decision |
|---|---|---|
| **D-18** | Caller ID billable **rate** — campaign bid or fixed per-reveal price? Behaviour when wallet < rate? | ✅ **Fixed price (the campaign's per-call price), block the reveal when underfunded.** Deduction happens **after the buffer crosses** (D-35), reveal and deduction are atomic. Routing eligibility is **per campaign** (D-37). Full contract: `docs/client/CLIENT_DECISIONS_2026-12-10.md` §2. |
| **D-35** | *When* is the wallet deducted — at call start or after the buffer? | ✅ **After the buffer crosses.** Not at call start. A blocked reveal writes no ledger row. |
| **D-36** | *What exactly* is deducted? | ✅ **The campaign's per-call price** — the amount the agent pays for that call — not the publisher's raw bid. |
| **D-37** | Is underfunding a global block or per-campaign? | ✅ **Per campaign.** $30 balance → a $20 campaign is fine, a $35 campaign is not. Retreaver must not route to an agent who cannot afford that campaign. |
| **D-38** | What does the agent see when underfunded? | ✅ **"Go Online" is not clickable** when no affordable campaign exists: *"Not enough funds in the wallet. Please add funds to go live."* |
| **D-15** (extended) | Auto-lock unlock — automatic on funding, or manual admin? | ✅ **Automatic on funding.** No admin step. The platform enforces the lock server-side; GHL only sends the day-10 warning and day-14 notice. |
| **D-19** | Closed Sale — a new sale, a status change on an existing lead, or both? What marketing output? | ✅ **Both.** Admin-entered sales **and** agent-recorded sales, a platform-wide notification feed ("Congratulations to <agent>…"), visible to every agent on next login, **plus** a leaderboard. Relative timestamps randomised within 2 min – 7 h, stable per sale (D-40). |
| **D-40** | *How* is the Closed Sale feed timestamped? | ✅ **Relative, randomised within a 2-minute–7-hour window**, deterministic per sale so it never flickers. ⚠️ Client must confirm the deliberate approximation and accept a one-line disclosure in the privacy policy. |
| **D-41** | Leaderboard — approved? | ⏳ **Client asked us to explain it.** Feed + notifications proceed; the ranking view waits on a yes/no. |
| **D-6** | Fees: delete the feature, or auto-charge on subscription start? | ✅ **Auto-charge**, with an explicit **Auto Charge consent checkbox**, a **revised privacy policy** shown alongside it, and **IP + device + policy-version + timestamp** captured append-only for chargeback defence. The Fees tab is not hidden. |
| **D-43** | When is PandaDoc required? | ✅ **Before a first-time signer adds a card.** Hard gate, not a Phase G nicety. Records agreement version, signer, timestamp, IP/device and document reference; unlocks card entry. |

> **Still open (small, non-blocking):** leaderboard yes/no (D-41) · privacy policy revision — client writes or we draft (D-6) · randomised-timestamp disclosure (D-40) · confirm "fixed price" = campaign per-call price (D-36) · publisher DID model (D-20). Full list: `docs/client/CLIENT_DECISIONS_2026-12-10.md` §6.

**Deferred by client (post-core):** Meta Pixel / CAPI · GHL workflow on signup · publisher portal redesign (explicitly out of scope) · True Ring script copy. See `docs/client/CLIENT_REPLIES_REPORT_2026-12-07.md` §6. PandaDoc (G2) and the publisher provisioning flow (G5) remain deferred but now have confirmed specs.

---

## 11. Verification plan

Per phase, non-negotiable:

1. `npx tsc --noEmit` → 0
2. `npx vitest run` → green (baseline: 989 passed / 5 skipped)
3. `npm run build` → clean
4. Targeted new tests:
   - `caller-reveal.test.ts` — add admin-always-revealed + agent-buffer cases
   - `agent-funding.test.ts` — rewrite for single-pot
   - `payment-credit.test.ts` — remove pool kind, keep idempotency
   - `calls-filters.test.ts` — new, 9-filter matrix
   - `access-log.test.ts` — new, middleware writes + never blocks
   - `phone-otp.test.ts` — new, expiry / attempts / throttle / channel fallback
5. Manual QA script per phase, written into `docs/client/MANUAL_TEST_FLOW.md` as a numbered checklist the client can run themselves (this directly answers *"I will not test it again"* — give them a script, not a feature). ⏳ Still to be written — the original `docs/MANUAL_TEST_FLOW.md` was removed during the 2026-12-10 docs cleanup and this checklist has not been re-created yet.
6. `graphify update .` after each structural phase.
7. **Visual gate** (new): `npm run lint:ui` clean · `/dev/ui` gallery screenshotted at 375 / 768 / 1280 · **no text below 13px** · no new inline styles · no nested cards · page budget respected · Lighthouse a11y ≥ 95 on Command, Calls, Wallet.

**Regression watchlist (do not break):**
- routing `skill_missing` / `state_mismatch` / `no_agent_available` reject reasons
- billing idempotency (`stripe_<session>` unique key, `FOR UPDATE` lock)
- RBAC: agent self-edit limited to `availability`; admin unmask is a *new* privilege and must be audit-logged
- presence TTL (180s) + `onlineBlockers()` gate
- publisher portal isolation (`AGENT_ONLY_PREFIXES`)

---

## 12. Deliberately NOT doing

| Not doing | Why |
|---|---|
| Deleting the `skills` DB column / routing | Zero UX gain, real routing risk. Rename the label only. |
| Rebuilding the ledger engine | It's correct since Sept. The problem is *presentation* — one pot + a running-balance column fixes it. |
| A new "Reports" backend | Endpoints work. Add tabs, filters, exports. |
| A custom calendar for onboarding | GHL already integrated and working. Keep it, move it to first login. |
| Storing didit document images | Legal/PII liability. Store verdict only. |
| Removing the publisher portal | Not in feedback, separate surface. |
| Renaming routes | Redirects only. Bookmarks and emails must keep working. |
| Switching to a light theme | The client referenced True Ring for *flow*, not palette. We adopt its spacing/type discipline, not its colors. Revisit only if D-9 changes. |
| A component library dependency (shadcn/Radix) | The primitives in §7.7 are ~10 small components. Adding a library now would mean restyling it to match tokens anyway. Revisit if the count grows past ~20. |
| Dark mode / theming system | No light mode exists today and none is requested. Tokens are already CSS variables, so adding `[data-theme]` later is a day's work — not a Phase 0 task. |
| **Shrinking type to fit more per screen** | This is the cause of the current clutter, not the cure. If a screen doesn't fit, elements are removed, grouped or tabbed — never the font. |
| **Switching SMS vendors** | Telnyx is already wired for voice and can carry OTP on the same account and invoice. Twilio Verify / Firebase Phone Auth would need the same 10DLC registration anyway. |
| **Short code for OTP** | ~$1,000/month and 6–12 weeks of approval for a few hundred messages a month. 10DLC local number is the right tool. |

---

## 13. One-line summary for the client

> We're collapsing 26 admin menu items into 14 and 14 agent items into 9, replacing Skills with three checkboxes at signup, deleting the Pool Wallet so there is exactly one balance per agent, moving Leads + Recordings inside Calls with the nine filters you listed, showing you caller IDs unmasked with a full audit trail, adding identity and US-compliant phone verification plus access and webhook logs, and rebuilding the visual layer on one enforced design system — one card, one type scale at normal readable sizes, no more cramming or per-page ad-hoc styling. The agent experience becomes the True Ring model: sign up in 60 seconds, land on a 5-step "Getting set up" card, book the onboarding call right there, and only then go live.

---

## 14. Companion documents

- `docs/client/CLIENT_REPLIES_REPORT_2026-12-07.md` — what we understood, what ships now, what ships at the end.
- `docs/client/CLIENT_UPDATE_2026-12-10.md` — the current client update (Phases 0–B, plain language). [archived doc removed in 26 Dec 2026 docs cleanup]
- `docs/WORKPLAN.md` — live task-level roadmap with per-phase test gates.

**Execution order is fixed:** Phases 0 → A → B → C → D → E → F. Phase G (deferred integrations) does not start until F is signed off.
