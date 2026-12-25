import { callStates } from "@/domain/calls";
import type { IdentityVerificationRead, IdentityVerificationState } from "@/domain/identity-verification";
import type { RiskSignalName, RiskSignalResult, RiskSignalState } from "@/domain/access-risk";

/**
 * Phase E4 — Agent 360 shared vocabulary (pure, client-safe).
 *
 * The tab ids, filter shape, identity copy and risk copy live here so the
 * server service, the API routes and the dashboard all speak the SAME words.
 * Nothing in this module reads the database, the environment or the clock.
 */

export const AGENT_360_TABS = [
  "overview",
  "calls",
  "payments",
  "access-logs",
  "webhooks",
  "compliance",
] as const;

export type Agent360Tab = (typeof AGENT_360_TABS)[number];

export const AGENT_360_DEFAULT_TAB: Agent360Tab = "overview";
export const AGENT_360_PAGE_SIZE = 25;

export const AGENT_360_TAB_LABELS: Record<Agent360Tab, string> = {
  overview: "Overview",
  calls: "Calls",
  payments: "Payments",
  "access-logs": "Access Logs",
  webhooks: "Webhooks",
  compliance: "Compliance",
};

export const AGENT_360_EMPTY_STATES = {
  calls: "No calls match the selected filters.",
  payments: "No wallet activity matches the selected filters.",
  "access-logs": "No access evidence matches the selected filters.",
  webhooks: "No agent-attributed webhook deliveries match the selected filters.",
  feeConsent: "No fee-consent evidence recorded",
  callerReveals: "No caller-reveal evidence recorded.",
  deviceGroup: "No matching device group was found.",
  webhookFailures: "No agent-attributed failed deliveries in the last 24 hours.",
} as const;

export const AGENT_360_EXPORT_TRUNCATION_NOTICE =
  "Export truncated at 5,000 rows. Narrow the filters to export the remaining evidence.";

export const AGENT_360_RISK_DISCLAIMER =
  "Risk signals are review leads, never a verdict.";

export const AGENT_360_RISK_TRIGGERED_NOTE =
  "Review signal — not a verdict";

export interface Agent360Filters {
  from: string;
  to: string;
  ip: string;
  type: string;
  direction: string;
  q: string;
  call_id: string;
}

export const EMPTY_AGENT360_FILTERS: Agent360Filters = {
  from: "",
  to: "",
  ip: "",
  type: "",
  direction: "",
  q: "",
  call_id: "",
};

export interface Agent360TypeOption {
  value: string;
  label: string;
}

/** Ledger types shown on the Payments tab (mirror of `LEDGER_TYPES`). */
export const AGENT_360_LEDGER_TYPES = [
  "top_up",
  "reserve",
  "release",
  "charge",
  "refund",
  "manual_adjustment",
  "payout",
  "disposition_payout",
  "transfer",
] as const;

const ACCESS_EVENT_OPTIONS: Agent360TypeOption[] = [
  { value: "request", label: "Request" },
  { value: "login_success", label: "Login success" },
  { value: "login_failure", label: "Login failure" },
  { value: "logout", label: "Logout" },
  { value: "session_revoked", label: "Session revoked" },
  { value: "password_reset", label: "Password reset" },
  { value: "signup", label: "Signup" },
];

const WEBHOOK_TYPE_OPTIONS: Agent360TypeOption[] = [
  { value: "ok", label: "Delivered" },
  { value: "error", label: "Error" },
  { value: "ignored", label: "Ignored" },
  { value: "duplicate", label: "Duplicate" },
];

const LEDGER_TYPE_OPTIONS: Agent360TypeOption[] = AGENT_360_LEDGER_TYPES.map((type) => ({
  value: type,
  label: type.replaceAll("_", " "),
}));

const CALL_TYPE_OPTIONS: Agent360TypeOption[] = callStates.map((state) => ({
  value: state,
  label: state.replaceAll("_", " "),
}));

export const AGENT_360_TYPE_OPTIONS: Record<Agent360Tab, Agent360TypeOption[]> = {
  overview: [],
  calls: CALL_TYPE_OPTIONS,
  payments: LEDGER_TYPE_OPTIONS,
  "access-logs": ACCESS_EVENT_OPTIONS,
  webhooks: WEBHOOK_TYPE_OPTIONS,
  compliance: [],
};

/* ------------------------------------------------------------------------- */
/* Identity verification copy — docs/plans/PLAN_E4_AGENT_360_2026-12-18.md §5.2 */
/* ------------------------------------------------------------------------- */

export interface Agent360IdentityCopy {
  title: string;
  detail: string;
  badge: "default" | "success" | "warning" | "error" | "info";
}

const IDENTITY_STATE_COPY: Record<IdentityVerificationState, Agent360IdentityCopy> = {
  not_configured: {
    title: "Identity verification is not configured",
    detail: "No identity check is active.",
    badge: "default",
  },
  not_yet_verified: {
    title: "Not yet verified",
    detail: "No identity-verification record exists for this agent.",
    badge: "warning",
  },
  pending: {
    title: "Verification pending",
    detail: "",
    badge: "warning",
  },
  review: {
    title: "Manual review required",
    detail: "",
    badge: "warning",
  },
  approved: {
    title: "Verified",
    detail: "",
    badge: "success",
  },
  declined: {
    title: "Verification declined",
    detail: "",
    badge: "error",
  },
  expired: {
    title: "Verification expired",
    detail: "",
    badge: "warning",
  },
  unavailable: {
    title: "Identity verification status is temporarily unavailable",
    detail: "",
    badge: "default",
  },
};

/**
 * Map G1's verdict read to the exact §5.2 copy. E4 never recomputes the
 * verdict: the state is passed through one-for-one.
 */
export function identityCopyFor(read: IdentityVerificationRead): Agent360IdentityCopy {
  const copy = IDENTITY_STATE_COPY[read.state] ?? IDENTITY_STATE_COPY.unavailable;
  return { ...copy };
}

export function identityBadgeClass(badge: Agent360IdentityCopy["badge"]): string {
  switch (badge) {
    case "success":
      return "badge badge-success";
    case "warning":
      return "badge badge-warning";
    case "error":
      return "badge badge-danger";
    case "info":
      return "badge badge-info";
    default:
      return "badge";
  }
}

/* ------------------------------------------------------------------------- */
/* Risk signal copy — a review lead, never a verdict                         */
/* ------------------------------------------------------------------------- */

export const AGENT_360_RISK_LABELS: Record<RiskSignalName, string> = {
  new_ip: "New IP",
  impossible_travel: "Impossible travel",
  shared_device: "Shared device",
  authentication_burst: "Authentication burst",
  repeated_webhook_failure: "Repeated webhook failure",
};

export function riskSignalStateLabel(state: RiskSignalState): string {
  if (state === "triggered") return "Review signal";
  if (state === "unavailable") return "Unavailable";
  return "Not triggered";
}

export function riskSignalBadgeClass(state: RiskSignalState): string {
  if (state === "triggered") return "badge badge-warning";
  if (state === "unavailable") return "badge badge-info";
  return "badge";
}

const UNAVAILABLE_REASON_COPY: Record<string, string> = {
  no_trusted_ip:
    "No trusted access IP is recorded — this signal is unavailable.",
  device_fingerprint_not_configured:
    "Device fingerprint collection is not configured — shared-device evidence is unavailable.",
  location_evidence_not_configured:
    "No location evidence is configured — impossible travel cannot be evaluated.",
  location_evidence_missing:
    "A located observation is missing — impossible travel cannot be evaluated.",
  risk_read_error:
    "The risk evidence could not be read — this signal is unavailable.",
  invalid_as_of:
    "The evaluation time could not be read — this signal is unavailable.",
};

const TRIGGERED_COPY: Record<RiskSignalName, string> = {
  new_ip: "First seen in retained access evidence — review lead, not a verdict.",
  impossible_travel:
    "Consecutive located observations imply impossible travel — review lead, not a verdict.",
  shared_device:
    "Three or more resolved agents share this device fingerprint — review signal, not proof of sharing.",
  authentication_burst:
    "Failed logins from the same IP in the 15 minutes before a successful login — same-IP correlation, review lead only.",
  repeated_webhook_failure:
    "Three or more failed deliveries for one provider inside 24 hours — review lead, not a verdict.",
};

const NOT_TRIGGERED_COPY: Record<RiskSignalName, string> = {
  new_ip: "No first-seen IP in the last 30 days.",
  impossible_travel: "No consecutive located observation triggered the rule.",
  shared_device: "No matching device group was found.",
  authentication_burst: "No burst pattern in the lookback.",
  repeated_webhook_failure:
    "No agent-attributed failed deliveries in the last 24 hours.",
};

/**
 * Honest copy for one evaluated signal. An unavailable signal always carries
 * its concrete reason — it is NEVER rendered as "safe".
 */
export function riskSignalDetail(result: RiskSignalResult): string {
  if (result.state === "unavailable") {
    return (
      UNAVAILABLE_REASON_COPY[result.reason] ??
      `Evidence is unavailable (${result.reason}).`
    );
  }
  if (result.state === "triggered") return TRIGGERED_COPY[result.signal];
  return NOT_TRIGGERED_COPY[result.signal];
}

/* ------------------------------------------------------------------------- */
/* Fee-consent copy — "No event" is never "declined"                          */
/* ------------------------------------------------------------------------- */

export function feeConsentReasonCopy(reason: string): string {
  switch (reason) {
    case "granted":
      return "Current policy-version consent granted.";
    case "revoked":
      return "Current policy-version consent revoked.";
    case "no_event":
      return "No fee-consent evidence recorded at the current policy version.";
    case "policy_not_active":
      return "The consent policy is not active — no current consent can apply.";
    default:
      return "Fee-consent evidence is unavailable.";
  }
}
