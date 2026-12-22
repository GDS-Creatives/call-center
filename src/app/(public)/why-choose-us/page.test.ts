import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regression pins for the visual-QA finding: /why-choose-us was headed
 * "Blog Posts" because it printed the title of the legacy inline-blog CMS
 * section ("posts") it mistakenly read.
 */

const findBySlugMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/repositories/cms-sections", () => ({
  cmsSections: { findBySlug: (slug: string) => findBySlugMock(slug) },
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));

async function renderPage() {
  vi.resetModules();
  const { default: WhyChooseUsPage } = await import("./page");
  return renderToStaticMarkup(await WhyChooseUsPage());
}

describe("/why-choose-us heading and source", () => {
  beforeEach(() => {
    findBySlugMock.mockReset();
  });

  it("reads its OWN section (why-choose-us), never the blog/posts section", async () => {
    findBySlugMock.mockImplementation(async (slug: string) =>
      slug === "posts" || slug === "blog"
        ? { slug, title: "Blog Posts", active: true, content: { items: [{ title: "A blog post" }] } }
        : null,
    );
    const html = await renderPage();
    expect(findBySlugMock).toHaveBeenCalledWith("why-choose-us");
    expect(findBySlugMock).not.toHaveBeenCalledWith("posts");
    expect(findBySlugMock).not.toHaveBeenCalledWith("blog");
    expect(html).toContain("Why Choose Us");
    expect(html).not.toContain("Blog Posts");
    expect(html).not.toContain("A blog post");
  });

  it("keeps its own heading even when a section's title says something else", async () => {
    findBySlugMock.mockResolvedValue({
      slug: "why-choose-us",
      title: "Blog Posts",
      active: true,
      content: { items: [{ title: "Faster answers", excerpt: "Why teams pick us" }] },
    });
    const html = await renderPage();
    expect(html).toContain("Why Choose Us");
    expect(html).not.toContain("Blog Posts");
    expect(html).toContain("Faster answers");
  });

  it("renders the placeholder with the right heading when the section is empty", async () => {
    findBySlugMock.mockResolvedValue(null);
    const html = await renderPage();
    expect(html).toContain("Why Choose Us");
    expect(html).toContain("finishing touches");
    expect(html).not.toContain("Content coming soon");
  });
});
