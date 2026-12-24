import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * Regression pins for the shared public header:
 * - desktop primary links + mobile menu trigger rendered on every public page
 * - scrolled state hook present (starts transparent at top, data-scrolled toggles)
 */
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));

import { SiteHeader } from "./site-header";

const html = renderToStaticMarkup(createElement(SiteHeader));

describe("public site header layout", () => {
  it("renders the primary nav link strip and keeps it on one line", () => {
    expect(html).toContain('aria-label="Primary"');
    const primaryStart = html.indexOf('aria-label="Primary"');
    const primaryEnd = html.indexOf("</nav>", primaryStart);
    const primary = html.slice(primaryStart, primaryEnd);
    expect((primary.match(/<a /g) ?? []).length).toBe(6);
    expect((primary.match(/<a [^>]*>[^<]+<\/a>/g) ?? []).length).toBe(6);
  });

  it("renders the mobile toggle (closed by default) and scrolled-state hook", () => {
    expect(html).toContain('aria-label="Open navigation menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="site-mobile-menu"');
    expect(html).not.toContain('id="site-mobile-menu"');
    expect(html).toContain('data-scrolled="false"');
  });

  it("keeps the public navigation destinations and actions", () => {
    for (const label of ["How it Works", "Features", "Pricing", "Testimonials", "Blog", "About"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain('href="/login"');
    expect(html).toContain('href="/register"');
  });
});
