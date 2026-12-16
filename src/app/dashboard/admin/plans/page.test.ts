import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AgencyBillingModeControl, type BillingAgency } from "./page";
import {
  AGENCY_BILLING_MODE_LABELS,
  billingModeFromFlag,
  billingModeToFlag,
} from "@/domain/agency-billing";

const agency: BillingAgency = {
  id: "agency-1",
  name: "Acme Calls",
  slug: "acme-calls",
  require_subscription_for_online: false,
};

function radioTag(html: string, value: string): string {
  return html.match(new RegExp(`<input[^>]*value="${value}"[^>]*>`))?.[0] ?? "";
}

describe("the per-agency billing mode", () => {
  it("maps the existing boolean to the two labels", () => {
    expect(billingModeFromFlag(false)).toBe("pay-as-you-go");
    expect(billingModeFromFlag(true)).toBe("subscription");
    // A missing flag is pay-as-you-go: the new-agency column default.
    expect(billingModeFromFlag(null)).toBe("pay-as-you-go");
    expect(billingModeFromFlag(undefined)).toBe("pay-as-you-go");
  });

  it("maps the chosen label back to the boolean that is written", () => {
    expect(billingModeToFlag("pay-as-you-go")).toBe(false);
    expect(billingModeToFlag("subscription")).toBe(true);
  });

  it("shows both labels", () => {
    const html = renderToStaticMarkup(
      createElement(AgencyBillingModeControl, {
        agency,
        mode: "pay-as-you-go",
        onChange: () => {},
      }),
    );

    expect(html).toContain(AGENCY_BILLING_MODE_LABELS["pay-as-you-go"]);
    expect(html).toContain(AGENCY_BILLING_MODE_LABELS.subscription);
    expect(html).toContain("Pay-as-you-go");
    expect(html).toContain("Subscription + wallet");
  });

  it("checks the radio that matches the stored boolean", () => {
    const payAsYouGo = renderToStaticMarkup(
      createElement(AgencyBillingModeControl, {
        agency,
        mode: billingModeFromFlag(agency.require_subscription_for_online),
        onChange: () => {},
      }),
    );
    expect(radioTag(payAsYouGo, "pay-as-you-go")).toContain("checked");
    expect(radioTag(payAsYouGo, "subscription")).not.toContain("checked");

    const subscription = renderToStaticMarkup(
      createElement(AgencyBillingModeControl, {
        agency,
        mode: billingModeFromFlag(true),
        onChange: () => {},
      }),
    );
    expect(radioTag(subscription, "subscription")).toContain("checked");
    expect(radioTag(subscription, "pay-as-you-go")).not.toContain("checked");
  });

  it("names the agency so the group is not anonymous", () => {
    const html = renderToStaticMarkup(
      createElement(AgencyBillingModeControl, {
        agency,
        mode: "pay-as-you-go",
        onChange: () => {},
      }),
    );

    expect(html).toContain('aria-label="Billing mode for Acme Calls"');
    expect(html).toContain('name="billing-mode-agency-1"');
  });
});
