import { describe, it, expect, vi } from "vitest";

vi.mock("@/server/crypto", () => ({
  encryptSecret: vi.fn((s: string) => `enc:${s}`),
  decryptSecret: vi.fn((s: string) => {
    if (!s.startsWith("enc:")) throw new Error("Malformed encrypted secret");
    return s.slice(4);
  }),
}));

const { connectedSecondsOf, callerRevealFor } = await import("./caller-reveal");

const base = {
  connected_at: "2026-09-26T10:00:00.000Z",
  ended_at: "2026-09-26T10:02:00.000Z",
  caller_number_encrypted: "enc:+15551234567",
};

describe("caller reveal gate (Option A escrow)", () => {
  it("stays masked before the buffer is crossed", async () => {
    const out = callerRevealFor({ ...base, ended_at: "2026-09-26T10:00:20.000Z" }, 30);
    expect(out).toEqual({ revealed: false, caller_number: null });
  });

  it("reveals once connected seconds exceed the buffer", async () => {
    const out = callerRevealFor(base, 30);
    expect(out).toEqual({ revealed: true, caller_number: "+15551234567" });
  });

  it("reveals live calls already past the buffer", async () => {
    const out = callerRevealFor(
      { connected_at: new Date(Date.now() - 120_000).toISOString(), ended_at: null, caller_number_encrypted: "enc:+1" },
      30,
    );
    expect(out.revealed).toBe(true);
  });

  it("stays masked without escrow (old rows) or without connection", async () => {
    expect(callerRevealFor({ ...base, caller_number_encrypted: null }, 30).revealed).toBe(false);
    expect(callerRevealFor({ connected_at: null, ended_at: null, caller_number_encrypted: "enc:+1" }, 30).revealed).toBe(false);
  });

  it("stays masked when decryption fails", async () => {
    const out = callerRevealFor({ ...base, caller_number_encrypted: "corrupt" }, 30);
    expect(out).toEqual({ revealed: false, caller_number: null });
  });

  it("measures zero at exactly the buffer boundary", async () => {
    const out = callerRevealFor({ ...base, ended_at: "2026-09-26T10:00:30.000Z" }, 30);
    expect(out.revealed).toBe(false);
  });

  it("connectedSecondsOf handles live and ended calls", async () => {
    expect(connectedSecondsOf({ connected_at: null, ended_at: null })).toBe(0);
    expect(connectedSecondsOf(base)).toBe(120);
  });
});

/**
 * Phase C7 — the reveal is the RECEIPT of the atomic reveal+deduction event.
 * The persisted verdict (`app.calls.caller_reveal_state`) is the authority;
 * the elapsed time alone no longer opens the number.
 */
describe("caller reveal gate (Phase C7 — the verdict is the receipt)", () => {
  // Well past the buffer: only the verdict can keep this masked now.
  const past = { ...base, caller_reveal_state: "pending" };

  it("keeps the number masked while the event is still pending", () => {
    expect(callerRevealFor(past, 30)).toEqual({ revealed: false, caller_number: null });
  });

  it("keeps the number masked when the wallet was short (blocked)", () => {
    expect(callerRevealFor({ ...past, caller_reveal_state: "blocked" }, 30)).toEqual({
      revealed: false,
      caller_number: null,
    });
  });

  it("keeps the number masked when the call ended before the buffer", () => {
    expect(callerRevealFor({ ...past, caller_reveal_state: "not_crossed" }, 30)).toEqual({
      revealed: false,
      caller_number: null,
    });
  });

  it("opens the number once the wallet has paid (charged)", () => {
    expect(callerRevealFor({ ...past, caller_reveal_state: "charged" }, 30)).toEqual({
      revealed: true,
      caller_number: "+15551234567",
    });
  });

  it("opens the number when there was nothing to pay (free)", () => {
    expect(callerRevealFor({ ...past, caller_reveal_state: "free" }, 30)).toEqual({
      revealed: true,
      caller_number: "+15551234567",
    });
  });

  it("applies the OLD time-only rule to a pre-C7 (legacy) call", () => {
    expect(callerRevealFor({ ...past, caller_reveal_state: "legacy", ended_at: "2026-09-26T10:00:20.000Z" }, 30).revealed).toBe(false);
    expect(callerRevealFor({ ...past, caller_reveal_state: "legacy" }, 30).revealed).toBe(true);
  });

  it("falls back to the legacy rule when the column is absent (pre-migration rows)", () => {
    expect(callerRevealFor({ ...base, caller_reveal_state: undefined, ended_at: "2026-09-26T10:00:20.000Z" }, 30).revealed).toBe(false);
    expect(callerRevealFor({ ...base, caller_reveal_state: undefined }, 30).revealed).toBe(true);
  });

  it("keeps a privileged viewer unblocked even when the wallet was short", () => {
    // The admin/head bypass is unchanged: they are not the payer.
    expect(callerRevealFor({ ...past, caller_reveal_state: "blocked" }, 30, { privileged: true })).toEqual({
      revealed: true,
      caller_number: "+15551234567",
    });
  });
});
