/**
 * D6 — the per-agency billing mode.
 *
 * `app.agencies.require_subscription_for_online` is the single writable
 * source of truth: false = pay-as-you-go (a funded wallet alone unlocks Go
 * Online), true = subscription + wallet. These helpers keep the two labels
 * and the boolean mapping in ONE place, so the admin plans page and the
 * agency detail page can never drift apart.
 */

export type AgencyBillingMode = "pay-as-you-go" | "subscription";

export const AGENCY_BILLING_MODE_LABELS: Record<AgencyBillingMode, string> = {
  "pay-as-you-go": "Pay-as-you-go",
  subscription: "Subscription + wallet",
};

/** The existing boolean → the label an admin sees. */
export function billingModeFromFlag(flag: boolean | null | undefined): AgencyBillingMode {
  return flag === true ? "subscription" : "pay-as-you-go";
}

/** The label an admin picks → the existing boolean that is written. */
export function billingModeToFlag(mode: AgencyBillingMode): boolean {
  return mode === "subscription";
}
