import { describe, expect, it } from "vitest";
import { mdToHtml } from "./legal-markdown";

/**
 * Regression pins for the visual-QA finding: the CMS legal body rendered
 * markdown inline-code backticks literally (`cc_device_id`) and a leading
 * "# Title" produced a second <h1> under the page's own heading.
 */
describe("legal page markdown", () => {
  it("renders inline code as a <code> element with no literal backticks", () => {
    const html = mdToHtml("We keep a first-party device ID in a cookie (`cc_device_id`).");
    expect(html).not.toContain("`");
    expect(html).toContain("<code");
    expect(html).toContain(">cc_device_id</code>");
  });

  it("keeps emphasis and links inside inline code literal", () => {
    const html = mdToHtml("Use `a_b_c` and `**not bold**` and [the policy](https://example.com/p).");
    expect(html).toContain(">a_b_c</code>");
    expect(html).toContain(">**not bold**</code>");
    expect(html).toContain("<a href='https://example.com/p'");
    expect(html).not.toContain("`");
  });

  it("escapes HTML inside a code span", () => {
    const html = mdToHtml("Send `<script>alert(1)</script>` nowhere.");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("drops the body's leading '# Title' — the page owns the only <h1>", () => {
    const html = mdToHtml("# Coverage Calls Privacy Policy\n\n## 1. Scope\n\nWe collect little.");
    expect(html).not.toContain("<h1");
    expect(html).not.toContain("Coverage Calls Privacy Policy");
    expect(html).toContain("<h2");
    expect(html).toContain("1. Scope");
  });

  it("demotes any later '#' heading to <h2> so a second <h1> can never appear", () => {
    const html = mdToHtml("## Intro\n\n# Appendix\n\nText.");
    expect(html).not.toContain("<h1");
    expect(html).toContain(">Appendix</h2>");
  });

  it("still renders bold, headings, lists and paragraphs", () => {
    const html = mdToHtml("## Data we collect\n\n- **Account details**\n- Call records\n\nWe never sell data.");
    expect(html).toContain('class="legal-body"');
    expect(html).toContain("<strong>Account details</strong>");
    expect(html).toContain("<li><strong>Account details</strong></li><li>Call records</li>");
    expect(html).toContain("<p>We never sell data.</p>");
  });

  it("emits no hardcoded dark text or link colours (dark-theme readability)", () => {
    const html = mdToHtml("## Intro\n\nRead the [policy](https://example.com/p) and use `cc_device_id`.");
    expect(html).not.toContain("#6B7280");
    expect(html).not.toContain("#7C3AED");
    expect(html).toContain("<a href='https://example.com/p' target='_blank' rel='noreferrer'>policy</a>");
    expect(html).toContain("<code>cc_device_id</code>");
  });
});
