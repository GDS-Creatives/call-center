/**
 * Public blog archive feed — pure projection shared by the server page
 * (which reads the database before first paint) and its unit tests.
 *
 * The archive used to be a client component that fetched the feed after
 * mount and then re-hid every card behind a GSAP opacity-from-0 entrance;
 * the top of the page read as blank purple blocks until both settled. The
 * feed is now rendered on the server, and only the fields the cards display
 * cross the server → client boundary.
 */

export interface BlogFeedPost {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  cover_image: string | null;
  category: string;
  tags: string[];
  author_name: string;
  author_role: string;
  author_avatar: string | null;
  read_minutes: number;
  featured: boolean;
  published_at: string | null;
  created_at: string;
}

export interface BlogFeed {
  posts: BlogFeedPost[];
  featured: BlogFeedPost | null;
  categories: string[];
}

/** A blog_posts row (the repository returns these; extra columns are ignored). */
export interface BlogFeedRow {
  id: string;
  slug: string;
  title: string;
  excerpt?: string | null;
  cover_image?: string | null;
  category?: string | null;
  tags?: string[] | null;
  author_name?: string | null;
  author_role?: string | null;
  author_avatar?: string | null;
  read_minutes?: number | null;
  featured?: boolean | null;
  published_at?: string | null;
  created_at: string;
}

export const EMPTY_BLOG_FEED: BlogFeed = { posts: [], featured: null, categories: [] };

/** Keep only the card fields and make every string safe to render. */
export function projectBlogPost(row: BlogFeedRow): BlogFeedPost {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title ?? "",
    excerpt: row.excerpt ?? "",
    cover_image: row.cover_image ?? null,
    category: row.category ?? "",
    tags: Array.isArray(row.tags) ? row.tags : [],
    author_name: row.author_name ?? "",
    author_role: row.author_role ?? "",
    author_avatar: row.author_avatar ?? null,
    read_minutes: row.read_minutes ?? 0,
    featured: row.featured === true,
    published_at: row.published_at ?? null,
    created_at: row.created_at,
  };
}

export function buildBlogFeed(
  rows: readonly BlogFeedRow[],
  categories: readonly string[],
): BlogFeed {
  const posts = rows.map(projectBlogPost);
  return {
    posts,
    featured: posts.find((p) => p.featured) ?? null,
    categories: categories.filter((c, i, all) => Boolean(c) && all.indexOf(c) === i),
  };
}
