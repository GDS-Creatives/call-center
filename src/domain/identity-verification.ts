/**
 * G1 — Didit identity verification: the ONE central module for the rollout
 * flag, the Didit environment variables, the closed verdict vocabulary, the
 * E4 read-seam types, the redacted decision builder and the settings shape.
 *
 * RULES THIS FILE KEEPS
 * ---------------------
 * 1. This is the ONLY module allowed to read the G1 environment variables
 *    (`IDENTITY_VERIFICATION_ENABLED`, `DIDIT_API_KEY`, `DIDIT_WORKFLOW_ID`,
 *    `DIDIT_WEBHOOK_SECRET`, `DIDIT_WEBHOOK_SECRET_PREVIOUS`). The flag defaults OFF and fails closed: only
 *    the exact values `true` and `1` enable it — every other value (`yes`,
 *    `TRUE `, garbage) is OFF.
 * 2. The verdict vocabulary is CLOSED. A value outside it is never treated
 *    as a verdict.
 * 3. Verdicts, not artifacts: `redactDiditDecision` copies only allowlisted
 *    summary fields — never a document, an image, a face, an email, a phone
 *    number or the raw Didit decision payload.
 * 4. Pure data + pure functions only: no database, no fetch, no React.
 */

/** Environment variable that enables the G1 rollout (default OFF). */
export const IDENTITY_VERIFICATION_ENABLED_ENV = "IDENTITY_VERIFICATION_ENABLED";

/** Didit Management API key (server-only; the settings service can also store it encrypted). */
export const DIDIT_API_KEY_ENV = "DIDIT_API_KEY";

/** Didit workflow UUID (server-only; the settings service can also store it). */
export const DIDIT_WORKFLOW_ID_ENV = "DIDIT_WORKFLOW_ID";

/** Didit webhook signing secret (server-only; the settings service can also store it encrypted). */
export const DIDIT_WEBHOOK_SECRET_ENV = "DIDIT_WEBHOOK_SECRET";

/**
 * Didit's PREVIOUS webhook signing secret, accepted only through the
 * `X-Signature-V2-Previous` / `X-Signature-Previous` headers during a 24-hour
 * secret rotation. Env-only (never stored, never shown in the settings UI).
 */
export const DIDIT_WEBHOOK_SECRET_PREVIOUS_ENV = "DIDIT_WEBHOOK_SECRET_PREVIOUS";

/**
 * The Didit session-status webhook type — the ONLY event family that carries
 * a verification verdict. Other families (`user.status.updated`,
 * `business.status.updated`, `transaction.status.updated`, `data.updated`, …)
 * are recorded as ignored evidence and never touch identity state.
 */
export const DIDIT_SESSION_STATUS_WEBHOOK_TYPE = "status.updated";

/** The one `app.system_settings` key holding the Compliance block. */
export const IDENTITY_SETTINGS_KEY = "identity_verification";

/** The closed verdict vocabulary — mirrored by the 0083 CHECK constraint. */
export const IDENTITY_VERIFICATION_STATUSES = [
  "pending",
  "approved",
  "declined",
  "review",
  "expired",
] as const;

export type IdentityVerificationStatus = (typeof IDENTITY_VERIFICATION_STATUSES)[number];

const identityStatusSet = new Set<string>(IDENTITY_VERIFICATION_STATUSES);

export function isIdentityVerificationStatus(
  value: unknown,
): value is IdentityVerificationStatus {
  return typeof value === "string" && identityStatusSet.has(value);
}

/**
 * The E4 seam state matrix (docs/plans/PLAN_E4_AGENT_360_2026-12-18.md §5).
 * Exported here so the seam and every consumer share ONE definition.
 */
export type IdentityVerificationState =
  | "not_configured"
  | "not_yet_verified"
  | "pending"
  | "review"
  | "approved"
  | "declined"
  | "expired"
  | "unavailable";

export type IdentityVerificationReason =
  | "verification_disabled"
  | "schema_missing"
  | "no_record"
  | "provider_pending"
  | "manual_review"
  | "approved"
  | "declined"
  | "expired"
  | "read_error"
  | "unknown_status";

/**
 * THE E4 SEAM CONTRACT — exactly the three allowlisted fields.
 *
 * There is deliberately no document, image, raw PII, provider payload,
 * decision JSON, workflow id, session id or identity IP here. `decided_at`
 * is the only non-state field.
 */
export interface IdentityVerificationRead {
  state: IdentityVerificationState;
  reason: IdentityVerificationReason;
  decided_at: string | null;
}

/** The `identity_status` value the setup checklist exposes. */
export type IdentitySetupStatus = "not_required" | IdentityVerificationState;

const identitySetupStatusSet = new Set<string>([
  "not_required",
  "not_configured",
  "not_yet_verified",
  "pending",
  "review",
  "approved",
  "declined",
  "expired",
  "unavailable",
]);

export function isIdentitySetupStatus(value: unknown): value is IdentitySetupStatus {
  return typeof value === "string" && identitySetupStatusSet.has(value);
}

/**
 * Parse the G1 rollout flag. Only `true` and `1` are ON.
 *
 * The comparison is deliberately exact: no trimming, lower-casing or
 * truthiness coercion. A malformed rollout value must fail closed.
 */
export function parseIdentityVerificationFlag(value: string | undefined | null): boolean {
  return value === "true" || value === "1";
}

/** True only when the deployment flag `IDENTITY_VERIFICATION_ENABLED` is explicitly ON. */
export function identityVerificationEnabled(): boolean {
  return parseIdentityVerificationFlag(process.env[IDENTITY_VERIFICATION_ENABLED_ENV]);
}

export interface DiditEnvConfig {
  apiKey: string | null;
  workflowId: string | null;
  webhookSecret: string | null;
  webhookSecretPrevious: string | null;
}

function cleanEnv(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** The Didit env fallback. The only reader of the DIDIT_* variables. */
export function diditEnvConfig(): DiditEnvConfig {
  return {
    apiKey: cleanEnv(process.env[DIDIT_API_KEY_ENV]),
    workflowId: cleanEnv(process.env[DIDIT_WORKFLOW_ID_ENV]),
    webhookSecret: cleanEnv(process.env[DIDIT_WEBHOOK_SECRET_ENV]),
    webhookSecretPrevious: cleanEnv(process.env[DIDIT_WEBHOOK_SECRET_PREVIOUS_ENV]),
  };
}

/** The normalized shape stored under `app.system_settings.identity_verification`. */
export interface IdentityVerificationSettingsShape {
  enabled: boolean;
  require_before_go_live: boolean;
  workflow_id: string | null;
  /** AES-256-GCM ciphertext from `@/server/crypto` — never plaintext. */
  api_key_encrypted: string | null;
  /** AES-256-GCM ciphertext from `@/server/crypto` — never plaintext. */
  webhook_secret_encrypted: string | null;
}

export const EMPTY_IDENTITY_VERIFICATION_SETTINGS: IdentityVerificationSettingsShape = {
  enabled: false,
  require_before_go_live: false,
  workflow_id: null,
  api_key_encrypted: null,
  webhook_secret_encrypted: null,
};

function boundedString(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
}

/**
 * Normalize whatever is stored in `app.system_settings.identity_verification`.
 *
 * A missing row, a boolean or a malformed object all fail CLOSED: OFF, not
 * required, no credentials. Unknown keys are dropped.
 */
export function normalizeIdentityVerificationSettings(
  value: unknown,
): IdentityVerificationSettingsShape {
  if (typeof value === "boolean") {
    return { ...EMPTY_IDENTITY_VERIFICATION_SETTINGS, enabled: value };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...EMPTY_IDENTITY_VERIFICATION_SETTINGS };
  }
  const raw = value as Record<string, unknown>;
  return {
    enabled: raw.enabled === true,
    require_before_go_live: raw.require_before_go_live === true,
    workflow_id: boundedString(raw.workflow_id, 128),
    api_key_encrypted: boundedString(raw.api_key_encrypted, 4096),
    webhook_secret_encrypted: boundedString(raw.webhook_secret_encrypted, 4096),
  };
}

/**
 * A stored status is TERMINAL when no later NON-terminal event may re-decide
 * it. `pending` and `review` are open; `approved`, `declined` and `expired`
 * are terminal.
 */
export function isTerminalIdentityVerificationStatus(status: unknown): boolean {
  return status === "approved" || status === "declined" || status === "expired";
}

export interface IdentityVerificationEventGuardInput {
  /** The row's current stored status. */
  currentStatus: string;
  /** The stored event's `created_at` (unix seconds), or null when unknown. */
  storedEventCreatedAt: number | null;
  /** True when an admin decided the row — a provider event never overwrites it. */
  adminOverride: boolean;
  /** The incoming event's mapped status. */
  nextStatus: string;
  /** The incoming event's `created_at` (unix seconds), or null when unknown. */
  nextEventCreatedAt: number | null;
}

/**
 * THE OUT-OF-ORDER GUARD — pure mirror of the conditional UPDATE in
 * `applyVerificationDecision` (`src/server/repositories/identity-verifications.ts`).
 *
 * Didit does not guarantee delivery order, so "first terminal event wins" is
 * not enough: the NEWEST provider event wins, while:
 *   - an event OLDER than the stored `decision->>'created_at'` is ignored;
 *   - a NON-terminal update (e.g. `In Review`) never re-decides an already
 *     terminal verdict;
 *   - a terminal verdict is only superseded by a newer TERMINAL event whose
 *     ordering can be proven from both timestamps;
 *   - an admin override is never rewritten by a provider event.
 *
 * The SQL predicate is the authoritative, atomic guard; this function lets
 * the webhook route skip the write (and makes the matrix testable).
 */
export function canApplyIdentityVerificationEvent(
  input: IdentityVerificationEventGuardInput,
): boolean {
  if (input.adminOverride) return false;

  const rowIsOpen = input.currentStatus === "pending" || input.currentStatus === "review";
  if (rowIsOpen) {
    if (input.storedEventCreatedAt === null || input.nextEventCreatedAt === null) return true;
    return input.nextEventCreatedAt >= input.storedEventCreatedAt;
  }

  if (!isTerminalIdentityVerificationStatus(input.nextStatus)) return false;
  if (input.storedEventCreatedAt === null || input.nextEventCreatedAt === null) return false;
  return input.nextEventCreatedAt > input.storedEventCreatedAt;
}

/**
 * Normalize a `decision->>'created_at'` value (a number from the redacted
 * decision, or the text form PostgreSQL returns) to unix seconds, or null.
 */
export function normalizeIdentityEventCreatedAt(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Didit's exact, case-sensitive status vocabulary → our closed verdict status.
 *
 * Only a terminal / review / expired status maps; the in-flight statuses
 * ("Not Started", "In Progress", "Abandoned", "Resubmitted", "Awaiting User")
 * and anything unknown return null so the webhook does not rewrite the row.
 */
export function mapDiditStatusToIdentityStatus(
  diditStatus: unknown,
): IdentityVerificationStatus | null {
  if (typeof diditStatus !== "string") return null;
  switch (diditStatus) {
    case "Approved":
      return "approved";
    case "Declined":
      return "declined";
    case "In Review":
      return "review";
    case "Expired":
    case "Kyc Expired":
      return "expired";
    default:
      return null;
  }
}

/**
 * Map a stored verdict status to the E4 seam read. The status matrix is
 * fixed: pending → provider_pending, review → manual_review, approved →
 * approved, declined → declined, expired → expired, anything else →
 * unavailable/unknown_status (never a guessed verdict).
 */
export function identityReadForStatus(
  status: unknown,
  decidedAt: string | Date | null | undefined,
): IdentityVerificationRead {
  const decided = toIsoStringOrNull(decidedAt);
  switch (status) {
    case "pending":
      return { state: "pending", reason: "provider_pending", decided_at: decided };
    case "review":
      return { state: "review", reason: "manual_review", decided_at: decided };
    case "approved":
      return { state: "approved", reason: "approved", decided_at: decided };
    case "declined":
      return { state: "declined", reason: "declined", decided_at: decided };
    case "expired":
      return { state: "expired", reason: "expired", decided_at: decided };
    default:
      return { state: "unavailable", reason: "unknown_status", decided_at: null };
  }
}

function toIsoStringOrNull(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  return null;
}

/** The known Didit decision feature arrays — used ONLY as presence names. */
const DIDIT_DECISION_FEATURES = [
  "id_verifications",
  "nfc_verifications",
  "liveness_checks",
  "face_matches",
  "aml_screenings",
  "poa_verifications",
  "phone_verifications",
  "email_verifications",
  "ip_analyses",
  "database_validations",
  "questionnaire_responses",
  "bank_verifications",
  "reviews",
  "signatures",
] as const;

/**
 * THE REDACTED VERDICT SUMMARY.
 *
 * Didit's decision payload carries identity documents, faces, names,
 * addresses, document numbers and signed media URLs. NONE of that may ever
 * be stored. This builder is a strict allowlist: the webhook type, the
 * provider status string, the environment, the workflow version, the unix
 * created_at, which feature families were present (NAMES only) and how
 * many warnings there were (a COUNT only).
 *
 * Returns null when nothing allowlisted is present.
 */
export function redactDiditDecision(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const p = payload as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  if (typeof p.webhook_type === "string" && /^[a-z0-9_.]{1,64}$/.test(p.webhook_type)) {
    out.webhook_type = p.webhook_type;
  }
  if (typeof p.status === "string" && /^[A-Za-z ]{1,32}$/.test(p.status)) {
    out.provider_status = p.status;
  }
  if (p.environment === "live" || p.environment === "sandbox") {
    out.environment = p.environment;
  }
  if (typeof p.workflow_version === "number" && Number.isInteger(p.workflow_version)) {
    out.workflow_version = p.workflow_version;
  }
  if (typeof p.created_at === "number" && Number.isFinite(p.created_at) && p.created_at >= 0) {
    out.created_at = Math.trunc(p.created_at);
  }
  const status = mapDiditStatusToIdentityStatus(p.status);
  if (status) out.status = status;

  const decision =
    p.decision && typeof p.decision === "object" && !Array.isArray(p.decision)
      ? (p.decision as Record<string, unknown>)
      : null;
  if (decision) {
    const features = DIDIT_DECISION_FEATURES.filter((key) => {
      const value = decision[key];
      if (Array.isArray(value)) return value.length > 0;
      return value !== undefined && value !== null;
    });
    if (features.length > 0) out.features = features;
    if (Array.isArray(decision.warnings)) {
      out.warnings_count = Math.min(decision.warnings.length, 999);
    }
  }

  return Object.keys(out).length > 0 ? out : null;
}
