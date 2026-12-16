# Coverage Calls Platform — Progress Report (Phases 0 → B)

**Report date:** 2026-12-10
**Repo:** `C:\Users\jaisi\Documents\GDS Creatives\call-center`
**Scope:** Phase 0 (design system) → Phase A (declutter) **complete**; Phase B (signup + first-run) **in progress**
**Source of truth for the queue:** `docs/WORKPLAN.md` · `ROADMAP.md`
**Append-only session log:** `docs/PROGRESS.md`

---

## 1. Executive summary

The platform cleanup is **four phases complete** (0, 0.8, 0.9, A) and **Phase B is code-complete** — every task (B1–B5) is built, tested and browser-verified. Only **B0** remains, and it is an external registration that needs client paperwork, not code.

| Phase | Name | Status |
|---|---|---|
| 0 | Design System | ✅ Complete |
| 0.8 | Codemod + theme hardening | ✅ Complete |
| 0.9 | Calls infinite-loop fix + sidebar declutter + light/dark hardening | ✅ Complete |
| A | Declutter (nav, wallet, signup, caller-ID, logs) | ✅ Complete |
| **B** | **Signup + first-run** | **✅ B1–B5 complete & verified · 🔴 B0 blocked on client 10DLC data** |
| C | Calls Hub | ⏸️ Not started — next |
| D | Money | ⏸️ Not started |
| E | Logs & Agent 360 | ⏸️ Not started |
| F | Reports + Polish | ⏸️ Not started |
| G | Deferred integrations (Didit, PandaDoc, Meta, GHL, publisher provisioning) | ⏸️ After F |

**Working tree:** 114 tracked files changed (+11,882 / −7,617) plus 58 new files. **Nothing is committed** — all work is uncommitted in the working tree.

**This session specifically** fixed **7 real defects** that were live in the app, three of which crashed or bricked a feature outright (details in §4).

---

## 2. Verification gate

Per the project rule, no phase passes until typecheck, tests, build and `lint:ui` are all green.

### 2.1 Gate history

| Date | `tsc --noEmit` | `vitest run` | `next build` | `lint:ui` |
|---|---|---|---|---|
| 2026-12-09 23:40 (Phase 0.9 close) | 0 errors | **1021 passed / 5 skipped / 141 files** | clean | PASS — inline 255 / 266 |
| 2026-12-10 (Phase B, after B2+B3+B4+B5 landed) | 0 errors | **1071 passed / 5 skipped / 148 files** | — | PASS — inline 254 / 266 |
| **2026-12-10 (final, after B1 closed)** | **0 errors** | **1085 passed / 5 skipped / 149 files** | **clean** | **PASS — inline 254 / 266** |

> **Baseline floor: 1021 passed / 5 skipped / 141 files.** It must never drop below this.

### 2.2 Final gate (2026-12-10)

**All four checks green. No failures.**

| Check | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | ✅ **0 errors** |
| Tests | `npm run test -- --run` | ✅ **1085 passed / 5 skipped / 0 failed — 149 files** |
| Production build | `npm run build` | ✅ **clean** (180 static pages, 0 errors) |
| UI gate | `npm run lint:ui` | ✅ **PASS** — inline styles **254** ≤ baseline 266, 0 failures |
| Migrations | `node scripts/run-migrations.cjs --dry-run` | ✅ **"No pending migrations — schema_migrations is up to date."** |

Raw test-runner summary:

```
Test Files  149 passed (149)
     Tests  1085 passed | 5 skipped (1090)
  Duration  15.71s
```

> Baseline floor was **1021 passed / 5 skipped / 141 files**. The tree now sits **+64 tests / +8 files** above it with **zero** failures.

Build output confirms both new auth routes ship:

```
├ ○ /register
├ ○ /register/products
├ ○ /verify
├ ○ /verify-phone
```

**Total gate history**

| Date | `tsc` | `vitest` | `build` | `lint:ui` |
|---|---|---|---|---|
| 2026-12-09 23:40 (Phase 0.9 close) | 0 errors | 1021 / 5 skipped / 141 files | clean | PASS — inline 255 |
| 2026-12-10 (B2–B5 landed) | 0 errors | 1071 / 5 skipped / 148 files | — | PASS — inline 254 |
| **2026-12-10 (B1 closed — FINAL)** | **0 errors** | **1085 / 5 skipped / 149 files** | **clean** | **PASS — inline 254** |

### 2.3 `lint:ui` detail (current)

```
✅ Inline styles: 254 (baseline: 266)
✅ No hardcoded hex/rgba in dashboard TSX
✅ No text below 13px in dashboard TSX
✅ No text below 13px in console CSS
✅ No text below 13px in shared components
✅ No nested Card primitives
✅ Page budget respected (≤4 cards per page)

✅ lint:ui PASSED (0 failures)
```

The 13px floor applies to **TSX and CSS** in the console. Public marketing surfaces (`src/app/homepage.css`, `ab2.module.css`, `site-footer.tsx`, `src/components/landing/**`) are explicitly out of scope.

---

## 3. What was built, by phase

### Phase 0 — Design System ✅

`src/styles/tokens.css` — 13–32px type scale, 4px spacing scale, 3 radii (`--radius-card` / `--radius-input` / `--radius-pill`), 2 shadows, dark + light themes.

9 primitives in `src/components/ui/`: `card`, `badge`, `tabs`, `filter-bar`, `form-field`, `nav-item`, `sidebar`, `page-header`, `stat-card`, `theme-toggle`.
`/dev/ui` gallery route renders every primitive and every state on one screen.
`scripts/lint-ui.mjs` + `lint-ui-baseline.json` enforce the gate in CI.

### Phase 0.8 — Codemod + theme hardening ✅

- AST codemod: **1,588** static inline-style attributes → **438** utility rules. Inline styles **1,899 → 255**.
- **236** hardcoded colour literals centralised into `src/lib/ui-colors.ts`.
- Theme-aware surface tokens (`--surface-card`, `--surface-card-flat`, `--surface-inset`, `--surface-overlay`, `--surface-scrim`, `--capsule-bg`, `--dropdown-bg`, `--avatar-bg`) defined for **both** themes.
- Server-side role redirect for `/dashboard` (admin → `/dashboard/admin`, publisher → `/dashboard/publisher`) — no "Redirecting to…" flash.

### Phase 0.9 — Calls infinite-loop + sidebar declutter + light/dark ✅

**The infinite render loop** was the single worst bug in the codebase: `/dashboard/calls` fired **19 RSC requests in 4 seconds** because three separate effects each wrote to the URL.

- New pure module `src/app/dashboard/calls/url-state.ts` (`CallsTab`, `MANAGED_KEYS`, `managedForTab`, `managedQueryFor`, `buildQuery`, `sameQuery`, `tabFromQuery`) + `url-state.test.ts` (**25 tests**).
- Exactly **one** `router.replace` writer remains; tab triggers only call `setActiveTab`.
- Namespaced query params: `q`/`state`/`page`, `lq`/`lstatus`/`lsource`/`lagent`/`lstart`/`lend`/`lpage`, `rq`/`rpage`. `tab` is absent for the default "all" tab.
- Measured live: **19 → 1** RSC request. Sidebar Leads click = 1 RSC. All→Leads→Recordings→All = 4 requests. Filter persistence intact. 0 console errors.

**Sidebar declutter:** admin "Calls" group reduced to a single `Calls` entry (the in-page tabs own Leads/Recordings). One rail, one logo, one section label.

**Light/dark defects fixed:** `.input`/`.select`/`.textarea` dark-only backgrounds → `--surface-inset`; `.select option` → `--dropdown-bg`; placeholder colour → `--muted`; the triplicated `.badge` rule consolidated to one base + 4 semantic variants; `.tabs` given `align-items:flex-start` + `flex-wrap:wrap` and `.tab-content` `flex:1 0 100%` (tab triggers had grown to **1,235px tall**).

**Radius-token regression** fixed: `--radius-sm`/`--radius-md`/`--radius-lg` → `--radius-input`/`--radius-card`/`--radius-pill` across 4 CSS files + 4 dashboard TSX files.

### Phase A — Declutter ✅

Nav arrays rebuilt + 302 redirect map. Leads and Recordings merged into Calls tabs. `campaign-updates/` deleted. Pool Wallet removed. Skills → **Products** (`agents.skills` stores NAMES, not slugs). Book Call nav removed (route kept). Fees removed from the admin Payments nav (route kept). Legacy `leads/page.tsx` + `recordings/page.tsx` deleted with 302s; `leads/[id]/page.tsx` kept with 3 back-navs repointed.

### Phase B — Signup + first-run 🟡

#### B2 — `GET /api/v1/me/setup` ✅

`src/app/api/v1/me/setup/route.ts` + `src/server/services/setup-status.ts` (+ tests).

Contract (decision D-28):

```jsonc
{
  "agent_id": "uuid | null",
  "identity_status": "not_required",   // Didit is Phase G — never blocks go-live
  "approval_status": "string | null",
  "wallet_balance_cents": 0,            // DERIVED, never a stored column
  "wallet_funded": false,
  "onboarding_booked": false,
  "training_done": false,
  "can_go_live": false,
  "blockers": [],
  "products": [],
  "licensed_states": []
}
```

Wallet balance is derived from `walletEntries.sumEffectiveByAgent(agent.id)` — **no `wallet_balance` column was added**. `can_go_live` is exactly `blockers.length === 0`, and `blockers` is the exact array from `onlineBlockers(agent.id)`.

**Live-verified** against a real agent: `agent_id: b9dafac5-…`, `approval_status: "pending"`, `blockers: ["awaiting admin approval (status: pending)"]`, `training_done: true`. Against an admin with no agent: the null-agent shape, HTTP 200 (not 404).

#### B3 — "Getting set up" card ✅

`src/components/ui/setup-card.tsx` + `setup-card.module.css` + `setup-card.test.ts` (**8 tests**).

Five rows: **Identity** (neutral, "Not required" — does not block go-live), **Wallet** (done / "Add funds"), **Onboarding call** (done / "Book your onboarding call"), **Training** (done / "Watch training"), **Go live** (Ready / Locked + the API's blockers as bullets).

Degrades gracefully: a non-OK response is never parsed, malformed JSON is caught, network failures are caught — the card renders "Setup status is unavailable" and the dashboard keeps working. **Live-verified** rendering all 5 rows with real blockers.

#### B4 — Onboarding-call `<Sheet>` + DB persistence ✅

This replaced a **fake** feature: the booking state was a `localStorage` key (`cc-onboarding-booked`) plus a manual "I've booked my call" button, so the Setup card could never flip.

- **New** `supabase/migrations/0085_onboarding_bookings_agent_link.sql`
- **New** `src/server/services/onboarding-bookings.ts` (+ tests)
- Rewrote `src/app/api/v1/onboarding/bookings/route.ts` and `[id]/route.ts`
- Rewrote `src/app/dashboard/onboarding/page.tsx`
- Rewrote `src/components/ui/sheet.tsx` (the primitive was broken — see §4.6)

**Migration 0085:** `agent_id` made nullable; added `user_id text`, `ghl_event_id text`, `booked_via text` (`internal`|`ghl`), `notes text`; a partial unique index on `ghl_event_id`; a **partial unique index enforcing one active booking per user** (`WHERE status IN ('pending','confirmed')`); and a seed of **30 global onboarding slots** (10 weekdays × 3 slots: 09:00, 11:00, 14:00, capacity 5, idempotent via `NOT EXISTS`). The seed lives in a migration because the admin calendar page was retired, so `app.onboarding_slots` would otherwise always be empty.

**The "no membership yet" gotcha is solved.** A fresh signup has no membership and no agency, and the old API hard-required a membership — so the feature was unreachable exactly where it was needed. Resolution order is now: membership → user id → **still create the booking** with `agent_id = NULL` and `user_id` set. The booking is returned, cancelled, and counted by setup status through `user_id`.

**The `<Sheet>` primitive was rebuilt** — it previously had 6 inline styles, a hardcoded `rgba(0,0,0,0.4)` backdrop, an **undefined `var(--panel)`** (so the panel had no background at all), no ESC-close, no focus trap, no `role="dialog"`, no body scroll lock, and a bare `×` with no accessible name. It now has: `role="dialog"` + `aria-modal` + `aria-labelledby`, ESC close, a wrapped focus trap, focus restoration to the opener, body scroll lock with correct restore, drag-out-safe backdrop dismissal, a Lucide `X` with `aria-label="Close"`, responsive width, reduced-motion support, and **zero inline styles**. The a11y logic lives in pure helpers (`sheet-a11y.ts`, 8 tests) because the repo has no jsdom.

**Live-verified end-to-end** as a membership-less agent: 30 slots rendered with correct weekday-only dates → clicking a slot opens the `<Sheet>` (focus moves inside, body locked) → confirming creates a real `pending` booking with the note → **`/api/v1/me/setup` flips `onboarding_booked` to `true`** → cancelling sets the booking to `cancelled` and flips it back to `false`.

#### B5 — SMS phone OTP ✅

**New** `supabase/migrations/0084_phone_verifications.sql`, `src/domain/providers/sms.ts`, `src/domain/providers/telnyx-messaging.ts` (+ tests), `src/server/services/phone-otp.ts` (+ tests), `src/server/validate/phone-otp.ts`, three API routes, the Telnyx webhook route (+ tests), and `src/app/(auth)/verify-phone/`.

**Security properties (all enforced in code, not by convention):**

| Property | Implementation |
|---|---|
| Raw code never stored | Only an HMAC-SHA256 hex digest is written to `code_hash` |
| Raw code never logged | Logs carry only provider message id, status, error code and a **redacted** destination (`+1******6543`) |
| 6 digits | `crypto.randomInt(100_000, 1_000_000)` — uniform, excludes the upper bound |
| 10-minute expiry | `expires_at`, checked under a row lock using the **database's** clock |
| 5 attempts | `attempts`/`max_attempts`; the 6th attempt fails even with the correct code |
| 3 sends / rolling hour | Redis/in-memory limiter **plus** an authoritative DB row count, both serialised by `pg_advisory_xact_lock` so concurrent requests cannot race past 3 |
| No double-send on timeout | The code is minted **once** per record; a provider failure keeps the row (so the attempt still counts) and never mints a second code |
| Constant-time compare | `crypto.timingSafeEqual` with a length guard |
| Webhook authenticity | Ed25519 over `timestamp + "|" + EXACT RAW BODY`, 5-minute tolerance, 32-byte key / 64-byte signature checks, verified **before** `JSON.parse` |
| Webhook idempotency | `app.telnyx_messaging_events.event_id` is `UNIQUE`; a repeat is a no-op; terminal `delivered`/`delivery_failed`/`delivery_unconfirmed` can never regress to `sent` |

**Provider isolation:** `src/domain/providers/sms.ts` defines the provider-agnostic interface; `telnyx-messaging.ts` is the only file that imports the SDK. A dedicated client is built with **`maxRetries: 0`** and a **10-second** timeout — the SDK defaults (2 retries, 60s) are dangerous for OTP because a retry can deliver two different codes. Telnyx's ambiguous `40300` is disambiguated by the error `detail` text.

**Fail-closed:** with no `TELNYX_API_KEY` / sender / profile the adapter throws a clear configuration error; the API returns 503 and the screen shows it in its `role="alert"` region. **Live-verified:** an international number is rejected with 400 *"Only US and Canada mobile numbers are supported."*

**Dashboard gate:** `src/app/dashboard/page.tsx` redirects unverified agents to `/verify-phone`, controlled by `PHONE_VERIFICATION_REQUIRED` which **defaults to OFF** so existing seeded agents are not locked out when it ships.

**Admin visibility:** the admin Users list now shows a "Verified" / "Not verified" indicator driven by `"user".phone_verified_at`.

#### B1 — Two-step signup ✅

Flow: `register` (Step 1 — account + required terms checkbox) → `register/products` (Step 2 — dynamic product list from `GET /api/v1/skills`, licensed states as an **optional** multi-select, ≥1 product required) → `/verify`.

The selection is stashed in `localStorage.pending_signup_preferences` with exactly the shape `{ products, states, email, savedAt }` and applied via `ensureAgentProfile()` when the deferred pending agent row is created. Products are stored as **NAMES** (`"Final Expense"`, `"Medicare"`, `"ACA"`) because `agents.skills` stores names, not slugs. A source dropdown is **deferred** — there is no `source` column and none was added.

**New files:** `src/server/services/agent-onboarding.ts` (+ `agent-onboarding.test.ts`, **13 tests**), `src/app/api/v1/signup/preferences/route.ts`, `src/app/(auth)/register/products/page.tsx`.

**Modified:** `src/app/(auth)/register/page.tsx` (Step 1), `src/app/api/v1/agents/auto-create/route.ts`, `src/app/dashboard/layout.tsx` (auto-create block only), `src/styles/auth.css`, `src/server/validate.ts` (additive only).

**Behavioural guarantees:**
- Step 1 refuses to submit without the Terms & Privacy tick — enforced in the handler **before any network call**, with a `role="alert"` error and `aria-invalid` / `aria-describedby` on the checkbox.
- Step 2 refuses to continue with zero products — inline `role="alert"` error, **no network call**. Licensed states stay optional (all 50 + DC, with a search filter).
- The product list is **never hardcoded** — it is fetched from `GET /api/v1/skills`. Because that route is auth-guarded and Step 2 runs *before* email verification, a public `GET /api/v1/signup/preferences` returns the identical default-active rows in the identical envelope as a fallback.
- **One write path.** `ensureAgentProfileForUser()` is shared by the preferences route and `auto-create`. It prefers a membership-scoped agent, else adopts the caller's **own** pending row, else creates a pending row with `agency_id: null` — it never lands in an arbitrary agency and never creates a second pending row. Products/states merge by union, so re-applying is a no-op.
- Products are validated against the live catalogue (`assertValidSkills`) and states against `US_STATE_CODES`; an unknown value raises a `ValidationError` rather than being silently written.
- The localStorage copy is dropped if it is missing, malformed, older than 24 hours, or was made for a different account. It is removed **only after the server confirms** the row.

**Live-verified in the browser:** Step 1 blocks submission without the terms tick (correct message, stays on `/register`); Step 2 blocks Continue with no product ("Select at least one product you sell."); selecting Medicare + Final Expense + TX writes exactly `{products:["Medicare","Final Expense"], states:["TX"], email:"…", savedAt:<epoch ms>}` and routes to `/verify`.

---

## 4. Bugs found and fixed

Seven defects were live in the app. Three of them broke a feature outright.

### 4.1 `<Badge>` never received its semantic tint — **app-wide**

`src/components/ui/badge.tsx` emitted `badge--${variant}` (double dash) while `src/styles/components.css` defines `.badge-${variant}` (single dash). **The classes never matched**, so no badge in the application ever got its background/border tint. The component hid the bug with an inline `style={{ color }}` that pinned the text to the raw hue token and left the chip untinted.

**Fix:** single-dash classes, CSS now owns the colour, the inline style removed (baseline 255 → 254), `error→danger` / `blue→info` / `amber→warning` mapped to the canonical stylesheet names, and a token-derived `.badge-purple` added (`color-mix` against `--acid`, no new hardcoded literal). The duplicate `blue`/`amber` rows were removed from the `/dev/ui` gallery since they rendered identically to `info`/`warning`.

**Proof:** computed styles for all 6 badges in **both** themes — e.g. dark Success = `rgba(34,197,94,0.12)` bg / `rgb(110,231,183)` text; light Error = `rgba(239,68,68,0.12)` bg / `rgb(154,52,18)` text.

### 4.2 Sidebar logo rendered as an illegible smudge

`/images/coveragecallsfinal.png` is a full lockup **including a tagline**. Squeezed to 26px in the rail the tagline rendered as overlapping text — this is the artefact visible in the client's screenshots.

**Fix (CSS only, to avoid a `layout.tsx` conflict with B1):** the square favicon mark + a crisp 15px "Coverage Calls" wordmark via `::after`; the banner stays full-size on marketing surfaces where it is legible. **Proof:** computed styles show `full = display:none`, `mark = 26×26 block`, `::after` content `"Coverage Calls"` at 15px Inter.

### 4.3 `/dashboard/onboarding` **crashed the whole page** — Postgres `date` serialised as a timezone-shifted instant

`app.onboarding_slots.date` is a Postgres `date` (no time component), but the driver returns it as a JS `Date`, serialising to `"2026-12-09T18:30:00.000Z"` for the **10th** (server is UTC+5:30). The page did `value.split("-").map(Number)` → `Number("09T18:30:00.000Z")` = **NaN** → `new Date(NaN)` → `RangeError: Invalid time value`, taking the entire page down with the Next.js runtime error overlay.

**Fix — two layers:**
- API: `to_char(s.date, 'YYYY-MM-DD') AS date` (and `start_time::text` / `end_time::text`) in both the slots route and the bookings service, so a calendar day is never timezone-shifted.
- Client: `parseLocalDate` now slices to the first 10 characters and guards `NaN`; `formatDate` degrades to "Date to be confirmed" instead of throwing.

**Proof:** the API now returns `"date": "2026-12-10"`; the page renders *"Thursday, December 10, 2026"*, *"Friday, December 11, 2026"*, *"Monday, December 14, 2026"* — weekends correctly skipped — 30 slots, 0 invalid dates, no error banner.

> **Pattern to watch:** any other API in this repo that returns a bare Postgres `date` column has the same latent defect. `to_char(...)` is the correct fix.

### 4.4 Migration 0085 failed and rolled back — invalid Postgres overload

The seed used `generate_series(CURRENT_DATE, CURRENT_DATE + 13, 1)`. Postgres has **no `generate_series(date, date, integer)` overload**, so the migration failed with `function generate_series(date, date, integer) does not exist` and the runner rolled the whole file back.

**Fix:** `generate_series(0, 13) AS days(day_offset)` with `CURRENT_DATE + days.day_offset`, and the `EXTRACT(ISODOW …)` / `NOT EXISTS` predicates adjusted to match. Both 0084 and 0085 then applied cleanly (12 statements each).

### 4.5 `/verify-phone` bounced logged-in users to `/dashboard` — redirect-loop risk

`isAuthPath()` used a bare `pathname.startsWith(p)`, so `"/verify-phone".startsWith("/verify")` was **true** and the logged-in agent was redirected away from the verification screen. With the dashboard gate enabled this would have deadlocked: `/dashboard → /verify-phone → /dashboard`.

**Fix:** `isAuthPath` is now **segment-aware** (`pathname === p || pathname.startsWith(`${p}/`)`), plus a new `sessionRequiredPaths = ["/verify-phone"]` list that requires a session but is **never** bounced. `/register/products` remains correctly covered by the `/register` prefix under the new matching.

**Proof:** `/verify-phone` now renders for a logged-in agent ("Mobile number" label, "Send code" button).

### 4.6 `<Sheet>` had an undefined CSS variable — the panel had **no background**

`sheet.tsx` used `background: "var(--panel)"`, but `--panel` is not defined in `tokens.css`. An undefined custom property with no fallback resolves to the initial value, so the sheet panel was **transparent**. Combined with a hardcoded `rgba(0,0,0,0.4)` backdrop, no ESC-close, no focus trap and 6 inline styles, the primitive failed its own Phase 0 spec. Fixed in §3 under B4.

### 4.7 The Telnyx SDK was statically imported into every `/dashboard` render

B5's dashboard gate imported `phone-otp` at module scope, which pulls in the **entire Telnyx SDK and the database pool** on every dashboard request — including for admins, publishers, and for agents while the gate is disabled. It also made `dashboard/page.test.ts` time out at 5s per test.

**Fix:** the service is now loaded with a dynamic `import()` **inside** the gate branch, so it is only loaded when the gate actually fires; the routing test also mocks the module for hermeticity.

**Proof:** `dashboard/page.test.ts` went from timing out to **4/4 passing in 1.24s**.

---

## 5. Test ledger

### New test files added in Phase B

| File | Tests | Covers |
|---|---|---|
| `src/server/services/setup-status.test.ts` | 8 | null agent, pending approval, funded/approved/live, pinned `identity_status`, derived balance, training states, booking states |
| `src/components/ui/setup-card.test.ts` | 8 | 5-row mapping, neutral identity, currency formatting, CTAs, locked blockers, malformed envelopes |
| `src/server/services/phone-otp.test.ts` | 10 | 6-digit code, never stored plaintext, 10-min expiry, 5-attempt cap, 3/hr throttle, provider failure keeps the record, E.164 normalisation, timing-safe compare |
| `src/domain/providers/telnyx-messaging.test.ts` | 10 | `maxRetries: 0` + short timeout, error mapping, `40300` ambiguity, Ed25519 verification (bad signature / stale timestamp / valid / raw-body requirement) |
| `src/app/api/webhooks/telnyx/messaging/route.test.ts` | 3 | idempotent finalized events, no `delivered → sent` regression, unknown event acknowledged |
| `src/domain/providers/telnyx.integration.test.ts` | 6 (5 skipped) | live Telnyx calls — skipped without `TELNYX_API_KEY` |
| `src/components/ui/sheet-a11y.test.ts` | 8 | focus wrap forward/backward, single element, Escape, non-Escape keys, backdrop identity |
| `src/server/services/onboarding-bookings.test.ts` | 4 | duplicate slot → 409, over-capacity → 409, second active booking → 409, agent-less booking created with `agent_id = NULL` |
| `src/server/services/agent-onboarding.test.ts` | 13 | client: reads stored selection, posts product NAMES, states default empty, missing/malformed/expired → graceful, foreign-account rejected, keeps local copy when no session yet · server: pending row for membership-less signup, never a second pending row, prefers membership-scoped agent, adopts pending row on later agency join, idempotent, rejects unknown products/states · validation: terms required, ≥1 product required, states optional |

### Cumulative

| Milestone | Passed | Skipped | Files |
|---|---|---|---|
| Before this session | 1021 | 5 | 141 |
| Phase 0.9 close | 1021 | 5 | 141 |
| After B2 + B3 | 1036 | 5 | 143 |
| After B4 + B5 | 1071 | 5 | 148 |
| **Final (after B1 closed)** | **1085** | **5** | **149** |

Earlier phases added: `src/app/dashboard/calls/url-state.test.ts` (25), `src/app/dashboard/page.test.ts` (4), `src/server/services/boss.test.ts` (5).

---

## 6. Migrations

| Migration | Name | Status |
|---|---|---|
| 0078–0083 | reserved (running_balance, backfill_pool_drop, calls_search_columns, access_logs, webhook_events, identity_verifications) | not yet created |
| **0084** | `phone_verifications` | ✅ **applied** (12 statements) |
| **0085** | `onboarding_bookings_agent_link` | ✅ **applied** (12 statements) |

`node scripts/run-migrations.cjs --dry-run` → **"No pending migrations — schema_migrations is up to date."**

---

## 7. Live browser verification

Verified against the real dev server on `http://localhost:30001` as `agent.viewer@coveragecalls.com` (which has **no membership** — the case that used to make these features unreachable).

| Check | Result |
|---|---|
| `/api/v1/me/setup` (agent) | 200 — real `agent_id`, `approval_status: "pending"`, blockers, `training_done: true` |
| `/api/v1/me/setup` (no agent) | 200 — null-agent shape, not 404 |
| "Getting set up" card | 5 rows render with real blockers and CTAs |
| Onboarding slots | 30 slots, correct weekday-only dates, no invalid dates |
| `<Sheet>` open | `role=dialog`, `aria-modal`, focus inside, body scroll locked, real token background, 0 inline styles |
| `<Sheet>` ESC | Closes, scroll restored, focus returns to the opener |
| Booking create | 201 — booking persisted with `agent_id` **and** `user_id`, note saved |
| Setup card after booking | `onboarding_booked: true` ✅ |
| Booking cancel | `cancelled` — `onboarding_booked` back to `false`, slot list returns ✅ |
| `/verify-phone` (logged in) | Renders — not bounced ✅ |
| Phone send — international | 400 "Only US and Canada mobile numbers are supported." ✅ |
| Signup Step 1 — no terms tick | Blocked, clear `role="alert"` message, stays on `/register` ✅ |
| Signup Step 2 — product list | Fetched from `GET /api/v1/skills` (not hardcoded) — Final Expense, Medicare ✅ |
| Signup Step 2 — licensed states | 50 states + DC, optional multi-select, search filter ✅ |
| Signup Step 2 — no product | Blocked: "Select at least one product you sell." ✅ |
| Signup Step 2 — Continue | Writes `{products, states, email, savedAt}` → routes to `/verify` ✅ |
| Badge variants (dark + light) | All 6 render correct tint / border / text ✅ |
| Sidebar logo | Favicon mark + 15px wordmark, banner hidden ✅ |

---

## 8. What is left

### 8.1 Phase B — remaining

| ID | Task | Status |
|---|---|---|
| **B1** | Two-step signup + `ensureAgentProfile()` | ✅ **Done & verified** — 13 new tests; browser-verified Step 1 → Step 2 → `/verify` |
| **B2–B5** | Setup endpoint, Getting-set-up card, onboarding booking + Sheet, SMS OTP | ✅ **Done & verified** |
| **B0** | 10DLC: confirm/create brand, register the `2FA` campaign, assign a local number | 🔴 **BLOCKED — needs client data**: EIN, exact legal business name, registered address, 3 sample OTP SMS texts. Telnyx portal access also required. |
| — | Live SMS delivery test (AT&T / T-Mobile / Verizon) | 🔴 Blocked by B0 |
| — | Full new-agent staging run: signup → email → SMS OTP → dashboard → book call → add funds → go live | 🔴 Blocked by B0 |

Everything else in Phase B (B1, B2, B3, B4, B5) is **code-complete and verified**.

### 8.2 Phases C → F — not started

| Phase | Items | Notes |
|---|---|---|
| **C — Calls Hub** | C1 9 filters + joins (0080), C2 filter bar + saved views, C3 3 tabs, C4 `callerRevealFor({privileged})` + audit, C5 export respects filters, C6 inline recording player, C7 billable/non-billable Caller ID → wallet deduction | 🔴 **C7 blocked**: caller-ID reveal rate (campaign bid vs fixed price) and the insufficient-balance behaviour are unanswered |
| **D — Money** | D1 `wallet_entries.running_balance` (0078), D2 pool→`manual_adjustment` + drop `agency_wallets` (0079), D3 admin Credits, D4 agent running balance, D5 Payments tabs, D6 per-agency plan default, D7 reconciliation view, D8 14-day auto-lock | 🔴 **D6/D8 blocked**: fees auto-charge vs hide; auto-lock unlock (auto-on-funding vs manual) |
| **E — Logs & Agent 360** | E1 access logs (0081), E2 webhook events (0082), E3 admin Logs 4 tabs, E4 Agent 360 six tabs + fraud dashboard, E5 180-day purge + storage guard | Not started |
| **F — Reports + Polish** | F1 Reports 5 tabs, F2 training video, F3 empty-state/copy pass, F4 mobile 375px pass, F5 final `lint:ui` sweep to zero inline styles, F6 Closed Sale toast + notification + admin entry | 🔴 **F6 blocked**: shape of a Closed Sale and its marketing output |

### 8.3 Phase G — deferred integrations (after F only)

G1 Didit identity verification + Compliance queue · G2 PandaDoc e-sign gate · G3 Meta Pixel / CAPI · G4 GoHighLevel signup workflow · G5 publisher provisioning (Retreaver + Telnyx DID + tracking link) · G6 agreement evidence trail.

Each G item must sit behind its own flag and must never block or roll back Phases 0–F. **Didit is the reason `identity_status` is pinned to `"not_required"`** and never appears as a go-live blocker until G1 ships.

### 8.4 Open client questions

| # | Question | Blocks |
|---|---|---|
| 1 | Caller-ID reveal rate — campaign bid or fixed price? If the wallet is short: block, or allow negative? | C7 |
| 2 | Auto-lock unlock — automatic on funding, or manual admin? | D8 |
| 3 | Closed Sale entry — a new sale (agent + premium + carrier) or a status change on an existing lead? What marketing output? | F6 |
| 4 | Fees tab — auto-charge on plan start, or hide? | D6 |
| 5 | Publisher DIDs — buy per publisher on demand (~$1.10/number/mo) or pre-buy a pool? | G5 |
| 6 | PandaDoc — template, API key, and who signs (agent only, or agency admin too)? | G2 |
| 7 | 10DLC — EIN, exact legal business name, registered address, 3 sample OTP SMS texts | **B0** |

---

## 9. Risks and flags

1. **⚠️ Unapproved global config change.** A worker added `"shell": "C:\\Windows\\System32\\cmd.exe"` to `C:\Users\jaisi\.config\opencode\opencode.jsonc` — **outside the repo, and not requested**. It changes the shell for every OpenCode session on this machine. PowerShell cmdlets now fail with "not recognized". **This should be reviewed and probably reverted.**
2. **⚠️ The shell strips the final double-quote from every command.** `findstr /n /c:"foo" file` becomes `findstr /n /c:"foo file` → silent false negative; `node -e "code"` fails with "Unterminated string constant". This produced several false "file does not exist" conclusions before it was diagnosed. A workaround helper lives at `C:\Users\jaisi\AppData\Local\Temp\opencode\find.cjs`.
3. **⚠️ The built-in `grep` and `glob` tools are returning false negatives** on this host (they report "No matches found" for patterns that definitely exist). Do not trust them without corroboration.
4. **Provider HTTP 429s kill workers mid-task.** One worker (B3) died before writing any files; B1 went silent for over an hour and was only revived by an explicit status request. **Write files first, verify afterwards.**
5. **The dev server dies after its timeout.** It is restarted with `npm run dev` (port **30001**, not 3000). Redis/Docker are absent, so realtime socket events are disabled and pg-boss errors are logged rather than fatal.
6. **Postgres `date` columns are timezone-shifted when returned raw.** Any API returning a bare `date` column has the same latent defect as §4.3 — use `to_char(...)`.
7. **Two outstanding localStomage-era assumptions** are gone, but other dashboard features still use `localStorage` for unrelated state; only the onboarding booking flow was converted.
8. **Nothing is committed.** 114 files + 58 new files are sitting uncommitted. A commit should be made before the next large change.

---

## 10. How to re-verify

```bash
cd "C:\Users\jaisi\Documents\GDS Creatives\call-center"

npm run typecheck          # must be 0 errors
npm run test -- --run      # must be >= 1021 passed / 5 skipped / 141 files, 0 failures
npm run build              # must be clean
npm run lint:ui            # must PASS, inline styles <= 266

node scripts/run-migrations.cjs --dry-run   # must report no pending migrations
node scripts/check-migrations.cjs           # schema consistency
```

Manual smoke path (dev server on **:30001**):

1. Sign in as `agent.viewer@coveragecalls.com` / `Agent@12345`.
2. `/dashboard` — the "Getting set up" card shows 5 rows with real blockers.
3. `/dashboard/onboarding` — 30 slots grouped by date; click one → `<Sheet>` → confirm → the Setup card flips to "Onboarding call: Done"; cancel → it flips back.
4. `/verify-phone` — reachable while logged in; sending a code fails closed with the "not yet configured" message (correct until B0 lands).
5. `/dev/ui` — the primitive gallery; check the Badge row in **both** themes.
6. The sidebar brand shows the square mark + "Coverage Calls" wordmark.

---

## 11. Documentation cleanup (2026-12-10)

The docs folder had accumulated stale one-off files and an index that pointed at **seven files which no longer existed**. Cleaned up:

**Deleted (3):**
- `docs/CLIENT_MESSAGE_2026-12-07.md` — a one-off client message that had already been sent and was superseded by `docs/client/CLIENT_UPDATE_2026-12-10.md`.
- `docs/DEVELOPMENT_PLAN_2026-12-03.md` — a second task-level roadmap whose status header still said *"Phase 0 can start immediately"*. It duplicated `docs/WORKPLAN.md`, which was already declared the live workplan. Having two "source of truth" plan docs is how work gets duplicated or skipped.
- `docs/research/retreaver-research-simple.md` — a plain-language duplicate of `docs/research/retreaver-research.md` that also linked to a non-existent `docs/build-plan.md`.

**Repaired:** `docs/README.md` had been listing 7 missing files (`MANUAL_TEST_FLOW.md`, `CLIENT_TESTING_GUIDE.md`, `CLIENT_TUTORIAL_ROADMAP.md`, `CLIENT_VIDEO_TUTORIAL.md`, `plans/RTB_MARKETPLACE_AND_CMS_PLAN.md`, `plans/StateWiseRouting.md`, `plans/script-framework-extracted.txt`). It is now rewritten as an accurate index of the 11 files that actually exist, with a "removed" ledger explaining where each deleted file went.

**References updated** in `docs/WORKPLAN.md`, `docs/client/CLIENT_REPLIES_REPORT_2026-12-07.md`, `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` and this report. `docs/PROGRESS.md` was **not** rewritten — it is append-only, so its older mentions are a historical record, not a broken link.

**Files remaining in `docs/` (as of 2026-12-11, after the folder reorganisation):**

| File | Role |
|---|---|
| `docs/README.md` | Index |
| `docs/WORKPLAN.md` | Live workplan (queue + gates + open questions) |
| `docs/PROGRESS.md` | Append-only session log |
| `client/CLIENT_UPDATE_2026-12-10.md` | Client-facing update (plain language) |
| `client/CLIENT_DECISIONS_2026-12-10.md` | Client's 2026-12-10 answers as implementation contracts |
| `client/CLIENT_REPLIES_REPORT_2026-12-07.md` | Client decision record |
| `client/CLIENT_HANDOVER_GUIDE.md` | Platform handover |
| `client/US_OTP_VERIFICATION_CLIENT_NOTE.md` | 10DLC input for B0 |
| `reports/PHASE_B_PROGRESS_REPORT.md` | This report (technical) |
| `plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` | Master spec |
| `plans/script-framework-extracted.txt` | Raw client script-framework extraction |
| `research/retreaver-research.md` | Retreaver research (feeds G5) |
| `research/ringelo-research.md` | Competitive reference |

> **2026-12-11 update:** the docs folder was reorganised into `client/`, `plans/`, `reports/` and `research/`.
> The five client-facing docs moved to `client/`, this report moved to `reports/`. Every reference across
> the repo was rewritten to the new paths.

---

## 12. Related documents

| File | Purpose |
|---|---|
| `docs/WORKPLAN.md` | Phase-by-phase task table, test gates, open questions |
| `ROADMAP.md` | Older lifecycle roadmap (Aug–Sep 2026); history, not the active queue |
| `docs/PROGRESS.md` | Append-only session log (every phase/batch entry) |
| `docs/plans/PLAN_CLIENT_FEEDBACK_V2_2026-12-02.md` | Master spec |
| `docs/client/CLIENT_REPLIES_REPORT_2026-12-07.md` | What the client approved, what ships now vs Phase G |
| `docs/client/CLIENT_UPDATE_2026-12-10.md` | Plain-language client update (Phases 0–B) |
| `docs/client/US_OTP_VERIFICATION_CLIENT_NOTE.md` | The 10DLC / OTP client note (B0 input) |
| `C:\Users\jaisi\.opencode-memory\call-center\PHASE_B_MAP.md` | Phase B reality map (10 implementation gotchas) |
| `C:\Users\jaisi\.opencode-memory\call-center\TELNYX_MESSAGING_RESEARCH.md` | Telnyx API + SDK research (487 lines, high confidence) |
