"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { showToast } from "@/lib/use-toast";
import { getYoutubeId, isYoutubeUrl, youtubeEmbedUrl } from "@/lib/video";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { GraduationCap } from "lucide-react";

interface Tutorial {
  id: string;
  title: string;
  content: string;
  category: string;
  video_url: string | null;
  duration_seconds: number | null;
  tags: string[];
  thumbnail_url: string | null;
  order_index: number;
  published: boolean;
  required: boolean;
  created_at: string;
  updated_at: string;
}

export default function TutorialDetailPage() {
  const { id } = useParams() as { id: string };
  const router = useRouter();
  const [tutorial, setTutorial] = useState<Tutorial | null>(null);
  const [loading, setLoading] = useState(true);
  const [canManage, setCanManage] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [watchedPercent, setWatchedPercent] = useState<number | null>(null);
  const [marking, setMarking] = useState(false);
  const [draft, setDraft] = useState({ title: "", content: "", category: "general", video_url: "", duration_seconds: "", tags: "", thumbnail_url: "", order_index: "0", published: false, required: false });

  useEffect(() => {
    fetch(`/api/v1/tutorials/${id}`).then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setTutorial(body.data);
      }
      setLoading(false);
    });
    fetch("/api/v1/me").then(async (res) => {
      if (!res.ok) return;
      const body = await res.json();
      const role = body.data?.user?.role ?? body.data?.role;
      setCanManage(role === "admin");
    }).catch(() => {});
    fetch(`/api/v1/tutorials/${id}/progress`).then(async (res) => {
      if (!res.ok) return;
      const body = await res.json();
      if (body.data) {
        setCompleted(body.data.completed === true);
        setWatchedPercent(body.data.watched_percent ?? null);
      }
    }).catch(() => {});
  }, [id]);

  async function markComplete() {
    if (!tutorial || marking || completed) return;
    setMarking(true);
    try {
      const res = await fetch(`/api/v1/tutorials/${id}/progress`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          watched_seconds: tutorial.duration_seconds ?? 0,
          watched_percent: 100,
        }),
      });
      if (res.ok) {
        const body = await res.json();
        setCompleted(body.data?.completed === true);
        setWatchedPercent(body.data?.watched_percent ?? 100);
        showToast("Tutorial marked complete", "success");
      } else {
        const body = await res.json().catch(() => ({} as { message?: string }));
        showToast(body.message ?? "Could not mark tutorial complete", "error");
      }
    } catch {
      showToast("Network error saving progress", "error");
    } finally {
      setMarking(false);
    }
  }

  function startEdit() {
    if (!tutorial) return;
    setDraft({
      title: tutorial.title,
      content: tutorial.content,
      category: tutorial.category,
      video_url: tutorial.video_url ?? "",
      duration_seconds: tutorial.duration_seconds != null ? String(tutorial.duration_seconds) : "",
      tags: (tutorial.tags ?? []).join(", "),
      thumbnail_url: tutorial.thumbnail_url ?? "",
      order_index: String(tutorial.order_index ?? 0),
      published: !!tutorial.published,
      required: !!tutorial.required,
    });
    setEditing(true);
  }

  async function handleSave() {
    if (!draft.title.trim()) { showToast("Title is required", "error"); return; }
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/tutorials/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draft.title.trim(),
          content: draft.content,
          category: draft.category,
          video_url: draft.video_url || null,
          duration_seconds: draft.duration_seconds ? parseInt(draft.duration_seconds) : null,
          tags: draft.tags.split(",").map((t) => t.trim()).filter(Boolean),
          thumbnail_url: draft.thumbnail_url || null,
          order_index: draft.order_index ? parseInt(draft.order_index) : 0,
          published: draft.published,
          required: draft.required,
        }),
      });
      if (res.ok) {
        const body = await res.json();
        setTutorial(body.data);
        setEditing(false);
        showToast("Tutorial updated", "success");
      } else {
        const body = await res.json().catch(() => ({} as { message?: string }));
        showToast(body.message ?? "Save failed", "error");
      }
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="dashboard-page"><div className="stack u-gap-var-space-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div></div>;

  if (!tutorial) return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Resources"
        title="Tutorial not found"
        description="This tutorial does not exist or is no longer available."
        actions={<button className="btn btn-ghost btn-sm" onClick={() => router.push("/dashboard/tutorials")}>← Back to tutorials</button>}
      />
      <EmptyState
        icon={<GraduationCap size={22} strokeWidth={2} />}
        title="Nothing to show"
        message="The tutorial may have been removed. Go back to the library and pick another one."
      />
    </div>
  );

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Resources"
        title={tutorial.title}
        description={`${tutorial.category} tutorial${tutorial.duration_seconds ? ` · ${Math.floor(tutorial.duration_seconds / 60)}:${String(tutorial.duration_seconds % 60).padStart(2, "0")}` : ""}`}
        actions={
          <>
            {canManage && !editing && <button className="btn btn-secondary btn-sm" onClick={startEdit}>Edit</button>}
            <button className="btn btn-ghost btn-sm" onClick={() => router.push("/dashboard/tutorials")}>← Back</button>
          </>
        }
      />
      {editing ? (
        <div className="card u-max-width-720px u-display-flex u-flex-direction-column u-gap-10px">
          <label className="u-font-size-var-text-xs">Title<input className="input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
          <div className="u-display-grid u-grid-template-columns-1fr-1fr u-gap-10px">
            <label className="u-font-size-var-text-xs">Category<input className="input" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} /></label>
            <label className="u-font-size-var-text-xs">Tags (comma-separated)<input className="input" value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} /></label>
          </div>
          <div className="u-display-grid u-grid-template-columns-2fr-1fr u-gap-10px">
            <label className="u-font-size-var-text-xs">Video URL (YouTube/Wistia embed or &lt;50MB MP4 upload via CMS)<input className="input" value={draft.video_url} onChange={(e) => setDraft({ ...draft, video_url: e.target.value })} /></label>
            <label className="u-font-size-var-text-xs">Duration (sec)<input className="input" type="number" value={draft.duration_seconds} onChange={(e) => setDraft({ ...draft, duration_seconds: e.target.value })} /></label>
          </div>
          <label className="u-font-size-var-text-xs">Thumbnail URL<input className="input" value={draft.thumbnail_url} onChange={(e) => setDraft({ ...draft, thumbnail_url: e.target.value })} placeholder="https://…" /></label>
          <div className="u-display-grid u-grid-template-columns-1fr-1fr-1fr u-gap-10px u-align-items-flex-end">
            <label className="u-font-size-var-text-xs">Order<input className="input" type="number" min={0} value={draft.order_index} onChange={(e) => setDraft({ ...draft, order_index: e.target.value })} /></label>
            <label className="u-font-size-var-text-xs u-display-flex u-gap-6px u-align-items-center u-padding-bottom-var-space-2">
              <input type="checkbox" checked={draft.published} onChange={(e) => setDraft({ ...draft, published: e.target.checked })} /> Published
            </label>
            <label className="u-font-size-var-text-xs u-display-flex u-gap-6px u-align-items-center u-padding-bottom-var-space-2">
              <input type="checkbox" checked={draft.required} onChange={(e) => setDraft({ ...draft, required: e.target.checked })} /> Required
            </label>
          </div>
          <label className="u-font-size-var-text-xs">Content<textarea className="textarea" rows={8} value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} /></label>
          <div className="u-display-flex u-gap-var-space-2">
            <button className="btn btn-primary btn-sm" onClick={handleSave} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      ) : (
      <div className="card u-max-width-720px">
        <div className="card-header">
          <Badge variant="info">{tutorial.category}</Badge>
          {tutorial.required && <Badge variant="warning">required</Badge>}
          {completed && <Badge variant="success">completed ✓</Badge>}
          {!tutorial.published && <Badge variant="neutral">draft</Badge>}
          <span className="text-mono-sm">
            {watchedPercent != null && !completed ? `${watchedPercent}% read · ` : ""}
            Updated {new Date(tutorial.updated_at).toLocaleDateString()}
          </span>
        </div>
        {tutorial.tags.length > 0 && (
          <div className="u-display-flex u-gap-6px u-margin-bottom-var-space-4">
            {tutorial.tags.map((t) => <Badge key={t} variant="neutral">{t}</Badge>)}
          </div>
        )}
        {tutorial.video_url && (
          <div className="tutorial-media">
            {isYoutubeUrl(tutorial.video_url) ? (
              <iframe
                src={youtubeEmbedUrl(getYoutubeId(tutorial.video_url)!)}
                title={tutorial.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                className="u-width-100 u-height-100 u-border-0"
              />
            ) : (
              <video controls src={tutorial.video_url} className="u-width-100 u-height-100 u-border-radius-var-radius-input" />
            )}
          </div>
        )}
        <div className="script-content script-body">
          {tutorial.content}
        </div>
        <div className="u-display-flex u-gap-var-space-2 u-align-items-center u-margin-top-var-space-4 u-flex-wrap-wrap">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={markComplete}
            disabled={marking || completed}
          >
            {completed ? "Completed ✓" : marking ? "Saving…" : "Mark complete"}
          </button>
          <span className="text-mono-sm u-font-size-var-text-xs u-color-var-muted">
            {completed
              ? "Progress saved to your training record."
              : "Finished reading? Mark this guide complete to update your training progress."}
          </span>
        </div>
      </div>
      )}
    </div>
  );
}
