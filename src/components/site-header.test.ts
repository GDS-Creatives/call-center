import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * Regression pins for the visual-QA finding "public nav crowding": the logo
 * butted against "How it Works", the links wrapped, and "About" ran into
 * "Log in" at 768-1100px because the full six-link strip was forced into the
 * pill at `md` with no shrink/wrap protection.
 */
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));

import { SiteHeader } from "./site-header";

const html = renderToStaticMarkup(createElement(SiteHeader));

describe("public site header layout", () => {
  it("shows the primary links only where the pill has room (lg+) and centres them", () => {
    expect(html).toContain('aria-label="Primary"');
    expect(html).toMatch(/class="hidden lg:flex flex-1 min-w-0 items-center justify-center/);
  });

  it("keeps the logo and the action cluster from being squeezed (shrink-0) and the links on one line", () => {
    expect(html).toContain('class="flex shrink-0 items-center gap-2.5"');
    expect(html).toContain("flex shrink-0 items-center gap-3 sm:gap-4");
    // every primary link is nowrap
    const primary = html.slice(html.indexOf('aria-label="Primary"'), html.indexOf("Log in"));
    const linkCount = (primary.match(/<a /g) ?? []).length;
    const nowrapCount = (primary.match(/whitespace-nowrap/g) ?? []).length;
    expect(linkCount).toBeGreaterThanOrEqual(6);
    expect(nowrapCount).toBeGreaterThanOrEqual(6);
  });

  it("keeps the public navigation destinations", () => {
    for (const label of ["How it Works", "Features", "Pricing", "Testimonials", "Blog", "About"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain('href="/login"');
    expect(html).toContain('href="/register"');
  });
});
