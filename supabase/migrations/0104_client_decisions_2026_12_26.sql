-- 0104: Client decisions 2026-12-26.
--
-- 1. Privacy Policy wording approved: §5 now discloses the Meta Pixel /
--    Conversions API + cookie consent banner, and §7.4 now states the 180-day
--    access/webhook evidence purge is implemented. Publishes the updated body
--    and bumps policy_version to 2026-12-26 (server FEE_CONSENT_POLICY_VERSION
--    matches this exact value).
-- 2. Legacy fees & invoices waived (client decision 2026-12-26): every pending
--    legacy fee due before 2026-12-01 (29 rows, $1,450) is marked waived and
--    every pending legacy weekly agency invoice created before 2026-12-08
--    (20 rows, $1,650) is voided. One append-only app.audit_logs row is
--    written per fee / invoice in the same statement.
-- 3. Fee model: pay-as-you-go is per-call only. The $50/month Software Access
--    platform fee is discontinued — existing agents reset to 0 and the column
--    default becomes 0. Only active POSTPAID plan agents can be billed by the
--    monthly Dialer Fee.
--
-- Idempotent: a second run matches 0 pending rows and writes no audit rows.

UPDATE app.cms_sections
   SET content = jsonb_build_object(
         'body', $policy_body$COVERAGE CALLS PRIVACY POLICY
Effective Date: December 26, 2026
Last Updated: December 26, 2026
Operated by: Leads MKTG LLC
Website: https://coveragecalls.com
## 1. Introduction and Company Information
This Privacy Policy explains how Coverage Calls, operated by Leads MKTG LLC ("Coverage Calls," "we," "us," or "our"), collects, uses, stores, protects, and shares personal information when individuals and businesses access our website, register for an account, use our platform, contact our team, or interact with insurance campaigns and telephone services supported by our platform.
Coverage Calls provides technology and call-management services for insurance agencies, licensed insurance agents, and publishers. Our platform supports campaign management, inbound call routing, lead management, call records, recordings when enabled, agent management, account administration, billing, and related services.
Coverage Calls is a technology platform. We do not issue insurance policies, underwrite insurance products, or make insurance coverage or eligibility decisions.
This Privacy Policy applies to:
- Individuals registering for an agent or agency account.
- Licensed insurance agents using our platform.
- Insurance agencies and their authorized representatives.
- Publishers and business partners using the platform.
- Individuals contacting our business.
- Individuals whose telephone calls or information are processed through campaigns supported by our platform.
The organization responsible for operating Coverage Calls is Leads MKTG LLC.
For privacy-related questions or requests, contact us at:
Email: team@coveragecalls.com
Website: https://coveragecalls.com
## 2. Information We Collect
We collect information necessary to operate, maintain, secure, and improve our platform and related services.
## 2.1 Account and Registration Information
When an individual registers for or accesses a Coverage Calls account, we may collect:
- Full name.
- Email address.
- Mobile or business telephone number.
- Account login credentials and password hashes.
- Account role and permissions.
- Insurance license information and licensed states, where provided.
- Selected insurance products and campaigns.
- Agency affiliation and onboarding information.
- Training and tutorial progress.
- Account preferences and settings.
- Consent records and related account activity.
Some temporary registration information may be stored in browser storage while an individual completes the registration process.
## 2.2 Agency and Business Information
When an agency, publisher, or other business uses our platform, we may collect:
- Legal and business names.
- Business contact details.
- Agency and publisher identifiers.
- Authorized user and agent information.
- Campaign and publisher details.
- Lead and call records.
- Call dispositions and notes.
- Subscription and account settings.
- Wallet and billing information.
- Support requests and communications.
## 2.3 Telephone Call and Caller Information
When a consumer calls an insurance campaign supported by Coverage Calls, we may process information necessary to route, connect, document, and manage the call.
This information may include:
- Caller telephone number.
- State or geographic information associated with the call.
- Call date, time, and duration.
- Campaign and publisher identifiers.
- Assigned agent information.
- Call connection and routing events.
- Call disposition and status.
- Call recordings, when recording is enabled.
- Related notes and support records.
Caller telephone numbers are encrypted in our database. We may also maintain a keyed one-way hash for exact searches and the last four digits for partial searches.
Access to caller telephone numbers is restricted according to user roles and permissions. Platform administrators and authorized agency heads may access caller information for permitted operational purposes. Assigned agents may access caller numbers only when the applicable caller-reveal permission allows it.
Access to caller information is recorded in audit logs.
Call recordings and agency notes may contain information voluntarily disclosed by callers, including insurance, financial, health, family, or other personal information.
We do not require consumers to complete health or financial questionnaires through the Coverage Calls platform.
## 2.4 Payment and Financial Information
We may collect and maintain information relating to platform billing and financial transactions, including:
- Wallet balances and transactions.
- Charges and refunds.
- Payments and adjustments.
- Invoices and fees.
- Transaction amounts and currencies.
- Payment status.
- Stripe customer and transaction identifiers.
- Automatic payment consent records.
Payments are processed through Stripe or other configured payment providers.
We do not store complete payment card details in our Coverage Calls database. Payment card information is handled by the applicable payment processor.
## 2.5 Technical, Device, and Security Information
When individuals access our website or platform, we may automatically collect technical and security information, including:
- Internet Protocol (IP) addresses.
- Browser and device information.
- User-agent information.
- Session identifiers.
- Login and logout events.
- Password reset activity.
- Account access events.
- Request paths and methods.
- Security and authentication events.
- Platform performance and error information.
- Webhook and integration events.
We use a first-party device identifier cookie called cc_device_id containing randomly generated data.
Where configured, an HMAC-SHA256 fingerprint of that identifier may be included in access evidence. The raw cookie value is not stored in the access log.
Certain consent evidence may include a coarse browser fingerprint derived from browser-related information. This is used for audit purposes and is not intended to identify an individual across unrelated websites.
Webhook evidence may contain provider identifiers, event status, timestamps, cryptographic hashes, and limited redacted technical information.
We do not intentionally store full payment card information, authentication secrets, or complete unredacted webhook payloads in ordinary webhook evidence.
## 2.6 Phone Verification and Authentication Information
Coverage Calls uses SMS messaging to verify telephone numbers belonging to individuals registering for or accessing the platform, including licensed insurance agents.
When an agent provides a mobile telephone number and requests a verification code, we may collect and process:
- The normalized telephone number.
- A keyed hash of the one-time verification code.
- Verification request details.
- SMS provider message identifiers and delivery status.
- Verification attempts.
- Code creation and expiration times.
- Successful verification timestamps.
We do not store the raw one-time verification code.
Verification codes are temporary and are used to confirm ownership of the telephone number and protect account access.
## 3. How We Use Information
We use collected information for legitimate business and operational purposes, including:
- Creating and managing accounts.
- Verifying user identities and telephone numbers.
- Providing authentication and account security.
- Managing agent and agency workspaces.
- Operating campaign management and call routing.
- Connecting callers with authorized agents.
- Processing call events and maintaining call records.
- Managing recordings when enabled.
- Applying caller-reveal permissions.
- Maintaining security and access audit records.
- Managing wallet balances, invoices, payments, and refunds.
- Processing payment-related consent.
- Sending transactional account, authentication, billing, and support communications.
- Responding to inquiries and support requests.
- Preventing fraud and unauthorized account access.
- Monitoring platform performance and reliability.
- Enforcing account permissions and platform rules.
- Meeting applicable legal and regulatory requirements.
We do not use caller recordings or caller details for advertising.
We do not use payment consent evidence to determine whether an insurance policy should be issued or whether a consumer qualifies for insurance coverage.
## 3.1 Automatic Fee Consent
Where the platform supports automatic fee collection, the relevant consent setting is disabled by default.
An automatic charge may only be processed when the applicable fee policy is active, the consent version matches the current approved policy, and the agent's latest recorded consent authorizes the charge.
Previous consent does not automatically authorize charges under a different policy version.
## 4. How We Share Information
We share information only when reasonably necessary to operate the Coverage Calls platform, provide requested services, maintain security, process payments, or comply with applicable legal requirements.
## 4.1 Technology and Service Providers
We use third-party technology providers to operate our services.
These providers may include:
- Telnyx: Provides telecommunications and SMS infrastructure, including delivery of one-time verification messages.
- Retreaver: Supports call routing, campaign information, call events, and related call records.
- Stripe: Processes payments and returns transaction identifiers and payment status.
- Email service providers: Deliver account-related, verification, billing, and support communications.
- Database and hosting providers: Store and process platform information.
- File storage providers: Store recordings and other platform files when applicable.
- Redis and related infrastructure: Support queues, caching, and platform operations.
These providers receive only the information reasonably necessary to perform their services.
Where applicable, we require service providers to handle information in accordance with their contractual obligations and applicable privacy and security requirements.
## 4.2 Agency and Platform Users
Information may be accessible to authorized agency users, agents, publishers, and platform administrators according to their roles, permissions, agency relationships, and legitimate operational needs.
For example:
- Agents may access calls assigned to them.
- Agency heads may access permitted agency records and reporting.
- Platform administrators may access information necessary for platform management, support, security, and legal obligations.
- Publishers may access campaign or call information made available through their assigned permissions.
We use role-based access controls to restrict information according to the user's authorization.
## 4.3 No Sale of Personal Information
We do not sell personal information for monetary consideration.
We do not authorize third parties to use information obtained through the Coverage Calls platform for their own independent advertising or marketing purposes.
## 4.4 SMS and Mobile Information Protection
Mobile telephone numbers and SMS verification information collected for Coverage Calls authentication are used for account verification, security, and delivery of requested verification messages.
We do not sell, rent, or share mobile information or SMS opt-in data with third parties or affiliates for their own marketing or promotional purposes.
We do not share SMS originator opt-in data or consent information with third parties for purposes unrelated to providing the requested messaging service.
The only permitted third-party processing of SMS verification information is by telecommunications carriers and service providers acting on our behalf to facilitate the requested SMS verification service, maintain delivery records, and support messaging operations.
All the above categories exclude text messaging originator opt-in data and consent; this information will not be shared with any third parties, except with service providers involved in delivering the requested messaging service as described in this policy.
Our SMS verification program is intended for registered and prospective business users of Coverage Calls. It is not used to send promotional messages or insurance marketing communications to consumers.
## 5. Cookies, Browser Storage, and Advertising Measurement
We use cookies and browser storage to operate the website, maintain account sessions, improve security, preserve user preferences, and, only with your permission, measure advertising.
These technologies may include:
- Authentication cookies used to maintain signed-in sessions.
- The first-party cc_device_id cookie used for security and audit purposes.
- The first-party cc_marketing_consent cookie and a local-storage preference used to remember your cookie choices for up to 180 days.
- Local storage used for temporary registration information, preferences, saved views, themes, and interface settings.
Essential cookies and storage are always active because the platform cannot operate without them.
Optional advertising measurement is used only with your explicit permission. On public and authentication pages, a cookie consent banner lets you choose Accept or Reject non-essential. No optional advertising script is loaded until you select Accept. When optional advertising measurement is enabled by the platform and you accept, we use:
- Meta Pixel (browser-side): loads on public and sign-up pages for visitors who are not signed in and may collect device and browser information, pages viewed, cookie identifiers, and events such as PageView, Lead, CompleteRegistration, and Purchase.
- Meta Conversions API (server-side): sends matching server-side conversion events (Lead, CompleteRegistration, and Purchase) for the same actions. These events use SHA-256 hashed email addresses and telephone numbers, together with technical details such as IP address, user agent, browser or click identifiers, event value, and currency. Raw email addresses and telephone numbers are not sent in these server-side event payloads.
- Signed-in dashboard users are not tracked by the browser-side Meta Pixel.
If you reject optional cookies, the browser-side Meta Pixel is not loaded. You can change your choice at any time by clearing the site's cookies and local storage in your browser, which causes the consent banner to appear again.
If we introduce additional analytics, advertising, or tracking technologies, we will update this Privacy Policy as appropriate and provide additional notices or consent mechanisms where required by law.
Users can manage cookies through their browser settings. Disabling certain cookies may affect platform functionality.
## 6. Information Security
We use administrative, technical, and organizational safeguards designed to protect information processed through Coverage Calls.
Current platform security controls include:
- AES-256-GCM encryption for stored caller telephone numbers and provider postback keys.
- Cryptographic keys stored separately from the database.
- Keyed one-way hashes for caller searches and verification codes.
- Hashed passwords and managed account sessions.
- Role-based permissions and agency-level access restrictions.
- Caller-reveal authorization and audit logging.
- Rate limits and input validation.
- Webhook signature verification.
- Redacted technical and integration evidence.
- Database controls protecting important append-only audit and financial records.
- Restricted evidence connections and platform access controls.
No website, database, communication system, or storage method can be guaranteed to be completely secure.
Although we take reasonable measures to protect information, we cannot guarantee that unauthorized access, disclosure, alteration, or loss will never occur.
We do not claim any security certification unless expressly identified on our website.
## 7. Data Retention
We retain information for as long as reasonably necessary to provide our services, maintain platform security, process payments, resolve disputes, comply with legal obligations, and enforce our agreements.
Our current retention practices include:
## 7.1 Call Recordings
The platform currently schedules recording database records for deletion approximately 90 days after creation through a daily deletion process.
However, deleting a database record does not automatically delete a corresponding recording held by a third-party recording provider.
A provider-hosted recording may remain available after the associated Coverage Calls database record has been removed.
## 7.2 One-Time Verification Codes
One-time verification codes expire after 10 minutes.
The platform currently allows up to five verification attempts per code and limits verification sends to three per telephone number per hour.
Only a cryptographic hash of the code is retained for verification purposes. Expired codes are no longer valid for authentication.
## 7.3 Consent Records
Certain consent records, including automatic fee consent, are maintained as append-only audit evidence.
When consent is withdrawn, the platform records the withdrawal rather than deleting the historical consent event.
## 7.4 Access and Webhook Evidence
Access and webhook evidence is maintained in append-only records and monthly partitions.
Access and webhook evidence is automatically deleted after 180 days by a daily maintenance process. The retention period is configurable by the platform administrator. The maintenance process drops partitions that are entirely older than the retention window and purges rows older than the cutoff from the boundary partition. Storage usage for these records is monitored against a configured storage budget, and a platform alert is emitted when usage reaches 70% of that budget.
## 7.5 Other Account and Transaction Records
Account records, call records, wallet transactions, payment records, invoices, contact requests, and certain audit records do not currently have a universal automatic deletion period.
We retain these records according to operational requirements, applicable laws, and legitimate business needs.
Where deletion is required by law or approved following a valid privacy request, we will take appropriate action subject to legal, security, accounting, and recordkeeping obligations.
## 8. Your Privacy Rights and Choices
Depending on your location and applicable privacy laws, you may have rights to:
- Request access to personal information we hold about you.
- Request correction of inaccurate information.
- Request deletion of personal information.
- Object to certain processing activities.
- Withdraw consent where processing is based on consent.
- Request information about how personal information is used and disclosed.
- Submit a privacy complaint.
To submit a request, contact:
Email: team@coveragecalls.com
We may request additional information to verify your identity before responding.
Some information may be retained where necessary to comply with legal obligations, maintain transaction records, prevent fraud, protect platform security, or resolve disputes.
## 8.1 Automatic Fee Consent
Agents may decline or revoke automatic fee consent through the applicable platform settings.
Revoking consent prevents future automatic charges where the revocation has been properly recorded. Historical consent records may remain in the audit system.
## 8.2 Marketing Showcase
Coverage Calls may display a limited public showcase featuring agent success information, such as an agent's first name, policy type, and insurance carrier.
Participation requires separate permission.
This feature is optional. An individual may contact us to request removal of their published information.
No sale timestamp is intended to be included in this showcase.
## 8.3 Caller Privacy Requests
Individuals who have participated in an insurance call supported by Coverage Calls may contact us regarding their information.
Because certain caller records are managed on behalf of insurance agencies, we may need to identify the relevant agency or direct the request to the appropriate record holder.
## 9. SMS AND MOBILE VERIFICATION
Coverage Calls sends SMS messages exclusively for authentication and account security for individuals registering for or accessing the Coverage Calls platform, including licensed insurance agents.
Messages may contain one-time verification codes used for:
- Registration verification.
- Mobile telephone number verification.
- Login authentication.
- Two-factor authentication.
- Password recovery, where enabled.
These messages are transactional and security-related. They are not promotional or marketing messages.
When an agent voluntarily provides a mobile telephone number and initiates a verification request, Coverage Calls sends the requested authentication message.
Message frequency depends on the number of verification requests initiated by the user. Message and data rates may apply.
Recipients may reply STOP to opt out of SMS verification messages or HELP to request assistance.
Opting out of SMS verification may prevent an individual from completing telephone verification or using SMS-based account recovery.
SMS verification is separate from acceptance of these Terms and this Privacy Policy.
Mobile telephone numbers and verification information are not sold or shared with third parties for their own marketing or promotional purposes.
Telecommunications carriers and messaging providers may process the information necessary to deliver the requested verification messages.
## 10. CHILDREN'S PRIVACY
Coverage Calls is a business-oriented platform intended for adults, insurance agencies, licensed insurance agents, publishers, and other business users.
Our services are not directed toward children, and we do not knowingly permit children under 18 to register for an account.
If we become aware that a child has provided personal information through our platform, please contact us so that we can review and take appropriate action.
## 11. THIRD-PARTY WEBSITES AND SERVICES
Our website or platform may contain links to third-party websites, products, integrations, or services.
These third parties operate under their own privacy policies and terms.
Coverage Calls is not responsible for the privacy practices, security, or content of external websites or services that we do not operate.
We encourage users to review the privacy policies of third-party services before providing information to them.
## 12. CHANGES TO THIS PRIVACY POLICY
We may update this Privacy Policy when our platform, technology, business practices, or legal obligations change.
When we make material changes, we will publish the revised policy on this page and update the effective date.
Where required, we will provide additional notice or obtain additional consent.
A change to this Privacy Policy does not automatically create or expand SMS consent.
## 13. CONTACT INFORMATION
For questions, privacy requests, complaints, or concerns about this Privacy Policy, contact:
Leads MKTG LLC
Operating as Coverage Calls
Email: team@coveragecalls.com
Website: https://coveragecalls.com
Privacy Policy Effective Date: December 26, 2026$policy_body$,
         'policy_version', '2026-12-26'
       ),
       updated_at = now()
 WHERE slug = 'privacy';

ALTER TABLE app.agents ALTER COLUMN software_fee_cents SET DEFAULT 0;
UPDATE app.agents SET software_fee_cents = 0 WHERE software_fee_cents <> 0;

WITH waived AS (
  UPDATE app.agent_fees
     SET status = 'waived', updated_at = now()
   WHERE status = 'pending'
     AND due_date < DATE '2026-12-01'
  RETURNING id, agency_id, agent_id, kind, amount_cents, due_date, invoice_id
)
INSERT INTO app.audit_logs
  (agency_id, actor_user_id, action, target_type, target_id, ip_address, user_agent, metadata)
SELECT w.agency_id,
       (SELECT id FROM "user" WHERE email = 'admin@coveragecalls.com' ORDER BY id LIMIT 1),
       'legacy_fee_waived',
       'agent_fee',
       w.id::text,
       NULL,
       NULL,
       jsonb_build_object(
         'source', 'client_decision_2026-12-26',
         'reason', 'Legacy test-era fee waived by client decision (2026-12-26)',
         'agent_id', w.agent_id,
         'kind', w.kind,
         'amount_cents', w.amount_cents,
         'due_date', w.due_date,
         'invoice_id', w.invoice_id
       )
FROM waived w;

WITH voided AS (
  UPDATE app.invoices
     SET status = 'void'
   WHERE status = 'pending'
     AND created_at < TIMESTAMPTZ '2026-12-08 00:00:00+00'
  RETURNING id, agency_id, display_code, total_cents, created_at
)
INSERT INTO app.audit_logs
  (agency_id, actor_user_id, action, target_type, target_id, ip_address, user_agent, metadata)
SELECT v.agency_id,
       (SELECT id FROM "user" WHERE email = 'admin@coveragecalls.com' ORDER BY id LIMIT 1),
       'legacy_invoice_voided',
       'invoice',
       v.id::text,
       NULL,
       NULL,
       jsonb_build_object(
         'source', 'client_decision_2026-12-26',
         'reason', 'Legacy test-era invoice voided by client decision (2026-12-26)',
         'display_code', v.display_code,
         'total_cents', v.total_cents,
         'previous_status', 'pending',
         'created_at', v.created_at
       )
FROM voided v;
