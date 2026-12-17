# PLAN — Phase E: Logs & Agent 360

**Date:** 16 December 2026
**Status:** 🟡 **E1 implemented, applied to the live database, and reviewed (2026-12-17)** — migration 0081 written and applied (and later corrected to add the partition-level TRUNCATE guard), the internal writer and its call sites landed, and the unauthenticated public route deleted. The independent review returned FAIL with **2 MAJOR + 3 MINOR + 1 NIT**; all are now closed (see §13). E2–E5 not started.
**Live queue:** `docs/WORKPLAN.md` → "Phase E" (E1–E5).
**Master spec:** `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` §F5 (logs + Agent 360).
**Depends on:** migrations **0081** (`access_logs`) and **0082** (`webhook_events`) — both numbers are already reserved in `scripts/check-migrations.cjs`.
**Effort:** ~8 dev-days.

> **One important correction to the spec.** The master spec's E2 row names **Didit** as a webhook writer. Phase G owns Didit (the client's own instruction, 7 Dec 2026), so **Phase E does not build a Didit integration** — it builds the generic `webhook_events` table and the writer helper, and G1 plugs Didit into it later. Building Didit in Phase E would ship an identity check the client explicitly deferred.

---

## 1. What Phase E is for

The client asked for one place that answers *"what did this person do, from where, and what did it cost them"* — an admin log centre with four tabs, and a full one-screen profile for any agent.

Three things make it hard, and they are the whole design:

1. **An IP address is only worth recording if you know where it came from.** The repo already has the honest resolver (`src/server/rate-limit.ts` → `clientIpDetails()`), which trusts **exactly one** configured header and says `unknown` when it cannot trust one. Phase E must use that and nothing else.
2. **A webhook delivery that failed is the fraud signal.** A bad Stripe signature is not an error to swallow — it is evidence. Every delivery gets a row, including duplicates and signature failures.
3. **The logs are evidence.** They must be append-only, they must be exportable with the IP, and they must not become a second source of truth next to `app.audit_logs`.

---

## 2. What exists today (verified 2026-12-16)

| Thing | State today |
|---|---|
| `app.access_logs` | **Does not exist.** |
| `app.webhook_events` | **Does not exist.** |
| `src/app/api/v1/access-log/route.ts` | **DELETED in E1 (2026-12-17).** It was an **unauthenticated** public route that accepted a client-supplied IP and user agent and only wrote to the console. `src/proxy.ts` posted to it, trusting `x-forwarded-for` / `x-real-ip` directly. **Anyone could POST a forged IP to it, and the IP it recorded was whatever the caller said.** E1 replaced it with an internal writer that resolves the IP itself. |
| `src/server/rate-limit.ts` → `clientIpDetails()` | **The canonical IP resolver.** Resolves the address, the source header and the trust flag from `TRUSTED_PROXY_HEADER`. Reuse it; never write a second resolver. |
| `app.audit_logs` | Exists, is authoritative for caller reveals and admin credits, and carries `ip_address` + `user_agent` (migration 0089). **Phase E must not turn it into a competing log source.** |
| `src/server/services/admin-finance.ts` | The canonical money read/export. Payment exports carry **no IP** today. |
| `src/app/dashboard/agents/[id]/page.tsx` | An editable agent profile page — the natural host for Agent 360's six tabs. |
| `src/app/dashboard/layout.tsx` | The admin nav: **14 groups**, including a **Logs** group whose item points at `/dashboard/admin/logs` — **a dead link today** (the page does not exist). Phase E fills it. |
| `src/worker/index.ts` | The pg-boss worker pattern that E5's purge + storage monitor follow. |
| Stripe webhook | `src/app/api/webhooks/stripe/route.ts` — returns **401** for a missing/bad signature and records **nothing**. Phase E makes the failure visible. |
| `src/proxy.ts` | The Next.js proxy: route guard, role redirects, and the internal access-log POST. |

---

## 3. E1 — Access evidence

**What it is.** Every request that touches the platform leaves a record: who, from where, what they did, how long it took, and whether it succeeded.

### The table — migration `0081_access_logs.sql`

```sql
app.access_logs            -- MONTHLY PARTITIONED by created_at
  id uuid,
  created_at timestamptz not null default now(),
  -- WHO (nullable: a request can arrive before we know the actor)
  user_id uuid, membership_id uuid, agent_id uuid, agency_id uuid, session_id text,
  -- WHAT
  event text not null,     -- 'request' | 'login_success' | 'login_failure'
                           -- | 'logout' | 'session_revoked' | 'password_reset'
  method text, path text, status int, duration_ms int,
  -- WHERE FROM (the honest resolver's output — never a request-supplied value)
  ip inet, ip_source text, ip_trusted boolean,
  user_agent text, device_fingerprint text, request_id text
```

- **Partitioned monthly** (`PARTITION BY RANGE (created_at)`), because E5 purges by dropping whole partitions — a purge that deletes 180 days of rows one by one would lock the table for minutes.
- **Indexes:** `(agent_id, created_at desc)`, `(user_id, created_at desc)`, `(agency_id, created_at desc)`, `(ip)`, `(created_at desc)`, plus a **BRIN** index on `created_at` (the table is append-only and time-ordered — BRIN is a fraction of the size of a btree and is exactly right for it).
- **Append-only:** no UPDATE, no DELETE, no TRUNCATE for the app. Only the E5 purge function may delete, and only from the boundary partition.
- **RLS:** `agency_isolation` where agency data exists.

### The writer — `src/server/services/access-log.ts` (not yet written)

**One canonical writer.** The rules:

1. **The IP is resolved by `clientIpDetails(request)` — never from a request body, a query parameter or a header the caller chose.** If the resolver says `unknown`, the row says `unknown` and `ip_trusted = false`. A forged address is worse than no address.
2. **The writer is fire-and-forget.** `void logAccess({...}).catch(() => {})`. A log write must never delay or fail the request it is describing.
3. **Static assets are skipped.**
4. **A controlled event vocabulary** — `request`, `login_success`, `login_failure`, `logout`, `session_revoked`, `password_reset`. Not a free-text field.
5. **The device fingerprint is hashed**, never the raw value.

### Where the writes happen

| Surface | What is recorded | Note |
|---|---|---|
| `src/proxy.ts` | page navigation + access decisions | The proxy cannot see the downstream route's final status, so it records the decision, not the response code. |
| `src/server/api-utils.ts` (`apiHandler`) | API requests, with the **final** status and duration | This is where the response code is actually known. |
| `src/app/api/auth/[...all]/route.ts` | `login_success` / `login_failure` | Wrapped around the Better Auth handler. |

**The public route is deleted.** `src/app/api/v1/access-log/route.ts` goes away once the proxy calls the service directly. An unauthenticated endpoint that accepts a caller's own IP is a forgery surface, and it is removed rather than hardened.

### Acceptance

- A login from a new IP shows up in Admin › Logs › Access **within 5 seconds**.
- The recorded IP is the one `clientIpDetails()` resolves — never one the caller supplied.
- A failed or slow log write **never** delays or breaks the request (proven by a test where the log write hangs and the request still returns).

---

## 4. E2 — Webhook evidence

**What it is.** Every delivery from Stripe and Retreaver leaves a row — including the ones that failed. A bad Stripe signature recorded as `status = 'error'` is the client's explicit acceptance test.

### The table — migration `0082_webhook_events.sql`

```sql
app.webhook_events         -- MONTHLY PARTITIONED by created_at
  id uuid,
  created_at timestamptz not null default now(),
  source text not null,            -- 'stripe' | 'retreaver' | 'didit' (G1) | 'telnyx'
  event_type text,
  provider_event_id text,
  status text not null,            -- 'ok' | 'error' | 'ignored' | 'duplicate'
  request_ip inet, ip_source text, ip_trusted boolean,
  response_code int,
  headers_redacted jsonb,
  payload_redacted jsonb,
  payload_hash text,               -- sha256 of the raw body
  related_type text, related_id uuid,
  agent_id uuid, agency_id uuid
```

### The uniqueness conflict — and how it is resolved

The master spec says `UNIQUE (source, provider_event_id)`. But the same acceptance says *"one row per delivery, including duplicates and signature failures — that's the fraud signal"*. **Those two cannot both be true:** a duplicate delivery would violate the unique constraint and the second delivery would be silently dropped — losing exactly the signal the client wants.

**The resolution:** a small internal table carries the uniqueness, and the delivery rows do not:

```sql
app.webhook_event_keys
  source text, provider_event_id text,
  first_seen_at timestamptz, delivery_count int,
  primary key (source, provider_event_id)
```

Each delivery row **references** the key. A repeated provider event id still gets its own delivery row (with `status = 'duplicate'`), and the key's `delivery_count` goes up. So:
- "Have we seen this event before?" has one authoritative answer.
- "How many times was it delivered?" is recorded.
- No delivery is ever lost.

### The writer — `src/server/services/webhook-log.ts` (not yet written)

| Rule | Why |
|---|---|
| **Allowlist-based redaction, size-capped** | A regex over a payload misses fields. The redaction is a list of keys that may be stored (event id, type, amount, currency, status, object ids) plus a hard size cap on the stored fragment. |
| **Never store** the signature, cookies, `Authorization`, card data, full caller PII, or the unredacted payload | |
| **The payload hash is sha256 of the raw body** | It proves "this is the same body we saw before" without keeping the body. |
| **The writer must not change Stripe's business semantics** | The money branches, the acknowledgement codes and the 401-on-bad-signature behaviour stay exactly as they are. The writer wraps them. |

### The status vocabulary

| Status | When |
|---|---|
| `ok` | The delivery was verified and processed. |
| `error` | The signature was invalid, or processing threw. **A bad Stripe signature lands here — synchronously, before the 401 is returned.** |
| `ignored` | The delivery was valid but the event type is not one we act on. |
| `duplicate` | The provider event id has been seen before. |

### Scope

Phase E instruments **Stripe** (`src/app/api/webhooks/stripe/route.ts`) and **Retreaver** (`src/app/api/webhooks/retreaver/route.ts`, `.../ping/route.ts`). **Didit is G1.** The Telnyx webhook exists (`src/app/api/webhooks/telnyx/messaging/route.ts`) but is not instrumented in Phase E — adding it is a one-line change once the writer exists.

### Acceptance

- A bad Stripe signature produces a row with `status = 'error'` **and** the route still returns 401.
- The same provider event delivered twice produces **two** delivery rows, the second `status = 'duplicate'`, and one key row with `delivery_count = 2`.

---

## 5. E3 — Admin › Logs (four tabs)

**The route:** `/dashboard/admin/logs` — **the nav slot already exists** (a dead link today). The nav item is renamed from "Access Logs" to "Logs" to match the four tabs. **The nav stays at 14 groups.**

**The tabs:** Access · Webhooks · Payments · Calls — one filter bar (Agent · Account · Date · IP · Type), and **CSV/XLSX export on every tab**.

| Tab | Reads |
|---|---|
| **Access** | `app.access_logs` |
| **Webhooks** | `app.webhook_events` |
| **Payments** | the **canonical** `admin-finance.ts` money query — **not** a second money query — plus the checkout-captured customer IP (see below) |
| **Calls** | the canonical `calls-filters.ts` + `calls.findManyFiltered()` — **not** a second call query |

### The customer IP must be captured at checkout, not at the webhook

The webhook delivery IP is **the provider's server**, not the customer. Exporting it as "the customer's IP" would be a lie that a chargeback would expose. So:

- `app.payments` gains `ip_address`, `ip_source`, `ip_trusted` — captured at **checkout creation** from `clientIpDetails()`, protected by an immutability trigger.
- The three checkout routes write them: `src/app/api/v1/wallet/create-checkout`, `src/app/api/v1/wallet/agent/create-checkout`, `src/app/api/v1/agent-subscriptions/create-checkout`.
- The Payments export carries the **checkout** IP. The Webhooks tab carries the **delivery** IP, labelled as such. **They are never presented as the same thing.**

### Exports

`src/lib/csv.ts` (`csvCell()`, formula-injection safe) + the XLSX path, the existing **5,000-row cap**, and the `X-Export-Truncated` header — exactly the contract D5 established.

### Permissions

A new `logs` resource in `src/server/services/permission-data.ts`:

| Role | `logs` |
|---|---|
| admin | `["manage"]` |
| agent | **none** |
| publisher | **none** |

**Agency heads get no access to the log centre.** The logs contain IP addresses, device fingerprints and login history — that is not something an agency head needs to see about their own agency, and the whole point of an access log is that it is not self-reported.

---

## 6. E4 — Agent 360

**The route:** `/dashboard/agents/[id]` gains six tabs — **Overview · Calls · Payments · Access Logs · Webhooks · Compliance** — with the profile editing staying inside Overview.

**One screen, no navigation.** The client's words: *"what did this person do, from where, and what did it cost them."*

### The fraud dashboard

The risk signals are **derived**, never stored as mutable flags. A pure rules module (`src/domain/access-risk.ts`, not yet written) makes the thresholds deterministic and testable:

| Signal | Rule |
|---|---|
| **New IP** | an IP this agent has never used before |
| **Impossible travel** | two logins too close together for the distance |
| **Shared device** | the same device fingerprint across several agents |
| **Authentication burst** | repeated login failures, then a success |
| **Repeated webhook failure** | the agent's account hitting a failing webhook |

### The Compliance tab

Shows the evidence that **already exists** — the D6 consent events (`app.fee_consent_events`), the caller-reveal audit rows (`app.audit_logs`) — and an explicit **"identity verification is not configured"** state until G1 ships. It must not pretend a check happened that did not happen.

### Permissions

Agent 360 requires **`agents:manage`** (platform admin only) and resolves the agent **server-side** — it must never trust a caller-supplied agency id to scope the lookup.

---

## 7. E5 — Retention, purge and the storage guard

**The rule:** 180 days by default, configurable in System Settings (`app.system_settings`, key `logs.retention_days`).

### The daily worker (`src/worker/index.ts`)

1. **Create** the missing monthly partitions (a few ahead of now, so tomorrow never has to create one under load).
2. **Drop** the partitions that are entirely older than the retention window — dropping a partition is a metadata operation, not a million-row delete.
3. **Purge** the boundary partition (the one straddling the cut-off) through a narrowly scoped `SECURITY DEFINER` function with a transaction-local authorization guard — the same "the re-stitch announces itself" pattern migration 0088 uses.
4. **Storage monitor:** read `pg_total_relation_size` and emit an outbox alert at **70%** of a configured budget.

**PostgreSQL does not expose the host's free disk space**, so the percentage needs a **configured budget** (`logs.storage_budget_bytes`). Without it there is no denominator and the alert has no meaning.

**Append-only stays append-only.** A normal UPDATE, DELETE or TRUNCATE on the log tables remains impossible — only the purge function may delete, and only from the boundary partition.

---

## 8. Files

### Create

```
supabase/migrations/0081_access_logs.sql
supabase/migrations/0082_webhook_events.sql
src/server/services/access-log.ts
src/server/services/webhook-log.ts
src/server/services/admin-logs.ts
src/server/services/agent-360.ts
src/server/services/log-maintenance.ts
src/server/repositories/access-logs.ts
src/server/repositories/webhook-events.ts
src/domain/access-risk.ts
src/app/api/v1/admin/logs/route.ts
src/app/api/v1/admin/logs/export/route.ts
src/app/api/v1/admin/logs/storage/route.ts
src/app/api/v1/agents/[id]/360/route.ts
src/app/dashboard/admin/logs/page.tsx
src/app/dashboard/admin/logs/access-panel.tsx
src/app/dashboard/admin/logs/webhooks-panel.tsx
src/app/dashboard/admin/logs/payments-panel.tsx
src/app/dashboard/admin/logs/calls-panel.tsx
src/app/dashboard/admin/logs/storage-panel.tsx
scripts/verify-logs.mjs
```

### Modify

```
src/proxy.ts                              — the internal writer; no body-supplied IP
src/server/api-utils.ts                   — the final API status, duration and actor
src/app/api/auth/[...all]/route.ts        — login success/failure evidence
src/app/api/webhooks/stripe/route.ts      — the webhook writer
src/app/api/webhooks/retreaver/route.ts   — the webhook writer
src/server/repositories/payments.ts       — the immutable customer-IP columns
src/app/api/v1/wallet/create-checkout/route.ts
src/app/api/v1/wallet/agent/create-checkout/route.ts
src/app/api/v1/agent-subscriptions/create-checkout/route.ts
src/server/services/admin-finance.ts      — the payment IP export column
src/server/services/permission-data.ts    — the `logs` resource
src/app/dashboard/agents/[id]/page.tsx    — the six-tab host
src/app/dashboard/layout.tsx              — rename "Access Logs" → "Logs"; keep 14 groups
src/worker/index.ts                       — the partition, purge and storage worker
package.json                              — `verify:logs`
scripts/check-migrations.cjs              — RESERVED_VERSIONS drops "0081" and "0082"
scripts/lib/migration-markers.cjs         — the 0081 + 0082 applied markers
```

### Deleted (shipped in E1)

```
src/app/api/v1/access-log/route.ts        — the unauthenticated, client-IP-accepting route
```

---

## 9. The build order — four reviewable slices

| Slice | What | Why it is its own slice |
|---|---|---|
| **E1** | Access evidence (the table, the writer, the call sites) | The trust model — where the IP comes from — is the part that must be right. |
| **E2** | Webhook evidence (the table, the writer, Stripe + Retreaver) | The uniqueness conflict and the redaction rules are the hard part. |
| **E3 + E4** | Admin › Logs and Agent 360 | Both are read-only surfaces over E1 + E2. They can be built in parallel once E1/E2 land. |
| **E5** | Retention, purge and the storage guard | Last: it depends on the partitioned tables existing. |

**`verify:logs` is the mandatory gate** — it runs against a disposable database, injects a bad Stripe signature, asserts `status = 'error'`, exports a row and asserts the IP cell is present.

---

## 10. Tests

| Suite | What it proves |
|---|---|
| `access-log.test.ts` | The proxy and the API write; the IP comes from `clientIpDetails()` and never from the caller; the actor is attributed; the final status is recorded; **a failed or slow log write never blocks the request**. |
| `webhook-log.test.ts` | A bad signature → `status='error'`; a duplicate → two delivery rows and one key row with `delivery_count = 2`; the redaction is allowlist-based and size-capped; the raw payload and the signature are never stored. |
| `admin-logs.test.ts` | The four tabs read the canonical sources; the filters work; every tab exports. |
| `agent-360.test.ts` | The six tabs; the risk rules are pure and deterministic; a non-admin cannot reach it. |
| `log-maintenance.test.ts` | The purge drops an expired partition, purges the boundary partition, and refuses to touch the rest; the storage alert fires at 70%. |
| `access-risk.test.ts` | The fraud rules — new IP, impossible travel, shared device, burst, repeated failure. |

---

## 11. The Phase E gate

```
npm run typecheck          # 0 errors
npx vitest run             # green — baseline 1609 passed / 5 skipped / 179 files, never below
npm run build              # clean
npm run lint:ui            # not worse than the baseline
npm run audit:docs         # 0 broken references
npm run check:migrations   # PASS
npm run migrate:dry-run    # PASS
npm run verify:logs        # PASS — the disposable-DB gate
python scripts/graphify-update.py
```

**Phase E must not move a cent.** The four live money gates (`verify:money`, `verify:money:replay`, `verify:credits`, `verify:reconciliation`) are re-run after Phase E as well, one at a time.

---

## 12. The risks worth naming now

| Risk | Why it matters | What we do about it |
|---|---|---|
| **A forged IP** | An access log is worthless if the addresses can be chosen by the caller. The repo already has an unauthenticated route that accepts exactly that. | The route is **deleted**. The writer resolves the IP itself, records the source and the trust flag, and says `unknown` when it cannot trust one. |
| **A second source of truth** | `app.audit_logs` already holds the caller-reveal and admin-credit trail. | Phase E adds **new tables for new evidence**; it does not repurpose or duplicate `app.audit_logs`. |
| **A provider delivery IP mistaken for the customer's IP** | It would be wrong in a chargeback. | The customer IP is captured at **checkout**; the delivery IP is labelled as the delivery's. |
| **The purge deletes the wrong rows** | The logs are evidence. | Only a `SECURITY DEFINER` function may delete, only from the boundary partition, only inside the retention window. |
| **Logging slows the product down** | It runs on every request. | Fire-and-forget, skipped for static assets, and a test that proves a hung log write does not block the request. |
| **A regex redaction misses a field** | Provider payloads carry PII. | Allowlist-based redaction plus a size cap. A regex over a payload is not a privacy control. |

---

## 13. Explicit non-goals for Phase E

- **No Didit.** That is G1.
- **No second money query and no second call query.** The Payments and Calls tabs read the canonical services.
- **No agency-head access to the log centre.** The logs are platform evidence.
- **No change to the money paths.** The wallet, the ledger, the fee auto-charge and the reconciliation judge are Phase D's and are frozen.
- **No new nav group.** The Logs group already exists; Phase E fills the dead link.

---

## 14. E1 — the independent review, and what it changed

The independent review of E1 came back **FAIL** with **2 MAJOR + 3 MINOR + 1 NIT**. The resolver, the deleted route, the closed vocabulary and the database schema were all confirmed sound — the findings were about the write path's blast radius and the fingerprint.

### The two MAJORs

1. **The "fire-and-forget" write was not isolated from product traffic.** The writer started the insert without awaiting it, but it ran on the **shared** application pool (`src/server/db.ts`, `max: 20`). A hung insert occupies a connection until the server's `statement_timeout` (2 minutes) fires, so **twenty concurrent hung audit writes would hold every product connection for two minutes** and unrelated API queries would queue behind them. The test mocked the repository, so it proved only that the initiating handler did not await the promise — not that a hung write could not break the product.
   **Fixed:** the evidence write now uses a **dedicated, small, time-bounded pool** (`src/server/access-log-db.ts`): `max: 3`, `connectionTimeoutMillis: 2000`, `statement_timeout: 3000`, `query_timeout: 4000`. The failure mode is therefore **the evidence is lost, the product is not** — a dropped access row is a far smaller harm than a dead API. Proven live by `npm run verify:access-log`: with **all three** evidence connections held by hung writes, a **product query still completes** (323ms against a 1739ms baseline), and the hung write is killed by the pool's **own** timeout rather than the server's 2 minutes.
2. **The derived fingerprint could not support E4's shared-device signal.** The old value hashed `user-agent` + `accept-language` + `sec-ch-ua-platform`. That is a **cohort** identifier, not a device identifier: every Chrome-on-Windows English browser produces the same value, so "the same fingerprint across several agents" would have flagged ordinary unrelated users as sharing a device. It was also **unsalted**, so the small input space was enumerable by dictionary attack.
   **Fixed:** the fingerprint is now an **HMAC-SHA256 of a first-party device id** — 128 bits of *our* randomness, kept by the browser in an HttpOnly cookie (`cc_device_id`), keyed with a server secret (`DEVICE_FINGERPRINT_SECRET`). The header-derived value is **no longer stored at all**; the raw user agent is still recorded in its own column, so a human reviewer can see the browser profile without the table carrying a machine-wide pseudo-identifier. **If `DEVICE_FINGERPRINT_SECRET` is not configured, NO fingerprint is stored** — fail-closed, because a wrong fingerprint is worse than none: it would make E4's signal fire on unrelated users. The warning is emitted once so the misconfiguration is visible.
   **The spoofability is real and is stated here, not buried:** a user can copy the cookie to another browser, so a shared-device match is a **signal to review, never a verdict**. E4 must say so on the screen.

### The MINORs and the NIT

3. **The background work was not lifecycle-bound.** A detached promise is not guaranteed to finish when the response completes on a serverless runtime. **Fixed:** the Proxy now hands the write to **`event.waitUntil()`** and the Route Handlers to **`after()`** — the two hooks Next.js 16 documents for exactly this (`node_modules/next/dist/docs/.../proxy.md`, `.../after.md`). `after()` throws outside a request scope (a unit test, a script), so the service falls back to a detached promise rather than turning logging into a crash — and the failure stays visible.
4. **Several claimed behaviours were not actually proven by the tests.** **Fixed:** the suite now reads the login response **body** after the route call (so replacing `response.clone()` with `response.json()` would fail), submits an **email** in the failed-login test (so "without guessing the actor" is actually exercised), covers the **rate-limit rejection** path, and asserts an `AppError`'s status **and** its `errors` array survive the `apiHandler` restructuring. The forged-field test is renamed to say what it proves: the forged value is **not reachable through the public contract** — the route deletion plus the resolver's validation are the real anti-forgery proof.
5. **The canonical resolver could discard a valid configured address.** `clientIpDetails` chose the first non-empty candidate *before* comparing it with `TRUSTED_PROXY_HEADER`, so with `x-real-ip` configured and an `x-forwarded-for` also present the result was `unknown` even though the configured header held a valid address. **Fixed:** the candidate whose source **is** the configured header wins. This loses evidence, never accepts a forged one — and an address from an unconfigured header is still refused.
6. **The TRUNCATE guard covered the parent, not the partitions.** PostgreSQL clones **row** triggers to a partition but **not statement** triggers, so `TRUNCATE app.access_logs_2027_03` by the owner bypassed the guard while every check against the parent still looked healthy. **Fixed:** migration 0081 now installs the guard on **every partition** as well (read from the catalog, so it covers the partitions E5 creates later — E5 must apply the same guard when it creates a partition), and the file was re-applied to the live database. Proven live: `TRUNCATE` on the parent **and** on a partition are both rejected.
7. **NIT — the repository typed `event` as `string`.** The shared `AccessEvent` type now closes that boundary, so an invalid value cannot compile at the lower layer either.
8. **NIT — the plan said migration 0081 would be applied after the review.** It was applied before, and this line is corrected.

### The new live gate

`npm run verify:access-log` (**33 checks**) now proves E1 against the real database: the catalog, the partition-level guards, the write and the closed vocabulary, and the **pool isolation**.

---

## 15. Where this plan lives

| File | What it holds |
|---|---|
| **this file** | The full Phase E build plan. |
| `docs/WORKPLAN.md` → "Phase E" | The live queue: the task table, the gate, the effort. |
| `docs/PROGRESS.md` | The append-only log — one line per slice as it ships. |
| `docs/plans/PLAN_PHASE_G_DEFERRED_INTEGRATIONS_2026-12-16.md` | The Phase G plan (which owns Didit). |
