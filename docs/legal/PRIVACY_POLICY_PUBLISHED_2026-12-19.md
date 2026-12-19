# Coverage Calls Privacy Policy

**Effective date:** 19 December 2026 · **Policy version:** 2026-12-19

Coverage Calls is operated by **Leads MKTO LLC** ("Coverage Calls", "we", "us", "our"). You can contact us about privacy at **team@coveragecalls.com**.

## 1. About this policy and who we are

This policy explains how Coverage Calls handles personal information when people use our website, register, use the agent or agency portal, contact us, receive a verification text, or call an agency's campaign.

The organization responsible for the service is **Leads MKTO LLC**. "We," "us," and "our" mean that organization. "You" means a person whose information we handle.

Coverage Calls is software for insurance agencies and their agents. It supports campaigns, call routing, lead and call records, recordings when enabled, agent management, and agency money and invoices. It does not decide whether an insurance policy should be issued or renewed.

The policy covers service users, people who register or contact us, people who call agency campaigns, and information an agency places in a call, note, lead, support ticket, or workspace field.

## 2. Information we collect

We collect only the information described below for the purposes in Section 3.

**Account and profile information.** At registration, we may collect a name, email, optional phone, password hash, session information, selected products or campaigns, licensed states, onboarding booking, tutorial progress, and consent facts. Some sign-up data is temporarily held in browser local storage.

**Agency and workspace information.** Agencies may enter business, agent, membership, campaign, publisher, lead, disposition, note, support, plan, subscription, and settings information. The public contact form may collect a name, email, optional phone, agency, estimated call volume, inquiry type, and message.

**Call and caller information.** For an incoming call, we process the calling number, state, timing, duration, connection and routing data, campaign and publisher identifiers, assigned agent, and call events. The number is encrypted in the database. We also keep a keyed one-way hash for exact search and the last four digits for partial search. Platform administrators and agency heads can reveal a number; an assigned agent can reveal it only when the stored caller-reveal decision permits it. Each reveal is audited without storing the number again.

A recording and agency notes can contain whatever a caller says, including insurance, health, financial, family, or other sensitive information. We do not ask callers to complete health or financial questionnaires through Coverage Calls. Access is limited by role and agency: agents see their own calls and recordings, agency heads see their agency's recordings, and platform administrators may access recordings for service and security purposes.

**Payment and money information.** We keep wallet entries, charges, refunds, adjustments, payments, invoices, fees, amounts, currency, status, and Stripe identifiers. Full card details are handled by Stripe and are not stored in Coverage Calls databases. The append-only wallet ledger explains each balance movement.

**Technical, security, and audit information.** We record requests, logins, logouts, password resets, session revocations, and similar events. Records can include the request path, method, status, duration, time, user or agency identifiers, IP address, whether the IP source was trusted, user-agent, and session identifier.

We set a first-party `cc_device_id` cookie containing 128 bits of random data. When the server secret is configured, the access log stores an HMAC-SHA256 fingerprint of that identifier, not the cookie value. Without the secret, it stores no access-log fingerprint. Fee-consent evidence separately includes a coarse SHA-256 fingerprint of browser user-agent, language, and platform. It is not a unique device identifier.

Webhook evidence can include a provider, event identifiers, status, a SHA-256 hash of the raw body, and small allowlisted redacted payload, IP, and header fragments. It does not store signatures, cookies, Authorization headers, card data, the full payload, email, phone, name, or address.

**Phone-verification information.** If enabled, we collect the normalized phone, a keyed hash of the one-time code, provider message details, attempts, send time, expiry, and verification time. The raw code is never stored.

**Marketing showcase.** A public successful-sales showcase is planned but not enabled. It would use only the agent's first name, policy type, and carrier, with no sale timestamp. It requires separate permission and can be removed on request.

## 3. How we use information

We use personal information to:

- operate accounts, sessions, teams, onboarding, and training;
- route calls, connect callers and agents, process call events, and make recordings when enabled;
- apply caller-reveal rules, audit reveals, and enforce role and agency boundaries;
- calculate charges, maintain wallets, process Stripe payments, create invoices, and apply fees only with valid consent;
- send service, verification, account, billing, and support messages;
- answer contact and support requests;
- prevent fraud, investigate access, enforce rate limits, and protect users;
- maintain append-only access, webhook, wallet, consent, and audit evidence; and
- show the marketing showcase only with separate permission.

Fee auto-charge consent is off by default. A fee cannot be charged automatically unless the approved policy is active, its version matches the server, and the agent's latest consent at that version grants permission. Older consent does not authorise a charge.

We do not use recordings or caller details for advertising, or fee-consent evidence to decide whether to issue insurance.

## 4. When we share information

We share information only as needed to operate the service:

- **Retreaver** receives routing and publisher campaign information and returns call status and recordings.
- **Telnyx** provides telephone and SMS services, receiving what is needed to route calls and deliver verification texts.
- **Stripe** processes payments and returns status and identifiers. Card details remain with Stripe.
- **Our configured SMTP email provider** delivers service, verification, billing, and support messages.
- **Our database and file-storage providers** store application data, including recordings where applicable. **Redis** supports queues and caching.
- **Agency users** receive information their role and agency allow. Agency heads and platform administrators have broader management, support, security, and legal-record access.

We do not sell personal information for money or allow third parties to use it for their own advertising. For mobile opt-in data, we do not sell it or share it with third parties for their own marketing. Telnyx processes the number and message only to deliver the requested code.

The marketing showcase is a separate, optional publication and is removed when the person asks.

## 5. Cookies and browser storage

We use cookies and browser storage for operation and security, not advertising analytics.

- **Authentication cookies** keep a signed-in session and protect the portal.
- **`cc_device_id`** is a first-party HttpOnly cookie for a random device signal in access evidence. It uses SameSite=Lax and Secure in production. The raw value is not written to the access log.
- **Local storage** holds preferences and temporary state such as sign-up data, saved views, theme or sidebar settings, and device-test state. It reaches our servers only when the page submits a related action.

There is no cookie banner, advertising pixel, or live analytics pixel because these non-essential trackers are not running.

## 6. How we protect information

The current service uses these controls:

- AES-256-GCM encryption for stored caller numbers and provider postback keys, with keys outside the database;
- keyed one-way hashes for caller search and one-time-code verification;
- hashed passwords and managed sessions;
- role, permission, and agency-scope checks on API and database access;
- the caller-reveal rules in Section 2 and an audit for each reveal;
- rate limits, input validation, webhook signature checks, and redacted evidence;
- database rules blocking ordinary update, deletion, or truncation of key append-only evidence and money ledgers; and
- separate, time-limited evidence connections so delayed log writes do not use normal product traffic.

These controls reduce risk but cannot guarantee that information will never be obtained unauthorisedly. This policy claims no security certification.

## 7. How long we keep information

We keep information as long as needed for the service, payment records, security evidence, and legal obligations. Current behaviour is:

- **Recordings:** database rows are set for deletion 90 days after creation and a daily job removes them. The agency-specific setting is not applied. The platform does not delete the provider-hosted recording, so a provider copy may remain after the database row is removed.
- **One-time codes:** a code expires after 10 minutes, allows five attempts, and limits sends to three per phone number per hour. Only the hash is stored.
- **Fee consent:** events are append-only. They remain as evidence, but only the latest event at the current policy version can authorise a charge. Revocation adds an event rather than erasing earlier evidence.
- **Access and webhook evidence:** records are append-only in monthly partitions. A 180-day automatic purge is planned but not implemented.
- **Call, wallet, payment, invoice, audit, contact, and account records:** the application applies no automatic deletion periods.

## 8. Your choices and rights

**Auto-charge consent.** An agent can decline or revoke consent from the wallet area. Revocation stops future automatic charging when recorded; the earlier event remains as evidence.

**Marketing permission.** The showcase requires separate permission. A person may ask to remove their first name, policy type, and carrier. It will have no sale timestamp.

**Privacy requests.** Depending on applicable law, a person may ask to access, correct, delete, or object to use of personal information, withdraw permission, or complain. Send requests to **team@coveragecalls.com**. We may need to verify identity. For an agency call or recording, we may need that agency to verify the request and confirm the record holder.

**Callers.** Contact **team@coveragecalls.com** for call information. We will identify the relevant agency or direct the request appropriately. Caller records are subject to agency access rules and Section 7.

**Mobile messages.** A verification text is only for phone verification, not marketing. Message frequency varies, and message and data rates may apply. Recipients may reply **STOP** to opt out, or **HELP** for help. Opting out of verification texts may prevent phone verification and password recovery.

## 9. Children's privacy and mobile verification

Coverage Calls is a business service and is not directed to children. We do not knowingly allow a child to create an account or knowingly collect information directly from a child. If you believe a child provided information, contact **team@coveragecalls.com** and we will review it.

Phone verification is separate from acceptance of the account Terms and Privacy Policy. Choosing verification means agreeing to receive a one-time SMS code for verification, not marketing. We do not sell mobile opt-in data or share it with third parties for their own marketing.

The verification provider receives the number and message to deliver the code. The message states the expiry and may include carrier instructions such as replying STOP to opt out. The service enforces expiry, attempt, and send limits.

## 10. Changes and contact

We may update this policy when the service or our data practices change. Each published version has its own version identifier and date. A change to the policy version does not silently carry old consent forward: consent is valid only at the version currently approved for charging.

If you have a privacy question, complaint, or request, contact:

- **Leads MKTO LLC**
- Email: **team@coveragecalls.com**

This policy is governed by the laws of the state in which Leads MKTO LLC is organized, without regard to its conflict-of-law rules.
