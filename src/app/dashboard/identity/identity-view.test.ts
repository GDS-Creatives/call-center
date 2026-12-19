import { describe, expect, it } from "vitest";
import { describeIdentityState, identityBadgeClass } from "./identity-view";

describe("agent identity view copy", () => {
  it("maps approved to a done state with no verify button", () => {
    const copy = describeIdentityState({ state: "approved", reason: "approved", decided_at: null });
    expect(copy.title).toBe("Identity verified");
    expect(copy.canVerify).toBe(false);
    expect(copy.supportLink).toBe(false);
    expect(identityBadgeClass(copy.badge)).toBe("badge badge-success");
  });

  it("a declined agent sees a clear reason, a verify action and a support link", () => {
    const copy = describeIdentityState({ state: "declined", reason: "declined", decided_at: null });
    expect(copy.title).toBe("Verification declined");
    expect(copy.detail).toContain("declined");
    expect(copy.detail).toContain("contact support");
    expect(copy.canVerify).toBe(true);
    expect(copy.supportLink).toBe(true);
    expect(identityBadgeClass(copy.badge)).toBe("badge badge-danger");
  });

  it("offers the verify action for not_yet_verified, pending and expired", () => {
    for (const state of ["not_yet_verified", "pending", "expired"] as const) {
      const copy = describeIdentityState({ state, reason: "no_record", decided_at: null });
      expect(copy.canVerify).toBe(true);
    }
  });

  it("never offers a verify action when not configured or unavailable", () => {
    const disabled = describeIdentityState({
      state: "not_configured",
      reason: "verification_disabled",
      decided_at: null,
    });
    expect(disabled.canVerify).toBe(false);
    expect(disabled.detail).toContain("No identity check is active");

    const missingTable = describeIdentityState({
      state: "not_configured",
      reason: "schema_missing",
      decided_at: null,
    });
    expect(missingTable.canVerify).toBe(false);

    const unavailable = describeIdentityState({
      state: "unavailable",
      reason: "read_error",
      decided_at: null,
    });
    expect(unavailable.canVerify).toBe(false);
    expect(unavailable.detail).toContain("could not check");
    expect(unavailable.detail).toContain("Try again shortly");
  });
});
