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
    <section className="page-section">
      <div className="content-page" style={{ maxWidth: 1200, margin: "0 auto", padding: "80px 24px" }}>
        <div className="section-label" style={{ marginBottom: 16 }}>PRIVACY / 01</div>
        <h1 style={{ font: "500 42px var(--serif)", letterSpacing: "-0.04em", margin: "0 0 16px" }}>{section?.title || "Privacy Policy"}</h1>
        {isLive ? (
          <div style={{ textAlign: "left", marginTop: 24 }} dangerouslySetInnerHTML={{ __html: mdToHtml(body) }} />
        ) : (
          <>
            <p style={{ color: "var(--muted)", fontSize: 14, lineHeight: 1.6, margin: "0 0 24px", textAlign: "center" }}>
              Content coming soon. This page is reserved — check back shortly or explore the homepage.
            </p>
            <div style={{ textAlign: "center" }}>
              <Link href="/#how-it-works" className="btn btn-primary" style={{ textDecoration: "none" }}>
                Back to homepage →
              </Link>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
