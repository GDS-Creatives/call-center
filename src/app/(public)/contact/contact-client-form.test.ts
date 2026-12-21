import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));

import ContactClient from "./contact-client";

const html = renderToStaticMarkup(createElement(ContactClient));

/**
 * Pins the /contact UI-refresh contract (S5): every field is labelled with a
 * matching `label[for]` / `id` and a real input type, the selectors are real
 * radio groups, the submit is a real submit button, and nothing is faded in
 * from opacity 0 on the way in.
 */
describe("/contact form structure", () => {
  it("labels every input with a matching for/id and the right type", () => {
    const expected: Array<[string, string]> = [
      ["contact-name", "text"],
      ["contact-email", "email"],
      ["contact-phone", "tel"],
      ["contact-agency", "text"],
    ];
    for (const [id, type] of expected) {
      expect(html).toContain(`for="${id}"`);
      expect(html).toMatch(new RegExp(`<input[^>]*id="${id}"[^>]*type="${type}"`));
    }
    expect(html).toContain('for="contact-message"');
    expect(html).toMatch(/<textarea[^>]*id="contact-message"/);
  });

  it("uses labels, not placeholders, as field names", () => {
    for (const label of [
      "Full name",
      "Agency / work email",
      "Direct phone number",
      "Agency name / brokerage",
      "How can we help?",
    ]) {
      expect(html).toContain(label);
    }
  });

  it("marks required fields and validates via the form (noValidate)", () => {
    expect(html).toMatch(/<form[^>]*novalidate/i);
    expect(html).toMatch(/<input[^>]*id="contact-name"[^>]*required/);
    expect(html).toMatch(/<input[^>]*id="contact-email"[^>]*required/);
    expect(html).toMatch(/<textarea[^>]*id="contact-message"[^>]*required/);
    expect(html).not.toContain("contact-name-error");
  });

  it("renders both selectors as native radio groups with legends", () => {
    expect(html).toContain("What can we help with?");
    expect(html).toContain("Estimated monthly inbound call volume");
    expect((html.match(/<fieldset/g) ?? []).length).toBe(2);
    expect((html.match(/type="radio"/g) ?? []).length).toBe(7);
    expect(html).toContain('name="inquiryType"');
    expect(html).toContain('name="callVolume"');
    expect(html).toContain('value="Agency Inbound Calls"');
    expect(html).toContain('value="1,000 - 5,000"');
  });

  it("has a real submit button that is enabled initially", () => {
    expect(html).toMatch(/<button[^>]*type="submit"/);
    const submitButton = html.slice(html.indexOf('type="submit"') - 40, html.indexOf('type="submit"') + 80);
    expect(submitButton).not.toContain("disabled");
  });

  it("shows the direct channels with working mailto/tel links", () => {
    expect(html).toContain('href="mailto:team@coveragecalls.com"');
    expect(html).toContain("team@coveragecalls.com");
    expect(html).toContain('href="tel:+18884202255"');
    expect(html).toContain("+1 (888) 420-CALL");
  });

  it("never hides the hero behind an entrance animation class", () => {
    expect(html).not.toContain("gsap-fade");
  });
});
