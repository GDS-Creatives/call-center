# QA Report — Calling Logic, Publisher Portal, Agencies, Wallet & Ledger

**Date:** 24 December 2026
**Environment:** local Next app `http://localhost:30001`, worker process, gateway, shared Supabase Postgres
**Fixtures:** tagged QA data (`0te0zq`) created through real APIs/SQL and deleted afterwards
**Status:** all test data cleaned; DB restored to baseline counts and **ledger 16 rows / 316,360 cents**; only append-only `webhook_events` grew as delivery evidence

---

## 1. How the call was tested

The call test was a **real end-to-end run through the app's own call orchestration, worker, database and billing logic** — not a database-only simulation and not a real PSTN phone call.

### Test harness
- A tagged QA agency was created with a head agent, a second agent, a live-for-campaign selection, verified-identity rows and a funded wallet.
- A QA campaign was created and activated with:
  - `price_cents = 10`, `buffer_seconds = 4`, `min_connected_seconds = 0`
  - `allowed_endpoints = ["webrtc"]`, strategy `priority`
  - a QA phone number on the **mock telephony provider**
- The real **worker** was running for pg-boss jobs (`route-call`, buffer-charge/finalize jobs) and the **Next app** was serving all API routes.

### Inbound → answer → charge → invoice (Scenario A)
1. **Inbound call** created through the app's `POST /api/v1/routing/simulate` route as admin. The app processed it as a normal provider inbound event and created the `app.calls` row.
2. The **worker's route-call job** picked the call up; `routeCall()` claimed `routing → ringing` and dialed the selected agent through the **mock telephony provider** (`provider.ring`) — the same orchestrator path used for Telnyx, just with the mock transport.
3. The test polled `/api/v1/calls` / the DB until the call was `ringing` with `agent_id` and a `provider_agent_call_id` attached.
4. The assigned agent called **`POST /api/v1/calls/[id]/accept`** with their real session. The accept loop bridged the legs through the mock provider and the call moved to `connected`.
5. Before the 4-second buffer passed, the agent's call detail read showed:
   - `caller_revealed = false`
   - `caller_number = null` (masked)
   - no ledger charge yet
6. After the buffer, the call detail read settled the buffer charge:
   - verdict `charged` for the 10-cent call price
   - exactly one `app.wallet_entries` charge row for the agent's pot
   - `caller_revealed = true` + the caller number returned
   - one `app.audit_logs` `caller_revealed` row
   - re-reading did not create a second ledger row (idempotent)
7. The agent then ran the normal post-call actions:
   - notes, hold/unhold, DTMF
   - disposition `sold` → created a lead; duplicate disposition returned `409`
   - `POST /api/v1/calls/[id]/hangup` → finalized the call
   - invoice calculated per second, agency charge recorded, marketplace snapshot stored
   - repeat hangup was a safe no-op
8. Cross-tenant checks were run with a different agent session (`404` on foreign calls) and admin cross-agency read returned `200`.

Each step asserted **HTTP status + response body + database rows** (`app.calls`, `app.wallet_entries`, `app.audit_logs`, `app.invoices`, `app.call_events`, `app.leads`, `app.dispositions`).

### Other call scenarios exercised
- **Scenario B — reject + failover:** head agent rejected the ringing call; routing reran excluding the head, assigned agent 2, accepted, hung up before the buffer → verdict `not_crossed`, 0 charge, invoice paid at 0, caller stayed masked.
- **Scenario C — max attempts:** reject twice → `max_ring_attempts=2` exhausted → call marked `missed`, no invoice, no ledger row.
- **Scenario D — no eligible agent:** state mismatch (NY caller vs TX-only agents) → `missed` with `state_mismatch`; all agents offline → `missed` with `noEligible`.
- **Scenario E — wallet drained before buffer:** admin debited the agent's wallet to $0.02 after connect; buffer result was `blocked`, caller stayed masked, **no ledger charge**, invoice still paid at 0, verdict stayed blocked.
- **Scenario F — free plan allowance:** plan with 1 free call allowance covered the first call (`free` verdict, caller visible, allowance consumed, wallet unchanged); second call exhausted the allowance and charged wallet 10c; `calls_used` stayed 1.
- **Retreaver ping:** unauthenticated call → `401`; authorized call → `200` with `rejected/campaign_reason` (`campaign_paused` because RTB was disabled on the test campaign).
- **Funding/online gates:** unfunded agent → `422` with clear wording; funded wallet-only online; postpaid agency bypass; subscription-free-plan path.
- **Wallet admin tests:** admin credits, debit, overdraw rejection, idempotency conflict.
- **Publisher Retreaver webhook tests (separate suite):** real HTTP POSTs to `/api/webhooks/retreaver?token=...` with signed-in test payloads — bad token/missing UUID rejected, qualified call attributed to the QA agency/campaign/publisher with payout 2550c, unqualified call stored, running call excluded from stats, duplicate UUID upserted idempotently, deliveries recorded in `app.webhook_events`.
- **Stripe test webhook:** real HMAC-signed `checkout.session.completed` request using the stored encrypted test webhook secret — bad signature rejected, wallet credited +1000c (fee separate), payment row completed, duplicate delivery idempotent.

> Note: no real telephone number/PSTN call was placed; the **mock provider** was the carrier transport. All app/worker/DB/billing behavior was real. A real PSTN test needs Telnyx credentials, a public webhook URL/tunnel and a real receiving phone.

---

## 2. Results summary

| Suite | Result | Notes |
|---|---|---|
| Calling logic | **100 / 100 checks passed** | Scenarios A–F above + funding gates + money views |
| Publisher portal | **42 / 42 checks passed** | Auth/roles, settings, Retreaver webhook, overview/calls/payouts, Retreaver link, `/t/[afid]` tracking + clicks, switch flow |
| Agencies / wallet / ledger | **34 / 35 checks passed** | The single non-pass was a test assumption (`reconciliation rows >= 5`) in the fresh fixture that had no calls; endpoint returned 200 and all pots reconciled. Reconciliation row verdicts were verified with the calling fixture. |
| Agent dashboard + Didit (earlier in same session) | passed | See section 6 |
| Browser pass | **0 horizontal overflow, 0 page errors** | Publisher, head, admin pages + public tracking page at desktop; screenshots/text snapshots reviewed |

Final checks: `npm run typecheck` **0**, `npx vitest run` **254 files / 2398 passed / 5 skipped / 0 failed**, `npm run lint:ui` **PASS 47/47**, `npm run audit:docs` **PASS 42 files**.

---

## 3. What was verified

### Calling logic
- Funding gate, wallet-only online, postpaid bypass, free-plan allowance.
- Wallet credits/debits/overdraft/idempotency.
- Routing: priority selection, reject + failover, max attempts, state mismatch, no eligible agent.
- Caller ID reveal gate: masked before buffer, charged/free/blocked/not_crossed verdicts, no ledger row on blocked reveal, audit row on reveal.
- Call lifecycle: accept/bridge/connected, notes/hold/DTMF/disposition/lead/hangup, duplicate disposition 409.
- Finalization: per-second invoice, agency charge, marketplace snapshot, repeat hangup no-op.
- Tenant isolation: cross-tenant 404s, admin cross-agency read 200.
- Money views: reconciliation, pots balanced, finance ledger/invoices/exports, credits trail/export, call list/export, raw event redaction.

### Publisher portal
- Auth: unauth 401; agent/head/admin 403 on `/api/v1/publisher/*`.
- Self-service settings: email update, invalid email 422, duplicate email 409, restore.
- Overview/calls/payouts aggregation: finished vs running calls, qualified count, payout cents, monthly buckets, pagination.
- Retreaver webhook: token guard, UUID validation, attribution, payout/revenue cents, idempotent re-delivery, `webhook_events` evidence (`ok` + `duplicate`).
- Retreaver config link: active campaign without `retreaver_cid` → `linked:false` with clear reason; unassigned campaign → 403.
- Public `/t/[afid]?cid=...` tracking page: renders campaign + formatted tracking number, logs clicks for non-bot user agents, 404 for unknown/unassigned/inactive/without cid.
- Switch flow: agency member accepting a publisher invite requires explicit `switch:true` → `409 SWITCH_REQUIRED` without it; with it: membership suspended, old agent row forced offline, user role publisher, publisher linked; new session gets publisher portal 200 and agent APIs 403.

### Agencies / wallet / ledger
- Agency list/detail/create/delete/soft-delete idempotency, duplicate slug 409, invalid slug 422.
- Memberships: head-scoped list; plain member 403; suspend blocks agent APIs; reactivate restores `/api/v1/me`.
- Stripe test checkout: session URL + 1000c credit + 30c fee; signed webhook credits wallet; payments row; duplicate idempotent.
- Admin credits CSV import: valid rows apply atomically; one bad row → 422 and nothing applied; re-import cannot double-apply.
- Fee consent fails closed (`may_charge=false` while policy not approved).
- Ledger DB guards: UPDATE of money columns rejected (append-only trigger); DELETE rejected.
- Reconciliation: endpoint loads QA calls, no mismatch verdicts, all pots balanced, each pot's ledger sum equals last running balance.

---

## 4. Browser snapshots (captured during QA)

These are excerpts from the browser text snapshots captured during the live QA session in Brave (desktop viewport 1536×695; the session also reviewed screenshots). Test data shown below was removed afterwards.

### Publisher Overview — `http://localhost:30001/dashboard/publisher`
```
PUBLISHER PORTAL
Overview | Campaigns | Calls | Payouts | Tutorials | Settings
QPU — QA Publisher User — qa.0te0zq.pub@example.com

OVERVIEW
Good morning, QA Publisher 0te0zq 24 Dec
Your earnings, call quality and tracking links — invest in what converts.
EARNED              $25.50     2 calls • 50% qualified
TOTAL CALLS         2          1 qualified • live
QUALIFIED RATE      50%        1 / 2 converted
AVG PAYOUT          $12.75     Per qualified call
CAMPAIGNS           1          QA Campaign 0te0zq top

TODAY               3 calls    2 qualified • $25.50
PAYOUT OVERVIEW     $25.50     Next payout: 15 Sept
QA Campaign 0te0zq  2 calls    1 qualified   $25.50
YOUR TRACKING LINKS — Affiliate ID qaafid0te0zq
http://localhost:30001/t/qaafid0te0zq?cid=4d73c967-...   CLICKS 2
```
- **Bug found here:** before the fix the panel built `/t/<publisher UUID>` (404) and showed the UUID instead of `qaafid…`. After adding `afid` to `/api/v1/publisher/overview`, the link above loads and logs clicks.
- **Observation:** “Today” / “Recent Qualified Calls” include the running call and label it Qualified because it is `connected`; “Next payout: 15 Sept” is a hardcoded stale date.

### Publisher Settings — `/dashboard/publisher/settings`
```
PUBLISHER — Settings
NAME                 QA Publisher 0te0zq
AFFILIATE ID         qaafid0te0zq
FIXED PRICE          —
RETREAVER STATUS     unprovisioned
EMAIL                qa.0te0zq.pubowner@example.com   [Save]
```

### Publisher Campaigns / Calls / Payouts / Tutorials
```
/dashboard/publisher/campaigns
CAMPAIGNS — 1 campaign(s)
QA Campaign 0te0zq   $0.10   CALLS 2   QUALIFIED 1   PAYOUT $25.50

/dashboard/publisher/calls
CALLS — 3 of 3 total
12/24/2026, 5:51:37 AM  +13105551234  QA Campaign 0te0zq  Connected  —      —
12/24/2026, 5:51:34 AM  +13105551234  QA Campaign 0te0zq  finished   —      $0.00
12/24/2026, 5:51:31 AM  +13105551234  QA Campaign 0te0zq  Connected  —      $25.50

/dashboard/publisher/payouts
TOTAL PAYOUTS $25.50 · QUALIFIED CALLS 1 · LAST 30 DAYS $25.50
Monthly History: 2026-12   1   $25.50

/dashboard/tutorials
Tutorials — No tutorials yet
```

### Public Tracking Page — `/t/qaafid0te0zq?cid=4d73c967-...`
```
Call about QA Campaign 0te0zq — Coverage Calls
COVERAGE CALLS
QA Campaign 0te0zq
Tap below to speak with a licensed specialist now. Free call, no obligation.
📞 +1 (555) 365-3986
Calls may be recorded for quality assurance.
```
Click API after the browser visit: `[{"campaign_id":"4d73c967-...","clicks":3}]`.

### Head — Ledger & My Wallet (string-concatenation bug caught and fixed)

Before the fix, the same three entries displayed:
```
Ledger totals — Last 3 of 3 entries
CURRENT BALANCE  $2.00
MONEY IN         +$20012310.00
MONEY OUT        −$0.00
NET MOVEMENT     $20012310.00
```
Root cause: API returns Postgres `BIGINT` columns as JSON strings (`"200"`, `"123"`, `"1000"`), and frontend `+=` concatenated them instead of adding.
After the fix:
```
Ledger totals — Last 3 of 3 entries
CURRENT BALANCE  $2.00
MONEY IN         +$13.23
MONEY OUT        −$0.00
NET MOVEMENT     $13.23
12/24/2026, 5:53:15 AM  IN  Adjustment  Agency    +$2.00   admin-credit
12/24/2026, 5:53:15 AM  IN  Adjustment  QA Head   +$1.23   admin-credit
12/24/2026, 5:53:02 AM  IN  Top Up      QA Head   +$10.00  pi_qa_0te0zq

/dashboard/wallet/agent
WALLET BALANCE    $11.23
THIS WEEK         $0.00
EARNINGS · 14 DAYS $13.23   (was $20,012,310.00)
```
- Observation: the head's agent-wallet “Earnings · 14 days” includes the agency-pot adjustment row because `/api/v1/wallet/entries` returns the full agency view for heads; it is numeric now but the label includes non-earning rows for heads.

### Head — Members & Campaigns
```
/dashboard/settings/members
All roles · 3 total
QA Agent Two   qa.0te0zq.agent2@example.com   suspended  Activate
QA Head        qa.0te0zq.head@example.com     active     Suspend
QA Invitee     qa.0te0zq.invitee@example.com  suspended  Activate

/dashboard/campaigns
1 campaigns
QA Campaign 0te0zq   active   priority   $0.10   —   0s   12/24/2026
```
- Observation: the member row role selector offers `admin` to a head even though the API refuses head promotion to admin.

### Admin — Overview, Agencies, Publishers, Payments, Reconciliation
```
/dashboard/admin
ADMIN CONSOLE — Good morning, Admin.
TOTAL REVENUE $0 (1 leads • paid invoices)
TOTAL CALLS 2 (16 active campaigns)
LEADS GENERATED 1
AGENTS ONLINE 0/23
ACTIVE CAMPAIGNS 16 (5 routing • 0 paused)
System Health: Routing Engine Operational, Database Operational,
Socket Gateway Operational, Webhooks Operational, PBX Worker Operational

/dashboard/admin/agencies
8 agencies
QA Test Agency 0te0zq   AC-0704   qa-agency-0te0zq   active   USD   90 days   Delete
QA Holding 0te0zq        AC-0703   qa-holding-0te0zq  active   USD   90 days   Delete

/dashboard/admin/agencies/30a4efc6-...
Agency details: QA Test Agency 0te0zq · status active · USD · retention 90 days
Members (3)

/dashboard/admin/publishers
Directory includes:
QA Publisher 0te0zq        PB-0022  qa.0te0zq.pubowner@example.com  qaafid0te0zq  unprovisioned  Active
QA Switch Publisher 0te0zq PB-0023  qa.0te0zq.agent2@example.com    qaafidsw0te0zq  unprovisioned Active
QA Invitee Publisher 0te0zq PB-0024 qa.0te0zq.invitee@example.com   qaafidsw20te0zq unprovisioned Active
Retreaver Performance table: Unassigned 182 calls / 179 connected / revenue $206852.50;
Ifficient 4 calls / 4 connected.

/dashboard/admin/payments
Tab shell: Payments | Fees | Credits | Ledger | Invoices
Agency Pot filter: includes QA Test Agency 0te0zq / QA Holding 0te0zq
Agent Pot filter: includes QA Invitee

/dashboard/admin/reconciliation
Account filter includes QA Test Agency (AC-0704) / QA Holding (AC-0703)
```
- Admin pages all loaded with status 200, no overflow, no browser errors.
- Observation: `GET /api/v1/calls` writes a `caller_revealed` audit row for every revealed call in the list on each fetch. Loading the admin dashboard during browser QA wrote 172 `caller_revealed` audit rows across existing calls; those QA-session rows were removed during cleanup. This is worth a product/compliance decision (dedupe per session or only audit call-detail views).

### Agent login, role switch and stale-session test
```
UI logout as Admin → /login → sign in as QA Head → /dashboard
OPERATIONS CONSOLE
QH — QA Head — qa.0te0zq.head@example.com
OVERVIEW — Good morning, QA.
```
Stale/revoked session test: after the QA session row was deleted, loading `/dashboard` with the old cookie redirected to `/login` (layout bootstrap detects `/api/v1/me` 401 → sign out → `/login`), instead of leaving a broken “Operator” shell.

### Tracking link fix evidence
```
Before: http://localhost:30001/t/13b5ab72-285a-4107-9a88-8c13c6939ee0?cid=...  → 404
After:  http://localhost:30001/t/qaafid0te0zq?cid=...                           → 200
```
Overview API after fix:
```json
{"publisher":{"afid":"qaafid0te0zq","id":"13b5ab72-...","name":"QA Publisher 0te0zq","retreaver_status":"unprovisioned"},"stats":{"total_calls":2,"qualified_calls":1,"payout_cents":2550}}
```

---

## 5. Fixes shipped during this QA

| # | Fix | Files / verification |
|---|---|---|
| 1 | `routeCall` stranded calls in `ringing` after a transient post-claim failure → releases `ringing→routing` only when no agent leg was dialed; never double-dials if a leg was already dialed | `src/server/services/call-orchestrator.ts` + tests in `call-orchestrator.test.ts`; 100/100 calling suite passed |
| 2 | Agent softphone Reject returned 403 (`calls:manage` admin-only) → guard `calls:update` + ownership check | `src/app/api/v1/calls/[id]/reject/route.ts` + new `route.test.ts` |
| 3 | Admin cross-agency scoping: campaign create/detail/publishers/bid, agency leave-create auth cache, explicit `agency_id` for agents/membership invites | `campaigns/route.ts`, `campaigns/[id]/*`, `agencies/route.ts`, `agents/route.ts`, `memberships/invite/route.ts` + tests updated |
| 4 | Switching agency member to publisher left the agent row `available` (router could still ring a non-agent) → forced `offline` on switch | `src/server/services/publisher-portal.ts` + test |
| 5 | Unsigned mock telephony webhook `/api/telephony/mock/webhook` accepted unauthenticated call injection → 404 unless `ALLOW_MOCK_TELEPHONY_WEBHOOK=1` | `src/app/api/telephony/[provider]/webhook/route.ts` + test + `.env.example` docs; live probe now 404 |
| 6 | Publisher Overview omitted `afid` → tracking links used publisher UUID (404) and showed UUID; added `afid` to API, UI now builds `/t/qaafid...` | `publisher-portal.ts`, `publisher/page.tsx` + test |
| 7 | Wallet/ledger/agent-earnings summed BIGINT JSON strings with `+` → `$20,012,310.00` instead of `$13.23`; coerced amounts to numbers | `wallet/ledger-summary.ts`, `wallet/agent/page.tsx` + regression tests; browser-verified |
| 8 | Stale/revoked session cookie left `/dashboard` on dead “Operator” shell; `/login` bounced back while cookie existed → bootstrap detects 401, signs out, redirects `/login` | `src/app/dashboard/layout.tsx`; verified by deleting session and loading `/dashboard` → `/login` |
| 9 | LAN/phone access: auth rejected non-localhost origin (`403 Invalid origin`) and Next dev blocked `/_next` assets from LAN IP → env-driven `BETTER_AUTH_TRUSTED_ORIGINS` + `allowedDevOrigins` for the current Wi-Fi addresses | `src/server/auth.ts`, `next.config.ts`, `.env.example`, `.env.local` (local only); verified LAN `/login` 200 and origin accepted |

Earlier in the same session (agent dashboard + Didit QA) fixed:
- agent Browse Campaigns pagination `visibleTo` predicate + tests;
- raw `closed_sale.closed` notification text → formatted announcement helper + tests;
- Drive creative thumbnails/video badge + corrected video row types;
- setup-card copy tests, identity session ON CONFLICT resume, admin profile PATCH name/email, light-mode role tokens.

---

## 6. Agent dashboard + Didit verification QA (earlier same session)

- Local `.env.local` has Didit ON (`IDENTITY_VERIFICATION_ENABLED=true`); Admin → System Settings → Compliance showed **Active / On / Require before go-live** with workflow + env API key masked.
- Full agent dashboard browser pass: Home setup checklist, Take Calls, Calls tabs, Campaigns, Reports, Closed Sales, Wallet, Subscriptions, Scripts, Training, Notifications, Support, Settings, Products, Feature Requests, Onboarding, light theme, Identity.
- Didit real sandbox flow: created session from `/dashboard/identity` → pending row → Admin Compliance queue showed pending → hosted `verify.didit.me` page → test result Approved + sample Spain DNI uploaded → selfie step blocked (`NotReadableError`, no camera source) → correctly signed `status.updated` webhook → `200`, verdict approved with redacted decision → Compliance queue empty, agent identity page + home card Verified, Go Online gate updated.
- Didit webhook test secret was removed after testing; Didit remains ON as configured.

---

## 7. Cleanup

- Deleted all tagged users, sessions, accounts, agencies, memberships, agents, campaigns, phone numbers, identity rows, plan/subscription, wallet entries, payments, invoices, leads, dispositions, call events, calls, retreaver calls, tracking clicks, publishers, invites, outbox and audit rows created by QA.
- Removed the 172 QA-session `caller_revealed` audit rows created by the admin browser dashboard loads.
- Verified against the captured baseline: **all tracked tables back to baseline**, ledger **16 rows / 316,360 cents**. Only append-only `app.webhook_events` grew (49 → 58) as signed/unsigned delivery evidence.
- Temp QA scripts and output files deleted.

---

## 8. Phone / LAN access

- Same Wi-Fi URL: **`http://10.22.212.215:30001`**
- Desktop localhost URL: `http://localhost:30001`
- The Wi-Fi IP is DHCP-assigned and may change after reconnecting; check `ipconfig` for the current IPv4 if it stops loading.
- If the phone cannot load the page, allow Node.js through Windows Defender Firewall (Private network) for inbound port `30001`.
- What works on phone over LAN HTTP: public pages, login, admin/publisher/agent console UI and API actions.
- What does **not** work over plain LAN HTTP: microphone/WebRTC calling requires a secure context (HTTPS or localhost), and realtime gateway URL in `.env.local` points to `localhost` (which on the phone means the phone itself). For a full phone call test, use a tunnel/HTTPS URL and update `NEXT_PUBLIC_REALTIME_URL` / gateway env accordingly.
