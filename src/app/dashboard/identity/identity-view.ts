import type {
  IdentityVerificationRead,
  IdentityVerificationState,
} from "@/domain/identity-verification";

/**
 * The agent-facing copy for the identity states (G1). Pure presentation
 * mapping — the verdict itself always comes from the canonical reader.
 */
export interface IdentityViewCopy {
  title: string;
  detail: string;
  badge: "default" | "success" | "warning" | "error" | "info";
  /** Show the "Verify identity" button (starts a new Didit session). */
  canVerify: boolean;
  /** Offer the support link (a declined agent always sees one). */
  supportLink: boolean;
}

type BadgeVariant = IdentityViewCopy["badge"];

function stateCopy(state: IdentityVerificationState): IdentityViewCopy {
  switch (state) {
    case "approved":
      return {
        title: "Identity verified",
        detail: "Your identity verification is approved. You can go live once your other setup steps are complete.",
        badge: "success",
        canVerify: false,
        supportLink: false,
      };
    case "pending":
      return {
        title: "Verification pending",
        detail: "Your identity check has started but is not finished yet. Continue with Didit to complete it.",
        badge: "warning",
        canVerify: true,
        supportLink: false,
      };
    case "review":
      return {
        title: "Manual review required",
        detail: "Didit has sent your verification for manual review. No action is needed right now — check back shortly.",
        badge: "warning",
        canVerify: false,
        supportLink: true,
      };
    case "declined":
      return {
        title: "Verification declined",
        detail: "Your identity verification was declined. If you believe this is a mistake, contact support before trying again.",
        badge: "error",
        canVerify: true,
        supportLink: true,
      };
    case "expired":
      return {
        title: "Verification expired",
        detail: "Your identity verification link expired. Start a new verification check.",
        badge: "warning",
        canVerify: true,
        supportLink: true,
      };
    case "not_yet_verified":
      return {
        title: "Not yet verified",
        detail: "No identity-verification record exists for you yet. Verify your identity to go live.",
        badge: "warning",
        canVerify: true,
        supportLink: false,
      };
    case "not_configured":
      return {
        title: "Identity verification is not configured",
        detail: "No identity check is active right now. You do not need to do anything.",
        badge: "default",
        canVerify: false,
        supportLink: false,
      };
    case "unavailable":
    default:
      return {
        title: "Identity verification status is temporarily unavailable",
        detail: "We could not check your identity status right now. Try again shortly — this does not block your account.",
        badge: "default",
        canVerify: false,
        supportLink: true,
      };
  }
}

export function describeIdentityState(read: IdentityVerificationRead): IdentityViewCopy {
  const copy = stateCopy(read.state);
  // "not_configured / verification_disabled" is the honest "no check active"
  // state; the masked-missing-table case shows the same copy.
  if (read.state === "not_configured" && read.reason === "schema_missing") {
    return {
      ...copy,
      detail: "No identity check is active right now.",
    };
  }
  return copy;
}

/** The badge class name for a copy variant (existing design-system classes). */
export function identityBadgeClass(badge: BadgeVariant): string {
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
