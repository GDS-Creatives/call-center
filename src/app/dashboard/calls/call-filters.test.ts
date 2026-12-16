import { describe, expect, it } from "vitest";

import {
  datePresetForFilters,
  dateRangeError,
  dateRangeForPreset,
  formatDateInput,
} from "./date-range";
import {
  parseSavedViews,
  removeSavedView,
  serializeSavedViews,
  upsertSavedView,
} from "./saved-views";
import { EMPTY_CALL_FILTERS, parseCallFilters } from "./url-state";

describe("Calls Hub date ranges", () => {
  // The server interprets a date-only bound as a UTC day boundary, so the
  // client must build its calendar keys on the UTC clock too. The fixtures
  // are therefore UTC-anchored, not local midnight — otherwise the expected
  // values would depend on the machine's timezone.
  const today = new Date(Date.UTC(2026, 11, 10));

  it("builds inclusive quick ranges", () => {
    expect(dateRangeForPreset("7d", today)).toEqual({ from: "2026-12-04", to: "2026-12-10" });
    expect(dateRangeForPreset("30d", today)).toEqual({ from: "2026-11-11", to: "2026-12-10" });
    expect(dateRangeForPreset("90d", today)).toEqual({ from: "2026-09-12", to: "2026-12-10" });
  });

  it("recognises a quick preset and falls back to custom", () => {
    expect(datePresetForFilters(dateRangeForPreset("30d", today), today)).toBe("30d");
    expect(datePresetForFilters({ from: "2026-01-01", to: "2026-01-31" }, today)).toBe("custom");
  });

  it("formats a UTC calendar date without drift", () => {
    expect(formatDateInput(new Date(Date.UTC(2026, 0, 2)))).toBe("2026-01-02");
  });

  it("does not shift the day for an instant that is a different local date", () => {
    // 2026-01-02T02:00Z is still 2026-01-01 in New York and 2026-01-02 in
    // Berlin. The UTC calendar key must not depend on the viewer's timezone.
    expect(formatDateInput(new Date("2026-01-02T02:00:00.000Z"))).toBe("2026-01-02");
  });

  it("rejects an inverted date range instead of returning an empty result", () => {
    expect(dateRangeError("2026-12-10", "2026-12-01")).toBe(
      "Start date must be on or before the end date.",
    );
  });

  it("accepts a valid or half-open date range", () => {
    expect(dateRangeError("2026-12-01", "2026-12-10")).toBeNull();
    expect(dateRangeError("2026-12-01", "2026-12-01")).toBeNull();
    expect(dateRangeError("2026-12-01", "")).toBeNull();
    expect(dateRangeError("", "2026-12-01")).toBeNull();
  });
});

describe("Calls Hub saved views", () => {
  it("round-trips a named filter set", () => {
    const filters = { ...EMPTY_CALL_FILTERS, campaign: "campaign-1", converted: "true" };
    const views = upsertSavedView([], "Qualified", filters);
    const restored = parseSavedViews(serializeSavedViews(views));
    expect(restored).toEqual([{ name: "Qualified", filters }]);
  });

  it("replaces a view with the same name", () => {
    const first = upsertSavedView([], "Daily", { ...EMPTY_CALL_FILTERS, state: "ended" });
    const second = upsertSavedView(first, "Daily", { ...EMPTY_CALL_FILTERS, state: "missed" });
    expect(second).toHaveLength(1);
    expect(second[0].filters.state).toBe("missed");
  });

  it("removes a saved view", () => {
    const views = upsertSavedView([], "Daily", EMPTY_CALL_FILTERS);
    expect(removeSavedView(views, "Daily")).toEqual([]);
  });

  it("ignores malformed storage instead of breaking the page", () => {
    expect(parseSavedViews("not-json")).toEqual([]);
    expect(parseSavedViews(JSON.stringify([{ name: "", filters: {} }]))).toEqual([]);
    expect(parseSavedViews(JSON.stringify([{ name: "Valid", filters: { campaign: 7 } }]))).toEqual([
      { name: "Valid", filters: parseCallFilters("") },
    ]);
  });
});
