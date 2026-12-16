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
    expect(identity.detail).toContain("not part of go-live yet");
    expect(identity.detail).toContain("later phase");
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
});

describe("setup card API response handling", () => {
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
