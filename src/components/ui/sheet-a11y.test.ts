import { describe, expect, it } from "vitest";
import {
  FOCUSABLE_SELECTOR,
  isBackdropClick,
  isDismissKey,
  nextFocusIndex,
} from "./sheet-a11y";

describe("nextFocusIndex", () => {
  it("wraps forward from the last focusable element", () => {
    expect(nextFocusIndex(2, 1, 3)).toBe(0);
  });

  it("wraps backward from the first focusable element", () => {
    expect(nextFocusIndex(0, -1, 3)).toBe(2);
  });

  it("keeps a single focusable element selected in either direction", () => {
    expect(nextFocusIndex(0, 1, 1)).toBe(0);
    expect(nextFocusIndex(0, -1, 1)).toBe(0);
  });

  it("returns no index when there are no focusable elements", () => {
    expect(nextFocusIndex(-1, 1, 0)).toBe(-1);
  });
});

describe("isDismissKey", () => {
  it("accepts Escape", () => {
    expect(isDismissKey("Escape")).toBe(true);
  });

  it("rejects other keys", () => {
    expect(isDismissKey("Enter")).toBe(false);
    expect(isDismissKey("Tab")).toBe(false);
    expect(isDismissKey("Esc")).toBe(false);
  });
});

describe("isBackdropClick", () => {
  it("is true only when the click target is the backdrop itself", () => {
    const backdrop = new EventTarget();
    const panel = new EventTarget();

    expect(isBackdropClick(backdrop, backdrop)).toBe(true);
    expect(isBackdropClick(panel, backdrop)).toBe(false);
    expect(isBackdropClick(null, backdrop)).toBe(false);
    expect(isBackdropClick(backdrop, null)).toBe(false);
  });
});

describe("FOCUSABLE_SELECTOR", () => {
  it("includes standard interactive controls and excludes disabled buttons", () => {
    expect(FOCUSABLE_SELECTOR).toContain("button:not([disabled])");
    expect(FOCUSABLE_SELECTOR).toContain("textarea:not([disabled])");
    expect(FOCUSABLE_SELECTOR).toContain("a[href]");
  });
});
