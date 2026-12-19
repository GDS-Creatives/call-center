import { describe, expect, it } from "vitest";
import { buildBlogFeed, EMPTY_BLOG_FEED, projectBlogPost, type BlogFeedRow } from "./blog-feed";

/**
 * Regression pins for the visual-QA finding "blog cards render as blank
 * purple blocks": the feed is built on the server (so cards are in the
 * initial HTML) and every card field is safe to render — a missing excerpt
 * or tag list must never crash / blank the grid.
 */

const row = (overrides: Partial<BlogFeedRow> = {}): BlogFeedRow => ({
  id: "p1",
  slug: "hello",
  title: "Hello",
  excerpt: "An excerpt",
  cover_image: "https://example.com/cover.jpg",
  category: "Agency Growth",
  tags: ["Leadership"],
  author_name: "Jane Doe",
  author_role: "Editor",
  author_avatar: null,
  read_minutes: 5,
  featured: false,
  published_at: "2026-09-22T09:26:13.554Z",
  created_at: "2026-09-22T09:26:13.554Z",
  ...overrides,
});

describe("blog archive feed", () => {
  it("projects only the card fields (body_markdown / published never reach the client)", () => {
    const full = { ...row(), body_markdown: "secret long body", published: true, updated_at: "x" } as BlogFeedRow;
    const projected = projectBlogPost(full);
    expect(projected).not.toHaveProperty("body_markdown");
    expect(projected).not.toHaveProperty("published");
    expect(projected).not.toHaveProperty("updated_at");
    expect(projected).toEqual({ ...row() });
  });

  it("normalises nullable card fields so rendering never throws", () => {
    const projected = projectBlogPost(row({ excerpt: null, tags: null, title: "T", category: null, read_minutes: null }));
    expect(projected.excerpt).toBe("");
    expect(projected.tags).toEqual([]);
    expect(projected.category).toBe("");
    expect(projected.read_minutes).toBe(0);
    expect(projected.title).toBe("T");
  });

  it("picks the featured post and de-duplicates categories", () => {
    const feed = buildBlogFeed(
      [row({ id: "a", slug: "a" }), row({ id: "b", slug: "b", featured: true }), row({ id: "c", slug: "c" })],
      ["Agency Growth", "Agency Growth", "AI & Automation", ""],
    );
    expect(feed.posts.map((p) => p.slug)).toEqual(["a", "b", "c"]);
    expect(feed.featured?.slug).toBe("b");
    expect(feed.categories).toEqual(["Agency Growth", "AI & Automation"]);
  });

  it("handles an empty feed", () => {
    const feed = buildBlogFeed([], []);
    expect(feed).toEqual(EMPTY_BLOG_FEED);
    expect(feed.featured).toBeNull();
  });
});
