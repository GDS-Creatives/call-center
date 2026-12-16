# Coverage Calls — Platform Update

**Date:** 10 December 2026
**Status:** Core platform rebuilt and verified. Next stage is ready to start.

---

## 1. Where we are

The agreed cleanup is **finished and verified**. The platform now has one consistent look, one consistent menu, and a working new-agent journey from sign-up to going live.

| Stage | What it covered | Status |
|---|---|---|
| Design system | One set of colours, spacing, text sizes and components used everywhere | ✅ Done |
| Navigation cleanup | Fewer menu items, no duplicate sections, old links still redirect | ✅ Done |
| Calls screen | All Calls, Leads and Recordings merged into one screen with tabs | ✅ Done |
| Light / dark mode | Every screen now switches properly between light and dark | ✅ Done |
| Sign-up + first run | Two-step sign-up, setup checklist, real onboarding-call booking, SMS verification | ✅ Done (code) |
| Calls Hub, Money, Logs, Reports | The next stage of work | 🔜 Next |

---

## 2. What changed for you (from your screenshots)

**The interface**
- **No more "Redirecting to Admin Console…"** screen when you sign in. You now land straight on your dashboard.
- **The sidebar is clean** — one logo, one section header, no repeated labels, and the collapse button is back where it should be.
- **The logo is legible.** We swapped the squashed banner for a crisp square mark plus a clean wordmark. The full banner still shows on the public website where it has room.
- **Light mode is finished** — cards, tables, filters, headers and the sidebar all switch correctly, including scrollbars and input boxes.
- **Status badges now actually look like status badges.** The colour coding was never applying; it does now, in both themes.
- **Nothing was made smaller to fit more on screen.** We removed clutter instead — that was the whole point of the cleanup.

**The reliability fixes** (these were real bugs, not cosmetic)
- **The Calls screen was refreshing itself in a loop** — it fired 19 background requests in 4 seconds. It now fires **one**. This is a big speed and stability improvement.
- **The onboarding booking page was crashing outright.** The date from the database was being read in the wrong timezone, which broke the page. Fixed, and we checked every other screen that reads dates.
- **The booking sheet (side panel) had no background colour at all** — it was invisible. It now has a proper panel, closes with Escape, traps keyboard focus, and is screen-reader friendly.
- **A verification screen was bouncing signed-in users away.** Caught and fixed before it could cause a loop.

---

## 3. What's new

### Sign-up is now two clear steps
1. **Account details** — name, email, optional phone, password, and a required Terms & Privacy tick.
2. **Your products** — pick the products you sell (Final Expense, Medicare, ACA). Licensed states are an **optional** multi-select, with a search box.

We do not shrink text to fit, so Step 2 shows every product and every state with comfortable tap targets.

### A "Getting set up" checklist for every agent
One card on the agent home screen showing five steps and exactly where the agent is stuck:

| Step | Shows |
|---|---|
| Identity | Not required (nothing blocks going live) |
| Wallet | Funded, or "Add funds" |
| Onboarding call | Booked, or "Book your onboarding call" |
| Training | Done, or "Watch training" |
| Go live | Ready, or the exact reason it is locked |

If the service is temporarily unavailable, the card says so plainly instead of breaking the dashboard.

### Onboarding calls are now real bookings
This was previously a button that only wrote to the agent's own browser — it was never really saved, so the checklist could never update. Now:
- 30 real appointment slots are available (weekday mornings and afternoons, next two weeks).
- Clicking a slot opens a proper confirmation panel where the agent can leave a note.
- Confirming creates a real booking, and the checklist flips to "Done" immediately.
- Agents can cancel, and the slot goes back on the list.
- An agent who signs up **before** being attached to an agency can still book — that used to be impossible.

### SMS phone verification
- A verification screen where the agent enters their mobile number and the code.
- Six-digit codes, valid for 10 minutes, five attempts, maximum three sends per hour.
- The code is never stored in plain text and is never written to our logs.
- Delivery receipts are verified and matched back to the correct code, so duplicates cannot happen.
- Admins can see at a glance which agents have verified their phone.
- The feature switches on only when SMS is fully ready, so nobody gets locked out unexpectedly.

---

## 4. Quality checks

Everything below was run on the current build, not estimated:

| Check | Result |
|---|---|
| Type checking | **0 errors** |
| Automated tests | **1085 passed, 5 skipped, 0 failures** (149 test files) |
| Production build | **Clean** |
| Design/UI gate | **Passed** — no text under 13px, no hard-coded colours in the console, no nested cards |
| Database migrations | **Up to date** — nothing pending |
| Browser testing | Checked in both light and dark mode, desktop and mobile |

The automated test count has grown from **1021 to 1085** during this stage, with no regressions.

We also went through the sign-up and booking journeys **by hand in the browser**, not just in tests — including booking and cancelling a real onboarding call and watching the checklist update both ways.

---

## 5. What's left******************************************************

### Next: the Calls Hub
- Nine filters plus saved views on the Calls screen.
- Export that respects whatever filters are active.
- An inline recording player so you can listen without leaving the screen.
- Caller ID reveal, with each reveal logged and charged to that agent's wallet.

### Then: Money
- A single wallet per agent with a running balance, replacing the old pool wallet.
- Admin credit/debit tools, ledger reconciliation, and automatic locking of an agent who has had no funding for 14 days (with a warning on day 10).

### Then: Logs & Agent 360
- An admin Logs area with Access, Webhooks, Payments and Calls tabs.
- A full Agent 360 screen — login history, calls taken, session timeline and risk flags — in one place.
- Log retention of 6 months, with storage monitoring.

### Then: Reports & final polish
- Five report tabs with export.
- Empty states and copy pass across every new page.
- Mobile pass at 375px.

### After that: the deferred integrations
Identity verification (Didit), e-signature (PandaDoc), Meta Pixel/CAPI, GoHighLevel sign-up, and publisher phone-number provisioning. Each will sit behind its own switch and will not affect anything above.

---

## 6. What we need from you

These are the only items holding anything up.

**Needed to finish SMS verification (our most urgent item):**
1. Your **EIN** (Employer Identification Number)
2. Your **exact legal business name** — exactly as registered
3. Your **registered business address**
4. **Three sample SMS messages** you would send to a customer (so the carrier can approve them as verification texts)

Also needed: access to the Telnyx account to register the brand and the messaging campaign.

**Four quick decisions:**

| # | Question | What it affects |
|---|---|---|
| 1 | Caller ID reveal cost — should it follow the campaign bid, or one fixed price? If an agent's wallet is short, do we block them or allow a negative balance? | Calls Hub |
| 2 | When an agent is auto-locked after 14 days with no funding, should it unlock automatically the moment money is added, or does an admin need to release it? | Money |
| 3 | "Closed Sale" — is this a brand-new sale (agent + premium + carrier), or a status change on an existing lead? And what should happen as a result? | Reports / polish |
| 4 | The Fees tab — should it charge automatically when a plan starts, or should we hide it? | Money |

**Two for later** (no rush — they are in the deferred batch):
- Publisher phone numbers: buy per publisher as needed (about $1.10 per number per month), or hold a pool?
- PandaDoc: which template, which API key, and does an agency admin sign as well as an agent?

---

## 7. Summary

The cleanup is done and verified, the new-agent journey is built and working, and the platform is noticeably faster and more stable than it was. The next stage is the Calls Hub, which we can start immediately. The one item genuinely waiting on you is the business paperwork for SMS verification — everything else can continue in parallel.

---

*Questions on anything above, just reply to this message and we'll pick it up.*
