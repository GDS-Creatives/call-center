import { describe, expect, it, vi } from "vitest";
import {
  buildSetupSteps,
  readSetupResponse,
  type SetupStatusData,
} from "./setup-card";

const completeSetup: SetupStatusData = {
  agent_id: "agent_123",
  identity_status: "not_required",
  approval_status: "approved",
  wallet_balance_cents: 1250,
  wallet_funded: true,
  funding_locked: false,
  funding_lock_enforced: false,
  funding_locked_since: null,
  days_since_funding: null,
  funding_warning: false,
  onboarding_booked: true,
  training_done: true,
  training_published: true,
  can_go_live: true,
  blockers: [],
  products: ["Solar"],
  licensed_states: ["CA", "TX"],
};

describe("setup card view model", () => {
  it("maps every completed step to a done or ready state", () => {
    const steps = buildSetupSteps(completeSetup);

    expect(steps).toHaveLength(5);
    expect(steps.map((step) => step.id)).toEqual([
      "identity",
      "wallet",
      "onboarding",
      "training",
      "go-live",
    ]);
    expect(steps[1].status).toBe("done");
    expect(steps[1].statusLabel).toBe("Done");
    expect(steps[2].status).toBe("done");
    expect(steps[3].status).toBe("done");
    expect(steps[4].status).toBe("ready");
    expect(steps[4].statusLabel).toBe("Ready");
  });

  it("shows identity as neutral and not required", () => {
    const [identity] = buildSetupSteps(completeSetup);

    expect(identity.status).toBe("neutral");
    expect(identity.statusLabel).toBe("Not required");
    expect(identity.detail).toContain("not required right now");
    expect(identity.detail).toContain("no action needed");
    expect(identity.detail).not.toContain("later phase");
    expect(identity.cta).toBeUndefined();
  });

  it("formats wallet cents as US currency", () => {
    const steps = buildSetupSteps({
      ...completeSetup,
      wallet_balance_cents: 1234,
      wallet_funded: false,
    });

    expect(steps[1].detail).toContain("$12.34");
    expect(steps[1].status).toBe("action");
    expect(steps[1].cta).toEqual({
      href: "/dashboard/wallet/agent",
      label: "Add funds",
    });
  });

  it("lists the API blockers when go-live is locked", () => {
    const steps = buildSetupSteps({
      ...completeSetup,
      can_go_live: false,
      blockers: ["wallet not funded", "training not completed"],
    });

    const goLive = steps[4];
    expect(goLive.status).toBe("locked");
    expect(goLive.statusLabel).toBe("Locked");
    expect(goLive.blockers).toEqual([
      "wallet not funded",
      "training not completed",
    ]);
  });

  it("shows training as not started (never done) when the agency has published no tutorials", () => {
    // F2 — zero published tutorials used to report training complete.
    const steps = buildSetupSteps({
      ...completeSetup,
      training_done: false,
      training_published: false,
    });
    const training = steps[3];

    expect(training.status).toBe("neutral");
    expect(training.statusLabel).toBe("Not started");
    expect(training.detail).toContain("has not published training yet");
    expect(training.cta).toBeUndefined();
  });

  it("asks for training when tutorials are published but not completed", () => {
    const steps = buildSetupSteps({
      ...completeSetup,
      training_done: false,
      training_published: true,
    });
    const training = steps[3];

    expect(training.status).toBe("action");
    expect(training.statusLabel).toBe("Action needed");
    expect(training.cta).toEqual({ href: "/dashboard/tutorials", label: "Watch training" });
  });

  it("provides the required actions for incomplete setup steps", () => {
    const steps = buildSetupSteps({
      ...completeSetup,
      wallet_funded: false,
      onboarding_booked: false,
      training_done: false,
      can_go_live: false,
      blockers: ["agent profile not found"],
    });

    expect(steps[1].cta?.href).toBe("/dashboard/wallet/agent");
    expect(steps[2].cta).toEqual({
      href: "/dashboard/onboarding",
      label: "Book your onboarding call",
    });
    expect(steps[3].cta).toEqual({
      href: "/dashboard/tutorials",
      label: "Watch training",
    });
  });

  // D8 — the 14-day funding lock and its day-10 warning.
  it("shows the enforced funding lock as a locked wallet step", () => {
    const steps = buildSetupSteps({
      ...completeSetup,
      wallet_funded: false,
      funding_warning: true,
      funding_locked: true,
      funding_lock_enforced: true,
      days_since_funding: 15,
      can_go_live: false,
      blockers: ["a funding top-up in the last 14 days"],
    });

    expect(steps[1].status).toBe("locked");
    expect(steps[1].statusLabel).toBe("Locked");
    expect(steps[1].detail).toContain("Locked");
    expect(steps[1].detail).toContain("unlock automatically");
    expect(steps[1].cta).toEqual({
      href: "/dashboard/wallet/agent",
      label: "Add funds",
    });
  });

  it("shows the day-10 warning as an action before the lock", () => {
    const steps = buildSetupSteps({
      ...completeSetup,
      wallet_funded: false,
      funding_warning: true,
      days_since_funding: 11,
      can_go_live: false,
      blockers: [],
    });

    expect(steps[1].status).toBe("action");
    expect(steps[1].statusLabel).toBe("Action needed");
    expect(steps[1].detail).toContain("No funding for 11 days");
    expect(steps[1].cta?.href).toBe("/dashboard/wallet/agent");
  });

  it("shows a computed lock with enforcement off as pending, not locked out", () => {
    const steps = buildSetupSteps({
      ...completeSetup,
      wallet_balance_cents: 0,
      wallet_funded: false,
      funding_warning: true,
      funding_locked: true,
      funding_lock_enforced: false,
      days_since_funding: 30,
      can_go_live: false,
      blockers: [],
    });

    // The lock is computed but NOT applied. The warning is still accurate,
    // but the agent must not be told that they are locked out of routing.
    expect(steps[1].status).toBe("action");
    expect(steps[1].statusLabel).toBe("Lock pending");
    expect(steps[1].detail).toContain("not enforced");
    expect(steps[1].detail).toContain("No funding for 30 days");
    expect(steps[1].detail).not.toMatch(/^Locked/);
    expect(steps[1].detail).not.toContain("locked out");
    expect(steps[1].cta).toEqual({
      href: "/dashboard/wallet/agent",
      label: "Add funds",
    });
  });

  // G1 — the agent-facing identity step.
  it("offers the Verify identity action when verification has not started", () => {
    const [identity] = buildSetupSteps({
      ...completeSetup,
      identity_status: "not_yet_verified",
      can_go_live: false,
    });
    expect(identity.status).toBe("action");
    expect(identity.statusLabel).toBe("Action needed");
    expect(identity.cta).toEqual({ href: "/dashboard/identity", label: "Verify identity" });
  });

  it("shows approved identity as done with no action", () => {
    const [identity] = buildSetupSteps({ ...completeSetup, identity_status: "approved" });
    expect(identity.status).toBe("done");
    expect(identity.statusLabel).toBe("Verified");
    expect(identity.detail).toContain("verified");
    expect(identity.cta).toBeUndefined();
  });

  it("shows pending and expired identities as needing the Verify identity action", () => {
    for (const status of ["pending", "expired"] as const) {
      const [identity] = buildSetupSteps({ ...completeSetup, identity_status: status });
      expect(identity.status).toBe("action");
      expect(identity.cta).toEqual({ href: "/dashboard/identity", label: "Verify identity" });
    }
  });

  it("shows manual review without a re-verify button", () => {
    const [identity] = buildSetupSteps({ ...completeSetup, identity_status: "review" });
    expect(identity.status).toBe("action");
    expect(identity.statusLabel).toBe("In review");
    expect(identity.cta).toEqual({ href: "/dashboard/identity", label: "View status" });
  });

  it("a declined agent sees a clear reason and a support link", () => {
    const [identity] = buildSetupSteps({ ...completeSetup, identity_status: "declined" });
    expect(identity.status).toBe("locked");
    expect(identity.statusLabel).toBe("Declined");
    expect(identity.detail).toContain("declined");
    expect(identity.detail).toContain("contact support");
    expect(identity.cta).toEqual({ href: "/dashboard/support", label: "Contact support" });
  });

  it("shows not configured / unavailable as a neutral Unavailable state", () => {
    for (const status of ["not_configured", "unavailable"] as const) {
      const [identity] = buildSetupSteps({ ...completeSetup, identity_status: status });
      expect(identity.status).toBe("neutral");
      expect(identity.statusLabel).toBe("Unavailable");
      expect(identity.cta).toBeUndefined();
    }
  });
});

describe("setup card API response handling", () => {
  it("accepts every G1 identity status and rejects an unknown one", async () => {
    for (const status of [
      "not_required",
      "not_configured",
      "not_yet_verified",
      "pending",
      "review",
      "approved",
      "declined",
      "expired",
      "unavailable",
    ]) {
      const response = {
        ok: true,
        json: async () => ({ success: true, data: { ...completeSetup, identity_status: status } }),
      };
      await expect(readSetupResponse(response)).resolves.toMatchObject({ identity_status: status });
    }

    const bad = {
      ok: true,
      json: async () => ({ success: true, data: { ...completeSetup, identity_status: "verified" } }),
    };
    await expect(readSetupResponse(bad)).resolves.toBeNull();
  });

  it("does not throw or parse the body for a non-OK response", async () => {
    const json = vi.fn();

    await expect(
      readSetupResponse({ ok: false, json }),
    ).resolves.toBeNull();
    expect(json).not.toHaveBeenCalled();
  });

  it("returns setup data from a valid success envelope", async () => {
    const response = {
      ok: true,
      json: async () => ({ success: true, data: completeSetup }),
    };

    await expect(readSetupResponse(response)).resolves.toEqual(completeSetup);
  });

  it("degrades to null for a malformed response", async () => {
    const response = {
      ok: true,
      json: async () => ({ success: true, data: { agent_id: "agent_123" } }),
    };

    await expect(readSetupResponse(response)).resolves.toBeNull();
  });
});
