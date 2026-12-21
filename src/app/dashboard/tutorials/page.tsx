"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { GraduationCap } from "lucide-react";
import Modal from "@/components/modal";
import { getYoutubeId, isYoutubeUrl, tutorialArtwork, youtubeEmbedUrl } from "@/lib/video";
import EmptyState from "@/components/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { FilterBar, FilterButton } from "@/components/ui/filter-bar";
import { Badge } from "@/components/ui/badge";

interface Tutorial {
  id: string;
  title: string;
  category: string;
  video_url: string | null;
  duration_seconds: number | null;
  tags: string[];
  thumbnail_url: string | null;
  required: boolean;
  watched_percent: number | null;
  completed: boolean | null;
  created_at: string;
}

export default function TutorialsPage() {
  const [tutorials, setTutorials] = useState<Tutorial[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState("");
  const [playing, setPlaying] = useState<Tutorial | null>(null);
  const [progress, setProgress] = useState<Record<string, { watched_percent: number; completed: boolean }>>({});
  // + New Tutorial needs agents:manage — hide it for roles that would 403.
  const [canManage, setCanManage] = useState<boolean | null>(null);
  useEffect(() => {
    fetch("/api/v1/me").then(async (res) => {
      if (!res.ok) { setCanManage(false); return; }
      const body = await res.json();
      if (body.data?.publisherId || body.data?.publisher?.id) { setCanManage(false); return; }
      const role = body.data?.user?.role ?? null;
      setCanManage(role === "admin" || body.data?.isHead === true);
    }).catch(() => setCanManage(false));
  }, []);
  const lastSent = useRef<Record<string, number>>({});

  const fetchTutorials = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (category) params.set("category", category);
    const res = await fetch(`/api/v1/tutorials?${params}`);
    if (res.ok) {
      const body = await res.json();
      const rows: Tutorial[] = body.data ?? [];
      setTutorials(rows);
      const next: Record<string, { watched_percent: number; completed: boolean }> = {};
      for (const t of rows) {
        next[t.id] = { watched_percent: t.watched_percent ?? 0, completed: !!t.completed };
      }
      setProgress(next);
    }
    setLoading(false);
  }, [category]);

  useEffect(() => { fetchTutorials(); }, [fetchTutorials]);

  const categories = [...new Set(tutorials.map((t) => t.category))];

  async function sendProgress(tutorialId: string, watchedSeconds: number, watchedPercent: number, force = false) {
    const last = lastSent.current[tutorialId] ?? -1;
    if (!force && Math.abs(watchedPercent - last) < 10) return;
    lastSent.current[tutorialId] = watchedPercent;
    try {
      const res = await fetch(`/api/v1/tutorials/${tutorialId}/progress`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ watched_seconds: Math.round(watchedSeconds), watched_percent: Math.round(watchedPercent) }),
      });
      if (res.ok) {
        const body = await res.json();
        const row = body.data as { watched_percent: number; completed: boolean };
        setProgress((prev) => ({ ...prev, [tutorialId]: { watched_percent: row.watched_percent, completed: row.completed } }));
      }
    } catch { /* best-effort: progress resumes next session */ }
  }

  function handleTimeUpdate(tutorialId: string, el: HTMLVideoElement) {
    if (!el.duration || !Number.isFinite(el.duration)) return;
    const pct = (el.currentTime / el.duration) * 100;
    void sendProgress(tutorialId, el.currentTime, pct);
  }

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Resources"
        title="Tutorials"
        description="Short training videos and guides — watch, track progress and pick up where you left off."
        actions={
          canManage === true ? (
            <Link href="/dashboard/tutorials/new" className="btn btn-primary">+ New Tutorial</Link>
          ) : undefined
        }
      />

      {categories.length > 1 && (
        <FilterBar meta={`${tutorials.length} tutorials`}>
          <div className="filter-bar__group" role="tablist" aria-label="Categories">
            <FilterButton
              type="button"
              role="tab"
              active={category === ""}
              aria-selected={category === ""}
              onClick={() => setCategory("")}>
              All
            </FilterButton>
            {categories.map((c) => (
              <FilterButton
                key={c}
                type="button"
                role="tab"
                active={category === c}
                aria-selected={category === c}
                onClick={() => setCategory(c)}>
                {c}
              </FilterButton>
            ))}
          </div>
        </FilterBar>
      )}

      {loading ? (
        <div className="stack u-gap-var-space-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
      ) : tutorials.length === 0 ? (
        <EmptyState
          icon={<GraduationCap size={22} strokeWidth={2} />}
          title="No tutorials yet"
          message="Training videos and guides will appear here as soon as they are published."
          action={canManage === true ? { label: "+ New Tutorial", href: "/dashboard/tutorials/new" } : undefined}
        />
      ) : (
        <div className="script-grid">
          {tutorials.map((t) => {
            const p = progress[t.id] ?? { watched_percent: 0, completed: false };
            return (
              <div key={t.id} className="card script-card">
                {tutorialArtwork(t.thumbnail_url, t.video_url) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={tutorialArtwork(t.thumbnail_url, t.video_url)!} alt="" loading="lazy" className="tutorial-thumb" />
                ) : null}
                <div className="card-header">
                  <Badge variant="info">{t.category}</Badge>
                  {t.required && <Badge variant="warning">required</Badge>}
                  {p.completed && <Badge variant="success">completed ✓</Badge>}
                  {t.duration_seconds && <span className="text-mono-sm">{Math.floor(t.duration_seconds / 60)}:{String(t.duration_seconds % 60).padStart(2, "0")}</span>}
                </div>
                <h3 className="script-title">{t.title}</h3>
                {!p.completed && p.watched_percent > 0 && (
                  <div className="tutorial-progress" aria-label={`${p.watched_percent}% watched`}>
                    <i style={{ width: `${Math.min(100, p.watched_percent)}%` }} />
                  </div>
                )}
                <div className="script-meta">
                  {t.tags.slice(0, 3).map((tag) => <Badge key={tag} variant="neutral">{tag}</Badge>)}
                  {t.video_url && <Badge variant="success">video</Badge>}
                </div>
                <div className="u-display-flex u-gap-var-space-2 u-margin-top-10px">
                  {t.video_url ? (
                    <button className="btn btn-sm btn-primary" onClick={() => setPlaying(t)}>▶ Watch</button>
                  ) : null}
                  <Link href={`/dashboard/tutorials/${t.id}`} className="btn btn-sm btn-ghost">Details</Link>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {playing?.video_url && (
        <Modal label={playing.title} onClose={() => setPlaying(null)}>
          <div className="card card--spacious u-width-min-720px-100">
            <div className="u-display-flex u-justify-content-space-between u-align-items-center u-gap-var-space-3 u-margin-bottom-10px">
              <h2 className="u-margin-0 u-font-600-15px-var-serif">{playing.title}</h2>
              <button className="btn btn-sm btn-ghost" onClick={() => setPlaying(null)}>Close</button>
            </div>
            {isYoutubeUrl(playing.video_url) ? (
              <>
                <div className="tutorial-media">
                  <iframe
                    src={youtubeEmbedUrl(getYoutubeId(playing.video_url)!)}
                    title={playing.title}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    className="u-width-100 u-height-100 u-border-0"
                  />
                </div>
                <div className="u-display-flex u-gap-var-space-2 u-align-items-center u-margin-top-10px u-flex-wrap-wrap">
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      void sendProgress(playing.id, playing.duration_seconds ?? 0, 100, true).then(() => fetchTutorials());
                    }}
                  >
                    Mark complete
                  </button>
                  <span className="text-mono-sm u-font-size-var-text-xs u-color-var-muted">
                    YouTube playback can&apos;t auto-report watch time — mark it done when finished.
                  </span>
                </div>
              </>
            ) : (
              <video
                key={playing.id}
                src={playing.video_url}
                controls
                autoPlay
                className="tutorial-video"
                onTimeUpdate={(e) => handleTimeUpdate(playing.id, e.currentTarget)}
                onEnded={(e) => {
                  const el = e.currentTarget;
                  void sendProgress(playing.id, el.duration || 0, 100, true).then(() => fetchTutorials());
                }}
              />
            )}
            <p className="text-mono-sm u-font-size-var-text-xs u-color-var-muted u-margin-8px-0-0">
              Progress saves automatically · 90% marks completed (badge only — never blocks going live)
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
}
