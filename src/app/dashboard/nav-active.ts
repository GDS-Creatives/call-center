/**
 * Sidebar active-state resolution.
 *
 * The old matcher was `pathname === href || pathname.startsWith(href + "/")`
 * applied to every item, which meant an INDEX route like "/dashboard"
 * highlighted "Home" on every dashboard page (and the admin overview item
 * stayed lit on every admin sub-page). It is pure so the rules can be pinned
 * by unit tests without a DOM.
 *
 * Rules:
 *  - index routes ("/dashboard", "/dashboard/admin", "/dashboard/publisher")
 *    match EXACTLY — a prefix match would light the home item everywhere;
 *  - every other href matches itself or one of its descendants;
 *  - query-string hrefs (admin payments tabs like
 *    "/dashboard/admin/payments?tab=credits") cannot be verified from the
 *    pathname alone, so they never claim the highlight — the bare parent
 *    item ("/dashboard/admin/payments") stays active and truthful;
 *  - only ONE item is active: the most specific match wins, so a parent
 *    section never lights up alongside the real child page.
 */

const EXACT_ONLY = new Set(["/dashboard", "/dashboard/admin", "/dashboard/publisher"]);

/** The path portion of an href (query string removed). */
export function stripHrefQuery(href: string): string {
  const at = href.indexOf("?");
  return at === -1 ? href : href.slice(0, at);
}

/** True when `href` addresses the current `pathname` (see module rules). */
export function navItemMatches(pathname: string, href: string): boolean {
  if (href.includes("?")) return false;
  const path = stripHrefQuery(href);
  if (!path) return false;
  if (EXACT_ONLY.has(path)) return pathname === path;
  return pathname === path || pathname.startsWith(path + "/");
}

/**
 * The single href that should be highlighted for `pathname`, or null.
 * Exact matches beat prefix matches; between prefix matches the longest
 * (most specific) path wins.
 */
export function resolveActiveNavHref(pathname: string, hrefs: readonly string[]): string | null {
  let bestHref: string | null = null;
  let bestScore = -1;
  for (const href of hrefs) {
    if (!navItemMatches(pathname, href)) continue;
    const path = stripHrefQuery(href);
    const score = pathname === path ? 1_000_000 + path.length : path.length;
    if (score > bestScore) {
      bestScore = score;
      bestHref = href;
    }
  }
  return bestHref;
}

/** Convenience predicate for a single nav item. */
export function isNavItemActive(pathname: string, href: string): boolean {
  return resolveActiveNavHref(pathname, [href]) === href;
}
