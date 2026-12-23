# Coverage Calls — Platform Flow & Three Dashboards (23 December 2026)

This document explains, in one place, **how the whole platform fits together today** and **how the three dashboards (Admin, Agent, Publisher) work**. It uses flow diagrams plus a short plain-language explanation of each.

---

## 1. The big picture — one backend, three front doors

All three dashboards are **the same Next.js application** with one PostgreSQL database, one shared services layer, and role-based permissions. A person's **role** decides which dashboard and which pages they see.

```mermaid
flowchart LR
  subgraph Public["Public website (no login)"]
    Landing["Landing / Pricing / How it Works / FAQ / Testimonials / Contact"]
    Reg["Register + Products"]
    Social["Recent wins (opt-in showcase)"]
    Track["Tracking link /t/:afid"]
  end

  subgraph App["Coverage Calls app (Next.js)"]
    Auth["Auth + memberships + role gate"]
    Admin["ADMIN dashboard"]
    Agent["AGENT dashboard"]
    Pub["PUBLISHER dashboard"]
    API["API routes + shared services"]
    Worker["Worker / sweep queues"]
  end

  subgraph Data["Data + external providers"]
    DB[("PostgreSQL — one source of truth")]
    Redis["Redis / queue"]
    Stripe["Stripe (payments)"]
    Telnyx["Telnyx (voice + SMS)"]
    Retreaver["Retreaver (inbound calls)"]
    Didit["Didit (identity, when enabled)"]
    Email["Email / SMTP"]
  end

  Landing --> Reg --> Auth
  Social -.-> DB
  Track --> API
  Auth --> Admin & Agent & Pub
  Admin & Agent & Pub --> API --> DB
  API --> Redis --> Worker --> DB
  API --> Stripe & Telnyx & Retreaver & Didit & Email
```

**How to read this:** people enter through the public site or a tracking link; after login they land in the dashboard for their role; every dashboard talks to the same API and database — so numbers and records are shared, but each role only sees what it is allowed to see.

---

## 2. Full lifecycle — from visitor to payout

```mermaid
flowchart TD
  A["Visitor lands on public site"] --> B{"What do they do?"}
  B -->|"Creates account"| C["Register (name, email, password, terms)"]
  B -->|"Submits contact form"| D["Contact message → admin Support queue"]
  B -->|"Calls a tracking number"| E["Tracking link /t/:afid → campaign call"]

  C --> F["Choose products + licensed states"]
  F --> G["Join agency / create agency / invite"]
  G --> H{"Phone verification required?"}
  H -->|"Gate ON (after B0)"| I["SMS OTP: send code → verify"]
  H -->|"Gate OFF (today)"| J["Continue"]
  I --> J

  J --> K["Funding: wallet top-up or subscription plan"]
  K --> L{"Go-live checks"}
  L -->|"Blocked"| M["See blockers: wallet / plan / campaign / endpoint / identity"]
  L -->|"Ready"| N["Agent goes online"]

  N --> O["Inbound call reaches Retreaver/Telnyx"]
  O --> P["Routing engine picks an available, licensed agent on a live campaign"]
  P --> Q["Call rings in agent's browser (WebRTC softphone)"]
  Q --> R["Agent accepts → talks → call is recorded + logged"]
  R --> S["Agent files disposition / Closed Sale"]
  S --> T["Qualified call → lead created or updated"]
  T --> U["Call crosses billing buffer → caller ID revealed + wallet charge recorded"]
  U --> V["Invoice generated; publisher payout calculated from persisted payout_cents"]
  V --> W["Append-only ledger + reconciliation + Reports/Logs"]
  W --> X["Admin reviews money / compliance / reports"]
```

### What each stage means
- **Register → products → agency:** creates the user, membership, and agent profile (or publisher profile). Existing agents can be invited; agency heads manage their agency.
- **Wallet / subscription:** money lives in an **append-only ledger** (`app.wallet_entries`). There is one wallet per agent and one per agency; a monthly plan or top-ups fund calls. Admin can credit/debit through Payments and reconcile against the ledger.
- **Go live:** an agent can only go online when funding + campaign + endpoint checks pass; if Didit identity verification is enabled with “require before go live”, approval becomes another gate.
- **Inbound call:** Retreaver/Telnyx delivers the call; the routing service checks campaign, licenses, live status, balance and availability, then routes to the agent's browser. Call state and events are logged.
- **Disposition / Closed Sale:** the agent records the outcome. A **Closed Sale** is a real sale record + team announcement (see §5). A qualified lead is created/updated for follow-up.
- **Money:** after the call crosses the billing buffer, the caller-ID reveal charge is posted atomically to the ledger. Invoices and publisher payouts follow; the D7 reconciliation judge compares charge → invoice → payout. Reports read these same canonical services, so exports match the screen.
- **Logs:** access, webhook deliveries, payment evidence and call evidence are written to dedicated tables; Admin Logs shows them with filters and exports.

---

## 3. The three dashboards

| | **ADMIN** | **AGENT** | **PUBLISHER** |
|---|---|---|---|
| **Who** | Platform owner/operator | Call agents + agency heads | Traffic partners |
| **Sidebar groups** | Command · People · Operations · Money · System | Workspace · Money · Resources · Account | Flat: Overview · Campaigns · Calls · Payouts · Tutorials · Settings |
| **Sees** | Everything platform-wide | Only their own / their agency's data | Only their own campaigns, calls, payouts |
| **Main jobs** | Manage agencies, agents, users, campaigns, publishers, money, compliance, logs, CMS, settings, reports | Take calls, file dispositions, manage leads, see own reports, wallet, training, Closed Sales | Check own traffic/calls, payouts, profile |

```mermaid
flowchart TB
  Login["Login / session"] --> Role{"Role?"}

  Role -->|"admin"| AdminHome["/dashboard → /dashboard/admin"]
  Role -->|"agent"| AgentHome["/dashboard → Agent Home"]
  Role -->|"publisher"| PubHome["/dashboard → /dashboard/publisher"]

  subgraph AdminDash["ADMIN DASHBOARD"]
    AdminHome --> A1["Command: Overview · Reports"]
    AdminHome --> A2["People: Agencies · Agents · Users"]
    AdminHome --> A3["Operations: Campaigns · Publishers · Calls · Closed Sales · Disputes · Compliance · Logs"]
    AdminHome --> A4["Money: Payments · Reconciliation · Credits · Fees · Ledger · Invoices · Plans · Revenue"]
    AdminHome --> A5["System: CMS · Scripts · Tutorials · Settings · Products · System Settings · Support"]
  end

  subgraph AgentDash["AGENT DASHBOARD"]
    AgentHome --> G1["Workspace: Home · Take Calls · Calls · Campaigns · Reports · Closed Sales"]
    AgentHome --> G2["Money: Wallet · Subscriptions"]
    AgentHome --> G3["Resources: Scripts · Training"]
    AgentHome --> G4["Account: Notifications · Support · Settings · Feature Requests"]
  end

  subgraph PubDash["PUBLISHER DASHBOARD"]
    PubHome --> P1["Overview"]
    PubHome --> P2["Campaigns"]
    PubHome --> P3["Calls"]
    PubHome --> P4["Payouts"]
    PubHome --> P5["Tutorials · Settings"]
    PubHome --> P6["Reports (own calls + payouts)"]
  end

  AdminDash --> Shared["Shared services + one database"]
  AgentDash --> Shared
  PubDash --> Shared
```

### How each dashboard is put together
- **Admin Dashboard**
  - **Command:** Overview shows platform KPIs/setup/training; Reports has 5 tabs (Overview/Calls/Revenue/Agents/Publishers) with filters and CSV/XLSX exports.
  - **People:** create/edit agencies, agents (including pending approvals) and users; Agent 360 shows one agent's calls, money, access and risk signals.
  - **Operations:** campaigns (pricing, routing, assignments, RTB, numbers), publishers, calls incl. leads/recordings tabs, **Closed Sales + Showcase**, disputes, **Compliance queue** (identity verifications), Logs.
  - **Money:** Payments (test/credits/invoices/fees/ledger tabs), Reconciliation, Credits, Fees, Ledger, Invoices, Plans, Revenue. All read the same ledger; refunds/credits are audited.
  - **System:** CMS (privacy/terms/FAQ/why-choose-us/testimonials), scripts, tutorials, platform settings, products, System Settings (Telnyx/Retreaver/Stripe checks + Compliance identity verification), support queue.
- **Agent Dashboard**
  - **Workspace:** Home (queue/earnings/setup progress), Take Calls (campaigns + browser softphone), Calls (own calls/leads/recordings), Campaigns (browse/join), Reports (own calls only), Closed Sales (leaderboard + announcements + showcase opt-in).
  - **Money:** personal Wallet/ledger, subscriptions.
  - **Resources / Account:** scripts, training/tutorials, notifications (bell + page), support, settings/products, feature requests.
  - Agents can never see another agent's or the agency's private money; head agents get agency-level views only where explicitly allowed.
- **Publisher Dashboard**
  - **Overview:** own stats + campaigns.
  - **Calls / Campaigns:** only rows tied to their own publisher/afid; retreaver config per assigned campaign.
  - **Payouts:** summary, monthly and recent qualified calls; exports.
  - **Settings:** own profile/email; no admin access.

### Where the two sides meet
1. **Public → app:** Register/Contact/Public Leads write to the same database; tracking links attribute calls to publishers.
2. **Agent → Admin:** agent dispositions, wallets, identity statuses and support/feature requests appear in Admin (and read models like Reports/Logs).
3. **Publisher → Money:** call payouts feed publisher Payouts and admin Reconciliation.
4. **Everyone → Logs:** all API requests and webhook deliveries (Stripe/Telnyx/Retreaver/Didit) land in the evidence tables.

---

## 4. Didit identity verification flow (G1)

Feature is **dark by default**: it only runs when BOTH the deployment env flag `IDENTITY_VERIFICATION_ENABLED` **and** the Admin Settings toggle are ON. When ON:

```mermaid
sequenceDiagram
  actor Agent
  participant App as Coverage Calls
  participant Didit as Didit (hosted)
  participant Admin as Admin Compliance

  Admin->>App: Save Settings (toggle ON, workflow, webhook secret encrypted)
  Agent->>App: GET /api/v1/me/identity → not configured / pending / approved...
  Agent->>App: POST /api/v1/me/identity/session
  App->>Didit: POST /v3/session/ (server-side API key, never sent to browser)
  Didit-->>App: session id + verify.didit.me URL
  App-->>Agent: redirect URL only (row stored as pending)
  Agent->>Didit: Open hosted verification (ID document + selfie)
  Didit-->>Agent: Verification steps
  Didit->>App: POST /api/webhooks/didit (status.updated, signed X-Signature-V2/X-Timestamp)
  App->>App: Verify signature + timestamp, look up session, redact decision
  App->>App: Store verdict only (never documents/raw PII); write webhook_events
  Agent->>App: GET /api/v1/me/identity → approved/declined/review/expired
  Admin->>App: Compliance queue shows pending; approve/override needs reason (audited)
  App-->>Agent: Go-live gate checks approval when require_before_go_live is ON
```

**Key rules:** the API key stays on the server; the app stores only the **redacted verdict** and timestamps; every delivery (including unsigned/stale/ignored/older events) leaves an append-only `webhook_events` row; out-of-order older events cannot overwrite newer verdicts.

**Tested on 23 Dec 2026:** real sandbox key/workflow → app session → hosted Didit sandbox (sample Spain ID) → signed `status.updated` webhook → agent sees **approved** and admin settings shows Active. Production still needs the flag ON, Settings toggle, webhook secret and Didit console webhook URL.

---

## 5. Closed Sale + marketing showcase flow (F6/F7)

```mermaid
flowchart LR
  subgraph Entry["Three entry paths"]
    E1["Admin → Closed Sales → Record a closed sale"]
    E2["Lead detail / lead status change"]
    E3["Agent records own lead"]
  end

  Entry --> CS["Real Closed Sale (app.closed_sales) + lead converted in same transaction"]
  CS --> Notice["Exactly-once outbox notice (3 fields only)"]
  Notice --> Side["Side notification + toast + platform feed"]
  Notice --> Board["Leaderboard: count by agent, ties by name, NO timestamp"]
  CS -.->|"Only if agent opted in"| Proj["Public projection (showcase_social_proof)"]

  Admin["Admin marketing showcase"] --> SA["showcase_agents (personas)"]
  Admin --> SS["Showcase sales (structured: agent/persona + policy type + carrier)"]
  SS -.->|"Not real sales — excluded from counts/money"| ShowOnly["Shown as marketing only"]
  SS -.->|"If person/agent opted in"| Proj
  Proj --> Public["Public sign-up page: 'John closed an FE policy with AP' (no timestamp)"]
  Public -.->|"Agent opts out or admin removes"| Gone["Removed immediately from public + feed"]
```

- **Announcement format:** exactly **first name + policy type + carrier** → e.g. `John closed an FE policy with AP`. No phone, full name, premium, notes, agency, or timestamp.
- **Closed Sale is not money:** nothing in the ledger changes. Showcase entries live in separate tables and never count as real sales.
- **Opt-in:** a real agent only appears on the public sign-up page after choosing *Include me in showcase* in the agent Closed Sales page; opting out/removing deletes the public projection immediately.

---

## 6. Phone OTP flow (B0 — built, waiting on 10DLC/sender)

```mermaid
flowchart TD
  A["Agent opens /verify-phone"] --> B["GET /api/v1/auth/phone/status"]
  B --> C["Enter US/Canada phone → POST /api/v1/auth/phone/send"]
  C --> D["Normalize to +1 E.164; rate limit 3/hour"]
  D --> E["Store HMAC-hashed 6-digit code, 10-min expiry"]
  E --> F["Telnyx SMS (needs 10DLC number + TELNYX_MESSAGING_FROM)"]
  F --> G["Enter code → POST /api/v1/auth/phone/verify"]
  G --> H["Check expiry, attempts (max 5), constant-time hash"]
  H -->|"Match"| I["phone verified → verification gate passes"]
  H -->|"Wrong"| J["400 + attempts remaining"]
  F -.-> K["Telnyx delivery webhook → /api/webhooks/telnyx/messaging"]
```

**Current status:** everything up to Telnyx is live and tested; **real SMS send fails closed with a clear “not configured” message** until the client supplies 10DLC/EIN data + Telnyx access and `TELNYX_MESSAGING_FROM` is set.

---

## 7. Reports, money and logs — who sees what

| Surface | Admin | Agent / Head | Publisher |
|---|---|---|---|
| Reports tabs | All agencies, all data | Agent: own calls; Head: own agency | Own calls + own payouts |
| Exports | Same filters + 5,000-row cap | Same scope as screen | Same scope as screen |
| Ledger / wallets / payments | Platform-wide | Own wallet (+ agency only if allowed) | Own payouts only |
| Admin Logs | Platform-wide: Access / Webhooks / Payments / Calls | No admin logs | No admin logs |
| Compliance queue | Yes (pending verifications + decisions) | Own identity status only | No |

Money is one append-only ledger; reports and reconciliation read the same canonical services. Nothing in Closed Sales, showcase, Didit or UI screens writes money.

---

## 8. Deploy / run order (for operators)

1. Pull latest code.
2. `npm run migrate` (current head: **0099** applied; 96 migrations recorded).
3. `npm run build`.
4. Restart web, worker and gateway.
5. Check `/api/v1/health` (no `migrations_pending`).
6. Configure optional go-live switches: Didit flag/toggle/webhook secret; OTP sender + `PHONE_VERIFICATION_REQUIRED`; fee approval flags.
7. Run a real call and a real verification to confirm.
