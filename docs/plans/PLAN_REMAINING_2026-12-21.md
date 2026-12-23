# Plan — what is left (2026-12-21)

> **Update 2026-12-23:** Phase F (F2–F7), public content, the UI/mobile refresh, the full QA sweep and Didit sandbox flow testing are **complete**. What is left is **deploy**, **B0 (SMS/10DLC)**, **D6 rollout**, **Didit production go-live settings**, and **Phase G (G2–G6)**. Current status: `docs/reports/STATUS_REPORT_2026-12-23.md`. The original plan below is kept as the historical 2026-12-21 record.

**State now (at 2026-12-21):** **47/55 core tasks done (85%)**. 8 core tasks remain — **F2–F7** (build), **B0** and **D6 rollout** (client-blocked). Phase G is 1/6 (G1 shipped); G2–G6 are deferred until after Phase F.
**Also left, outside the task count:** five public pages still show "Content coming soon", the live deployment is behind the repo, and the second plan (`PLAN_UI_REFRESH_2026-12-21.md`) covers the dashboard + about/contact fresh look.

---

## 1. The sequence (what to do, in order)

### Wave 1 — unblocked: build now

| # | Item | Why now | Size |
|---|---|---|---|
| 1 | **UI refresh — dashboard + about + contact** (`PLAN_UI_REFRESH_2026-12-21.md`) | The user asked for a fresh, usable, organised dashboard. Do it BEFORE F3/F4/F5 so those validate the new layout, not the old one. | ~3–4 d |
| 2 | **F2 — training video + completion** | Small; fixes the gate that ticks itself when no tutorials exist. | ~0.5 d |
| 3 | **F3 — empty states + copy** | Shared primitives; converts bare "No data" to icon + copy + CTA; banned-strings test. | ~0.5 d |
| 4 | **F4 — 375px mobile pass** | Done AFTER the refresh so it validates the new layout; Command, Calls, Wallet, Reports at 375/768/1280. | ~0.75 d |
| 5 | **F5 — per-file lint gate + inline style sweep** | Make `lint:ui` fail per file; zero inline styles on every touched file. | ~0.5 d |
| 6 | **F6 — Closed Sale** | Leaderboard + feed + toast + admin/agent entry paths. **No timestamp anywhere.** | ~1.5 d |
| 7 | **F7 — marketing showcase** | Admin showcase sales, 3-field announcement, public social proof with opt-in, admin-created showcase agent. | ~1.5 d |
| 8 | **Public content** | `/pricing`, `/how-it-works`, `/why-choose-us`, `/testimonials`, `/faq` CMS content + remaining `© 2025` on `(auth)/layout`. | ~0.5 d + client copy |
| 9 | **Deploy** | Live site is behind the repo (`/dashboard/admin/logs` and `/dashboard/admin/compliance` 404). | ~0.25 d |

### Wave 2 — client-blocked (as soon as the client answers)

| # | Item | Blocked on | Then |
|---|---|---|---|
| 10 | **D6 rollout — fee auto-charge** | Client **B1** (approve the Privacy Policy) + **B6** (whose wallet pays) | Set `FEE_CONSENT_POLICY_VERSION` to the approved version + `FEE_CONSENT_POLICY_APPROVED = true` → run `verify:fee-autocharge` to **42/42** (currently refused with 2 preconditions) → run the **rollout preflight** (legacy status-only `charged` fees, invoice-attached fees) → enable `FEE_AGENT_WALLET_DEBIT_ENABLED`, then `FEE_AUTOCHARGE_SWEEP_ENABLED` |
| 11 | **B0 — 10DLC SMS OTP** | Client EIN, legal name, registered address, 3 sample SMS + Telnyx access | Register brand + `2FA` campaign + number → staging run-through of the signup → OTP flow |
| 12 | **G2 — PandaDoc e-sign gate** | PandaDoc API key, template, agreement + **D2** (do agency admins sign too?) | Build the gate before card entry + the signature record (0094) |
| 13 | **G3 / G4 / G5** | Pixel ID + CAPI token (G3); GHL key + location (G4); DID budget (G5) | Build as each credential arrives (can go in parallel) |
| 14 | **G6 — evidence trail** | G2 + E1 + E4 (all shipped once G2 lands) | Read three existing tables; no migration |

---

## 2. Each remaining item — what "done" means

### F2 — training video on Command
- **Defect:** `trainingDone = tutorialCount === 0 || completed >= total` → an agency with no tutorials reports training complete.
- Fix: zero published tutorials = **"not started"**, copy says the agency has not published training yet.
- Command page gets the training video surface; progress recorded via `app.tutorial_progress` (`/api/v1/tutorials/[id]/progress` already persists it); completing marks **setup step 4** done (`setup-card.tsx`); `setup-status.ts` keeps the one definition of "training done". `required` stays badge-only.
- **Done:** no-tutorial state is not "done"; completing the video flips step 4; tests.

### F3 — empty states and copy
- `src/components/empty-state.tsx` gains an **icon** prop; `DataTable` default empty = shared `EmptyState` with icon + CTA; `reports-charts.tsx` empty states are real; Command / Calls / Wallet converted.
- **Done:** no bare "No data" string anywhere in dashboard TSX; a test walks the TSX for the banned strings.

### F4 — mobile pass (375px)
- Browser pass on Command, Calls, Wallet, Reports at 375 / 768 / 1280.
- **Done:** no horizontal scroll on the four surfaces at 375; FilterBar collapses to a sheet; every tap target ≥ 44px.

### F5 — per-file lint gate + inline-style sweep
- `scripts/lint-ui.mjs` fails on a **per-file** regression (not only the aggregate baseline).
- **Done:** every Phase F/touched file has zero inline styles; `reports/page.tsx` fixed; gate fails a per-file regression in a test.

### F6 — Closed Sale (the largest F item)
- The existing `sold` disposition is the Closed contract; it gains **product (policy type)**, **carrier**, **sale timestamp** (recorded, never displayed).
- Entry paths: **admin entry**, **lead status change**, **agent-recorded sale** (own leads only).
- Notification feed via the existing outbox (exactly-once, visible to every agent next login) + **toast** + **side notification** rendered from exactly three fields: *"John closed an FE policy with AP"*.
- **Leaderboard**: ranks by count of closed sales; **no timestamp column / time filter / relative time**; ties broken by name; the basis is stated on the surface.
- **Done:** leaderboard has no timestamp; announcement tested to contain only the three fields (a lead with phone/name/notes produces none of them); the money paths are untouched.

### F7 — Closed Sale marketing showcase
- **F7-a** admin-added **showcase sale** (structured: agent, policy type, carrier — never free text), flagged showcase and **excluded from money, conversion and closed-sale counts**.
- **F7-b** the shared side notification (the 3-field formatter).
- **F7-c** **public sign-up social proof** — reads one denormalised projection (3 display fields + opt-in flag), **first name only, no timestamp**, a real agent appears **only with explicit opt-in**, removable on request.
- **F7-d** admin can create a **showcase agent** and put them on the showcase.
- **Done:** the acceptance list in the Phase F plan §8b.

### Public content + deploy
- Write CMS content for the five pages (they read CMS sections currently `active=false` — `/faq` = `faq`, `/testimonials` = `testimonials`, `/why-choose-us` now owns its own slug, `/pricing` and `/how-it-works` need their own content/slugs or static copy).
- Fix the remaining `© 2025` in `src/app/(auth)/layout.tsx`.
- **Deploy** the current build so `/dashboard/admin/logs` + `/dashboard/admin/compliance` exist live; then re-run the browser check.

### D6 rollout — the exact switch sequence
1. Client approves the Privacy Policy (B1) → the approved version is set in `FEE_CONSENT_POLICY_VERSION` (today `2026-12-15-draft`; the CMS publishes `2026-12-19`) and `FEE_CONSENT_POLICY_APPROVED = true`; B6 decides the payer (recommended: the agent's wallet).
2. `npm run verify:fee-autocharge` → **42/42**.
3. The **rollout preflight**: report legacy status-only `charged` fees + fees already attached to a pending agency invoice, resolve with an operator.
4. Enable `FEE_AGENT_WALLET_DEBIT_ENABLED=true` → verify a manual charge; then `FEE_AUTOCHARGE_SWEEP_ENABLED=true`.
5. Re-run all live gates (one at a time).

### B0 — 10DLC
- Client sends EIN, exact legal name, registered address, 3 sample SMS + Telnyx access.
- Register brand → register the `2FA` campaign (the privacy/terms URLs are ready: `https://coveragecalls.com/privacy`, `https://coveragecalls.com/terms`; the **opt-in workflow image URL** still comes from the client) → assign the number → staging run-through.

---

## 3. The definition of done for the whole remainder

- `tsc --noEmit` 0 · `vitest` green (baseline never drops) · `build` clean · `lint:ui` PASS (per-file) · `audit:docs` 0 broken · `check:migrations` PASS · all live gates one at a time (money 40/40, replay 42/42, credits 43/43, reconciliation 29/29, consent-rls 53/53, access-log 33/33, webhook-log 64/64, admin-logs 35/35, agent-360 44/44; fee-autocharge 42/42 once B1 lands).
- Every phase gets an independent review; every FAIL is closed at source with a regression test.
- **No money moves** in F2–F7 or the UI refresh. **No timestamp** anywhere in the Closed Sale surfaces. **No real agent's name** on the public page without opt-in.
