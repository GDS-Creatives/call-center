import { describe, expect, it } from "vitest";
import { copyrightLine, copyrightYear } from "./copyright";

describe("public copyright line", () => {
  it("derives the year from the current date instead of a hardcoded one", () => {
    expect(copyrightYear(new Date("2026-12-20T12:00:00Z"))).toBe(2026);
    expect(copyrightLine(2026)).toBe("© 2026 Coverage Calls. All rights reserved.");
  });

  it("defaults to the current year", () => {
    expect(copyrightLine()).toBe(`© ${new Date().getFullYear()} Coverage Calls. All rights reserved.`);
  });
});
