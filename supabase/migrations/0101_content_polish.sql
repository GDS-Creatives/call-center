-- 0101: Content polish — True Ring sales script + platform training guides.
--
-- The production script library was empty (all old rows soft-deleted) and the
-- tutorials table had zero published rows. These rows are idempotent seeds:
-- the global script is agency_id NULL (visible to every agency); the three
-- training guides live under the platform home agency and are exposed to
-- every agency by TutorialRepository (platform-global read).
-- Admins can edit or archive them after this migration; no code reads these
-- titles.

insert into app.scripts (agency_id, title, content, category, tags, campaign_id)
select
  null,
  'Final Expense — True Ring Sales Script',
  $script$FINAL EXPENSE SALES SCRIPT (True Ring Framework)

1. Introduction & Qualification
"Hi, this is [Your Name], a licensed insurance agent. I'm the agent who will be assisting you today."
"To make sure you qualify for these final expense programs, may I ask, are you between the ages of 50 and 85?"
"And for discount purposes, do you currently have an active checking or savings account?"
"Perfect. I see you're in [State]. Is that correct?"

2. Build Trust
"Do you happen to have a pen and paper handy? I'd like you to write down my information."
Provide:
Agent Name: [Your Name]
Phone Number: [Phone Number]
NPN Number: [NPN Number]
"This way you'll always have my information since I'll be your agent moving forward."

3. Find Their WHY (Pain Point)
"Were you mainly looking to cover funeral and final expenses, or were you also hoping to leave some extra money behind for your family?"
"Have you thought about whether you prefer burial or cremation?"

4. Beneficiary Information
"If something were to happen to you, who would be responsible for everything?"
Beneficiary Name: [Beneficiary Name]
Relationship: [Relationship]
"Perfect. So our goal today is to make sure [Beneficiary Name] isn't left with those expenses."

5. Explain the Process
"I'm a broker, which means I work with over 50 insurance companies to help find the best rates and benefits available."
"Companies like Mutual of Omaha, Americo, Aetna, Royal Neighbors and others."
"My job is to make sure you don't get penalized for any health conditions and that we find the best option for you."

6. Health Questions
"Are you currently a smoker or non-smoker?"
"What's your date of birth?"
"Are you currently taking any medications?"
"I don't need the names of the medications, just what conditions they're for."
Ask about:
- Diabetes (Metformin or Insulin)
- Heart Attack
- Stroke
- Cancer
- COPD
- Kidney Disease
- Organ Failure
- Blood Clots
- Hospitalizations in last 2–4 years

7. Income Qualification
"I like to keep premiums comfortable so no food is taken off the table."
"Are you currently working, retired, or receiving disability?"
"Approximately how much income do you receive each month?"
"Based on that, I would recommend keeping your premium somewhere between $X and $Y monthly. Does that sound fair?"

8. Present Options (Gold / Silver / Bronze)
"Please write down Gold, Silver and Bronze."
GOLD — $25,000 Coverage – $89/month
SILVER — $20,000 Coverage – $72/month
BRONZE — $15,000 Coverage – $58/month
(Example only. Adjust based on age and underwriting.)
"Out of these three options, which one feels the most comfortable for you?"

9. Build Additional Trust
"I'm going to send you my driver's license, insurance license and business card via text."
"Please save my information because I'll be your agent moving forward."

10. Explain Policy Benefits
"The policy we're looking at today is a Whole Life Insurance Policy, meaning:"
- Fixed premiums for life
- Coverage never decreases
- Builds cash value
- Tax-free death benefit
- Protected from creditors in most situations
- Day 1 coverage available with no waiting period (if eligible)

11. Application Information
Collect:
- Full Name
- Address
- Email
- Phone
- Height & Weight
- Citizenship Status
- Driver's License
- Social Security Number
- Banking Information
- Beneficiary Information

12. Banking & Effective Date
"What day of the month do you normally receive your benefits? The 1st, the 3rd, or another date?"
"What bank do you use?"
Collect:
- Bank Name
- Routing Number
- Account Number

13. Close the Sale
"I'm submitting this application now."
"You'll receive a confirmation text shortly."
After approval:
"Congratulations, you're approved."
Review:
- Carrier Name
- Policy Number
- Coverage Amount
- Monthly Premium
- Draft Date
- Beneficiary
Final Close:
"Your policy packet should arrive within 7–10 business days."
"Please keep one copy for yourself and one for your beneficiary."
"If anything were ever to happen, your beneficiary simply contacts the insurance company with a death certificate and the benefit will be paid according to policy provisions."
"If you have any questions at all, please don't hesitate to call me."

Compliance reminder: only present products you are licensed to sell, keep all statements accurate, and follow your carrier and state marketing rules.$script$,
  'Final Expense',
  array['final expense', 'true ring', 'sales script', 'phone']::text[],
  null
where not exists (
  select 1 from app.scripts
   where agency_id is null
     and title = 'Final Expense — True Ring Sales Script'
     and deleted_at is null
);

insert into app.tutorials
  (agency_id, title, content, category, tags, order_index, published, required)
select
  coalesce(
    (select nullif(value #>> '{}', '')::uuid from app.system_settings where key = 'platform_agency_id'),
    '00000000-0000-0000-0000-0000000000a1'::uuid
  ),
  'Getting started: from signup to your first call',
  $t1$Welcome to Coverage Calls. This guide walks you from a fresh account to your first inbound call.

1. Finish your profile
- Confirm your name and time zone in Settings.
- Check your products under Settings → My Products so matching campaigns can route to you.
- Add licensed states if you only handle certain states.

2. Verify your identity
- Open Identity from the Home setup card and complete the Didit check.
- If Didit cannot verify your country document, contact your admin for a Compliance review/override.

3. Fund your account
- Top up your wallet from Wallet. If your agency uses subscriptions, activate a plan first.
- Go Online needs enough balance for at least one live campaign you are eligible for.

4. Test your headset (once per browser)
- Open Take Calls → Call settings.
- Click Start mic check, allow microphone permission and speak until the level moves.
- Click Play test sound and confirm you hear it. Both items must show TESTED.
- The check is stored for this browser; clearing site data means testing again.

5. Pick a campaign and go online
- On Take Calls, mark at least one live campaign as “Go live”.
- In the Call panel, press Go Online. The status changes to Online and RECEIVING.

6. Take your first call
- Keep Take Calls open and the tab active while online.
- Answer in the browser softphone when a call rings.
- The caller's number stays masked until the campaign buffer crosses and your wallet covers the campaign price.
- Open a script from Scripts if you want it beside the call.

7. After the call
- Choose the outcome/disposition and add notes.
- Check Wallet → Transaction history to see any charge and your running balance.$t1$,
  'onboarding',
  array['onboarding', 'getting started', 'first call']::text[],
  1,
  true,
  true
where not exists (
  select 1 from app.tutorials
   where agency_id = coalesce(
     (select nullif(value #>> '{}', '')::uuid from app.system_settings where key = 'platform_agency_id'),
     '00000000-0000-0000-0000-0000000000a1'::uuid
   )
     and title = 'Getting started: from signup to your first call'
     and deleted_at is null
);

insert into app.tutorials
  (agency_id, title, content, category, tags, order_index, published, required)
select
  coalesce(
    (select nullif(value #>> '{}', '')::uuid from app.system_settings where key = 'platform_agency_id'),
    '00000000-0000-0000-0000-0000000000a1'::uuid
  ),
  'Taking calls: softphone, caller ID reveal and scripts',
  $t2$This guide explains what happens during an inbound call and how to use scripts and dispositions.

Answering a call
- When you are Online and live on a campaign, the browser softphone rings.
- Press Answer to connect; use Mute/Hang up as needed.
- Keep the Take Calls tab open. If you close your last tab or log out, you are set offline.

Caller ID and the buffer window
- Caller numbers stay masked while the call is connecting and until the campaign buffer time passes.
- Once the buffer crosses, the platform checks your wallet (or subscription) in the same step as the reveal.
- If funded: one wallet charge is written at the campaign's per-call price, then the caller number is revealed.
- If the wallet cannot cover that campaign: the number stays masked, no money is deducted, and routing skips you for that campaign until you add funds.

Using scripts
- Open Scripts from the sidebar (Resources → Scripts).
- Placeholders such as [Your Name], [Phone Number], [NPN Number], [State] and [Beneficiary Name] fill from your profile and call context.
- Keep the script open beside the call; read the sections in order and adapt naturally.

After the call
- Select the correct disposition/outcome and add clear notes.
- Qualified outcomes create a lead; record a closed sale only when it truly happened.
- Check Wallet → Transaction history for the charge and running balance.

Tips
- Test your mic and speaker before going online, especially after switching headsets or browsers.
- If you switch campaigns, confirm your live campaigns in Take Calls.$t2$,
  'product',
  array['calls', 'softphone', 'scripts', 'caller id']::text[],
  2,
  true,
  false
where not exists (
  select 1 from app.tutorials
   where agency_id = coalesce(
     (select nullif(value #>> '{}', '')::uuid from app.system_settings where key = 'platform_agency_id'),
     '00000000-0000-0000-0000-0000000000a1'::uuid
   )
     and title = 'Taking calls: softphone, caller ID reveal and scripts'
     and deleted_at is null
);

insert into app.tutorials
  (agency_id, title, content, category, tags, order_index, published, required)
select
  coalesce(
    (select nullif(value #>> '{}', '')::uuid from app.system_settings where key = 'platform_agency_id'),
    '00000000-0000-0000-0000-0000000000a1'::uuid
  ),
  'Caller privacy, compliance and wallet charges',
  $t3$Caller information is sensitive. This guide covers the rules every agent should know.

Caller privacy
- Caller telephone numbers are encrypted in the platform database and only shown through the role-based reveal flow.
- Agents see the number only after the campaign buffer crosses and the reveal succeeds for an assigned call.
- Agency heads and platform administrators have elevated access for operational purposes; every reveal is audited.
- Never copy, share or use caller details outside the permitted business purpose. Follow your carrier, agency and state insurance rules.

How wallet charges work
- One charge per call: when the call passes the campaign buffer, the wallet is debited once at that campaign's per-call price.
- If the wallet is short, the caller ID stays hidden and no charge is made; you drop out of routing for campaigns you cannot afford.
- If you are on a subscription plan that covers the call, the wallet is not charged and the call counts against your plan allowance.
- Top-ups are additive; your balance is never reset.

Checking your money
- Wallet → Transaction history shows every movement with the running balance after each row.
- Wallet → Payment history shows card payments and the IP address recorded at checkout.
- You can export your history as CSV or Excel.

Need help?
- Open Support and create a ticket. Include the call code or transaction reference so the team can trace it quickly.$t3$,
  'compliance',
  array['compliance', 'privacy', 'wallet', 'billing']::text[],
  3,
  true,
  false
where not exists (
  select 1 from app.tutorials
   where agency_id = coalesce(
     (select nullif(value #>> '{}', '')::uuid from app.system_settings where key = 'platform_agency_id'),
     '00000000-0000-0000-0000-0000000000a1'::uuid
   )
     and title = 'Caller privacy, compliance and wallet charges'
     and deleted_at is null
);
