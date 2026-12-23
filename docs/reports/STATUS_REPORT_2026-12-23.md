# Coverage Calls — Status Report — 23 December 2026

**Bottom line:** **53 of 55 core tasks are done (96%)**. Phase F is complete, the full QA sweep and a real Didit sandbox flow test are done, and the updated client Privacy Policy and Terms (effective 2026-12-22) are live in the CMS. The only core items still open are the two that need client input: **B0 (SMS OTP / 10DLC)** and **D6 rollout (fee auto-charge consent)**. The live server also still needs a deploy to pick up the latest code.

---

## 1. What is done (latest first)

### Shipped in this release cycle
- **Phase F — Reports + Polish (F1–F7) — complete**
  - **F1 Reports:** five tabs (Overview / Calls / Revenue / Agents / Publishers), URL state, filters, CSV/XLSX exports from the same service the screen uses, admin export fixed, agent/publisher scope enforced, 5,000-row cap.
  - **F2 Training:** Command page training surface; zero published tutorials shows “Not started” (never “done”); completion marks setup step 4.
  - **F3 Empty states:** shared `EmptyState` across tables and charts; no bare “No data” text.
  - **F4 Mobile:** browser-checked at 375/768/1280 across Command, Calls, Wallet, Reports, Closed Sales, Logs, Compliance and public routes.
  - **F5 Lint gate:** per-file inline-style baseline enforced; total inline styles **47/47**; admin Command at 0.
  - **F6 Closed Sales:** migration **0099** applied (`closed_sales`, `showcase_*`, `closed_sale.closed` feed); admin entry, lead-status path, and agent-own-lead path; lead marked converted atomically; exactly-once announcement; side notification + feed + toast; leaderboard ranked by count with ties by name; **no timestamp anywhere**; no money movement.
  - **F7 Marketing showcase:** admin-created showcase agents and showcase sales (structured fields only, no free text); excluded from real counts/conversion/money; per-agent self opt-in/out; public sign-up social proof projection (active + opted-in only, first name + policy type + carrier only); removal takes effect immediately.
- **Public content:** `/pricing`, `/how-it-works`, `/testimonials` rewritten; FAQ and Why Choose Us live from CMS; FAQ page has its own single `h1`; auth copyright updated to 2026.
- **UI refresh + mobile** (`c5ad9a3`): shared PageHeader / SectionHeader / StatCard / Badge / DataTable / EmptyState vocabulary; regrouped sidebars (agent: Workspace/Money/Resources/Account; admin: Command/People/Operations/Money/System); mobile 68px icon rail; Caller ID input fixed; clipped Logs dropdown fixed; hero/footer CTA alignment fixed; single `h1` on public routes.
- **Client legal docs:** `Privacy Policy` and `Terms of Service` (effective **2026-12-22**, entity **Leads MKTG LLC**) fetched, normalised, stored in `docs/legal/`, and published to the CMS. Live `/privacy` and `/terms` render both documents (21,642 and 24,972 characters).
- **QA sweep fixes:** product seeding 500 fixed (`/dashboard/settings/products`, duplicate product now 409 not 500); admin lead cross-agency scope/export/notification fixed; compact `+1` E.164 phone accepted by OTP.
- **QA artefacts:** `docs/reports/QA_FULL_SWEEP_2026-12-23.md` (all pages/APIs/roles/use cases), `docs/reports/PLATFORM_FLOW_AND_DASHBOARDS_2026-12-23.md` (how the system and the three dashboards work), `docs/client/CLIENT_TESTING_GUIDE_2026-12-23.md` (simple client test steps).

### Earlier completed phases
- **Phases 0 / 0.8 / A / C / E** complete (design system, codemod, declutter, calls hub incl. buffer caller-ID charge, logs + Agent 360).
- **Phase B** B1–B5 code complete and verified; **B0 (SMS/10DLC)** blocked on client data.
- **Phase D** D1–D5, D7, D8 done; **D6 slice 1** done; **D6 slice 2** code-complete and reviewed, rollout waiting on client B1/B6.
- **Phase G** G1 (Didit identity verification + Compliance queue + Settings toggle) shipped; G2–G6 deferred.

---

## 2. Verification evidence (latest run)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run` | **251 files, 2376 passed, 5 skipped, 0 failed** |
| `npm run build` | **clean — 206 pages** |
| `npm run lint:ui` | **PASS — 47/47 inline styles; per-file gate pass** |
| `npm run audit:docs` | **PASS — 0 broken references** |
| `npm run check:migrations` | **PASS — 96 files, 0001 → 0099 recorded** |
| Live money gates (one at a time, rolled back) | `verify:money` 40/40 · `verify:money:replay` 42/42 · `verify:credits` 43/43 · `verify:reconciliation` 29/29 |
| QA sweep | 89 page files, 124 GET APIs × 4 auth modes, 109 unauth mutation guards, reports/logs/calls/leads/closed-sale/OTP use cases — **0 × 5xx** |
| Didit real sandbox flow | Session created via app → hosted `verify.didit.me` sandbox flow through sample ID document → signed `status.updated` webhook → verdict `approved` (redacted only) → agent identity page + admin settings verified in browser |
| Money state | **16 ledger rows / 316,360 cents**, unchanged by tests |

---

## 3. What is left

### A. Blocked on client input (the 2 remaining core tasks)

| Item | What we need from client | What remains on our side once received |
|---|---|---|
| **B0 — SMS OTP** | EIN, exact legal business name, registered business address, 3 sample SMS messages, Telnyx account access (10DLC brand + campaign + sending number) | Set `TELNYX_MESSAGING_FROM`, optional `TELNYX_MESSAGING_PROFILE_ID`, Telnyx messaging webhook `https://coveragecalls.com/api/webhooks/telnyx/messaging`, optional `PHONE_OTP_HASH_SECRET`, `PHONE_VERIFICATION_REQUIRED=true`; deploy/restart; run live OTP test. Code is built and unit-tested; valid send currently fails closed with 503 because no sender is configured. |
| **D6 — fee auto-charge rollout** | B1: approve the privacy-policy version for fee consent — note the **published privacy is now `2026-12-22`**, while the server-approved fee policy version is still `2026-12-15-draft` and `FEE_CONSENT_POLICY_APPROVED=false`. B6: confirm the fee is debited from the **agent’s own wallet** (recommended; current auto-charge debit path). | Set the approved fee policy version + approval flag, run `verify:fee-autocharge` (42 checks), rollout preflight, then turn on `FEE_AGENT_WALLET_DEBIT_ENABLED` / `FEE_AUTOCHARGE_SWEEP_ENABLED`. Both flags stay OFF until then; 0 fees charged. |

### B. Deploy (ops, outside the 55-task count)
- Local `main` is ahead of `origin/main` and the production VPS is behind the repo.
- Deploy sequence: pull the latest code → `npm run migrate` → `npm run build` → restart web/worker/gateway → open `/api/v1/health` (must show no `migrations_pending`).
- Then the live site will have `/dashboard/admin/logs`, `/dashboard/admin/compliance`, the refreshed UI, public pages, Closed Sales/showcase, and the privacy/terms versions.

### C. Didit production go-live (after deploy)
- Sandbox key + workflow verified locally; real flow tested (see report).
- Production checklist: set `IDENTITY_VERIFICATION_ENABLED=true`; turn **Admin → System Settings → Compliance → Identity verification** ON; decide `require_before_go_live`; set the Didit console webhook URL to `https://coveragecalls.com/api/webhooks/didit` and configure `DIDIT_WEBHOOK_SECRET` (or save the secret in Settings — encrypted); confirm the production key/workflow (currently local sandbox key/workflow `Basic KYC`); restart; run one real user verification and confirm the webhook lands in Logs → Webhooks and Compliance queue.
- Current `.env.local` has the sandbox key + workflow id (uncommitted). `DIDIT_WEBHOOK_SECRET` is not set yet.

### D. Deployment settings / small client confirmations
- **C1:** `TRUSTED_PROXY_HEADER` (e.g. `x-forwarded-for`) — better audit IP accuracy.
- **C2:** `DEVICE_FINGERPRINT_SECRET` (32+ chars) — enables shared-device risk signal.
- **B4:** plain-language confirmation of caller-ID charge wording (feature built & live).
- **B5:** optional allocation choice (current default: leave with agency).

### E. Phase G — deferred integrations (mostly build work, not just config)
| Task | What is left |
|---|---|
| **G2 PandaDoc e-sign** | Needs API key, template ID, agreement document, and decision whether agency admins also sign. **Build required (~3 dev-days)**; hard gate before card entry. |
| **G3 Meta Pixel / CAPI** | Needs Pixel ID, CAPI token, test event code + cookie-consent decision (D7). **Not built yet (~1.5 dev-days).** |
| **G4 GoHighLevel signup workflow** | Needs API key + location ID. **Not built yet (~2 dev-days)** — `agent.created` + licensed states sync. (Onboarding booking embed exists separately.) |
| **G5 Publisher provisioning** | Needs DID budget decision (D1/D5). **Not built yet (~4 dev-days).** |
| **G6 Agreement evidence trail** | Depends on G2 + E1 + E4. |

---

## 4. Key links
- Full QA results: `docs/reports/QA_FULL_SWEEP_2026-12-23.md`
- Flow + three-dashboards diagrams: `docs/reports/PLATFORM_FLOW_AND_DASHBOARDS_2026-12-23.md`
- Client testing guide: `docs/client/CLIENT_TESTING_GUIDE_2026-12-23.md`
- Live queue: `docs/WORKPLAN.md` · Full history: `docs/PROGRESS.md`
- Legal docs: `docs/legal/PRIVACY_POLICY_CLIENT_2026-12-22.md`, `docs/legal/TERMS_OF_SERVICE_CLIENT_2026-12-22.md`
