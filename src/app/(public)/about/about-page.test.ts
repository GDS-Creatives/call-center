import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));

import AboutPage from "./about-client";

const html = renderToStaticMarkup(createElement(AboutPage));

describe("/about page structure", () => {
  it("has exactly one h1 and the three scannable section anchors", () => {
    expect((html.match(/<h1\b/g) ?? []).length).toBe(1);
    expect(html).toContain('id="mission"');
    expect(html).toContain('id="how-it-works"');
    expect(html).toContain('id="why-choose-us"');
  });

  it("keeps the breadcrumb and the contact / trial destinations", () => {
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain('href="/contact"');
    expect(html).toContain('href="/register"');
    expect(html).toContain('href="/"');
  });

  it("does not invent company metrics or load a second font", () => {
    for (const fake of ["500M+", "1,000+", "190+", "99.9%", "99.99%", "< 50ms"]) {
      expect(html).not.toContain(fake);
    }
    expect(html).not.toContain("fonts.googleapis.com");
    expect(html).not.toContain("Caveat");
  });

  it("describes the real product: routing, recording, agencies, agents, publishers", () => {
    expect(html).toContain("WebRTC");
    expect(html).toContain("Medicare, ACA and Final Expense");
    expect(html).toContain("For agencies");
    expect(html).toContain("For agents");
    expect(html).toContain("For publishers");
    expect(html).toContain("Call recording &amp; transcripts");
  });
});
