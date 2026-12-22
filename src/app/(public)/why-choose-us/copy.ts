/**
 * /why-choose-us page-owned copy.
 *
 * The page's H1 is its OWN title. It used to print `src?.title` from the
 * legacy inline-blog CMS section ("posts"/"blog"), whose title is
 * "Blog Posts" — so the Why Choose Us page was headed "Blog Posts".
 */
export const WHY_CHOOSE_US_HEADING = "Why Choose Us";

export const WHY_CHOOSE_US_EYEBROW = "WHY CHOOSE US / 01";

export const WHY_CHOOSE_US_PLACEHOLDER =
  "We are putting the finishing touches on this page. In the meantime, explore how Coverage Calls works or create your account.";

export interface WhyChooseUsItem {
  title: string;
  excerpt?: string;
  body?: string;
  image?: string;
  author?: string;
  slug?: string;
}

/** The page's own CMS section slug. Never the blog / posts section. */
export const WHY_CHOOSE_US_SLUG = "why-choose-us";

/** Normalise the section content into renderable items (drops blanks). */
export function whyChooseUsItems(content: unknown): WhyChooseUsItem[] {
  const raw = (content as { items?: unknown } | null | undefined)?.items;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (it): it is WhyChooseUsItem =>
      !!it &&
      typeof it === "object" &&
      typeof (it as { title?: unknown }).title === "string" &&
      (it as { title: string }).title.trim().length > 0,
  );
}
