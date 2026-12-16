Hi [Client name],

Quick update and a short list of things we need from your side to keep the build moving. Everything else is on us — the team is working through the money screens, the logs centre, the reports and the final integrations in parallel.

**1. URGENT — SMS / phone verification (the one thing that actually stops a feature)**

The phone OTP screen is built and tested. It cannot send a real SMS yet because the mobile carrier has to register your business as a verified sender first, and they will not do that without your registered business details. Please send us:

1. Your **EIN** (Employer Identification Number)
2. Your **exact legal business name**, exactly as it is registered
3. Your **registered business address**
4. **Three sample SMS messages** you would actually send to a customer (the carriers check that these look like real customer messages, not test text)
5. **Access to our Telnyx account** so we can register the brand, register the "2FA" messaging campaign and assign the local number

Once we have these, the carrier's review takes 1–3 working days (occasionally up to two weeks if they ask for changes), and the SMS verification goes live. It does not block anything else we are building — it runs alongside it.

**2. Six one-line answers**

Each of these unlocks exactly one piece of work:

- **Privacy policy** — will you write the revised policy, or shall we draft it for you to review? *We suggest we draft it — it is faster, and the revised version is needed to make the fee consent legally solid.* The consent screen is already built and **waits** for this: until the policy is published and its version matches, no fee can be auto-charged and the checkbox stays disabled.
- **Closed Sale leaderboard** — yes or no? *We suggest yes: a ranked list of agents by closed sales and total annual premium, visible to everyone.*
- **Closed Sale timestamps** — happy for us to use approximate timestamps with a one-line disclosure ("activity timestamps on the leaderboard are approximate")? *One line in the privacy policy/terms.*
- **Caller-ID charge** — please confirm one wallet charge per call, at the campaign's per-call price, at the moment the call passes the buffer. Your own examples priced it at the campaign price ("buying calls at $35/60 seconds"), so this is exactly how we built it. *One sentence of confirmation closes it.*
- **Two old pool allocations** — two agents had money allocated from a pool that was later switched off, so it could never be spent. We left it with the agency rather than handing it to the agents, because the rule we are applying is "nobody's spendable balance changes on the day we switch". If you would rather those two agents received it as a straight credit, say so and we will move it in one line.
- **Fee auto-charge — whose balance gets debited?** *This one we found while building it, so we want your call on it.* Today the "Charge" button on the Fees tab only marks the fee as charged and marks the invoice paid — **no money actually moves**, because the weekly invoice is an agency invoice. So the "auto-charge their card automatically" you asked for has to become an actual debit from a balance. *We suggest we debit the agent's own wallet*, because that is the only balance we can charge automatically today (there is no saved-card or recurring-card mechanism in the app). If you would rather keep the current "the agency pays the fee" model, say so — that is a different build, and we would not start it until you confirm.

**3. One deployment setting (not a decision)**

We need to set **`TRUSTED_PROXY_HEADER`** to the header your edge actually overwrites (normally `x-forwarded-for`). The admin credit trail records your IP address for every manual money movement, and a proxy-set header is only as trustworthy as the proxy that sets it — so the app trusts exactly one configured header and records which one it used. Until this is set, the IP column honestly shows "unknown" rather than recording a forged address. Nothing is blocked; we just need the value to make that column accurate.

**4. When we get to the final integration phase (no rush — each one is behind its own switch, so nothing waits on the rest)**

- **PandaDoc** — which template, which API key, and does an agency admin sign as well as an agent? *This one is worth answering early: you confirmed a first-time signer must sign before adding a card, so it becomes a gate on card entry.*
- **Meta Pixel / Conversion API** — pixel ID, CAPI token, test event code
- **GoHighLevel** — API key and location ID for the signup workflow
- **Publisher phone numbers** — buy per publisher as needed (about $1.10 per number per month), or hold a pre-bought pool?

**5. Content we will need from you (or we can draft it)**

- The privacy policy revision (see question 1 above)
- Training video for the Command screen
- Any final copy changes on the new screens

---

**Where we are:** the money phase is nearly closed — the new Payments centre (Payments · Fees · Credits · Ledger · Invoices) is built, the caller-ID charge is finished and independently reviewed, the reconciliation screen that proves the money adds up is live, and the **14-day funding lock is built and applied to the live database** (the warning notices go out now; the lock itself switches on after a full 10-day notice window). The **fee-consent machinery is also built** — the agent's wallet page has the consent checkbox and the admin Plans page has the per-agency switch — but it is **deliberately switched off** until the revised privacy policy is published, so no fee can be charged by accident. That leaves one thing in the money phase: the actual fee debit, which is question 6 below. **76% of the build is shipped and verified.** With your answers above, the remaining work (logs centre, agent 360, reports, polish, and the final integrations) is roughly 4.5–5.5 weeks of engineering, and the SMS verification can go live within days of the paperwork arriving.

Happy to jump on a call if that is quicker than typing the business details — just send over whatever you have and we will take it from there.

Thanks,
[Your name]
