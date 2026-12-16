# US Phone OTP Verification — What It Takes & What We're Doing

**For:** Client review
**Date:** 2026-12-02

---

## The Short Version

You asked what the US equivalent of India's DLT + SMS gateway (Amaze/Textlocal) is. Here's the direct mapping, the hard requirement, and our plan that keeps the timeline moving.

| India | United States |
|---|---|
| DLT entity + header registration (TRAI) | **A2P 10DLC brand registration** with The Campaign Registry (TCR) |
| DLT template approval per message | **Campaign registration** — use case + 3 sample messages + opt-in wording, reviewed by provider, then carriers |
| Sender ID / header | **10-digit local number (10DLC)** or toll-free number |
| TRAI penalty | **Carrier blocks unregistered traffic** + pass-through fines **up to $10,000 per violation** |

**Critical fact:** Since **3 February 2025**, unregistered application-to-person (A2P) SMS is **blocked outright by US carriers**. There is no "send first, register later" window.

---

## Our Recommended Path

### 1. Route: 10DLC local number, use case `2FA`

- **Simplest use case to approve** — short, transactional, no marketing, no links
- **Approval timeline:** Telnyx reviews same/next business day → carrier review ≤3 business days
- **Cost to go live:** ~$50–65 (brand $4.50 + campaign review $15 + first 3 months campaign fees $30 + number $1.10)
- **Monthly running cost:** ~$11 + ~$0.04 per OTP
- **At 500 signups/month:** ~$31/month all-in
- **Vendor:** Telnyx (already connected for voice, one invoice, no second account)

> We do **not** register a special/vetted use case — Telnyx explicitly flags those as the #1 rejection cause. `2FA` is standard and cheapest.

---

## 2. We're Not Waiting on Approval — Voice OTP First

**10DLC governs SMS only. Voice OTP is outside it.**

Telnyx Verify supports the `voice` channel, and the account already has voice numbers. So:

| Week | What's live |
|---|---|
| **Week 1** | **Voice OTP** → signup gating works end-to-end, no external dependency |
| **Week 2–3** | SMS campaign clears → flip default to `sms` with `voice` as fallback for landlines and failed delivery |

**Config:** `PHONE_OTP_CHANNEL = voice | sms | auto` in System Settings, default `auto` (SMS → voice fallback).

This removes the registration lead time from the critical path entirely.

---

## 3. What the User Sees

**Signup form** (separate consent, not bundled with Terms — carriers reject bundled consent):

> By entering your phone number, you agree to receive one-time verification codes from [Brand] via SMS. Message frequency varies. Message and data rates may apply. Reply STOP to opt out.

**SMS message** (must satisfy carrier review — brand name, expiry, opt-out, under 160 chars):

> `[Brand]: your verification code is 847291. Expires in 10 min. Reply STOP to opt out.`

**Voice call:** "Your verification code is 8-4-7-2-9-1. I repeat, 8-4-7-2-9-1."

**Rules:** 6 digits, 10-minute expiry, 5 attempts max, throttled to 3 sends/hour/number. Codes never stored in plain text. Unverified agents cannot reach the dashboard.

---

## 4. Verified 2026 Costs (Pass-Through, No Telnyx Markup)

| Line | Amount |
|---|---|
| Brand registration, EIN brand (TCR, one-time) | $4.50 |
| Campaign review (carriers, per submission — incl. resubmissions) | $15.00 |
| Campaign fee, standard `2FA` (TCR, monthly) | $10.00 |
| Telnyx local number with SMS (monthly) | $1.10 |
| Outbound SMS (per part) | $0.004 |
| Carrier pass-through (blended AT&T/T-Mobile/Verizon) | ~$0.004 |
| **Telnyx Verify API** (code gen, delivery, validation, rate limiting) | **$0.03 per successful verification + SMS** |

Telnyx collects the **first three months of campaign fees up front** → budget **≈$50–65 to go live**, then **≈$11/month + ~$0.04/OTP**.

Optional brand vetting: $41.50 (standard) or $101.50 (enhanced) — **not needed at our volume; skip it.**

---

## 5. Why Not Twilio Verify / Firebase Phone Auth?

Neither avoids 10DLC/toll-free registration — the carrier rule attaches to the **sender number**, not the vendor. Staying on Telnyx avoids:
- A second vendor
- A second invoice
- A second set of credentials
- A second support relationship

---

## 6. What We Need From You (One Action)

**Confirm we can submit the 10DLC brand and `2FA` campaign on the existing Telnyx account, and who has portal access to do it.**

That submission should happen on **day one** — it's the only item in the entire plan that can't be sped up with more developers.

---

## 7. Summary for the Team

> Phone verification for US agents: we register a 10DLC brand + `2FA` campaign on Telnyx (same account as voice, ~$50-65 upfront, ~$31/mo at 500 signups). Carrier review takes 1–3 business days. **We launch voice OTP immediately (no registration needed) so signup gating is live in week 1**, then flip to SMS when the campaign clears. Telnyx Verify API handles code generation, expiry, attempts, and fraud controls — we don't build our own OTP store. Opt-in consent is separate from Terms, message copy satisfies carrier review, STOP is honoured.

---

## Appendix: Quick Comparison

| Option | Upfront | Monthly | Approval | Verdict |
|---|---|---|---|---|
| **10DLC local (2FA)** ✅ | ~$50–65 | ~$11 + usage | ≤3 business days | **Recommended** |
| Toll-free | $0 | ~$1.10 | 1–3 weeks + BRN fields | Fallback only |
| Short code | High | ~$1,000/mo | 6–12 weeks | Not justified |
| Hand-rolled OTP on Messages API | Dev time | ~$0.008/msg | Same 10DLC | More work, less protection |

---

*Questions? Happy to walk through the Telnyx portal together to check whether a brand/campaign already exists on the account (the voice numbers in use today do not imply SMS registration — voice is outside 10DLC).*