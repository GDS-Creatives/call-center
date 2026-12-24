import type { Metadata } from "next";
import Link from "next/link";
import { cmsSections } from "@/server/repositories/cms-sections";
import { mdToHtml } from "../legal-markdown";

export const metadata: Metadata = {
  title: "Privacy Policy — Coverage Calls",
};

export const revalidate = 60;

export default async function PrivacyPage() {
  const section = await cmsSections.findBySlug("privacy").catch(() => null);
  const body = (section?.content as { body?: string })?.body?.trim() ?? "";
  const isLive = section?.active && body.length > 0;

  return (
    <section className="legal-page">
      <div className="legal-article">
        <div className="section-label legal-eyebrow">PRIVACY / 01</div>
        <h1 className="legal-title">{section?.title || "Privacy Policy"}</h1>
        {isLive ? (
          <div dangerouslySetInnerHTML={{ __html: mdToHtml(body) }} />
        ) : (
          <div className="legal-fallback">
            <p>Content coming soon. This page is reserved — check back shortly or explore the homepage.</p>
            <Link href="/#how-it-works" className="btn btn-primary">
              Back to homepage →
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}
