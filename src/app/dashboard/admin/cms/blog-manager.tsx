"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { showToast } from "@/lib/use-toast";
import { renderMarkdown } from "@/lib/markdown";

interface BlogPost {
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
  published: boolean;
  published_at: string | null;
  body_markdown: string;
  updated_at: string;
}

const EMPTY: BlogPost = {
  id: "",
  slug: "",
  title: "",
  excerpt: "",
  cover_image: "",
  category: "General",
  tags: [],
  author_name: "",
  author_role: "",
  author_avatar: "",
  read_minutes: 5,
  featured: false,
  published: false,
  published_at: null,
  body_markdown: "",
  updated_at: "",
};

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, 120);
}

export default function BlogManager() {
  const [posts, setPosts] = useState<BlogPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<BlogPost | null>(null);
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const refresh = useCallback(() => {
    fetch("/api/v1/cms/admin/blog").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setPosts(body.data ?? []);
      }
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  useEffect(refresh, [refresh]);

  function openNew() {
    setEditing({ ...EMPTY });
    setPreview(false);
  }

  function openEdit(p: BlogPost) {
    setEditing({ ...p, tags: [...p.tags] });
    setPreview(false);
  }

  function set<K extends keyof BlogPost>(key: K, value: BlogPost[K]) {
    setEditing((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  async function save() {
    if (!editing || saving) return;
    if (!editing.title.trim() || !editing.slug.trim()) {
      showToast("Title and slug are required", "error");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...editing,
        tags: editing.tags.map((t) => t.trim()).filter(Boolean),
        cover_image: editing.cover_image?.trim() || null,
        author_avatar: editing.author_avatar?.trim() || null,
      };
      const isNew = !editing.id;
      const res = await fetch(
        isNew ? "/api/v1/cms/admin/blog" : `/api/v1/cms/admin/blog/${editing.id}`,
        {
          method: isNew ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(isNew ? payload : { ...payload, id: undefined, slug: undefined }),
        },
      );
      const body = await res.json();
      if (res.ok) {
        showToast(isNew ? "Post created" : "Post updated", "success");
        setEditing(null);
        refresh();
      } else {
        showToast(body.message ?? "Save failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
    setSaving(false);
  }

  async function remove(id: string) {
    if (!confirm("Delete this post? It will disappear from /blog immediately.")) return;
    setDeletingId(id);
    try {
      const res = await fetch(`/api/v1/cms/admin/blog/${id}`, { method: "DELETE" });
      if (res.ok || res.status === 204) {
        showToast("Post deleted", "success");
        refresh();
      } else {
        showToast("Delete failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
    setDeletingId(null);
  }

  if (loading) {
    return (
      <div className="stack u-gap-var-space-3">
        {Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}
      </div>
    );
  }

  return (
    <div className="stack u-gap-var-space-4">
      <div className="u-display-flex u-justify-content-space-between u-align-items-center u-gap-var-space-3 u-flex-wrap-wrap">
        <p className="text-muted u-font-size-var-text-xs u-margin-0">
          {posts.length} post(s) · published posts are live at <Link href="/blog" className="clickable">/blog</Link> immediately.
        </p>
        <button className="btn btn-primary btn-sm" onClick={openNew}>+ New post</button>
      </div>

      {posts.length === 0 ? (
        <div className="card u-padding-var-space-6">
          <p className="text-muted u-font-size-var-text-xs u-margin-0">No posts yet. Create the first one above.</p>
        </div>
      ) : (
        <div className="card u-padding-0 u-overflow-hidden">
          <table className="table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Category</th>
                <th>Status</th>
                <th>Updated</th>
                <th className="u-text-align-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {posts.map((p) => (
                <tr key={p.id}>
                  <td className="u-font-weight-500">
                    {p.title}
                    {p.featured && <span className="badge u-margin-left-var-space-2 u-font-size-var-text-xs">FEATURED</span>}
                    <div className="text-mono-sm u-color-var-muted u-font-size-var-text-xs">/blog/{p.slug}</div>
                  </td>
                  <td><span className="badge">{p.category}</span></td>
                  <td>
                    <span className={`badge${p.published ? " badge-success" : ""}`}>
                      {p.published ? "Published" : "Draft"}
                    </span>
                  </td>
                  <td className="text-mono-sm u-font-size-var-text-xs">
                    {p.updated_at ? new Date(p.updated_at).toLocaleDateString() : "—"}
                  </td>
                  <td className="u-text-align-right u-white-space-nowrap">
                    {p.published && (
                      <Link href={`/blog/${p.slug}`} className="btn btn-ghost btn-sm u-margin-right-6px">View</Link>
                    )}
                    <button className="btn btn-secondary btn-sm u-margin-right-6px" onClick={() => openEdit(p)}>Edit</button>
                    <button
                      className="btn btn-sm"
                      style={{ color: UI_COLORS.value_zau5ko }}
                      disabled={deletingId === p.id}
                      onClick={() => remove(p.id)}
                    >
                      {deletingId === p.id ? "…" : "Delete"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal u-max-width-860px" onClick={(e) => e.stopPropagation()}>
            <div className="u-display-flex u-justify-content-space-between u-align-items-center u-margin-bottom-var-space-4">
              <h3 className="u-margin-0">{editing.id ? "Edit post" : "New post"}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>✕</button>
            </div>

            <div className="stack u-gap-var-space-3">
              <div className="u-display-grid u-grid-template-columns-1fr-1fr u-gap-var-space-3">
                <label className="u-display-block">
                  <span className="settings-label">Title *</span>
                  <input
                    className="input"
                    value={editing.title}
                    onChange={(e) => {
                      const title = e.target.value;
                      setEditing((prev) => {
                        if (!prev) return prev;
                        const autoSlug = !prev.id && (!prev.slug || prev.slug === slugify(prev.title));
                        return { ...prev, title, ...(autoSlug ? { slug: slugify(title) } : {}) };
                      });
                    }}
                  />
                </label>
                <label className="u-display-block">
                  <span className="settings-label">Slug *</span>
                  <input
                    className="input"
                    value={editing.slug}
                    onChange={(e) => set("slug", slugify(e.target.value))}
                    disabled={!!editing.id}
                    placeholder="my-post-title"
                  />
                </label>
              </div>

              <label className="u-display-block">
                <span className="settings-label">Excerpt</span>
                <textarea className="input" rows={2} value={editing.excerpt} onChange={(e) => set("excerpt", e.target.value)} maxLength={500} />
              </label>

              <div className="u-display-grid u-grid-template-columns-1fr-1fr u-gap-var-space-3">
                <label className="u-display-block">
                  <span className="settings-label">Category</span>
                  <input className="input" value={editing.category} onChange={(e) => set("category", e.target.value)} />
                </label>
                <label className="u-display-block">
                  <span className="settings-label">Tags (comma separated)</span>
                  <input
                    className="input"
                    value={editing.tags.join(", ")}
                    onChange={(e) => set("tags", e.target.value.split(","))}
                  />
                </label>
              </div>

              <div className="u-display-grid u-grid-template-columns-1fr-1fr u-gap-var-space-3">
                <label className="u-display-block">
                  <span className="settings-label">Author name</span>
                  <input className="input" value={editing.author_name} onChange={(e) => set("author_name", e.target.value)} />
                </label>
                <label className="u-display-block">
                  <span className="settings-label">Author role</span>
                  <input className="input" value={editing.author_role} onChange={(e) => set("author_role", e.target.value)} />
                </label>
              </div>

              <div className="u-display-grid u-grid-template-columns-1fr-1fr u-gap-var-space-3">
                <label className="u-display-block">
                  <span className="settings-label">Cover image URL</span>
                  <input className="input" value={editing.cover_image ?? ""} onChange={(e) => set("cover_image", e.target.value)} placeholder="https://…" />
                </label>
                <label className="u-display-block">
                  <span className="settings-label">Author avatar URL</span>
                  <input className="input" value={editing.author_avatar ?? ""} onChange={(e) => set("author_avatar", e.target.value)} placeholder="https://…" />
                </label>
              </div>

              <div className="u-display-flex u-gap-var-space-4 u-flex-wrap-wrap u-align-items-center">
                <label className="u-display-flex u-gap-6px u-align-items-center u-font-size-var-text-xs">
                  <input type="checkbox" checked={editing.published} onChange={(e) => set("published", e.target.checked)} />
                  Published (live at /blog)
                </label>
                <label className="u-display-flex u-gap-6px u-align-items-center u-font-size-var-text-xs">
                  <input type="checkbox" checked={editing.featured} onChange={(e) => set("featured", e.target.checked)} />
                  Featured hero
                </label>
                <label className="u-display-flex u-gap-6px u-align-items-center u-font-size-var-text-xs">
                  Read time (min)
                  <input
                    className="input u-width-70px"
                    type="number"
                    min={1}
                    max={120}
                    value={editing.read_minutes}
                    onChange={(e) => set("read_minutes", Math.max(1, Number(e.target.value) || 1))}
                  />
                </label>
              </div>

              <div>
                <div className="u-display-flex u-justify-content-space-between u-align-items-center u-margin-bottom-6px">
                  <span className="settings-label u-margin-0">Body (markdown — ## headings build the table of contents)</span>
                  <button className="btn btn-ghost btn-sm" onClick={() => setPreview((v) => !v)}>
                    {preview ? "Edit" : "Preview"}
                  </button>
                </div>
                {preview ? (
                  <div className="card" style={{ padding: 16, maxHeight: 380, overflow: "auto", background: UI_COLORS.value_u8zdmi }}>
                    <div dangerouslySetInnerHTML={{ __html: renderMarkdown(editing.body_markdown || "_Nothing yet_") }} />
                  </div>
                ) : (
                  <textarea
                    className="input u-font-family-var-mono u-font-size-var-text-xs u-line-height-1-6"
                    rows={14}
                    value={editing.body_markdown}
                    onChange={(e) => set("body_markdown", e.target.value)}
                    placeholder={"## Section heading\n\nBody text with **bold** and *italic*.\n\n- bullet one\n- bullet two\n\n> a pull-quote"}
                  />
                )}
              </div>

              <div className="u-display-flex u-justify-content-flex-end u-gap-var-space-2">
                <button className="btn btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
                <button className="btn btn-primary" onClick={save} disabled={saving}>
                  {saving ? "Saving…" : editing.id ? "Save changes" : "Create post"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
