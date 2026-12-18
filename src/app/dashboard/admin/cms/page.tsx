"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { showToast } from "@/lib/use-toast";
import AdminCreatives from "@/components/admin-creatives";
import BlogManager from "./blog-manager";
import {
  buildPrivacyPolicyContent,
  PrivacyPolicyVersionRequiredError,
} from "./privacy-content";

interface CmsSection {
  id: string;
  slug: string;
  title: string;
  content: Record<string, unknown>;
  active: boolean;
  updated_at: string;
}
type FaqItem = { question: string; answer: string; category: string };
type TestimonialItem = { name: string; role: string; quote: string };

/** Legacy homepage-banner slugs — superseded by the Campaign Ads tab (campaign_creatives).
 *  Rows may still exist in DB; they are hidden from the Sections UI, never deleted. */
const RETIRED_CMS_SLUGS = ["creatives", "banner", "banners"];

/** Legacy inline-blog slugs — superseded by the dedicated Blog tab (app.blog_posts).
 *  Old rows stay in DB untouched; they are hidden here so Sections only shows
 *  homepage content (FAQ, testimonials, legal). */
const SEPARATED_BLOG_SLUGS = ["posts", "blog"];

function mdToHtml(md: string): string {
  let h = md
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  h = h.replace(/^### (.+)$/gm, "<h3 style='font-size:14px;font-weight:700;margin:10px 0 6px'>$1<\/h3>");
  h = h.replace(/^## (.+)$/gm, "<h2 style='font-size:16px;font-weight:800;margin:12px 0 6px'>$1<\/h2>");
  h = h.replace(/^# (.+)$/gm, "<h1 style='font-size:18px;font-weight:800;margin:12px 0 8px'>$1<\/h1>");
  h = h.replace(/\*\*(.+?)\*\*/g, "<strong>$1<\/strong>");
  h = h.replace(/\*(.+?)\*/g, "<em>$1<\/em>");
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "<a href='$2' target='_blank' rel='noreferrer' style='color:var(--accent)'>$1<\/a>");
  h = h.replace(/^(?:- |\* )(.+)$/gm, "<li style='margin-left:18px;list-style:disc'>$1<\/li>");
  h = h.replace(/(<li[^>]*>.*<\/li>)/gs, "<ul style='margin:6px 0'>$1<\/ul>");
  h = h.replace(/<\/ul>\s*<ul[^>]*>/g, "");
  h = h.replace(/\n{2,}/g, "</p><p style='margin:6px 0;line-height:1.6'>");
  h = h.replace(/\n/g, "<br/>");
  return `<p style='margin:6px 0;line-height:1.6'>${h}<\/p>`;
}

const QUICK_TYPES = [
  { slug: "faq", title: "FAQ", icon: "?", desc: "Questions & answers", color: UI_COLORS.acidDark },
  { slug: "testimonials", title: "Testimonials", icon: "★", desc: "Customer quotes", color: UI_COLORS.cyan },
  { slug: "privacy", title: "Privacy", icon: "§", desc: "Legal markdown", color: UI_COLORS.value_qz7z1x },
  { slug: "terms", title: "Terms", icon: "≡", desc: "Legal markdown", color: UI_COLORS.value_kt3ysb },
] as const;

export default function AdminCmsPage() {
  const [sections, setSections] = useState<CmsSection[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [contentText, setContentText] = useState("{}");
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newSlug, setNewSlug] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [faqItems, setFaqItems] = useState<FaqItem[]>([]);
  const [testimonialItems, setTestimonialItems] = useState<TestimonialItem[]>([]);
  const [bodyText, setBodyText] = useState("");
  const [privacyPolicyVersion, setPrivacyPolicyVersion] = useState("");
  const [preview, setPreview] = useState(false);
  const [tab, setTab] = useState<"sections" | "ads" | "blog">("sections");

  const refresh = useCallback(() => {
    fetch("/api/v1/cms/admin")
      .then(async (res) => {
        if (res.ok) {
          const body = await res.json();
          setSections(body.data ?? []);
        }
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  useEffect(refresh, [refresh]);

  function getSection(slug: string) {
    return sections.find((s) => s.slug === slug);
  }

  async function ensureSection(slug: string, defaultTitle: string, seed: Record<string, unknown>) {
    const existing = getSection(slug);
    if (existing) {
      openSection(existing);
      document.getElementById(`edit-${slug}`)?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    // create then open
    try {
      const res = await fetch("/api/v1/cms/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, title: defaultTitle, content: seed }),
      });
      const body = await res.json();
      if (res.ok) {
        showToast(`${defaultTitle} section created`, "success");
        await refresh();
        // open after refresh
        setTimeout(() => {
          const s = { id: body.data?.id ?? "", slug, title: defaultTitle, content: seed, active: true, updated_at: new Date().toISOString() } as CmsSection;
          openSection(s);
        }, 200);
      } else {
        showToast(body.message ?? "Create failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
  }

  function openSection(s: CmsSection) {
    setActiveSlug(s.slug);
    setTitle(s.title);
    const c = s.content as Record<string, unknown>;
    if (s.slug === "faq") {
      const raw = Array.isArray((c as { items?: unknown }).items) ? ((c as { items: unknown[] }).items as Record<string, unknown>[]) : [];
      setFaqItems(
        raw.length
          ? raw.map((it) => {
              const r = it as Record<string, unknown>;
              return {
                question: String(r.question ?? r.q ?? ""),
                answer: String(r.answer ?? r.a ?? ""),
                category: String(r.category ?? "General"),
              };
            })
          : []
      );
      setContentText(JSON.stringify(c, null, 2));
    } else if (s.slug === "testimonials") {
      const raw = Array.isArray((c as { items?: unknown }).items) ? ((c as { items: unknown[] }).items as Record<string, unknown>[]) : [];
      setTestimonialItems(
        raw.length
          ? raw.map((it) => ({ name: String((it as Record<string, unknown>).name ?? ""), role: String((it as Record<string, unknown>).role ?? ""), quote: String((it as Record<string, unknown>).quote ?? (it as Record<string, unknown>).text ?? "") }))
          : []
      );
      setContentText(JSON.stringify(c, null, 2));
    } else if (s.slug === "privacy" || s.slug === "terms") {
      setBodyText(String((c as { body?: unknown }).body ?? (typeof c === "string" ? c : "")));
      const publishedVersion = (c as { policy_version?: unknown }).policy_version;
      setPrivacyPolicyVersion(
        s.slug === "privacy" && typeof publishedVersion === "string" ? publishedVersion : "",
      );
      setContentText(JSON.stringify(c, null, 2));
    } else {
      setContentText(JSON.stringify(c, null, 2));
    }
  }

  function buildContent(): Record<string, unknown> | null {
    if (!activeSlug) return null;
    if (activeSlug === "faq") {
      return { items: faqItems.filter((it) => it.question.trim() || it.answer.trim()).map((it) => ({ question: it.question.trim(), answer: it.answer.trim(), category: it.category.trim() || "General" })) };
    }
    if (activeSlug === "testimonials") {
      return { items: testimonialItems.filter((it) => it.name.trim() || it.quote.trim()).map((it) => ({ name: it.name.trim(), role: it.role.trim(), quote: it.quote.trim() })) };
    }
    if (activeSlug === "privacy") {
      const existing = getSection(activeSlug)?.content;
      return buildPrivacyPolicyContent(bodyText, existing, privacyPolicyVersion);
    }
    if (activeSlug === "terms") {
      return { body: bodyText };
    }
    try {
      return JSON.parse(contentText);
    } catch {
      showToast("Content is not valid JSON", "error");
      return null;
    }
  }

  async function save() {
    if (!activeSlug) return;
    let content: Record<string, unknown> | null;
    try {
      content = buildContent();
    } catch (error) {
      if (error instanceof PrivacyPolicyVersionRequiredError) {
        showToast(error.message, "error");
        return;
      }
      throw error;
    }
    if (content === null && activeSlug !== "faq" && activeSlug !== "testimonials" && activeSlug !== "privacy" && activeSlug !== "terms") return;
    const finalContent = content as Record<string, unknown>;
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/cms/admin?slug=${encodeURIComponent(activeSlug)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, content: finalContent }),
      });
      const body = await res.json();
      if (res.ok) {
        showToast("Section saved — live immediately", "success");
        refresh();
      } else {
        showToast(body.message ?? "Save failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(slug: string, active: boolean) {
    const res = await fetch(`/api/v1/cms/admin?slug=${encodeURIComponent(slug)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active }),
    });
    if (res.ok) refresh();
  }

  async function createSection() {
    const slug = newSlug.trim().toLowerCase();
    if (!/^[a-z0-9-]+$/.test(slug)) {
      showToast("Slug must be lowercase letters, numbers and hyphens", "error");
      return;
    }
    // Retired/separated slugs are managed elsewhere — creating them here
    // would make invisible rows (hidden filters, no editor). Redirect instead.
    const retired = ["creatives", "banner", "banners"];
    const separated = ["posts", "blog"];
    if (retired.includes(slug)) {
      showToast("Banners live in the Campaign Ads tab — create them there", "error");
      return;
    }
    if (separated.includes(slug)) {
      showToast("Blog lives in the Blog tab — create posts there", "error");
      return;
    }
    if (!newTitle.trim()) {
      showToast("Title required", "error");
      return;
    }
    setCreating(true);
    try {
      let seed: Record<string, unknown> = {};
      if (slug === "faq" || slug === "testimonials") seed = { items: [] };
      else if (slug === "privacy" || slug === "terms" || slug === "banner" || slug === "hero") seed = { body: "" };
      const res = await fetch("/api/v1/cms/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, title: newTitle.trim(), content: seed }),
      });
      const body = await res.json();
      if (res.ok) {
        showToast("Section created", "success");
        setNewSlug("");
        setNewTitle("");
        refresh();
      } else {
        showToast(body.message ?? "Create failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    } finally {
      setCreating(false);
    }
  }

  if (loading)
    return (
      <div className="dashboard-page">
        <div className="stack u-gap-var-space-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="skeleton skeleton-text" />
          ))}
        </div>
      </div>
    );

  const isStructuredFaq = activeSlug === "faq";
  const isTestimonials = activeSlug === "testimonials";
  const isPrivacy = activeSlug === "privacy";
  const isBody = activeSlug === "privacy" || activeSlug === "terms";

  return (
    <div className="dashboard-page">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow">
            <i /> ADMIN / CMS
          </p>
          <h1>Content Management</h1>
          <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-1 u-max-width-640px">Manage campaign ads, blog posts, FAQs and testimonials without code. Changes go live immediately. For homepage/agent banners use the Campaign Ads tab.</p>
        </div>
        <Link href="/dashboard/admin" className="btn btn-secondary">
          Back to Admin
        </Link>
      </div>

      {/* Segmented tab control: one capsule, pill active state, live counts */}
      <div
        role="tablist"
        aria-label="Content areas"
        style={{
          display: "inline-flex",
          gap: 4,
          padding: 4,
          marginBottom: "var(--space-4)",
          borderRadius: 9999,
          border: "1px solid var(--line)",
          background: UI_COLORS.value_8ufu0q,
          maxWidth: "100%",
          overflowX: "auto",
        }}
      >
        {(
          [
            { key: "sections", label: "Sections", hint: "Homepage content", count: sections.filter((s) => !RETIRED_CMS_SLUGS.includes(s.slug) && !SEPARATED_BLOG_SLUGS.includes(s.slug)).length },
            { key: "ads", label: "Campaign Ads", hint: "Agent hero & feed", count: null },
            { key: "blog", label: "Blog", hint: "Articles & updates", count: null },
          ] as const
        ).map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active}
              title={t.hint}
              onClick={() => setTab(t.key)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                border: 0,
                cursor: "pointer",
                borderRadius: 9999,
                padding: "8px 16px",
                fontSize: 13,
                fontWeight: active ? 700 : 500,
                color: active ? UI_COLORS.value_oioz : "var(--muted)",
                background: active ? UI_COLORS.value_431zmf : "transparent",
                boxShadow: active ? UI_COLORS.value_u4u1m4 : "none",
                whiteSpace: "nowrap",
              }}
            >
              {t.label}
              {t.count !== null && (
                <span
                  style={{
                    fontSize: 13,
                    fontFamily: "var(--mono)",
                    padding: "1px 7px",
                    borderRadius: 9999,
                    background: active ? UI_COLORS.value_206jzx : UI_COLORS.value_206imu,
                    color: active ? UI_COLORS.value_oioz : "var(--muted)",
                  }}
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {tab === "blog" ? (
        <BlogManager />
      ) : tab === "ads" ? (
        <AdminCreatives />
      ) : (
      <>
      {/* Quick add */}
      <div className="u-display-grid u-grid-template-columns-repeat-auto-fill-minmax-180px-1fr u-gap-var-space-3 u-margin-bottom-var-space-5">
        {QUICK_TYPES.map((t) => {
          const exists = sections.some((s) => s.slug === t.slug);
          const count = (() => {
            const s = sections.find((x) => x.slug === t.slug);
            if (!s) return 0;
            const c = s.content as Record<string, unknown>;
            if (Array.isArray((c as { items?: unknown }).items)) return ((c as { items: unknown[] }).items ?? []).length;
            return 1;
          })();
          return (
            <button
              key={t.slug}
              onClick={() => {
                if (t.slug === "faq") ensureSection("faq", "FAQ", { items: [] });
                else if (t.slug === "testimonials") ensureSection("testimonials", "Testimonials", { items: [] });
                else if (t.slug === "privacy") ensureSection("privacy", "Privacy Policy", { body: "" });
                else if (t.slug === "terms") ensureSection("terms", "Terms of Service", { body: "" });
                else ensureSection((t as { slug: string; title: string }).slug, (t as { slug: string; title: string }).title, { body: "" });
              }}
              className="card"
              style={{ padding: "14px 14px", display: "flex", alignItems: "center", gap: 12, cursor: "pointer", textAlign: "left", border: exists ? "1px solid var(--line)" : "1px dashed var(--line)", opacity: exists ? 1 : 0.9 }}
            >
              <span style={{ width: 36, height: 36, borderRadius: 10, display: "grid", placeItems: "center", background: `${t.color}18`, border: `1px solid ${t.color}30`, color: t.color, fontWeight: 800, fontSize: 14 }}>{t.icon}</span>
              <div className="u-min-width-0 u-flex-1">
                <div className="u-font-weight-600 u-font-size-var-text-xs u-line-height-1">{t.title}</div>
                <div className="text-muted u-font-size-var-text-xs u-margin-top-2px">{exists ? `${count} item${count === 1 ? "" : "s"} • click to edit` : t.desc}</div>
              </div>
              <span className="u-font-size-var-text-xs u-color-var-muted">{exists ? "Edit →" : "+ Add"}</span>
            </button>
          );
        })}
      </div>

      <div className="split" style={{ "--gap": "1.5rem" } as React.CSSProperties}>
        <div className="card u-flex-1">
          <h2>Sections</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Slug</th>
                <th>Title</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {sections.filter((s) => !RETIRED_CMS_SLUGS.includes(s.slug) && !SEPARATED_BLOG_SLUGS.includes(s.slug)).map((s) => (
                <tr key={s.id} style={s.slug === activeSlug ? { background: UI_COLORS.value_qu3c3u } : undefined}>
                  <td className="clickable text-mono-sm" onClick={() => openSection(s)}>
                    {s.slug}
                  </td>
                  <td className="clickable" onClick={() => openSection(s)}>
                    {s.title}
                  </td>
                  <td>
                    <button className={`btn btn-sm ${s.active ? "btn-secondary" : ""}`} onClick={() => toggleActive(s.slug, !s.active)} style={{ fontSize: 13 }}>
                      {s.active ? "Active" : "Hidden"}
                    </button>
                  </td>
                </tr>
              ))}
              {sections.filter((s) => !RETIRED_CMS_SLUGS.includes(s.slug) && !SEPARATED_BLOG_SLUGS.includes(s.slug)).length === 0 && (
                <tr>
                  <td colSpan={3} className="text-muted u-text-align-center u-padding-var-space-4 u-font-size-var-text-xs">
                    No sections yet — use Quick add above or create custom below.
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="u-margin-top-18px u-border-top-1px-solid-var-line u-padding-top-14px">
            <h3 className="u-font-size-var-text-xs u-font-weight-700 u-margin-bottom-var-space-2">+ New custom section</h3>
            <div className="stack u-gap-var-space-2">
              <input className="input u-font-family-var-mono u-font-size-var-text-xs" value={newSlug} onChange={(e) => setNewSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} placeholder="slug e.g. banner (a-z, 0-9, -)" />
              <input className="input u-font-size-var-text-xs" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Title e.g. Homepage Banner" />
              <button className="btn btn-secondary btn-sm" onClick={createSection} disabled={creating}>
                {creating ? "Creating..." : "Create custom section"}
              </button>
              <span className="text-muted u-font-size-var-text-xs">For advanced use — most teams use Quick add above. Slugs faq/testimonials/privacy/terms are seeded. Banners live in the Campaign Ads tab.</span>
            </div>
          </div>
        </div>

        {activeSlug && (
          <div className="card u-flex-1-4" id={`edit-${activeSlug}`}>
            <h2>Edit /{activeSlug}</h2>
            <div className="stack u-gap-10px u-margin-top-var-space-3">
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" />

              {isStructuredFaq && (
                <div className="stack u-gap-var-space-3">
                  {faqItems.length === 0 && <p className="text-muted u-font-size-var-text-xs">No FAQs yet — add one below.</p>}
                  {faqItems.map((it, idx) => (
                    <div key={idx} className="card" style={{ padding: 12, background: UI_COLORS.value_8ufu0q, border: "1px solid var(--line)" }}>
                      <div className="stack u-gap-6px">
                        <div className="stack-h u-justify-content-space-between u-align-items-center">
                          <span className="text-mono-sm u-font-weight-700">#{idx + 1}</span>
                          <button
                            className="btn btn-sm u-font-size-var-text-xs"
                            onClick={() => setFaqItems((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            Remove
                          </button>
                        </div>
                        <input className="input u-font-size-var-text-xs" value={it.question} onChange={(e) => setFaqItems((prev) => prev.map((p, i) => (i === idx ? { ...p, question: e.target.value } : p)))} placeholder="Question (e.g. How does Coverage Calls work?)" />
                        <input className="input u-font-size-var-text-xs" value={it.category} onChange={(e) => setFaqItems((prev) => prev.map((p, i) => (i === idx ? { ...p, category: e.target.value } : p)))} placeholder="Category (e.g. Voice & WebRTC)" />
                        <textarea className="textarea u-font-size-var-text-xs" rows={3} value={it.answer} onChange={(e) => setFaqItems((prev) => prev.map((p, i) => (i === idx ? { ...p, answer: e.target.value } : p)))} placeholder="Answer (supports **bold** and [links](https://...))" />
                      </div>
                    </div>
                  ))}
                  <button className="btn btn-secondary btn-sm" onClick={() => setFaqItems((prev) => [...prev, { question: "", answer: "", category: "" }])}>+ Add FAQ</button>
                </div>
              )}

              {isTestimonials && (
                <div className="stack u-gap-var-space-3">
                  {testimonialItems.length === 0 && <p className="text-muted u-font-size-var-text-xs">No testimonials yet — add one below.</p>}
                  {testimonialItems.map((it, idx) => (
                    <div key={idx} className="card" style={{ padding: 12, background: UI_COLORS.value_8ufu0q, border: "1px solid var(--line)" }}>
                      <div className="stack u-gap-6px">
                        <div className="stack-h u-justify-content-space-between u-align-items-center">
                          <span className="text-mono-sm u-font-weight-700">#{idx + 1}</span>
                          <button className="btn btn-sm u-font-size-var-text-xs" onClick={() => setTestimonialItems((prev) => prev.filter((_, i) => i !== idx))}>
                            Remove
                          </button>
                        </div>
                        <input className="input u-font-size-var-text-xs" value={it.name} onChange={(e) => setTestimonialItems((prev) => prev.map((p, i) => (i === idx ? { ...p, name: e.target.value } : p)))} placeholder="Name — e.g. Sarah M." />
                        <input className="input u-font-size-var-text-xs" value={it.role} onChange={(e) => setTestimonialItems((prev) => prev.map((p, i) => (i === idx ? { ...p, role: e.target.value } : p)))} placeholder="Role / Company — e.g. Agency Owner" />
                        <textarea className="textarea u-font-size-var-text-xs" rows={3} value={it.quote} onChange={(e) => setTestimonialItems((prev) => prev.map((p, i) => (i === idx ? { ...p, quote: e.target.value } : p)))} placeholder="Quote — e.g. Coverage Calls doubled our close rate." />
                      </div>
                    </div>
                  ))}
                  <button className="btn btn-secondary btn-sm" onClick={() => setTestimonialItems((prev) => [...prev, { name: "", role: "", quote: "" }])}>+ Add testimonial</button>
                </div>
              )}

              {isBody && (
                <div className="stack u-gap-var-space-2">
                  {isPrivacy && (
                    <div className="stack u-gap-var-space-2">
                      <label
                        htmlFor="privacy-policy-version"
                        className="text-muted u-font-size-var-text-xs u-font-weight-700"
                      >
                        Policy version
                      </label>
                      <input
                        id="privacy-policy-version"
                        className="input u-font-family-var-mono u-font-size-var-text-xs"
                        value={privacyPolicyVersion}
                        onChange={(e) => setPrivacyPolicyVersion(e.target.value)}
                        placeholder="e.g. 2026-12-19"
                        aria-describedby="privacy-policy-version-help"
                      />
                      <span
                        id="privacy-policy-version-help"
                        className="text-muted u-font-size-var-text-xs"
                      >
                        Required for first publication. Leave unchanged for a body-only edit.
                      </span>
                    </div>
                  )}
                  <div className="stack-h u-justify-content-space-between u-align-items-center">
                    <span className="text-muted u-font-size-var-text-xs">Markdown supported: # ## ###, **bold**, *italic*, - lists, [links](https://...)</span>
                    <button className="btn btn-sm btn-secondary u-font-size-var-text-xs" onClick={() => setPreview((v) => !v)}>
                      {preview ? "Edit" : "Preview"}
                    </button>
                  </div>
                  {!preview ? (
                    <textarea className="textarea u-font-family-var-mono u-font-size-var-text-xs" rows={18} value={bodyText} onChange={(e) => setBodyText(e.target.value)} placeholder="# Privacy Policy

Your content here..." />
                  ) : (
                    <div className="card" style={{ minHeight: 240, maxHeight: 480, overflow: "auto", background: "white", color: UI_COLORS.value_ne32, padding: 14, border: "1px solid var(--line)", fontSize: 13 }} dangerouslySetInnerHTML={{ __html: mdToHtml(bodyText || "_Nothing yet_") }} />
                  )}
                </div>
              )}

              {!isStructuredFaq && !isTestimonials && !isBody && (
                <textarea className="textarea u-font-family-var-mono u-font-size-var-text-xs" rows={14} value={contentText} onChange={(e) => setContentText(e.target.value)} placeholder='{"items": []}' />
              )}

              <div className="stack-h u-gap-var-space-2">
                <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}>
                  {saving ? "Saving..." : "Save & Publish"}
                </button>
                <span className="text-muted u-font-size-var-text-xs">{isStructuredFaq || isTestimonials || isBody ? "Structured — no JSON needed. Changes go live immediately." : "Content must be valid JSON. Changes go live immediately."}</span>
              </div>
            </div>
          </div>
        )}
      </div>
      </>
      )}
    </div>
  );
}
