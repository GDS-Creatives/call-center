import { describe, expect, it } from "vitest";

import { maskCallerNumber } from "./caller-display";

describe("maskCallerNumber", () => {
  it("masks a caller number to the last four digits", () => {
    expect(maskCallerNumber("4567")).toBe("+1 ••• ••• 4567");
  });

  it("ignores formatting characters in the stored last four", () => {
    expect(maskCallerNumber(" 45-67 ")).toBe("+1 ••• ••• 4567");
  });

  it("returns null when there is no usable last-four metadata", () => {
    expect(maskCallerNumber(null)).toBeNull();
    expect(maskCallerNumber(undefined)).toBeNull();
    expect(maskCallerNumber("")).toBeNull();
    expect(maskCallerNumber("456")).toBeNull();
    expect(maskCallerNumber("45678")).toBeNull();
  });

  it("never leaks the full number or a hash", () => {
    const masked = maskCallerNumber("4567") ?? "";
    expect(masked).not.toContain("555");
    expect(masked).not.toMatch(/[a-f0-9]{16,}/i);
  });
});
