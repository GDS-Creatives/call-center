"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { GraduationCap } from "lucide-react";
import EmptyState from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { SectionHeader } from "@/components/ui/section-header";
import { getYoutubeId, isYoutubeUrl, youtubeEmbedUrl } from "@/lib/video";

interface TrainingTutorial {
  id: string;
  title: string;
  category: string;
  video_url: string | null;
  duration_seconds: number | null;
  published: boolean;
}

interface TrainingProgress {
  watched_percent: number;
  completed: boolean;
}

export interface TrainingSummary {
  total: number;
  completed: number;
  allDone: boolean;
  /** The first tutorial still to finish, else the first one. */
  activeId: string | null;
}

/**
 * F2 — pure view-model for the Command training surface. Zero published
 * tutorials means "not started" (never "complete"); the active lesson is the
 * first unfinished one.
 */
export function summarizeTraining(
  tutorials: Pick<TrainingTutorial, "id">[],
  progress: Record<string, TrainingProgress | undefined>,
): TrainingSummary {
  const completed = tutorials.filter((t) => progress[t.id]?.completed).length;
  const firstUnfinished = tutorials.find((t) => !progress[t.id]?.completed);
  return {
    total: tutorials.length,
    completed,
    allDone: tutorials.length > 0 && completed >= tutorials.length,
    activeId: firstUnfinished?.id ?? tutorials[0]?.id ?? null,
  };
}

export default function TrainingSurface() {
  const [tutorials, setTutorials] = useState<TrainingTutorial[]>([]);
  const [progress, setProgress] = useState<Record<string, TrainingProgress>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const lastSent = useRef<Record<string, number>>({});

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/tutorials");
      if (!res.ok) return;
      const body = await res.json();
      const rows: TrainingTutorial[] = ((body.data ?? []) as TrainingTutorial[]).filter(
        (t) => t.published === true,
      );
      setTutorials(rows);
      const entries = await Promise.all(
        rows.map(async (t) => {
          try {
            const r = await fetch(`/api/v1/tutorials/${t.id}/progress`);
            if (!r.ok) return [t.id, { watched_percent: 0, completed: false }] as const;
            const b = await r.json();
            const row = b?.data as { watched_percent?: number; completed?: boolean } | null;
            return [
              t.id,
              {
                watched_percent: Number(row?.watched_percent ?? 0),
                completed: row?.completed === true,
              },
            ] as const;
          } catch {
            return [t.id, { watched_percent: 0, completed: false }] as const;
          }
        }),
      );
      const map = Object.fromEntries(entries) as Record<string, TrainingProgress>;
      setProgress(map);
      setActiveId(summarizeTraining(rows, map).activeId);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveProgress(
    tutorialId: string,
    watchedSeconds: number,
    watchedPercent: number,
    force = false,
  ) {
    const pct = Math.max(0, Math.min(100, Math.round(watchedPercent)));
    const last = lastSent.current[tutorialId] ?? -1;
    if (!force && Math.abs(pct - last) < 10) return;
    lastSent.current[tutorialId] = pct;
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/tutorials/${tutorialId}/progress`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          watched_seconds: Math.max(0, Math.round(watchedSeconds)),
          watched_percent: pct,
        }),
      });
      if (res.ok) {
        const body = await res.json();
        const row = body?.data as TrainingProgress | null;
        if (row) {
          setProgress((prev) => ({
            ...prev,
            [tutorialId]: {
              watched_percent: Number(row.watched_percent),
              completed: row.completed === true,
            },
          }));
        }
      }
    } catch {
      /* best-effort: progress resumes on the next visit */
    } finally {
      setSaving(false);
    }
  }

  const summary = summarizeTraining(tutorials, progress);
  const active =
    tutorials.find((t) => t.id === activeId) ?? tutorials[0] ?? null;
  const activeProgress = active ? progress[active.id] : undefined;
  const activePct = activeProgress?.watched_percent ?? 0;

  return (
    <section className="cc-card cc-card--spacious training-surface" aria-label="Training">
      <SectionHeader
        as="h3"
        title="Training"
        description={
          summary.total === 0
            ? "No published training yet"
            : summary.allDone
              ? `All ${summary.total} lessons complete`
              : `${summary.completed} of ${summary.total} lessons complete`
        }
        actions={
          <>
            {summary.allDone && <Badge variant="success">Training complete</Badge>}
            <Link href="/dashboard/tutorials" className="btn btn-ghost btn-sm">
              All training →
            </Link>
          </>
        }
      />

      {loading ? (
        <div className="skeleton skeleton-text" />
      ) : tutorials.length === 0 || !active ? (
        <EmptyState
          compact
          icon={<GraduationCap size={22} aria-hidden />}
          title="Training not published yet"
          message="Your agency has not published training yet. Published tutorials appear here for the team to watch."
          action={{ label: "Manage tutorials", href: "/dashboard/tutorials" }}
        />
      ) : (
        <div className="training-surface__grid">
          <div className="training-surface__stage">
            <div className="training-surface__head">
              <div>
                <span className="text-mono-sm u-color-var-muted">{active.category}</span>
                <h4 className="training-surface__title">{active.title}</h4>
              </div>
              {activeProgress?.completed ? (
                <Badge variant="success">Completed</Badge>
              ) : activePct > 0 ? (
                <Badge variant="info">{Math.round(activePct)}% watched</Badge>
              ) : null}
            </div>

            {active.video_url ? (
              <div className="training-media">
                {isYoutubeUrl(active.video_url) ? (
                  <iframe
                    src={youtubeEmbedUrl(getYoutubeId(active.video_url)!)}
                    title={active.title}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                ) : (
                  <video
                    key={active.id}
                    src={active.video_url}
                    controls
                    onTimeUpdate={(e) => {
                      const el = e.currentTarget;
                      if (!el.duration || !Number.isFinite(el.duration)) return;
                      void saveProgress(active.id, el.currentTime, (el.currentTime / el.duration) * 100);
                    }}
                    onEnded={(e) => {
                      const el = e.currentTarget;
                      void saveProgress(active.id, el.duration || 0, 100, true);
                    }}
                  />
                )}
              </div>
            ) : (
              <p className="training-surface__note">This lesson is a written guide — mark it complete once you have read it.</p>
            )}

            <div className="training-surface__actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={saving || activeProgress?.completed === true}
                onClick={() => void saveProgress(active.id, active.duration_seconds ?? 0, 100, true)}
              >
                {activeProgress?.completed ? "Completed" : saving ? "Saving…" : "Mark complete"}
              </button>
              <span className="text-mono-sm u-color-var-muted">
                Progress saves automatically · 90% marks a lesson complete
              </span>
            </div>
          </div>

          {tutorials.length > 1 && (
            <ul className="training-surface__lessons" aria-label="Lessons">
              {tutorials.map((t) => {
                const p = progress[t.id];
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      className={`training-lesson${t.id === active.id ? " training-lesson--active" : ""}`}
                      aria-current={t.id === active.id ? "true" : undefined}
                      onClick={() => setActiveId(t.id)}
                    >
                      <span className="training-lesson__title">{t.title}</span>
                      <span className="training-lesson__meta">
                        {p?.completed ? "Completed" : p?.watched_percent ? `${Math.round(p.watched_percent)}%` : "Not started"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
