# Client Replies — What We Understood & What We're Building

**Date:** 2026-12-07 (revised — core plan first)
**Status:** All blocking decisions answered. Phases 0–F unblocked. Everything else deferred to Phase G by client instruction.
**Purpose:** Record exactly what the client approved, what we start now, and what we deliberately defer to the end.

---

## 1. Summary

The client answered every open question from our 2026-12-04 list, then instructed us to **finish the agreed plan first** and hold new integrations until after.

- **3 blocking decisions** → locked (logs retention, default billing model, 10DLC vendor)
- **5 new items** → approved, folded into Phases B/C/D/E/F
- **5 large items** → confirmed scope, moved to **Phase G** (after Phase F)
- **2 integrations** → already parked by the client, now part of Phase G

**Execution order is fixed:** 0 → A → B → C → D → E → F → **G**.

---

## 2. Decisions Now Locked

### D-7 · Log retention → 6 months

| | |
|---|---|
| **Was** | 90 days |
| **Client said** | *"Yes but we need a way to make sure the storage is enough."* |
| **Decision** | 180 days, with a storage guard |

**How we handle "make sure storage is enough":**

- Monthly partitions on `access_logs` and `webhook_events`
- Log scope limited to authenticated page views + API calls + webhook deliveries (static assets already excluded)
- `pg_total_relation_size` surfaced on the admin Logs page
- Alert at 70% of the provisioned ceiling
- Capacity sized from **30 days of real traffic**, not a guess

> We are not promising a storage number before we measure. The retention window is fixed at 180 days; the ceiling is measured, then set.

---

### D-5 · Default billing model → Pre-paid

| | |
|---|---|
| **Client said** | *"Default is Pre-Paid model"* |
| **Decision** | New agencies default to pay-as-you-go (pre-paid). Subscription remains a per-agency toggle. |

Existing agencies are **not** switched automatically — they keep their current mode until an admin changes it.

---

### D-12 · 10DLC vendor → Telnyx

| | |
|---|---|
| **Client said** | *"Telynx"* |
| **Decision** | Telnyx. One vendor for voice + SMS OTP. |

**Timeline correction:** a 10DLC brand verified inside Lead Connector / GoHighLevel **cannot be reused on Telnyx**. Brands are registered per provider. Telnyx needs its own brand + `2FA` campaign under our account.

Their existing verified A2P setup does **not** shorten our path. What actually starts the clock:

1. EIN
2. Exact legal business name
3. Registered business address
4. 3 sample SMS messages

**Carrier review: 1–3 business days after submission.**

---

## 3. New Items — Approved, In the Core Plan

| # | Item | Phase | Notes |
|---|---|---|---|
| 1 | **Billable / Non-Billable Caller ID** → wallet deduction | **C** (Calls row) + **D** (ledger entry) | Client: *"Under Calls and it must deduct the money from the wallet."* |
| 2 | **Licensed States at signup** | **B** (Step 2) | Optional multi-select, US states, stored on agent. |
| 3 | **Auto-lock after 14 days no funding** | **D** (D8) | Day-10 warning, day-14 lock, skipped if balance > 0. |
| 4 | **Congrats on policy close** | **F** (F6) | Toast + in-app notification when disposition = Closed. |
| 5 | **Main Admin records a Closed Sale** | **F** (F6) | Admin entry, used for marketing/reporting. |
| 6 | **Logs retention 6 months** | **E** (E1/E5) | See D-7. |

### ⚠️ Correction to the auto-lock design

The client wants **GoHighLevel to own the automation**. GHL cannot enforce a login lock — it can only send messages and call an API.

If GHL is the lock authority, a webhook outage silently unlocks every delinquent account.

**Our approach:** the platform owns the lock (`agents.funding_locked_at`, checked at login and in `onlineBlockers()`); GHL only drives the day-10 warning and day-14 notice. Client keeps their GHL automation; the lock can't fail open.

---

## 4. Phase G — Deferred by Client Instruction

The client's instruction on 2026-12-07: *"keep didit, esign, metapixel, ghl and publisher new changes at end bcz we will do first what was agreed in plan first."*

| ID | Item | Why deferred | Needs |
|---|---|---|---|
| **G1** | **Didit identity verification** + Compliance queue + Settings toggle | Core plan first | Nothing — internal |
| **G2** | **PandaDoc e-sign** before card entry + signature record | External assets | API key, template ID, agreement |
| **G3** | **Meta Pixel / Conversion API** | Client parked it | Pixel ID, CAPI token, test event code |
| **G4** | **GoHighLevel signup workflow** | Client parked it | GHL API key + location ID |
| **G5** | **Publisher provisioning** — Retreaver campaign + Telnyx DID + tracking link | Core plan first | DID budget model (~$1.10/number/mo) |
| **G6** | **Agreement evidence trail** (signature + access logs + call tracking) | Depends on G2 | — |

### Consequence of moving Didit (G1)

Identity verification was **B6/B7**. Moving it changes Phase B:

- There is **no identity check at all** until G1 ships — no toggle, no Didit traffic, no block
- Nothing blocks an agent from going live
- When G1 ships, the approved behaviour applies unchanged: `ON + require → blocked until approved`
- `0083_identity_verifications.sql` moves out of the Phase B migration set

This must be stated to the client explicitly, so nobody expects an identity gate at launch.

### Verified root cause for G5 (publisher provisioning)

`provisionPublisher()` — `src/server/services/retreaver.ts:68-84` — creates or updates a Retreaver **affiliate**, and nothing else. It does **not**:

- create a Retreaver campaign for that publisher
- buy or assign a Telnyx DID
- attach the DID to the campaign
- mint the publisher tracking link

Everything after the affiliate record is manual work in the Retreaver UI. That is the client's "too many steps".

**Target — one admin screen:**

```
Select publisher + campaign
  → create/find Retreaver campaign
  → buy/assign Telnyx DID
  → attach DID to campaign
  → return: DID · ping-post URL · tracking link · copy buttons
```

Constraint from client: **no publisher portal changes.**

---

## 5. Work Starting Now

### Complete — Phase 0 (design system)

| Item | Status |
|---|---|
| Token v2 — type scale 13–32px, dark + light themes, 3 radii, 2 shadows | ✅ `src/styles/tokens.css` |
| 9 primitives — Card, PageHeader, StatCard, FormField, Badge, Tabs, FilterBar, Sheet, ThemeToggle | ✅ `src/components/ui/` |
| `/dev/ui` gallery | ✅ |
| `npm run lint:ui` gate + baseline | ✅ |
| `next build` | ✅ clean |
| `tsc --noEmit` | ✅ 0 errors |
| `vitest` | ✅ 989 passed / 5 skipped / 139 files |

### Complete — Phase A (partial)

| Item | Status |
|---|---|
| Agent nav 14 → 9 items | ✅ |
| Pool Wallet link removed | ✅ |
| Theme toggle in header | ✅ |
| `proxy.ts` — redirects + access logging (merged; Next 16 allows one file) | ✅ |
| `/api/v1/access-log` route | ✅ (stub — no DB write yet) |

### Next up

| Order | Work | Phase |
|---|---|---|
| 1 | Leads + Recordings as tabs inside Calls | A2, A3 |
| 2 | Delete Campaign Updates | A4 |
| 3 | Skills → Settings › Products | A6 |
| 4 | Fees → Payments tab | A8 |
| 5 | Scripts copy fix | A9 |
| 6 | Sidebar rebuild on Phase 0 primitives | A10 |
| 7 | Codemod top-10 inline-style files (1,899 → <400) | 0.8 |
| 8 | 2-step signup + Licensed States | B1 |
| 9 | 10DLC brand + `2FA` campaign | B0 — **needs EIN data** |
| 10 | OTP send/confirm screen | B5 |
| 11 | Calls hub: filters, tabs, billable caller ID, recording player | C |
| 12 | Money: pool removal, Credits, ledger, auto-lock | D |
| 13 | Logs: access, webhooks, 180-day retention, storage guard | E |
| 14 | Reports, Closed Sale notification, copy pass, mobile pass | F |

**Every phase gate:** `tsc` 0 · `vitest` green · `npm run build` clean · `lint:ui` not worse · visual check at 375/768/1280.

---

## 6. Work We're Doing at the End (Phase G)

Confirmed scope. Nothing here is forgotten or cut.

| Item | Why deferred | Unblocks when |
|---|---|---|
| **Didit identity verification** | Client: core plan first | Immediately — internal only |
| **PandaDoc e-sign** | Needs assets + legal | API key, template, agreement |
| **Meta Pixel / CAPI** | Client parked it | Pixel ID, CAPI token, test event code |
| **GHL signup workflow** | Client parked it | GHL API key + location ID |
| **GHL auto-lock automation** | Client builds it on their side | Our API contract for `agent.funding_state` |
| **Publisher Retreaver campaign + DID + link** | Client: core plan first | DID budget decision |
| **Agreement evidence trail** | Depends on PandaDoc | — |
| **Publisher portal redesign** | Client said no changes | Client reverses that |
| **True Ring script copy** | Already parked | Client sends scripts |
| **"Marketing" use of Closed Sale** | Not yet defined | What output is wanted |

---

## 7. Open Questions

### Blocking the core plan (4)

| # | Question | Blocks |
|---|---|---|
| 1 | **Caller ID billable rate** — campaign bid, or fixed per-reveal price? If balance < rate: block or allow negative? | C7 |
| 2 | **Auto-lock unlock** — auto on funding, or manual admin? | D8 |
| 3 | **Closed Sale entry** — new sale (agent + premium + carrier) or status change on an existing lead? What marketing output? | F6 |
| 4 | **Fees tab** — auto-charge on plan start, or hide? | D6 / A8 |

### Blocking Phase G (2 — ask later)

| # | Question | Blocks |
|---|---|---|
| 5 | **Publisher DIDs** — buy per publisher/campaign on demand, or pre-buy a pool? | G5 |
| 6 | **PandaDoc** — template, API key, who signs (agent only or agency admin too)? | G2 |

### Client-supplied assets

| Asset | Needed for | Urgency |
|---|---|---|
| EIN · legal name · address · 3 sample SMS | 10DLC brand | **Now — the only core blocker** |
| Meta Pixel ID · CAPI token · test event code | G3 | Later |
| GHL API key + location ID | G4 | Later |
| PandaDoc API key · template · agreement | G2 | Later |

---

## 8. Timeline Impact

| Block | Dev-days |
|---|---|
| Phases 0–F (agreed plan) | ~50 |
| Billable caller ID | +3 |
| Auto-lock | +2 |
| Closed Sale notification + admin entry | +2 |
| Licensed States | +0.5 |
| Agreement records | +2 |
| Storage guard (180-day logs) | +1 |
| **Core total** | **~60 dev-days** |
| Phase G (deferred) | ~15 dev-days |

Serial. Phases 0–A→B and C→D remain parallel-safe.

**Critical path unchanged:** 10DLC carrier review (1–3 business days) starts the day we receive the EIN data. It is the only task that cannot be compressed by adding developers.

---

## 9. Verified Code Facts (reference)

| Claim | Verified |
|---|---|
| `provisionPublisher()` creates only a Retreaver affiliate | ✅ `src/server/services/retreaver.ts:68-84` |
| No publisher DID / campaign / link minting exists | ✅ no such code path |
| Caller reveal is buffer-gated, not payment-gated | ✅ `src/server/services/caller-reveal.ts:21-32` |
| `take-calls/page.tsx` is 1,730 lines | ✅ |
| Publisher portal already shows number + ping-post + link, but only *after* manual provisioning | ✅ `publisher/page.tsx:396-469` |
| 989 tests / 5 skipped / 139 files | ✅ |
| 1,899 inline styles (recursive walk) | ✅ |

---

## 10. Internal Notes — Do Not Send

**1. Admin nav is 14 groups, not 14 links.**
`adminNavGroups` is 14 labelled groups containing ~27 links (Payments 7, Settings 4, Calls 3, Content 3). Flat count barely moved. The de-clutter is in *grouping*, not *quantity*. Either cut further or stop claiming "26 → 14".

**2. "Silent deduction" cannot mean "no audit trail".**
Billable caller ID must still write a `wallet_entries` row with reason `caller_id_reveal`. Silent = no modal, no interruption. If it is hidden from the ledger too, the Phase D reconciliation gate (`SUM(wallet_entries) == displayed balance`) fails and disputes get worse.

**3. `/dashboard/onboarding` redirect contradicts A7.**
`proxy.ts` redirects it to `/dashboard`, but A7 says "route kept, nav removed". Pick one. Current state breaks the first-login sheet (B4) that is supposed to live there.

**4. Moving Didit to G1 removes the go-live identity gate.**
Acceptable, but it must be documented for the client, not silently dropped. B2's `onlineBlockers()` should be built without an identity term, and the term added in G1 — otherwise we ship a dead branch.

**5. Access log is a stub.**
`/api/v1/access-log/route.ts` still only `console.log`s. The proxy `fetch()` also uses a relative URL, which fails server-side. Both are Phase E work; do not claim logging works yet.

---

**Related documents**

- `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` — master plan (Phase G added)
- `docs/WORKPLAN.md` — live task-level roadmap with per-phase test gates
- `docs/client/CLIENT_UPDATE_2026-12-10.md` — the current client update (Phases 0–B) [archived doc removed in 26 Dec 2026 docs cleanup]
