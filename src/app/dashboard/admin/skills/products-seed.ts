/**
 * Products-page defaults + slug reconciliation.
 *
 * The live `app.skills` rows use hyphenated slugs (`final-expense`). The
 * page used to compare against an underscore slug (`final_expense`), so it
 * re-POSTed "Final Expense" on every visit and hit the unique name
 * constraint (500). Comparison normalises `_` to `-`.
 */
export interface DefaultProduct {
  name: string;
  slug: string;
  sort: number;
}

export const DEFAULT_PRODUCTS: DefaultProduct[] = [
  { name: "Final Expense", slug: "final-expense", sort: 0 },
  { name: "Medicare", slug: "medicare", sort: 0 },
  { name: "ACA", slug: "aca", sort: 3 },
];

export function normaliseSlug(slug: string): string {
  return String(slug ?? "").trim().toLowerCase().replace(/_/g, "-");
}

export function missingDefaultProducts(existingSlugs: string[]): DefaultProduct[] {
  const existing = new Set(existingSlugs.map(normaliseSlug));
  return DEFAULT_PRODUCTS.filter((p) => !existing.has(normaliseSlug(p.slug)));
}
