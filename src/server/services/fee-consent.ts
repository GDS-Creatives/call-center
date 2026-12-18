import crypto from "node:crypto";
import {
  FEE_CONSENT_POLICY_APPROVED,
  FEE_CONSENT_POLICY_URL,
  FEE_CONSENT_POLICY_VERSION,
  FEE_CONSENT_TEXT,
} from "@/domain/fee-consent";
import { AppError } from "@/server/errors";
import type { ClientIpSource } from "@/server/rate-limit";
import type { PoolClient } from "pg";
import { cmsSections } from "@/server/repositories/cms-sections";
import {
  appendConsentEvent,
  findCurrentConsent,
  type FeeConsentEventRow,
} from "@/server/repositories/fee-consents";

/**
 * D6 — fee auto-charge consent.
 *
 * Everything in this file is about ONE question: "may this agent's money be
 * charged automatically?" The answer is a legal fact, not a balance, so it
 * is read from the append-only consent history and never cached anywhere
 * else.
 */

/** Thrown when consent cannot be recorded because the policy is not live. */
export class FeeConsentUnavailableError extends AppError {
  constructor(reason: string) {
    super(`Auto-charge consent is unavailable: ${reason}`, 503);
    this.name = "FeeConsentUnavailableError";
  }
}

export interface FeeConsentPolicyState {
  /** True only when a consent may be recorded right now. */
  active: boolean;
  /** The version the server expects (and stores on every event). */
  version: string;
  /** The exact sentence the agent ticks. */
  text: string;
  url: string;
  /** The version the CMS privacy page publishes (null when it publishes none). */
  published_version: string | null;
  /** Why the policy is not active (null when it is). */
  reason: string | null;
}

/** What the CMS privacy page currently publishes. */
export interface PrivacyPolicyPublication {
  active: boolean;
  body: string;
  published_version: string | null;
}

/**
 * The fail-closed rule, as a pure function so it can be proven without a
 * database.
 *
 * Consent may only be recorded when ALL of these hold:
 *   * the client has approved the revised policy (ask B1);
 *   * the CMS privacy page is active (a "coming soon" page is not evidence);
 *   * its body is not empty;
 *   * the version it publishes is exactly the server's approved version.
 */
export function evaluateFeeConsentPolicy(
  publication: PrivacyPolicyPublication | null,
  options: { approved: boolean; approvedVersion: string },
): { active: boolean; reason: string | null } {
  if (!options.approved) {
    return { active: false, reason: "the revised Privacy Policy has not been approved yet" };
  }
  if (!publication) {
    return { active: false, reason: "the Privacy Policy page is not published" };
  }
  if (!publication.active) {
    return { active: false, reason: "the Privacy Policy page is not published" };
  }
  if (!publication.body.trim()) {
    return { active: false, reason: "the Privacy Policy page is empty" };
  }
  if (!publication.published_version) {
    return { active: false, reason: "the Privacy Policy page does not publish a policy version" };
  }
  if (publication.published_version !== options.approvedVersion) {
    return {
      active: false,
      reason: `the published Privacy Policy version (${publication.published_version}) does not match the server's approved version (${options.approvedVersion})`,
    };
  }
  return { active: true, reason: null };
}

/**
 * Read the privacy policy the CMS publishes and decide whether a consent
 * may be recorded.
 *
 * The CMS stores the privacy page in `app.cms_sections` (slug `privacy`):
 * `active` says whether it is live and `content.body` holds the markdown.
 * There is NO published-version field in the CMS today, so the version is
 * read from the `content.policy_version` key of that same jsonb object.
 *
 * The CMS publication path preserves `content.policy_version` across a
 * body-only save. The optional transaction client lets the canonical money
 * writer resolve the live publication and the current consent in the SAME
 * transaction as the fee and ledger decisions.
 */
export async function feeConsentPolicyState(client?: PoolClient): Promise<FeeConsentPolicyState> {
  // A caller-owned transaction needs the database error to escape: an
  // infrastructure failure is retryable, not evidence that the policy is
  // absent. The public consent path still fails closed on a read error.
  const section = client
    ? await cmsSections.findBySlug("privacy", client)
    : await cmsSections.findBySlug("privacy").catch(() => null);
  const content = (section?.content ?? {}) as Record<string, unknown>;
  const body = typeof content.body === "string" ? content.body : "";
  const publishedVersion =
    typeof content.policy_version === "string" && content.policy_version.trim()
      ? content.policy_version.trim()
      : null;

  const publication: PrivacyPolicyPublication = {
    active: section?.active === true,
    body,
    published_version: publishedVersion,
  };

  const verdict = evaluateFeeConsentPolicy(publication, {
    approved: FEE_CONSENT_POLICY_APPROVED,
    approvedVersion: FEE_CONSENT_POLICY_VERSION,
  });

  return {
    active: verdict.active,
    version: FEE_CONSENT_POLICY_VERSION,
    text: FEE_CONSENT_TEXT,
    url: FEE_CONSENT_POLICY_URL,
    published_version: publishedVersion,
    reason: verdict.reason,
  };
}

export interface FeeConsentEvidence {
  /** The validated request IP, or "unknown" when it could not be trusted. */
  ip: string;
  /** Which header supplied (or tried to supply) the IP. */
  ipSource: ClientIpSource;
  /** True only when the configured trusted-proxy contract selected the IP. */
  ipTrusted: boolean;
  userAgent: string | null;
  /** The coarse device/browser fingerprint (see `deviceFingerprint`). */
  deviceFingerprint: string;
}

/**
 * A coarse device/browser fingerprint for dispute defence.
 *
 * It is derived ONLY from headers the browser already sends, hashed, and it
 * is deliberately NOT a unique device id: two agents sharing a browser
 * share it. The consent defence needs to show "the same device granted this
 * consent", not to track people.
 */
export function deviceFingerprint(headers: Headers): string {
  const parts = [
    headers.get("user-agent") ?? "",
    headers.get("accept-language") ?? "",
    headers.get("sec-ch-ua-platform") ?? "",
  ].map((part) => part.trim().toLowerCase());
  return crypto.createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 32);
}

export interface RecordFeeConsentInput {
  agentId: string;
  /** The agency the consent belongs to — always known (the column is NOT NULL). */
  agencyId: string;
  userId: string | null;
  /** true = grant, false = revoke. */
  consented: boolean;
  evidence: FeeConsentEvidence;
}

/**
 * Append ONE consent event for an agent.
 *
 * A revocation is an append of `consented = false`, never an edit of the
 * earlier grant. The event carries the agent, the agency, the user, the
 * policy version, the exact consent text, the policy URL and the request
 * evidence (IP + source + trust, user agent, device fingerprint).
 */
export async function recordFeeConsent(input: RecordFeeConsentInput): Promise<FeeConsentEventRow> {
  const policy = await feeConsentPolicyState();
  if (!policy.active) {
    throw new FeeConsentUnavailableError(policy.reason ?? "the Privacy Policy is not published");
  }

  return appendConsentEvent({
    agencyId: input.agencyId,
    agentId: input.agentId,
    userId: input.userId,
    consented: input.consented,
    policyVersion: policy.version,
    consentText: policy.text,
    policyUrl: policy.url,
    ipAddress: input.evidence.ip,
    ipSource: input.evidence.ipSource,
    ipTrusted: input.evidence.ipTrusted,
    userAgent: input.evidence.userAgent,
    deviceFingerprint: input.evidence.deviceFingerprint,
  });
}

export type FeeConsentReason =
  /** The latest event at the current version granted consent. */
  | "granted"
  /** The latest event at the current version revoked consent. */
  | "revoked"
  /** No event at the current policy version (an older version does not count). */
  | "no_event"
  /** The Privacy Policy is not published/approved, so no consent can be valid. */
  | "policy_not_active";

export interface FeeConsentResolution {
  /** The latest event AT THE CURRENT POLICY VERSION (null when there is none). */
  event: FeeConsentEventRow | null;
  /** True only when this agent's money may be charged automatically. */
  mayCharge: boolean;
  /** The agent's consent state at the current policy version. */
  consented: boolean;
  policyVersion: string;
  policy: FeeConsentPolicyState;
  reason: FeeConsentReason;
}

/**
 * The current consent for an agent, and the ONE answer the money path needs.
 *
 * "No valid consent → the fee is never charged" lives here: `mayCharge` is
 * false unless the policy is live AND the latest event at the CURRENT
 * policy version granted consent. Consent given under an older policy
 * version is not visible at all, so it can never keep a fee auto-charged.
 */
export async function resolveCurrentFeeConsent(
  agentId: string,
  options: {
    policyVersion?: string;
    policy?: FeeConsentPolicyState;
    client?: PoolClient;
  } = {},
): Promise<FeeConsentResolution> {
  const policy = options.policy ?? (await feeConsentPolicyState(options.client));
  const policyVersion = options.policyVersion ?? policy.version;

  const event = options.client
    ? await findCurrentConsent(agentId, policyVersion, options.client)
    : await findCurrentConsent(agentId, policyVersion);
  const consented = event?.consented === true;
  const mayCharge = policy.active && consented;

  const reason: FeeConsentReason = !policy.active
    ? "policy_not_active"
    : !event
      ? "no_event"
      : consented
        ? "granted"
        : "revoked";

  return { event, mayCharge, consented, policyVersion, policy, reason };
}
