import { describe, expect, it } from "vitest";
import { formatCents, ledgerSummaryView, summarizeLedgerEntries, type LedgerSummaryState } from "./ledger-summary";

/**
 * Regression pins for the visual-QA finding "NET MOVEMENT card is stuck at
 * '—' / Loading…": a failed summary request must resolve to an honest
 * unavailable state, never an eternal loading state.
 */
describe("ledger summary state", () => {
  it("sums positive rows as money in and negative rows as money out", () => {
    const summary = summarizeLedgerEntries(
      [{ amount_cents: 25000 }, { amount_cents: -500 }, { amount_cents: -3200 }, { amount_cents: 1000 }],
      42,
    );
    expect(summary).toEqual({ inCents: 26000, outCents: 3700, total: 42, fetched: 4 });
  });

  it("sums numeric strings returned by the API without concatenating them", () => {
    const rows = [
      { amount_cents: "200" },
      { amount_cents: "123" },
      { amount_cents: "1000" },
      { amount_cents: "-50" },
    ] as unknown as { amount_cents: number }[];
    const summary = summarizeLedgerEntries(rows, 4);
    expect(summary).toEqual({ inCents: 1323, outCents: 50, total: 4, fetched: 4 });
    const view = ledgerSummaryView({ status: "ready", summary });
    expect(view.moneyIn).toBe("+$13.23");
    expect(view.net).toBe("$12.73");
  });

  it("treats zero-amount rows as out (never negative money in)", () => {
    const summary = summarizeLedgerEntries([{ amount_cents: 0 }, { amount_cents: 500 }], 2);
    expect(summary.inCents).toBe(500);
    expect(summary.outCents).toBe(0);
  });

  it("shows loading only while the request is in flight", () => {
    const view = ledgerSummaryView({ status: "loading" });
    expect(view.net).toBe("—");
    expect(view.foot).toBe("Loading…");
  });

  it("resolves a failed request to an explicit unavailable state — never 'Loading…'", () => {
    const view = ledgerSummaryView({ status: "error" });
    expect(view.net).toBe("—");
    expect(view.foot).toBe("Summary unavailable");
    expect(view.foot).not.toContain("Loading");
  });

  it("shows the real numbers for a ready summary, including net movement", () => {
    const state: LedgerSummaryState = {
      status: "ready",
      summary: { inCents: 26000, outCents: 3700, total: 42, fetched: 42 },
    };
    const view = ledgerSummaryView(state);
    expect(view.moneyIn).toBe("+$260.00");
    expect(view.moneyOut).toBe("−$37.00");
    expect(view.net).toBe("$223.00");
    expect(view.foot).toBe("Last 42 of 42 entries");
  });

  it("formats a negative net movement without crashing", () => {
    const view = ledgerSummaryView({
      status: "ready",
      summary: { inCents: 100, outCents: 500, total: 2, fetched: 2 },
    });
    expect(view.net).toBe(formatCents(-400));
  });
});
