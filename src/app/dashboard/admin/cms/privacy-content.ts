/** The shape stored in the CMS privacy section's jsonb `content`. */
export interface PrivacyContent {
  body?: unknown;
  policy_version?: unknown;
  [key: string]: unknown;
}

/** Raised when a first privacy-policy publication has no version. */
export class PrivacyPolicyVersionRequiredError extends Error {
  constructor() {
    super("A policy version is required to publish the Privacy Policy.");
    this.name = "PrivacyPolicyVersionRequiredError";
  }
}

function normalizedPolicyVersion(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * Build the privacy section content for one atomic publication.
 *
 * An explicit non-empty version publishes a new version. When the version
 * input is blank, the current published version is preserved, so a body-only
 * edit cannot silently erase the version its consent evidence refers to.
 * A versionless section cannot be published without an explicit version.
 */
export function buildPrivacyPolicyContent(
  body: string,
  existing: PrivacyContent | null | undefined,
  requestedPolicyVersion?: string | null,
): Record<string, unknown> {
  const version =
    normalizedPolicyVersion(requestedPolicyVersion) ??
    normalizedPolicyVersion(existing?.policy_version);
  if (!version) throw new PrivacyPolicyVersionRequiredError();
  return { body, policy_version: version };
}
