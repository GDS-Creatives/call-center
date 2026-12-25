/**
 * D6 — fee auto-charge consent.
 *
 * Consent is LEGAL EVIDENCE, not a derived fact: it cannot be recomputed
 * from a balance, a plan or an invoice, so it is captured as an append-only
 * event that carries the policy version which was on screen when the agent
 * ticked the box.
 *
 * The version below is the current approved Privacy Policy version (client
 * approved the §5 advertising-measurement and §7.4 180-day retention wording
 * on 2026-12-26; published in the CMS as 2026-12-26). Consent is still
 * recorded only when the CMS publishes this exact version and
 * `FEE_CONSENT_POLICY_APPROVED` is true; a mismatch fails closed.
 */

/**
 * Whether the client has approved the revised privacy policy (ask B1).
 * While this is false the consent endpoints refuse to record anything.
 */
export const FEE_CONSENT_POLICY_APPROVED = true;

/**
 * The policy version the server expects the CMS privacy page to publish.
 * A consent event is only valid at the version that was shown to the agent,
 * so this constant and the CMS-published version must match exactly.
 */
export const FEE_CONSENT_POLICY_VERSION = "2026-12-26";

/** Where the agent reads the policy the consent refers to. */
export const FEE_CONSENT_POLICY_URL = "/privacy";

/**
 * The exact sentence the agent ticks. It is stored verbatim on every consent
 * event, so the evidence shows the words that were on screen at the time.
 */
export const FEE_CONSENT_TEXT = `I agree that Coverage Calls may automatically charge my subscription and other fees when they become due. I have read and agree to the Privacy Policy (version ${FEE_CONSENT_POLICY_VERSION}).`;
