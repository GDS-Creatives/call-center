import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRODUCTS,
  missingDefaultProducts,
  normaliseSlug,
} from "./products-seed";

describe("products page defaults", () => {
  it("uses the live canonical hyphenated slugs", () => {
    expect(DEFAULT_PRODUCTS.map((p) => p.slug)).toEqual([
      "final-expense",
      "medicare",
      "aca",
    ]);
    expect(normaliseSlug("final_expense")).toBe("final-expense");
  });

  it("never re-seeds a product that already exists (including legacy underscore slugs)", () => {
    expect(missingDefaultProducts(["final-expense", "medicare", "aca"])).toEqual([]);
    expect(missingDefaultProducts(["final_expense", "medicare", "aca"])).toEqual([]);
    expect(missingDefaultProducts(["medicare", "aca"]).map((p) => p.name)).toEqual([
      "Final Expense",
    ]);
    expect(missingDefaultProducts([]).map((p) => p.name)).toEqual([
      "Final Expense",
      "Medicare",
      "ACA",
    ]);
  });
});
