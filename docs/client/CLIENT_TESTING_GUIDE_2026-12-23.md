# Coverage Calls — Client Testing Guide (23 December 2026)

**Simple step-by-step guide to test the new changes.** No technical knowledge needed.
Use a desktop browser for the main tests and a phone (or narrow browser window) for the mobile check.

**Before you start**
- If you are testing on **https://coveragecalls.com**, the latest code first needs to be deployed on the server.
  Once deployed, open the site in a normal browser and sign in as **Admin**, **Agent**, or **Publisher** as usual.
- Use your own login accounts. (Do not share passwords in messages/screenshots.)
- If something looks wrong, note the page URL, what you clicked, what you expected, and what you saw — a screenshot helps.

---

## What is new in this release (plain summary)
1. **Fresh look + mobile friendly** — cleaner dashboard layout, grouped left menu, better buttons/forms on phones.
2. **Reports** — 5 tabs with working filters and CSV/Excel downloads that match the screen.
3. **Logs** — Access / Webhooks / Payments / Calls tabs with filters and exports.
4. **Closed Sales** — record real sales, see a leaderboard (no timestamps), team announcements, and a marketing showcase.
5. **Public pages** — Pricing, How it Works, Testimonials, FAQ, Why Choose Us are now real pages (no “Coming soon”).
6. **Products page fixed** — no more error when opening Settings → Products.
7. **Updated Privacy Policy + Terms** — live now with **Leads MKTG LLC**, effective **2026-12-22**.
8. **Identity verification (Didit)** — built and tested in sandbox; it stays OFF until you switch it on in production.

---

## A. Public website checks (no login needed — use a private/incognito window)

| Step | What to do | What you should see |
|---|---|---|
| 1 | Open `https://coveragecalls.com/` | Home page loads; buttons line up; no sideways scrolling on phone |
| 2 | Click footer/menu links: **Pricing**, **How it Works**, **Testimonials**, **FAQ**, **Why Choose Us** | Each opens a full page with real content (no “Content coming soon”) |
| 3 | Open `/pricing` | Three plan cards (Agent / Agency / White-Label) with “Start free trial” buttons |
| 4 | Open `/faq` | One main “Everything you need to know about Coverage Calls.” heading + 6 questions; tabs/categories work |
| 5 | Open `/privacy` and `/terms` | Long legal pages; mention **Leads MKTG LLC** and **2026-12-22** |
| 6 | Open `/register` | Sign-up form works; if any showcase line is enabled it appears near the bottom as “First name closed an FE policy with AP” (no timestamps) |
| 7 | Open `/contact` | Form displays neatly; footer buttons line up; bottom section symmetrical |
| 8 | On a phone (or narrow browser at ~375px), repeat pages 1–5 | No horizontal scrolling; menu opens; text is readable |

---

## B. Admin dashboard checks

Sign in with your admin account → you land on **Admin → Command → Overview**.

### 1. Navigation + look
- **Step:** Look at the left menu.
- **Expect:** Groups: **Command** (Overview, Reports) · **People** (Agencies, Agents, Users) · **Operations** (Campaigns, Publishers, Calls, Closed Sales, Disputes, Compliance, Logs) · **Money** (Payments, Reconciliation, Credits, Fees, Ledger, Invoices, Plans, Revenue) · **System** (CMS, Scripts, Tutorials, Settings, Products, System Settings, Support).
- On a narrow screen the menu becomes a slim icon rail; pages do not scroll sideways.

### 2. Reports
- **Step:** Open **Command → Reports**.
- **Expect:** 5 tabs: Overview, Calls, Revenue, Agents, Publishers. Change **Range** to 90 days, pick an account/agent, switch tabs. URLs update with the tab/filters.
- **Step:** Click **CSV** and **XLSX** on a tab.
- **Expect:** A file downloads and its rows match what is on the screen. (Large exports stop at 5,000 rows and show that in the file header.)

### 3. Logs
- **Step:** Open **Operations → Logs**.
- **Expect:** Tabs Access / Webhooks / Payments / Calls. Each loads rows. Use the Type filter (e.g. “Login failure”) — the table updates. Click Export — CSV downloads.

### 4. Calls + Leads + Recordings
- **Step:** Open **Operations → Calls**.
- **Expect:** Tabs “All Calls”, “Leads”, “Recordings”; search box; date buttons 7d/30d/90d; Export CSV / Export Excel work. Clicking a call opens its details.

### 5. Closed Sales (real sales + leaderboard + showcase)
- **Step:** Open **Operations → Closed Sales**.
- **Expect:** Two cards at the top: **Record a closed sale** and **Leaderboard**; below, **Marketing showcase** and **Live announcements**.
- **Step:** Under “Record a closed sale”, pick an agent, choose policy type (e.g. FE) and carrier (e.g. AP), click **Record closed sale**.
- **Expect:** A success toast shows e.g. “John closed an FE policy with AP”. The announcement appears in Live announcements and **Closed Sales → Leaderboard** counts go up by 1 for that agent. There is **no date/time anywhere** on the leaderboard.
- **Step:** Under “Showcase agents”, enter first name `Jordan`, optional last name, click **Create showcase agent**.
- **Step:** Under “Add showcase sale”, choose `Jordan`, pick FE + AP, click **Add showcase sale**.
- **Expect:** Announcement “Jordan closed an FE policy with AP” appears in Live announcements. In a private browser window open `/register` — the same line appears under “Recent wins”. This showcase entry is **not** counted in the real leaderboard.
- **Step:** In the showcase sales table, click **Remove** beside that row.
- **Expect:** It disappears from Live announcements and from `/register`.
- **Step:** Click **View leaderboard** (or the sidebar **Closed Sales** in the agent dashboard) to see the clean leaderboard + announcements page.

### 6. Products page (previously gave an error)
- **Step:** Open **System → Products**.
- **Expect:** Page loads normally showing 4 products (Final Expense, Medicare, ACA, plus any existing exclusive product). No error message or failed request.

### 7. System Settings → Compliance (Didit identity)
- **Step:** Open **System → System Settings** → scroll to **Compliance — Identity verification (didit.me)**.
- **Expect:** Shows whether the deployment flag is ON, the ON/OFF toggle, workflow ID, masked key tails (never the full secret), and “Require before going live”.
- **Note:** Until the flag is switched ON in production, this section will say inactive — that is expected.

### 8. Payments / Reconciliation / Ledger (read-only look)
- **Step:** Open **Money → Payments** / **Reconciliation** / **Ledger**.
- **Expect:** Pages load with numbers; no errors. (Avoid clicking money-moving buttons unless you intend to move funds.)

### 9. Compliance queue (only if identity verification is enabled and an agent has started it)
- **Step:** Open **Operations → Compliance**.
- **Expect:** A pending verification appears with agent + agency; approving/overriding asks for a reason and records an audit entry. Approved verifications leave the pending queue.

---

## C. Agent dashboard checks

Sign in with an agent account → you land on **Overview / Home**.

| Step | What to do | What you should see |
|---|---|---|
| 1 | Look at the left menu | Groups: Workspace (Home, Take Calls, Calls, Campaigns, Reports, Closed Sales) · Money (Wallet, Subscriptions) · Resources (Scripts, Training) · Account (Notifications, Support, Settings, Feature Requests) |
| 2 | Open **Take Calls** | Campaign cards/availability show; page loads cleanly |
| 3 | Open **Calls** | Tabs All Calls / Leads / Recordings; only your own calls/data |
| 4 | Open **Reports** | 5 tabs load; data is limited to **your own calls** only |
| 5 | Open **Closed Sales** | Leaderboard + Announcements. Scroll to **Showcase opt-in**: click **Include me in showcase** → badge changes to “Opted in”, button becomes “Remove me from showcase”. Click again to remove → “Not opted in”. (Your name only appears publicly after opt-in.) |
| 6 | Open **Wallet** (Money → Wallet) | Your personal wallet balance and ledger entries load |
| 7 | Open **Account → Notifications** | Notifications list loads; Closed Sale announcements appear as side notifications (bottom-right) when new and can be dismissed with ×. No timestamps on Closed Sale announcements. |
| 8 | Open **Settings → Products** (or account settings) | Products page loads cleanly (no error) |
| 9 | If identity verification is enabled: open **Verify identity** (from setup or `/dashboard/identity`) | If not enabled you see: “Identity verification is not configured”. When enabled: click start → Didit page opens → complete steps. After approval the page shows **Identity verified · approved**. |

---

## D. Publisher dashboard checks

Sign in with a publisher account → you land on **Publisher → Overview**.

| Step | What to do | What you should see |
|---|---|---|
| 1 | Look at the left menu | Overview, Campaigns, Calls, Payouts, Tutorials, Settings |
| 2 | Open **Overview** | Your publisher summary and assigned campaigns load |
| 3 | Open **Calls** | Only calls belonging to **your own** campaigns/afid appear |
| 4 | Open **Campaigns** | Your campaigns list loads |
| 5 | Open **Payouts** | Summary, monthly and recent qualified rows load |
| 6 | Open **Settings** | Your publisher profile/email loads |
| 7 | Open **Reports** | Tabs load with **your own calls and payouts only** |
| 8 | Try opening `/dashboard/admin` | You are safely sent back to the Publisher dashboard (no admin access) |

---

## E. What is not ready to test yet (expected)
- **SMS OTP:** The “Verify your phone” page exists, but sending a real code will say **“SMS phone verification is not yet configured”** until the 10DLC registration and sending number are set up (waiting on business details + Telnyx access).
- **Didit in production:** Built and tested in sandbox; it stays OFF until the deployment flag, Settings toggle, and Didit webhook secret/URL are configured. The sandbox page itself says “Sandbox. No real checks run.”
- **Fee auto-charge / consent:** Still OFF until the policy version is approved and the fee-payer question is confirmed.
- **Meta Pixel / Conversion API, GoHighLevel signup sync, PandaDoc e-sign, Publisher provisioning:** Not built yet (planned Phase G). They need credentials/decisions first.

---

## F. Quick feedback checklist
When reporting an issue, please include:
1. Page URL (e.g. `/dashboard/reports`)
2. Which login (Admin / Agent / Publisher)
3. What you clicked and what you expected
4. What actually happened (screenshot if possible)
5. Whether it happens on desktop, phone, or both

Thank you — your testing is the final check before we switch on each remaining piece.
