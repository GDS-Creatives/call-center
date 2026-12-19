import { describe, expect, it } from "vitest";
import { callStates } from "@/domain/calls";
import {
  AGENT_360_DEFAULT_TAB,
  AGENT_360_EMPTY_STATES,
  AGENT_360_EXPORT_TRUNCATION_NOTICE,
  AGENT_360_LEDGER_TYPES,
  AGENT_360_RISK_DISCLAIMER,
  AGENT_360_RISK_LABELS,
  AGENT_360_RISK_TRIGGERED_NOTE,
  AGENT_360_TABS,
  AGENT_360_TAB_LABELS,
  AGENT_360_TYPE_OPTIONS,
  feeConsentReasonCopy,
  identityBadgeClass,
  identityCopyFor,
  riskSignalBadgeClass,
  riskSignalDetail,
  riskSignalStateLabel,
} from "./agent-360";
import type { RiskSignalResult } from "./access-risk";
import { ACCESS_EVENTS } from "@/server/services/access-log";
import { WEBHOOK_STATUSES } from "@/server/services/webhook-log";
import { LEDGER_TYPES } from "@/server/services/admin-credits";
import type { IdentityVerificationRead, IdentityVerificationState } from "./identity-verification";

function risk(overrides: Partial<RiskSignalResult>): RiskSignalResult {
  return {
    signal: "new_ip",
    state: "unavailable",
    count: null,
    reason: "no_trusted_ip",
    thresholds: {},
    evidence: [],
    ...overrides,
  };
}

describe("Agent 360 vocabulary", () => {
  it("fixes the six tab ids and labels from the contract (§6.7)", () => {
    expect(AGENT_360_TABS).toEqual([
      "overview",
      "calls",
      "payments",
      "access-logs",
      "webhooks",
      "compliance",
    ]);
    expect(AGENT_360_TAB_LABELS).toEqual({
      overview: "Overview",
      calls: "Calls",
      payments: "Payments",
      "access-logs": "Access Logs",
      webhooks: "Webhooks",
      compliance: "Compliance",
    });
    expect(AGENT_360_DEFAULT_TAB).toBe("overview");
  });

  it("keeps the type vocabularies in lockstep with the canonical closed lists", () => {
    expect(AGENT_360_TYPE_OPTIONS.calls.map((option) => option.value)).toEqual([...callStates]);
    expect(AGENT_360_TYPE_OPTIONS["access-logs"].map((option) => option.value)).toEqual([
      ...ACCESS_EVENTS,
    ]);
    expect(AGENT_360_TYPE_OPTIONS.webhooks.map((option) => option.value)).toEqual([
      ...WEBHOOK_STATUSES,
    ]);
    expect(AGENT_360_TYPE_OPTIONS.payments.map((option) => option.value)).toEqual([
      ...LEDGER_TYPES,
    ]);
    expect(AGENT_360_LEDGER_TYPES).toEqual(LEDGER_TYPES);
    expect(AGENT_360_TYPE_OPTIONS.overview).toEqual([]);
    expect(AGENT_360_TYPE_OPTIONS.compliance).toEqual([]);
  });

  it("uses the honest empty-state copy from the tab contracts", () => {
    expect(AGENT_360_EMPTY_STATES.calls).toBe("No calls match the selected filters.");
    expect(AGENT_360_EMPTY_STATES.payments).toBe(
      "No wallet activity matches the selected filters.",
    );
    expect(AGENT_360_EMPTY_STATES["access-logs"]).toBe(
      "No access evidence matches the selected filters.",
    );
    expect(AGENT_360_EMPTY_STATES.webhooks).toBe(
      "No agent-attributed webhook deliveries match the selected filters.",
    );
    expect(AGENT_360_EMPTY_STATES.feeConsent).toBe("No fee-consent evidence recorded");
    expect(AGENT_360_EMPTY_STATES.webhookFailures).toBe(
      "No agent-attributed failed deliveries in the last 24 hours.",
    );
    expect(AGENT_360_EMPTY_STATES.deviceGroup).toBe("No matching device group was found.");
    expect(AGENT_360_EXPORT_TRUNCATION_NOTICE).toBe(
      "Export truncated at 5,000 rows. Narrow the filters to export the remaining evidence.",
    );
  });
});

describe("identity-verification copy (§5.2)", () => {
  const expected: Record<IdentityVerificationState, string> = {
    not_configured: "Identity verification is not configured",
    not_yet_verified: "Not yet verified",
    pending: "Verification pending",
    review: "Manual review required",
    approved: "Verified",
    declined: "Verification declined",
    expired: "Verification expired",
    unavailable: "Identity verification status is temporarily unavailable",
  };

  it("maps all eight states one-for-one to the exact copy", () => {
    for (const [state, title] of Object.entries(expected)) {
      const read: IdentityVerificationRead = {
        state: state as IdentityVerificationState,
        reason: "approved",
        decided_at: null,
      };
      const copy = identityCopyFor(read);
      expect(copy.title).toBe(title);
    }
    expect(identityCopyFor({ state: "not_configured", reason: "verification_disabled", decided_at: null }))
      .toMatchObject({ detail: "No identity check is active." });
    expect(identityCopyFor({ state: "not_yet_verified", reason: "no_record", decided_at: null }))
      .toMatchObject({ detail: "No identity-verification record exists for this agent." });
  });

  it("maps badge variants to existing design-system classes", () => {
    expect(identityBadgeClass("success")).toBe("badge badge-success");
    expect(identityBadgeClass("warning")).toBe("badge badge-warning");
    expect(identityBadgeClass("error")).toBe("badge badge-danger");
    expect(identityBadgeClass("info")).toBe("badge badge-info");
    expect(identityBadgeClass("default")).toBe("badge");
  });
});

describe("risk signal copy — a review lead, never a verdict", () => {
  it("labels all five signals and carries the review disclaimer", () => {
    expect(Object.keys(AGENT_360_RISK_LABELS)).toHaveLength(5);
    expect(AGENT_360_RISK_LABELS.new_ip).toBe("New IP");
    expect(AGENT_360_RISK_LABELS.impossible_travel).toBe("Impossible travel");
    expect(AGENT_360_RISK_LABELS.shared_device).toBe("Shared device");
    expect(AGENT_360_RISK_LABELS.authentication_burst).toBe("Authentication burst");
    expect(AGENT_360_RISK_LABELS.repeated_webhook_failure).toBe("Repeated webhook failure");
    expect(AGENT_360_RISK_DISCLAIMER).toBe("Risk signals are review leads, never a verdict.");
    expect(AGENT_360_RISK_TRIGGERED_NOTE).toBe("Review signal — not a verdict");
  });

  it("states are labelled triggered / not triggered / unavailable", () => {
    expect(riskSignalStateLabel("triggered")).toBe("Review signal");
    expect(riskSignalStateLabel("not_triggered")).toBe("Not triggered");
    expect(riskSignalStateLabel("unavailable")).toBe("Unavailable");
    expect(riskSignalBadgeClass("triggered")).toBe("badge badge-warning");
    expect(riskSignalBadgeClass("not_triggered")).toBe("badge");
    expect(riskSignalBadgeClass("unavailable")).toBe("badge badge-info");
  });

  it("uses the retained-evidence wording for a new-IP trigger and 'not proof' for shared devices", () => {
    const newIp = riskSignalDetail(risk({ signal: "new_ip", state: "triggered", count: 1 }));
    expect(newIp).toContain("First seen in retained access evidence");
    expect(newIp).toContain("not a verdict");

    const shared = riskSignalDetail(
      risk({ signal: "shared_device", state: "triggered", count: 3 }),
    );
    expect(shared).toContain("review signal");
    expect(shared).toContain("not proof of sharing");
  });

  it("never labels unavailable evidence as safe and keeps the concrete reason", () => {
    const noIp = riskSignalDetail(risk({ reason: "no_trusted_ip" }));
    expect(noIp).toContain("No trusted access IP is recorded");
    expect(noIp).toContain("unavailable");

    const noFingerprint = riskSignalDetail(
      risk({ signal: "shared_device", reason: "device_fingerprint_not_configured" }),
    );
    expect(noFingerprint).toContain("Device fingerprint collection is not configured");

    const noGeo = riskSignalDetail(
      risk({ signal: "impossible_travel", reason: "location_evidence_not_configured" }),
    );
    expect(noGeo).toContain("No location evidence is configured");
    expect(noGeo.toLowerCase()).not.toContain("safe");

    const failedRead = riskSignalDetail(risk({ reason: "risk_read_error" }));
    expect(failedRead).toContain("could not be read");
    expect(failedRead.toLowerCase()).not.toContain("safe");
  });

  it("uses 'No agent-attributed failed deliveries' wording for webhook failures", () => {
    const notTriggered = riskSignalDetail(
      risk({
        signal: "repeated_webhook_failure",
        state: "not_triggered",
        count: 0,
        reason: "no_agent_attributed_failed_deliveries_24h",
      }),
    );
    expect(notTriggered).toBe("No agent-attributed failed deliveries in the last 24 hours.");
    expect(notTriggered.toLowerCase()).not.toContain("healthy");
  });

  it("uses 'No matching device group' wording for a non-triggered shared-device signal", () => {
    const notTriggered = riskSignalDetail(
      risk({
        signal: "shared_device",
        state: "not_triggered",
        count: 0,
        reason: "no_matching_device_group",
      }),
    );
    expect(notTriggered).toBe("No matching device group was found.");
    expect(notTriggered).not.toContain("unique device");
  });
});

describe("fee-consent copy", () => {
  it("never calls 'no event' a decline", () => {
    expect(feeConsentReasonCopy("no_event")).toContain("No fee-consent evidence recorded");
    expect(feeConsentReasonCopy("no_event").toLowerCase()).not.toContain("declined");
    expect(feeConsentReasonCopy("granted")).toContain("granted");
    expect(feeConsentReasonCopy("revoked")).toContain("revoked");
    expect(feeConsentReasonCopy("policy_not_active")).toContain("not active");
  });
});
