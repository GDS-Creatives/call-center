# Full QA Sweep — 2026-12-23

**Scope:** every page in `src/app` (89 page files incl. dynamic), every API route (186 route files), every role
(admin, agent, publisher), public + auth flows, leads/closed-sale use cases, Didit identity integration, and
review of the 375px mobile layouts. **No money was moved** (ledger 16 rows / 316,360 cents before and after).

## What was tested

### Pages (Playwright against the live dev server on :30001)
- **Public (19 routes):** `/`, `/about`, `/blog`, `/contact`, `/faq`, `/how-it-works`, `/pricing`, `/privacy`,
  `/terms`, `/testimonials`, `/why-choose-us`, `/login`, `/register`, `/forgot-password`, `/reset-password`,
  `/verify`, `/setup`, `/dev/ui`, `/t/unknown` (404 expected). Every route has one `h1` (except utility
  `/setup`), no crash text, no horizontal overflow at 1280 or 375.
- **Admin:** `/dashboard` → `/dashboard/admin`, all `/dashboard/admin/*` pages (agencies, agency detail,
  agents/new, calendar redirect, closed-sales, cms, compliance, dispositions, disputes, fees redirect, logs,
  payments, plans, publishers, reconciliation, revenue, settings, skills redirect to products, support, users),
  plus all shared pages (calls, call detail, campaigns, campaign detail/new, closed-sales, leads/[id],
  membership(+detail), notifications, onboarding, reports, scripts, settings subpages, support, take-calls,
  tutorials, wallet/ledger/agent/invoices/invoice detail, identity, feature-requests, affiliate, agents detail).
- **Agent:** all agent-facing surfaces + tabs: home, take-calls, calls (+leads/recordings tabs), call detail,
  agent-campaigns, reports, closed-sales, wallet/agent, subscriptions, scripts, tutorials, notifications,
  support, settings, feature-requests, identity, onboarding, affiliate, membership, settings/products, calls tabs.
- **Publisher:** overview, calls, campaigns, payouts, settings, notifications, support, tutorials, reports; plus
  redirects for `/dashboard/settings`, `/dashboard/admin` and `/dashboard/calls`.
- **Mobile 375px:** public + all role key pages — **0 horizontal overflow**, 0 crashes, 0 5xx.

### APIs (real HTTP with admin / temp agent / temp publisher sessions + unauthenticated)
- **124 GET endpoints × 4 modes** (unauth, admin, agent, publisher = 496 requests): **0 5xx / 0 network failures**.
  - unauth GET: protected routes rejected 401/403; the only 2xx non-auth routes are intended surfaces
    (`/api/v1/health`, `/api/v1/cms`, `/api/v1/public/*`, `/api/v1/realtime/url`, `/api/v1/signup/preferences`,
    telephony GET, etc.).
  - admin GET: 124/124 non-5xx; intentionally missing sample rows returned clean 404s; expected 400 validation
    messages for missing `tab`/`view`.
  - agent/publisher GET: role matrix enforced (agent: 71×200, 39×403, 13×404, 1×401; publisher:
    34×200, 89×403, 1×401) — **0 5xx**.
- **109 mutating endpoints called unauthenticated** (`POST/PUT/PATCH/DELETE` with `{}`): **all 109 returned 401**.
  Public/webhook/telephony routes were excluded from blind mutation.
- **Reports:** all 5 tabs (`overview`, `calls`, `revenue`, `agents`, `publishers`) JSON + CSV/XLSX export at 30d and 90d;
  UI tab switching, 90-day range select, CSV/XLSX downloads, URL state all pass.
- **Logs:** Access / Webhooks / Payments / Calls tabs + CSV exports; UI tab switching and `logs-type=login_failure`
  filter verified (18 rows, request carries `type=login_failure`).
- **Calls:** filters, 90d export, Calls API, tabs All Calls / Leads / Recordings, search (`?q=555`), CSV download.
- **Leads & Closed Sale:** create lead (admin API), assign, tag add/list/delete, note add/list, agent read own
  lead, agent closed-sale → 200 `QA closed an FE policy with AP`, no timestamp in response, lead → `converted`,
  duplicate → 409, foreign lead → 403, leaderboard/feed update, public proof stays empty until opt-in, money
  conserved. Test lead and rows cleaned.
- **Public forms/API:** `POST /api/v1/public/leads` (200, duplicate 409, invalid 422; DB row `contact_form`),
  `POST /api/v1/public/contact` (201, invalid 422), rows cleaned.
- **Auth:** admin/agent/publisher logins 200; wrong password 401; logout via UI works; role redirects verified.

### Closed Sale / Showcase use cases (live)
- Admin showcase: create showcase agent → create showcase sale (`Jordan closed an FE policy with AP`) →
  feed, public `/register` card, side notice + dismiss, remove → gone from public + feed. Test rows cleaned.
- Real Closed Sale: record from admin page (toast, feed, leaderboard) and agent's own lead (API), duplicate 409,
  foreign lead 403, no timestamp anywhere, public proof stays empty when agent has not opted in.
- Agent showcase opt-in UI: Include me → shown, badge "Opted in"; Remove me → reverted; API reflects false.
- Agent home renders (`Good morning, QA.`), identity page shows the disabled/unconfigured notice.

### Phone OTP / SMS verification (live gates)
- `/verify-phone` page renders at 1280 and 375 (single h1 “Verify your phone”, phone input, no overflow, 0 5xx).
- API gates: unauth `status`/`send`/`verify` all 401; invalid phone / international phone → 400 with clear copy;
  invalid code format → 400; status returns `{verified:false, phoneE164:null, sendsRemaining:3}`.
- Valid E.164 `+15551234567` with `TELNYX_MESSAGING_FROM` unset → fails closed **503** (“SMS phone verification is
  not yet configured”), creates the verification row as `send_failed`, wrong code → 400 with
  `Attempts remaining: 4`, status reflects `sendsRemaining: 2`. Temp row cleaned.
- **Not executed:** real SMS delivery / inbound Telnyx webhook — blocked by B0 (10DLC registration/client EIN data)
  and no `TELNYX_MESSAGING_FROM` sender; `PHONE_VERIFICATION_REQUIRED` is unset (gate OFF). Unit suite covers
  issuance, hashing, expiry, attempts, rate limits and webhook handling.

### Didit (real sandbox flow + app gates)
- `.env.local` holds the client-provided sandbox key + workflow ID (local only, uncommitted).
- **Provider direct:** `GET /v3/workflows/` → 200, 5 workflows, **Basic KYC** found; direct session create → `verify.didit.me`, `Not Started`.
- **Full in-app flow on a local prod server (`:30002`) with `IDENTITY_VERIFICATION_ENABLED=true`:**
  - Admin `PUT /api/v1/settings/identity-verification` (enabled true, workflow id, temp webhook secret) → `effective_enabled: true`, key masked
    (`••••••••3Nio`), no secret leak; `GET` mirrors the view.
  - Agent `GET /api/v1/me/identity` before → `not_configured / verification_disabled`; **`POST /api/v1/me/identity/session` → 200**
    with real Didit URL; identity row created `pending`; agent read → `pending / provider_pending`; **Admin Compliance queue showed the
    pending verification** with agent + agency; unauth → 401; admin (no agent profile) → 403.
  - **Hosted Didit page opened in Chromium** (`verify.didit.me`, 6× HTTP 200): “Sandbox. No real checks run.” → chose test result
    **Approved (Happy path)** → “Continue on this computer” → sample **Spain National ID card** front/back → ID processed → Step 2
    selfie camera screen reached. Liveness selfie was **not completed** in headless Chromium (no real face/camera), which is the
    only UI-only remainder in a real user flow.
  - **Signed `status.updated` webhook** (HMAC-SHA256 canonical JSON `X-Signature-V2` + `X-Timestamp`, temp secret) to
    `POST /api/webhooks/didit` → **200**; verdict row became **approved** with **redacted decision only** (feature names,
    environment, workflow version, warnings count — tested payload contained `document_number: SHOULD_NOT_BE_STORED` and
    `first_name/last_name` and **none were stored**); an older `Declined` event was accepted 200 but **ignored** (ordering guard);
    no-signature → **401**, bad signature → **401**, stale timestamp → **400**; admin session → **403**; agent `/api/v1/me/setup`
    `identity_status: approved`; compliance queue emptied.
  - **Agent `/dashboard/identity`** (30002, real browser): “Identity verified **approved** — You can go live once your other setup
    steps are complete”, 1280 + 375, no overflow, 0 × 5xx; **Admin `/dashboard/admin/compliance`** shows “Nothing waiting for
    review”; **Admin `/dashboard/admin/settings`** shows “Compliance — Identity verification (didit.me) … Active, Deployment flag
    IDENTITY_VERIFICATION_ENABLED is ON”.
- **Not executed:** an actual callback *from Didit's servers* to the app — localhost is not a public webhook destination and the client's
  Didit workflow webhook URL/secret is not configured yet; the signed callback was replayed exactly as Didit signs it. Also
  `DIDIT_WEBHOOK_SECRET` is still unset in `.env.local`; the production go-live must set it + the Didit console webhook URL.
- **Test cleanup:** temp agent/user/membership/session/settings/identity row deleted (users 25, agents 20, identity_verifications 0,
  identity settings 0); the 12 Didit `webhook_events` rows remain because that table is **append-only by design** (they are legitimate
  signed/unsigned delivery evidence).

### Known non-bugs / notes
- `/dashboard/admin/calendar` intentionally redirects to `/dashboard/admin` (retired).
- `/dashboard/settings/members` and `/phone-numbers` intentionally redirect admins to `/dashboard/settings`
  (agency screens); head/agent views exist.
- First load of the agent home can take ~10s on this remote DB (sequential ~1.5s RTT fetches) — functional, no crash.
- Admin `/dashboard/identity` shows the expected "Agent profile not found" notice (admins have no agent profile;
  identity lives in the agent nav).
- Dev server process needs restart to pick up the newly restored Didit env (it was started before the restore);
  the fresh build will read it at runtime. `DIDIT_WEBHOOK_SECRET` is still unset.

## Findings fixed in this sweep
1. **`/dashboard/settings/products` 500 (duplicate product seeding).** The page compared `final_expense` against the
   live `final-expense` slug and re-POSTed "Final Expense" → unique name violation. Fixed with normalised slug
   comparison (`products-seed.ts`), and `POST /api/v1/skills` now returns **409** (not 500) on duplicate name/slug.
   Regression tests: `products-seed.test.ts` (2), `skills/route.test.ts` (3).
2. **Admin lead routes mis-scoped cross-agency.** `scopeFor` returned the admin's own membership agency instead of
   platform-wide; admin GET/PATCH/DELETE 404'd on leads from another agency; lead notes/tags/timeline used the
   admin's agency instead of the lead's agency; admin lead export was narrowed to the admin's agency; admin lead
   create ignored the requested `agency_id`; assignment notice used the admin's scope instead of the lead's agency.
   Fixed all leads routes + child routes; regression tests `leads/[id]/route.test.ts` (2) and updated
   `assign-notify.test.ts`; live admin cross-agency lead test passes (create, get, notes, tags, PATCH, agent
   read, own-lead closed sale, cleanup).
3. **Compact `+1` E.164 phone rejected by OTP.** `normalizeUsPhoneE164` rejected `+15551234567` (“Only US and
   Canada mobile numbers”) because of an overly strict `+1` lookahead; only spaced `+1 555 …` worked. Fixed and
   added compact/11-digit cases to `phone-otp.test.ts`; live OTP send/verify flow re-verified.
- **Legal docs confirmed live:** `/privacy` (21,642 chars) and `/terms` (24,972 chars) render with **Leads MKTG LLC**
  and the **2026-12-22** effective date.

## Test data cleanup
- Deleted temp QA users (4), sessions (14), accounts (4), agent/membership/publisher rows; restored counts:
  users 25, agents 20, publishers 5, leads 1, closed_sales 0, showcase_sales 0, showcase_agents 0,
  showcase_social_proof 0, closed-sale feed notices 0; ledger 16 rows / 316,360 cents unchanged.
- Didit flow temp agent/user/membership/identity row and temp settings row removed; 12 append-only `webhook_events`
  rows remain as delivery evidence (delete blocked by the table's append-only trigger by design).

## Final gate
- `tsc --noEmit` 0 errors
- `npx vitest run` — **251 files, 2376 passed, 5 skipped, 0 failed**
- `npm run build` — clean (206 pages)
- `npm run lint:ui` — PASS (47/47, per-file gate)
- `npm run audit:docs` — PASS (42 markdown files, 0 broken refs)
- `npm run check:migrations` — PASS (96 files, 0001→0099)
- Live gates (run during this QA pass, rolled back): `verify:money` 40/40, `verify:money:replay` 42/42,
  `verify:credits` 43/43, `verify:reconciliation` 29/29 — money untouched (16 rows / 316,360 cents).
