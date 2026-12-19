import type { Metadata } from "next";
import { blogPosts } from "@/server/repositories";
import { buildBlogFeed, EMPTY_BLOG_FEED, type BlogFeed } from "./blog-feed";
import BlogArchiveClient from "./blog-client";

export const metadata: Metadata = {
  title: "Blog — Coverage Calls",
  description:
    "Inbound strategies, playbooks and high-conversion tactics — proven guides for agents, brokers and agencies scaling inbound revenue.",
};

export const revalidate = 60;

/**
 * Blog archive. The published feed is read on the SERVER and rendered in the
 * first HTML — the page used to fetch it after mount (showing an empty
 * skeleton) and then fade every card in from opacity 0, which is what the
 * visual QA saw as blank purple blocks at the top of the page.
 */
export default async function BlogArchivePage() {
  let feed: BlogFeed = EMPTY_BLOG_FEED;
  try {
    const [rows, categories] = await Promise.all([
      blogPosts.findPublished(),
      blogPosts.categories(),
    ]);
    feed = buildBlogFeed(rows, categories);
  } catch {
    // A database blip must not 500 the public archive — it renders empty.
    feed = EMPTY_BLOG_FEED;
  }
  return <BlogArchiveClient initialFeed={feed} />;
}
