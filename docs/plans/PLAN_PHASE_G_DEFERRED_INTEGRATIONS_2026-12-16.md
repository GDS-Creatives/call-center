# PLAN — Phase G: Deferred Integrations

**Date:** 16 December 2026 · **amended 18 December 2026 · updated 23 December 2026**
**Status:** 🟡 **Phase F is now closed (2026-12-23); G1 is shipped and sandbox-flow tested; G2–G6 remain deferred until their credentials/decisions arrive.** No longer blocked by Phase F.
**G1 live note (2026-12-23):** real Didit sandbox flow verified (settings save → session → hosted `verify.didit.me` sandbox → signed `status.updated` webhook → redacted `approved` verdict → agent identity page + admin settings). Production go-live still needs `IDENTITY_VERIFICATION_ENABLED=true`, the Settings toggle ON, Didit console webhook URL `https://coveragecalls.com/api/webhooks/didit`, and `DIDIT_WEBHOOK_SECRET` / encrypted Settings secret.
**Client instruction (2026-12-07):** *"keep didit, esign, metapixel, ghl and publisher new changes at end bcz we will do first what was agreed in plan first."*
**Live queue:** `docs/WORKPLAN.md` → "Phase G" (the task table, the order, the gate).
**Master spec:** `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` §F6 (identity), §F5 (logs + Agent 360).
**Client decisions:** `docs/client/CLIENT_DECISIONS_2026-12-10.md` §5 (D-6 / D-43 — fees, consent and PandaDoc).

---

## 1. Why Phase G, and why it is last

Phase G is the six integrations the client explicitly pushed to the end of the build. None of them is part of the product's core loop (calls → routing → reveal → charge → invoice → reconcile), and every one of them is **net-new surface area** that carries a provider dependency and a PII or money-evidence surface of its own.

The reason it is last is not that it is unimportant — it is that **each G item is only safe to build once the thing it sits on top of has stopped moving.** G1 records identity verdicts and shows them on the go-live checklist (Phase B) and on Agent 360 (Phase E). G2 gates card entry (Phase B/D). G6 reads access logs (Phase E) and call tracking (Phase C). Building them first would mean building against interfaces that are still changing.

### The one exception — G1 is built first (2026-12-18)

**G1 (Didit identity verification + the Compliance queue + the Settings toggle) is pulled AHEAD of Phase F.** Everything else in this plan is unchanged, and G2–G6 still run after Phase F exactly as the client asked.

The reasons, each verified against the code rather than assumed:

1. **G1 is the only G item with no credential blocker to *build*.** G2 needs the PandaDoc API key, the template id, the agreement document and a decision on whether agency admins also sign; G3 needs the Pixel id + CAPI token; G4 needs the GHL API key + location id; G5 needs the DID budget model. G1 needs a Didit account + workflow id only to **test live**, not to write the code.
2. **Its dependency has already landed.** G1 sits on E2's `app.webhook_events` table, and E2 is shipped and live-verified. `"didit"` is **already** in the E2 source vocabulary (`src/server/services/webhook-log.ts:37`) with its own provider-event-id validator (line 727) — so a Didit delivery is recorded as evidence with **no Phase E change**.
3. **It makes E4 better, not worse.** E4's Compliance tab is specified to ship as an empty state **populated by G1**. Building G1 first means Agent 360 ships with a real redacted verdict instead of a placeholder, and — per the cross-phase rule — **G1 never has to rewrite E4**: the two meet at exactly one seam, the canonical identity-verification read.
4. **It fills a reserved dead nav slot.** `/dashboard/admin/compliance` is already in the admin rail. G1 makes the link resolve and **does not change the nav count**.

**What this exception does not change:** the four rules below still govern G1 exactly as they govern every other G item; G1's flag `identity_verification_enabled` still defaults **OFF**; **nothing in G moves money**; the platform owns every decision; verdicts not artifacts; and "all flags off → the app behaves exactly as today" remains a real gate. Nothing in G can block or roll back Phases 0–F.

**The four rules that govern every G item**

1. **Each item is behind its own flag.** Nothing in Phase G can block or roll back Phases 0–F. The platform must be shippable with every G flag off, and "all flags off" is a **real gate**, not a formality.
2. **Nothing in Phase G moves money.** The wallet, the ledger, the fee auto-charge and the reconciliation view are Phase D's, and they stay exactly as they are. A G item may *read* a balance (G2 links a signature to a funding record); it may never write one.
3. **The platform owns every decision; a provider never does.** GHL may drive a notification; it must never be the lock authority, and a provider outage must never fail open.
4. **Verdicts, not artifacts.** Where a provider holds documents (Didit), we store the **redacted verdict only** — never the document, never raw PII, never an image.

---

## 2. What exists in the repo today (verified 2026-12-16)

| Provider | Code today | Verdict |
|---|---|---|
| **Didit** | **Zero.** The only mention is a deliberate guard comment in `src/server/services/setup-status.ts:39-45` — `IDENTITY_STATUS = "not_required"` — saying *"Didit identity verification moved to Phase G… Do not reintroduce a Didit enum, identity column, or identity blocker here without the Phase G implementation."* | **Net-new.** |
| **PandaDoc** | **Zero** — no reference anywhere in `src/` or `supabase/`. | **Net-new.** |
| **Meta Pixel / CAPI** | **Zero.** The only "Pixel" hits are `PixelsPerInch` in an email template and a CSS comment. | **Net-new.** |
| **GoHighLevel** | **Zero.** | **Net-new.** |
| **Retreaver** | `src/domain/providers/retreaver.ts` (the adapter) + `src/server/services/retreaver.ts` (sync, webhook, affiliate provisioning) + `POST /api/v1/retreaver/provision` → `provisionPublisher(publisher_id)`. **But `provisionPublisher` only creates or updates the Retreaver *affiliate*** (`src/server/services/retreaver.ts:68-84`) — it does not create a campaign, buy or attach a Telnyx DID, or mint a tracking link. Everything after the affiliate record is manual work in the Retreaver UI. | **Half-built — this is the client's "too many steps".** |
| **Telnyx** | `src/domain/providers/telnyx.ts` (voice: dial, bridge, webhook signature) + `src/domain/providers/telnyx-messaging.ts` (SMS, Phase B) + `src/domain/providers/sms.ts` (the provider interface). **No DID-provisioning (number purchase/assign) adapter.** | **Voice + SMS only; number buying is new.** |

### The slots Phase G fills are already reserved

`src/app/dashboard/layout.tsx` defines **14 admin nav groups**, and two of them already point at pages that **do not exist yet** — they are dead links today:

| Nav group | Nav item | Target | Filled by |
|---|---|---|---|
| **Logs** | Access Logs | `/dashboard/admin/logs` | **Phase E** (E3) |
| **Compliance** | Compliance | `/dashboard/admin/compliance` | **Phase G — G1** |

**Consequence for Phase G:** G1 **does not change the nav count** — the Compliance group and its item are already there. G1's job is to make the link resolve. (Phase E does the same for Logs.) No new nav group is needed for G1–G6; G2, G3, G4 and G6 live inside existing surfaces (the wallet page, the settings page, the agents page, Agent 360).

### The other surfaces Phase G reuses

| Need | What exists | Where |
|---|---|---|
| Provider adapter convention | `src/domain/providers/` — a typed provider interface + an env-driven factory + a `configured()` guard | `retreaver.ts`, `telnyx.ts`, `telnyx-messaging.ts`, `sms.ts` |
| Webhook signature verification | `src/app/api/webhooks/{stripe,retreaver,retreaver/ping,telnyx/messaging}/route.ts` — each verifies its own signature before acting | — |
| A key/value settings store | `app.system_settings (key, value jsonb)` — the same pattern as `allow_agent_agency_creation` | migration `0018_head_role_and_settings.sql` |
| An admin page for the toggle | `/dashboard/admin/settings` (System Settings) | `src/app/dashboard/admin/settings/page.tsx` |
| An admin page for provisioning | `/dashboard/admin/publishers` | `src/app/dashboard/admin/publishers/page.tsx` |
| The card-entry point G2 must gate | **Agent wallet top-up** `POST /api/v1/wallet/agent/create-checkout`; agency wallet `POST /api/v1/wallet/create-checkout`; plan purchase `POST /api/v1/agent-subscriptions/create-checkout` | — |
| The IP / device evidence resolver | `src/server/rate-limit.ts` → `clientIpDetails()` — resolves the address, the source header and the trust flag from `TRUSTED_PROXY_HEADER` | **Reuse. Never write a second resolver.** |
| Exactly-once notices | `src/server/repositories/notifications.ts` → `createOnce()` (`ON CONFLICT (id) DO NOTHING`) | G4's day-10 warning must use it |
| The funding lock (which G4 must NOT own) | `src/server/services/agent-funding-lock.ts` — a **computed** predicate; there is no `agents.locked_at` column and there never will be | D8 |
| The auto-charge consent (which G2 must NOT duplicate) | `src/server/services/fee-consent.ts` + `src/domain/fee-consent.ts` + `app.fee_consent_events` | D6 slice 1 |
| Admin export helpers | `src/lib/csv.ts` → `csvCell()` (formula-injection safe) + the XLSX path | G3's event export, G6's evidence export |
| The admin 5-tab host pattern | `src/app/dashboard/admin/payments/*-panel.tsx` | G6's evidence panel |

---

## 3. The order we would build it in

```
   ┌─────────────────────┐
   │ G1  Didit identity  │ ← PULLED AHEAD OF F (2026-12-18)
   │ + Compliance queue  │   needs only E2 (shipped)
   └──────────┬──────────┘
              ▼
   Phase F closes
        │
        ├──────────────────┬──────────────────┬──────────────────┐
        ▼                  ▼                  ▼                  │
   ┌─────────┐        ┌─────────┐        ┌─────────┐            │
   │ G3 Meta │        │ G4 GHL  │        │ G5 Pub. │            │
   │ Pixel   │        │ signup  │        │ provision│           │
   │  no deps│        │ no deps │        │ no deps │            │
   └────┬────┘        └────┬────┘        └────┬────┘            │
        │                  │                  │                  │
        └──────────────────┴──────────────────┘                  │
                                    │                            │
                                    ▼                            │
                         ┌────────────────────┐                  │
                         │ G2 PandaDoc e-sign │ ← the hard gate │
                         │ + signature record │   before card entry
                         └──────────┬─────────┘                  │
                                    ▼                            │
                         ┌────────────────────┐                  │
                         │ G6 Evidence trail  │ ← needs G2 + E1 + E4
                         └────────────────────┘                  │
                                                               ▼
                                                    Phase G gate → ship
```

**G3, G4 and G5 depend on nothing inside Phase G**, so they can be built **in parallel** with each other — and, if the client wants them early, they can even be started while Phase F is still being polished. G1 needs E2 (the `webhook_events` table that records every provider delivery) — **and E2 has shipped**, so G1 no longer waits for Phase F (pulled ahead 2026-12-18; see §1). G2 is the client's hard gate, so it gets its own full review round. **G6 is last** because it is the evidence view that reads what G2, E1 and E4 wrote — there is nothing for it to show until they exist.

---

## 4. The six tasks in detail

### G1 — Didit identity verification + Compliance queue + Settings toggle

**Goal.** An agent's identity is verified before they go live, when the platform is configured to require it. The platform stores the **verdict**, never the documents.

**Why deferred.** Client instruction, 7 Dec 2026. It was originally Phase B (spec B6/B7) and was moved out, so **there is no identity check at all today** — nothing blocks an agent from going live. This must be stated to the client at launch so nobody expects an identity gate. **Update 2026-12-18:** G1 is the **one** item pulled ahead of Phase F (see §1) — it still ships behind `IDENTITY_VERIFICATION_ENABLED`, so **there is still no identity check at launch** unless the client turns it on.

**What we build.**

| Piece | Detail |
|---|---|
| **Migration `0083`** | `app.identity_verifications` — `id, user_id, agent_id, agency_id, provider text default 'didit', session_id text unique, workflow_id text, status text ('pending'\|'approved'\|'declined'\|'review'\|'expired'), decision jsonb (redacted — no document images), ip inet, created_at, decided_at`. RLS = `agency_isolation` (the money/PII pattern — **not** `allow_all`, the same defect the D6 consent table had and which was caught in review). Index on `(agent_id, created_at desc)` and on `status`. **`0083` is the number already reserved for exactly this** — `scripts/check-migrations.cjs` `RESERVED_VERSIONS` must drop `"0083"` when the file lands, or the contiguity check will fail. **⚠ Because G1 now builds first, `0083` lands OUT OF ORDER** — the live database is already at **0097** (0094–0096 stay reserved for G2/G4/G5). The migration is self-contained (a new table plus its RLS and indexes), but the apply must be proven to apply an out-of-order file and record it in `schema_migrations`, and `npm run check:migrations` must PASS afterwards with the file present and recorded. |
| **The session endpoint** | `POST /api/v1/me/identity/session` — server-side calls Didit (`POST https://verification.didit.me/v3/session/` with `x-api-key`, `workflow_id`, `vendor_data = user.id`, `callback`), stores the `pending` row, returns Didit's `url` for the redirect. **The API key never reaches the browser.** |
| **The webhook** | `src/app/api/webhooks/didit/route.ts` (not yet written) — verifies Didit's signature, then writes the `approved` / `declined` / `review` row. **A delivery is also a `webhook_events` row** (Phase E's E2 table) — including a declined one, because that is the fraud signal. |
| **The go-live gate** | `src/server/services/setup-status.ts` — replace `IDENTITY_STATUS = "not_required"` with the real status. **The existing comment is the contract:** the gate only appears when the Phase G implementation exists. `ON + require → blocked until approved`. |
| **The Compliance queue** | `/dashboard/admin/compliance` — **the nav slot already exists** (dead link today). A queue of `pending` / `review`, approve / override **with a reason**, and the override written to `app.audit_logs`. Fraud signals (several agents from one IP or device, declined-then-retried) surface as a badge on the agent row. |
| **The Settings toggle** | `/dashboard/admin/settings` → a Compliance block: *Identity verification (didit.me) [ON/OFF] · Require before going live [✓] · Workflow ID · API key · Webhook secret*. Stored in **`app.system_settings`** (`key`, `value jsonb`) — the same key/value pattern as `allow_agent_agency_creation`. **The API key and webhook secret are encrypted at rest** and never returned to the browser (masked only). |
| **The agent-facing step** | Setup step 01 gains a *Verify identity* action. **Toggle OFF → no Didit traffic at all** and existing approved rows are preserved. A declined agent sees a clear reason and a support link. |
| **Provider adapter** | `src/domain/providers/didit.ts` (not yet written) — the `src/domain/providers/` convention: a typed interface, an env-driven factory, a `configured()` guard. |

**The PII rule (hard).** Do not store document images or raw PII. Store `status` + a redacted decision only. Didit holds the artifacts; we hold the verdict.

**Acceptance.** ON + require → an agent cannot go live until approved. OFF → zero Didit traffic. A declined agent sees a clear reason and a support link. An admin can override, and the override is an audit entry.

**Risks.** A Didit outage must not lock every agent out — the gate fails **open** on a provider error (a provider outage is not evidence that someone is a fraudster), and logs it. Re-verification policy (how often an approved agent is re-checked) is a client decision we have not yet asked — **add it to the D-series asks**.

---

### G2 — PandaDoc e-sign gate before card entry + the signature record

**Goal.** A first-time signer **must sign the billing agreement before they can add a card**. The signature is recorded as evidence and linked to the funding record, so a disputed charge has a full trail.

**Why deferred.** Client instruction, 7 Dec 2026 — but **elevated on 10 Dec 2026**: the client confirmed this is a **hard gate, not a Phase G nice-to-have**. It is still built last, because it must sit in front of a flow that is still moving (Phase B sign-up + Phase D money).

**What we build.**

| Piece | Detail |
|---|---|
| **Migration `0094`** | `app.agreement_signatures` — `id, user_id, agent_id, agency_id, agreement_version text, provider text default 'pandadoc', envelope_id text, document_ref text, signed_at timestamptz, ip inet, user_agent text, device_fingerprint text, status text ('pending'\|'signed'\|'declined'\|'expired'\|'voided'), created_at`. **Append-only, like `app.fee_consent_events`** — an UPDATE/DELETE/TRUNCATE guard, RLS = `agency_isolation`, `agency_id NOT NULL`. A historical signature must never be rewritten. |
| **The provider adapter** | `src/domain/providers/pandadoc.ts` (not yet written) — create a signature request from the template, and read the completion webhook. |
| **The signature request** | `POST /api/v1/me/agreement/sign` — creates the envelope, stores the `pending` row, returns the PandaDoc signing URL. |
| **The webhook** | `src/app/api/webhooks/pandadoc/route.ts` (not yet written) — verifies PandaDoc's signature, then marks the row `signed` (or `declined`). A delivery is also a `webhook_events` row (E2). |
| **The gate** | `POST /api/v1/wallet/agent/create-checkout` (the agent's card entry) refuses with a clear message when the agent has no `signed` row at the current agreement version. **The agency wallet and the plan purchase are NOT gated** unless the client says the agency admin signs too (ask **D2**). |
| **The "first-time" rule** | The gate is "no signed row at the current agreement version" — it is **not** "never signed". A new agreement version re-opens the gate for everyone, which is exactly right: the old signature was consent to the *old* document. |
| **The evidence link** | The signature row carries `agreement_version` + the signer + the timestamp + the IP/device details + the document reference — and links to the funding record (the Stripe checkout session / the `app.payments` row) so a chargeback has the whole story in one place. |
| **The UI** | The agent wallet page gains a *Billing agreement* card (status + *Review and sign* button + the agreement version). The card-entry button is disabled with a reason when the gate is closed. |

**This is NOT the fee-consent record.** D6's `app.fee_consent_events` is the consent to **automatic charging**; G2's `app.agreement_signatures` is the signature on the **billing agreement**. Two different documents, two different legal facts, two append-only tables. They are linked, never merged.

**Acceptance.** A brand-new agent cannot reach card entry until the agreement is signed. A returning signer who signed the current version is not asked again. The signature evidence is visible beside the funding record and exportable.

**Needs from the client (ask D2).** The PandaDoc **API key**, the **template ID**, the **agreement document itself** (and which version number it is), and **whether agency admins sign as well as agents**.

**Risks.** PandaDoc's webhook must be the authoritative completion signal — **not** the browser's "I signed" redirect, which a user can forge. If the webhook is late, the agent waits; the card button must say so rather than fail silently. The agreement version must be a **constant in one place**, so the gate, the signature request and the audit all read the same number.

---

### G3 — Meta Pixel / Conversion API (`Lead`, `CompleteRegistration`, `Purchase`)

**Goal.** Advertising attribution: the three events the client named, sent both to the browser pixel and to the Meta Conversion API (server-side), so a sale is not lost to an ad blocker.

**What we build.**

| Piece | Detail |
|---|---|
| **The browser pixel** | A small, lazy-loaded script on the public funnel pages only. It must not slow the dashboard, and it must not run for signed-in operators. |
| **The server-side CAPI** | `src/server/services/meta-capi.ts` (not yet written) — sends `Lead`, `CompleteRegistration` and `Purchase` with a hashed email (`sha256` of the lower-cased, trimmed address — never the raw address) and the `event_id` shared with the browser pixel so Meta can deduplicate. **The CAPI token lives only on the server.** |
| **The trigger points** | `Lead` → a new lead (`app.leads`); `CompleteRegistration` → an agent finishing sign-up (`src/app/api/v1/agents/auto-create/route.ts` and the sign-up flow); `Purchase` → a successful Stripe checkout (the wallet top-up / the plan purchase). |
| **No new table** | The events are fire-and-forget with a short, bounded retry. A failed analytics call must **never** fail a signup, a top-up or a purchase — an attribution failure is not a business failure. The order of operations is: finish the business action first, then attempt the analytics call. |
| **A kill switch** | `META_PIXEL_ENABLED` — off by default until the pixel ID and token land. |

**Acceptance.** With the flag on and valid credentials, the three events appear in the Meta Events Manager with the browser and server copies deduplicated to one. With the flag off, **zero** Meta traffic and zero script tags.

**Needs from the client (ask D3).** The **Pixel ID**, the **CAPI token**, and the **test event code** for the Events Manager.

**Risks.** Ad blockers and browser consent — the pixel must respect the consent state the platform already collects (D6's consent record is about charging, not cookies; **a cookie-consent question is a separate client decision we have not yet asked**). Never send a raw email or phone number to Meta.

---

### G4 — GoHighLevel sign-up workflow

**Goal.** When an agent signs up, GHL gets the contact with their licensed states, so the client's own automation can work with it.

**What we build.**

| Piece | Detail |
|---|---|
| **The adapter** | `src/domain/providers/ghl.ts` (not yet written) — create/update a contact, set the location, and attach the licensed states. |
| **The trigger** | `POST /api/v1/agents/auto-create/route.ts` (and the sign-up path) → after the agent row is committed, a **GHL contact is created/updated**. |
| **The sync record** | A small `app.integration_sync_log` (migration `0095`) — `provider, event, entity_type, entity_id, status ('ok'\|'error'\|'skipped'), request_redacted jsonb, response_redacted jsonb, created_at`. This is **not** money and **not** consent — it is an operational trail, so it does not need the append-only guards, but it must never store a GHL token. |
| **The failure rule** | A GHL failure **must not fail the signup.** The agent is created; the sync is retried by the worker; the admin sees the failures in the Admin screen. The signup is the business action; GHL is a side-effect. |
| **The lock rule (hard)** | **GHL is never the lock authority.** An earlier note in `docs/client/CLIENT_REPLIES_REPORT_2026-12-07.md` §3 proposed `agents.funding_locked_at` as the platform's lock. **D8 superseded that** — the lock is now *computed from the ledger* and has no stored column at all. GHL may send the day-10 warning; it may never decide who is locked. If GHL is down, the lock still works. |
| **The day-10 warning** | If GHL is used to deliver the D8 warning, it goes through the **same** `notifications.createOnce()` path with the **same** deterministic id — so a GHL outage cannot cause a duplicate notice when it comes back. |
| **The kill switch** | `GHL_SYNC_ENABLED` — off by default. |

**Acceptance.** A new agent appears in GHL with the right location and licensed states. A GHL outage does not block signup, does not change the funding lock, and does not produce a duplicate notice.

**Needs from the client (ask D4).** The **GHL API key** and the **location ID**.

---

### G5 — Publisher provisioning: Retreaver campaign + Telnyx DID + tracking link, on one screen

**Goal.** Turn the client's "too many steps" into **one admin screen**.

```
   Select publisher + campaign
      → create/find the Retreaver campaign
      → buy or assign the Telnyx DID
      → attach the DID to the campaign
      → return: DID · ping-post URL · tracking link · copy buttons
```

**What exists.** `provisionPublisher(publisher_id)` (`src/server/services/retreaver.ts:68-84`) creates or updates the Retreaver **affiliate** and sets `publishers.retreaver_status`. Everything after that is manual work in the Retreaver UI. There is **no** Telnyx number-buying/assignment adapter — `src/domain/providers/telnyx.ts` is voice-only (dial, bridge, webhook) and `telnyx-messaging.ts` is SMS-only.

**What we build.**

| Piece | Detail |
|---|---|
| **The adapter — Retreaver** | Extend `src/domain/providers/retreaver.ts` with campaign create/find and campaign settings update. |
| **The adapter — Telnyx** | `src/domain/providers/telnyx-numbers.ts` (not yet written) — search available DIDs, buy or assign one, and read its connection/app configuration. **Number buying spends money** — so this adapter must be callable **only** from the provisioning service, and the purchase must go through the platform's own money path (or be an explicit, logged admin action) — **never** through a generic admin money route that would leave no trail. |
| **The provisioning service** | `src/server/services/publisher-provisioning.ts` (not yet written) — the single orchestrator, with a **step-by-step, resumable** run: each step records its outcome, so a failure at step 3 does not lose steps 1–2. |
| **The migration `0096`** | `app.publisher_provisioning` (the run + step table) and the missing columns on `app.publishers` (`retreaver_campaign_id`, `tracking_link`, `provisioned_at`) and on `app.phone_numbers` (`telnyx_connection_id`, `provisioning_source`). `app.publishers` already has `retreaver_status` and `afid` (migration `0021_retreaver.sql`) and `app.campaigns` already has `retreaver_cid` (migration `0023_retreaver_campaign_cid.sql`) — **reuse both.** |
| **The admin screen** | `/dashboard/admin/publishers` gains a **Provision** action per publisher → a panel that walks the steps and shows the result. The nav does not change (the Publishers group already exists). |
| **The tracking link** | Minted from the campaign + the publisher's existing tracking parameters (migration `0064_tracking_clicks.sql` already records tracking clicks — **reuse that path**, do not build a second one). |
| **The DID budget model** | The client must choose (ask **D1**): buy per publisher on demand (~$1.10/number/month) or hold a pre-bought pool. **The two models are different builds** — on-demand buys inside the flow; a pool is an allocation problem. We recommend **on demand**: no unused numbers, no pool to reconcile. |
| **The kill switch** | `PUBLISHER_PROVISIONING_ENABLED` — off by default. |

**Acceptance.** One screen takes a publisher from "not provisioned" to a working campaign with a DID and a tracking link. A partial failure is visible and resumable. **No publisher-portal changes** — the client's explicit constraint (the publisher portal redesign is out of scope).

**Risks.** Number purchase is the first Phase G action that can spend money, so it needs the strictest treatment: an explicit confirmation step showing the price, a logged audit row, and a **dry-run mode** that walks the steps without buying anything. Also — a DID purchase is not reversible in the same way a ledger row is; the platform's own ledger cannot "un-buy" a number. **Recommendation: record the number purchase as a ledger entry** (an agency or platform cost) rather than leaving it off the books. **This is a decision we need to add to the client asks** — does a DID purchase appear as a cost in the admin Payments centre?

---

### G6 — The agreement evidence trail (signature + access logs + call tracking)

**Goal.** One place that answers the question a chargeback asks: *"prove this person agreed to this, signed it from this IP, and then did this work."*

**What we build.** A read-only **Agreement Evidence** panel that joins three append-only sources — G2's `app.agreement_signatures`, Phase E's `app.access_logs`, and Phase C's call tracking — keyed on the agent. It sits **inside Agent 360** (Phase E's `/dashboard/agents/[id]`), as the **Compliance** tab the master spec already specifies.

**The rules.**
- **Read-only.** The panel writes nothing. It is a view over three evidence tables, not a fourth one.
- **No second copy.** The panel does not cache, snapshot or denormalise the evidence. If it did, a chargeback would have two answers.
- **Exportable.** The evidence export uses the existing `src/lib/csv.ts` helpers (formula-injection safe) and carries the IP — Phase E's export contract.
- **Append-only end to end.** All three sources are append-only. The panel must never offer an edit or a delete.

**Acceptance.** An admin can open one agent and see the signature, the access history and the calls that follow it, export it, and never edit it.

**Needs from the client.** Nothing.

---

## 5. The migration map

| Version | Task | File | Notes |
|---|---|---|---|
| **0083** | G1 | `0083_identity_verifications.sql` | **Already reserved for exactly this.** `scripts/check-migrations.cjs` `RESERVED_VERSIONS` must drop `"0083"` when the file lands. |
| **0094** | G2 | `0094_agreement_signatures.sql` | Append-only + `agency_isolation` RLS + `agency_id NOT NULL` — the same shape as `0093_d6_fee_consent_and_agency_default.sql`. |
| **0095** | G4 | `0095_integration_sync_log.sql` | Operational trail for G4 (and reusable by G3). Not money, not consent. |
| **0096** | G5 | `0096_publisher_provisioning.sql` | The provisioning run table + the missing publisher/phone-number columns. |
| — | G3 | **none** | Meta events are fire-and-forget; no table. |
| — | G6 | **none** | The panel reads three existing tables; a fourth would be a second copy of the truth. |

**Numbering rule.** 0081 and 0082 have **landed** (Phase E — `access_logs`, `webhook_events`) and 0097 has landed (Phase E3 — the checkout-IP columns), so the live database is at **0097**. 0083 stays reserved for G1 until its file exists, and 0094–0096 stay reserved for G2/G4/G5.

**⚠ The out-of-order consequence of building G1 first (2026-12-18).** G1's `0083` will be applied **after** 0097 is already recorded. That is acceptable **only** because the file is self-contained (a new table, its RLS and its indexes — no dependency on a later migration), and it must be proven:

1. `scripts/check-migrations.cjs` `RESERVED_VERSIONS` drops `"0083"` when the file lands. The contiguity check then expects 0001→0097 **minus** {0094, 0095, 0096}, with `0083` present in its sorted position — 94 files.
2. The apply must succeed on the live database and **record** 0083 in `schema_migrations`; the check fails loudly while 0083 is on disk but unrecorded.
3. `scripts/lib/migration-markers.cjs` gains an 0083 marker (the table + its RLS policy), so a hand-applied database can be adopted safely.
4. `npm run migrate:dry-run` must PASS before the live apply.

**D6's conditional `0098`** still comes after 0097, so the two do not collide.

---

## 6. The flags and the environment

| Flag | Default | Task | What it gates |
|---|---|---|---|
| `IDENTITY_VERIFICATION_ENABLED` | **off** | G1 | The Didit session call, the webhook write and the go-live blocker. With it off: no Didit traffic, the setup step is unchanged, existing approved rows are preserved. |
| `ESIGN_REQUIRED_FOR_CARD` | **off** | G2 | The card-entry refusal. With it off: the gate is skipped, but the signature record still records a signature if one is made. |
| `META_PIXEL_ENABLED` | **off** | G3 | The browser pixel **and** the CAPI calls. |
| `GHL_SYNC_ENABLED` | **off** | G4 | The GHL contact sync and the GHL warning delivery. |
| `PUBLISHER_PROVISIONING_ENABLED` | **off** | G5 | The provisioning screen and the number purchase. |
| — | — | G6 | Rides on G2's flag; it shows nothing when there is no signature to show. |

**Environment variables** (the `.env.example` convention — provider keys are server-only, never `NEXT_PUBLIC_`):

| Variable | Task |
|---|---|
| `DIDIT_API_KEY`, `DIDIT_WORKFLOW_ID`, `DIDIT_WEBHOOK_SECRET` | G1 |
| `PANDADOC_API_KEY`, `PANDADOC_TEMPLATE_ID`, `PANDADOC_WEBHOOK_SECRET`, `AGREEMENT_VERSION` | G2 |
| `META_PIXEL_ID`, `META_CAPI_TOKEN`, `META_TEST_EVENT_CODE` | G3 |
| `GHL_API_KEY`, `GHL_LOCATION_ID` | G4 |
| `TELNYX_API_KEY` (existing) + the DID-provisioning scope | G5 |
| `RETREAVER_API_KEY`, `RETREAVER_COMPANY_ID` (existing) | G5 |

---

## 7. What we need from the client (the Phase G asks)

| # | Question | Blocks | Our recommendation |
|---|---|---|---|
| **D1** | **Publisher phone numbers**: buy per publisher on demand (~$1.10/number/month), or hold a pre-bought pool? | G5 | **Buy on demand** — no unused numbers, no pool to reconcile. |
| **D2** | **PandaDoc**: which template, which API key, and does an agency admin sign as well as an agent? | G2 — **a hard gate before a first-time signer can add a card** | Agent signs; the agency admin only if the client wants the agency bound. |
| **D3** | **Meta Pixel / Conversion API**: pixel ID, CAPI token, test event code | G3 | — |
| **D4** | **GoHighLevel sign-up workflow**: GHL API key + location ID | G4 | — |

**Three new questions Phase G planning surfaced** — add these to the D-series:

| # | Question | Why |
|---|---|---|
| **D5** | **Does a DID purchase appear as a cost in the admin Payments centre?** | G5 buys real numbers. A number bought off the books is a number nobody reconciles. We recommend recording it as a ledger cost so it shows on the admin screen. |
| **D6** | **How often is an approved agent re-verified?** | G1. Yearly? On a change of address? Never? The default we would ship is "never re-verify automatically" — which needs the client to agree. |
| **D7** | **Cookie consent for the Meta pixel?** | G3. The pixel is tracking; the platform has no cookie banner today. Either the client accepts tracking-without-a-banner for the funnel pages, or we add one. |

---

## 8. The Phase G gate

1. `npx tsc --noEmit` → **0 errors**
2. `npx vitest run` → green — baseline **1636 passed / 5 skipped / 180 files**, never below it
3. `npm run build` → clean
4. `npm run lint:ui` → not worse than the baseline
5. `npm run audit:docs` → 0 broken references
6. `npm run check:migrations` → PASS · `npm run migrate:dry-run` → PASS
7. **The four live money gates re-run green** — `verify:money` 40/40 · `verify:money:replay` 42/42 · `verify:credits` 43/43 · `verify:reconciliation` 29/29 — one at a time, never in parallel. **Phase G must not move a cent.**
8. **The "all flags off" test** — with every G flag off, the app behaves **exactly** as it does today: no provider traffic, no new blockers, no new nav, no changed screens. This is a real gate.
9. Visual check at 375 / 768 / 1280 · `graphify update .`

**Effort:** ~15 dev-days in total — G1 ~3 · G2 ~3 · G3 ~1.5 · G4 ~2 · G5 ~4 · G6 ~1.5. On the parallel-worker setup, **~2–2.5 weeks**, gated on the 4 external credentials (D1–D4) and on Phase F closing first.

---

## 9. The risks worth naming now

| Risk | Why it matters | What we do about it |
|---|---|---|
| **A provider outage locks real agents out** | G1 gates go-live and G2 gates card entry. A Didit or PandaDoc outage must not stop the business. | Both gates **fail open on a provider error** (a provider outage is not evidence of fraud), log it, and show a support message. A *decision* (declined) is the only thing that blocks. |
| **A G item becomes a second source of truth** | G2 signing vs D6 consent vs E1 access logs are three different facts. Merging them loses evidence. | Three append-only tables, three responsibilities, **never merged**. G6 is a **read-only view**, not a fourth table. |
| **G4 becomes the lock authority** | A GHL outage would silently unlock or lock every delinquent account. | The platform owns the lock — and D8 made it **computed**, with no stored column. GHL may notify; it may never decide. |
| **Phase G rewrites a Phase D money path** | G5 buys real numbers; G2 links to a funding record. | Rule 2: **Phase G never writes to the wallet or the ledger**, except the one line we propose for D5 — and that is a *new* cost row, never a change to an existing balance. |
| **Scope creep into the publisher portal** | The client explicitly ruled the publisher portal redesign out of scope. | G5 is an **admin** screen. The publisher portal is not touched. |
| **PII leaks into a new table** | Didit and PandaDoc both handle identity documents and signatures. | Rule 4: verdicts only, no documents, no raw PII. The consent table's open-RLS defect was caught in review; the same review discipline applies here. |

---

## 10. Explicit non-goals for Phase G

- **No changes to the publisher portal** (the client ruled the redesign out of scope).
- **No changes to the money rules** — the wallet, the ledger, the fee auto-charge and the reconciliation judge are Phase D's and are frozen.
- **No retroactive identity check** — G1 does not suddenly block agents who are live today; the toggle is off by default and existing approved rows are preserved.
- **No Phase E work** — the `access_logs` and `webhook_events` tables are Phase E's. G1 and G2 *write into* `webhook_events`; they do not build it.
- **No provider selected for anything new** — G3/G4/G5 use the providers the client named. We do not propose alternatives.

---

## 11. Where this plan lives

| File | What it holds |
|---|---|
| **this file** | The full Phase G build plan — the task-by-task design, the migrations, the flags, the risks. |
| `docs/WORKPLAN.md` → "Phase G" | The live queue: the task table, the order, the gate, the effort. |
| `docs/PROGRESS.md` | The append-only log — one line per Phase G task as it ships. |
| `docs/client/CLIENT_PHASE_REPORT_2026-12-15.md` §13 | The client-facing version of the asks. | [archived doc removed in 26 Dec 2026 docs cleanup]
| `docs/client/DRAFT_CLIENT_ASK_2026-12-15.md` | The ready-to-send message. | [archived doc removed in 26 Dec 2026 docs cleanup]
