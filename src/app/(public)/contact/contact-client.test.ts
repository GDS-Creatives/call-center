import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * Regression pins for the visual-QA finding "/contact hero heading is
 * dark-on-dark": the heading now carries its own solid light-on-dark class
 * (public.css `.contact-hero-title { color: #fff }`) and the source no
 * longer fades `.gsap-fade-title` from opacity 0.
 */
vi.mock("gsap", () => ({
  default: { context: (_fn: () => void) => ({ revert() {} }), from() {}, to() {} },
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));

import ContactClient from "./contact-client";

describe("/contact hero heading", () => {
  const html = renderToStaticMarkup(createElement(ContactClient));

  it("renders the heading with the explicit light-on-dark class and text-white", () => {
    expect(html).toContain("Get in touch with our team.");
    const h1 = html.slice(html.indexOf("<h1"), html.indexOf("</h1>"));
    expect(h1).toContain("contact-hero-title");
    expect(h1).toContain("text-white");
  });
});
