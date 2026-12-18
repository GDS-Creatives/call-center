Hi [Client name],

**Thanks for the replies — all three of them are answered and we have already changed the build to match. There is one thing I need to explain again because I used the wrong words last time, and one urgent thing that got skipped. Everything else is on us.**

---

## 1. The privacy policy — here is the draft, please have a look

You said to share the draft with you, so we wrote it: **`docs/legal/PRIVACY_POLICY_DRAFT_2026-12-17.md`**.

It is plain English, about 2,250 words, and it lists everything the software records — sign-in history, the IP address an action came from, a one-way device fingerprint, call recordings, the revealed caller number, wallet and payment records, and the evidence we keep of payment-provider webhooks.

**What we need from you (all in one place, at the top of the document):**

- **Your exact registered business name** — to replace `[LEGAL_ENTITY_NAME]`
- **Your registered business address** — `[REGISTERED_ADDRESS]`
- **A monitored email for privacy requests** — `[PRIVACY_EMAIL]`
- **The governing law / jurisdiction** — `[JURISDICTION]`
- **Then 11 short questions**, numbered TBC-01 to TBC-11 (recording rules, retention periods, the hosting location, how complaints are handled, and so on).

**Why it matters for the build:** the app will not let anyone tick "yes, charge my fees automatically" until a real, published privacy policy is live with a version number that matches. That is deliberate — a consent that points at a blank page is not consent. So the longer the policy takes, the longer the fee auto-charge stays switched off.

**What we do after you approve it:** we publish it, set the version, and the consent checkbox goes live for agents. You do not need to write a single word of it yourself.

---

## 2. The Caller-ID charge — my fault, let me say it plainly

You wrote that you did not understand this part. That is on me: I explained it in build language instead of plain language. Here it is again, without any jargon.

> **The situation.** An insurance agency buys incoming calls from a campaign. That campaign has a price — say **$35 for a 60-second call**. Your agents work those calls, and to do the job they need the caller's phone number.
>
> **Why the number is hidden at first.** Showing the number is what the call is worth. The caller has not spoken to anyone yet, so showing their number and then giving it away for free would let anyone drain your campaign without doing the work. So the number stays hidden until the agent has actually taken the call.
>
> **What happens.** When an agent picks up and the call has run past the short buffer window (the first few seconds, which is how long we wait to be sure the call is really connected), the number appears **and the agent's wallet is charged one call's price — once**. If the campaign is $35 for 60 seconds, that call costs $35.
>
> **Three rules that protect you.**
> 1. **One charge per call.** If the call runs for ten minutes, the agent is still charged **one** $35, not ten. The price buys the call, not the minute.
> 2. **The caller's number only appears if the wallet can pay.** If the agent's balance is empty, the number stays hidden and they are not connected to a number they cannot pay for. The agent keeps a clean balance rather than you taking the loss.
> 3. **A subscription covers the call.** If the agent is on a plan that includes calls, the call costs them **nothing extra** — the subscription has already paid for it.
>
> **What it costs you: nothing.** It costs the **agent's own wallet**, and the agency is paid the campaign price as before.

**Could you confirm this in one line?** Something like *"Confirmed: one wallet charge per call at the campaign's price, when the call passes the buffer."*

We are asking for it in writing because it is a money rule, and money rules are agreed rather than assumed. If it is wrong, it is wrong from the first call rather than from the hundredth.

---

## 3. One new question: whose balance gets charged for a monthly fee?

This one was missing from the message we sent you, so it has not been answered yet — sorry.

When an agent owes a monthly fee (the plan price, or the software access fee), **which balance do we take the money from?**

**Our recommendation: the agent's own wallet.** Here is the honest reason: there is no saved card on file and no recurring-card charge in the app, so **the agent's wallet is the only balance we can charge automatically today.** We also built the per-call charge above on the agent's wallet, so the two behave the same way.

The alternative is to keep the current model — the agency pays the fee — which would mean an agency-level debit and an agency-level consent. That is a different build, and we would not start it until you say so.

**Could you answer: agent's wallet, or agency?**

---

## 4. URGENT — the SMS verification paperwork

This is the one thing that actually stops a feature, and your reply did not mention it, so I want to make sure it did not get lost.

The phone verification screen is **built and tested**, but it cannot send a real SMS yet. The mobile carrier has to register your business as a verified sender first, and they will not do that without your registered business details. We need:

1. Your **EIN** (Employer Identification Number)
2. Your **exact legal business name**, exactly as it is registered
3. Your **registered business address**
4. **Three sample SMS messages** you would actually send to a customer (the carriers check that these look like real customer messages, not test text)
5. **Access to our Telnyx account** so we can register the brand, register the "2FA" messaging campaign and assign the local number

Once we have these, the carrier's review takes 1–3 working days (occasionally up to two weeks if they ask for changes), and the SMS verification goes live. It does not block anything else — it runs alongside it.

---

## 5. Two values we need (not decisions — just a value)

- **`TRUSTED_PROXY_HEADER`** — normally `x-forwarded-for`. The admin credit trail records the IP address of every manual money movement. A proxy-set header is only as trustworthy as the proxy that sets it, so the app trusts exactly one configured header and records which one it used. Until this is set, that column honestly shows "unknown" rather than recording a possibly-forged address. Nothing is blocked.
- **`DEVICE_FINGERPRINT_SECRET`** — a long random secret (32+ characters; we can generate one for you, just say the word). The logs centre stores a one-way fingerprint of a first-party cookie so we can spot several agents sharing one device. **Without this secret the app stores no fingerprint at all** — we would rather have nothing than a value that can be guessed.

---

## 6. One small one: two old pool allocations

Two agents had money allocated from a pool that was later switched off, so it could never be spent. We left it with the agency rather than handing it to the agents, because the rule we are applying is *"nobody's spendable balance changes on the day we switch."*

If you would rather those two agents received it as a straight credit, say so and we will move it in one line.

---

## 7. What we changed because of your answers

- **The leaderboard ships** — as you asked. Agents ranked by closed sales.
- **No timestamp on it, at all.** You said the closed-sale timestamp should not be shown, so it is not — not an exact time, not an approximate one. The announcement is your format: **"John closed an FE policy with AP"** (first name, policy type, carrier). It appears as a side notification when the sale closes, on the sign-up site, and in the agent portal.
- **The admin can add a showcase sale by hand**, and can create an agent and put it on the showcase, so the leaderboard and the sign-up page can show a success story. Noted.
- **One safety default we added on our side, and it is one line to change:** a real agent's **first name** appears on the **public sign-up site** only if that agent has agreed to it, and they can ask to be removed at any time. We did not want to publish a real person's name to the internet without their permission. Say the word and we will change it.

---

## 8. One thing we moved ahead of plan: the identity check

You asked us to keep the five integrations (identity check, e-sign, Meta Pixel, GoHighLevel, publisher setup) for the end, and **we have kept them there** — except for **one**: we have started the **identity verification** piece early.

**Why that one and not the others:** the identity check is the only one of the five we can build without anything from you. The other four are each waiting on a key or an account that only you can create. The identity check also fills a screen we had already reserved (the Compliance screen in the admin area), and it lets the per-agent view show a **real** verification result instead of a placeholder.

**It is still switched off.** Nothing changes for agents until you turn it on, and **there is still no identity check blocking anyone from going live** unless you ask for one.

**One thing we will need from you, and only for testing:** a **Didit account** (didit.me) and the **workflow id** from it. We can build and review the whole thing before that arrives.

---

## Where we are

**About 80% of the build is shipped and verified.** Live and proven: the whole money phase (single wallet per agent, audited admin credits with bulk import, the reconciliation screen that proves the money adds up, the caller-ID charge, and the funding lock), the **access-logs** evidence, the **webhook-delivery evidence** — every payment-provider delivery, including the failures and the duplicates, is now recorded and independently reviewed — and the **logs centre** (four tabs: Access, Webhooks, Payments, Calls, each with a download). In build right now: the **fee auto-charge**, **Agent 360** (one screen per agent showing what they did, from where, and what it cost them), the **reports** rebuild, and the identity check.

**The single thing that would move us furthest is the SMS paperwork in section 4** — everything else is in parallel.

Happy to jump on a call if that is quicker than typing the business details — just send over whatever you have and we will take it from there.

Thanks,
[Your name]
