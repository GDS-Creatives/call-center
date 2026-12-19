import type { Metadata } from "next";
import Link from "next/link";
import { cmsSections } from "@/server/repositories/cms-sections";
import {
  WHY_CHOOSE_US_EYEBROW,
  WHY_CHOOSE_US_HEADING,
  WHY_CHOOSE_US_PLACEHOLDER,
  WHY_CHOOSE_US_SLUG,
  whyChooseUsItems,
} from "./copy";

export const metadata: Metadata = {
  title: "Why Choose Us — Coverage Calls",
};

export const revalidate = 60;

export default async function WhyChooseUsPage() {
  // Read THIS page's own section only. The page previously read the legacy
  // inline-blog section ("posts", falling back to "blog") and printed its
  // title — "Blog Posts" — as the H1. The heading is page-owned copy and is
  // never taken from a CMS title.
  const section = await cmsSections.findBySlug(WHY_CHOOSE_US_SLUG).catch(() => null);
  const items = whyChooseUsItems(section?.content);
  const isLive = Boolean(section?.active && items.length > 0);

  return (
    <section className="page-section">
      <div className="content-page" style={{ maxWidth: 900, margin: "0 auto", padding: "80px 24px" }}>
        <div className="section-label" style={{ marginBottom: 16, textAlign: "center" }}>{WHY_CHOOSE_US_EYEBROW}</div>
        <h1 style={{ font: "500 42px var(--serif)", letterSpacing: "-0.04em", margin: "0 0 16px", textAlign: "center" }}>{WHY_CHOOSE_US_HEADING}</h1>
        {isLive ? (
          <div style={{ display: "grid", gap: 24, marginTop: 32, textAlign: "left" }}>
            {items.map((item, i) => (
              <article key={item.slug || i} className="card" style={{ padding: 20, display: "grid", gap: 12 }}>
                {item.image && <img src={item.image} alt="" style={{ width: "100%", maxHeight: 220, objectFit: "cover", borderRadius: 10, border: "1px solid var(--line)" }} />}
                <h3 style={{ font: "600 18px var(--serif)", margin: "4px 0 6px" }}>{item.title}</h3>
                {item.excerpt && <p style={{ color: "var(--muted)", fontSize: 13, lineHeight: 1.6, margin: 0 }}>{item.excerpt}</p>}
                {item.body && <p style={{ color: "var(--muted)", fontSize: 13, lineHeight: 1.7, margin: "8px 0 0", whiteSpace: "pre-wrap" }}>{item.body.slice(0, 400)}</p>}
                {item.author && <p style={{ fontSize: 11, color: "var(--muted)", margin: "8px 0 0", fontFamily: "var(--mono)" }}>— {item.author}</p>}
              </article>
            ))}
          </div>
        ) : (
          <div style={{ textAlign: "center" }}>
            <p style={{ color: "var(--muted)", fontSize: 14, lineHeight: 1.6, margin: "0 0 24px" }}>
              {WHY_CHOOSE_US_PLACEHOLDER}
            </p>
            <Link href="/#how-it-works" className="btn btn-primary" style={{ textDecoration: "none" }}>
              Back to homepage →
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}
