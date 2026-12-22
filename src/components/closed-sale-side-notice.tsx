"use client";

import { useEffect, useState } from "react";
import { Trophy, X } from "lucide-react";

interface FeedEntry {
  id: string;
  announcement: string;
}

const SEEN_KEY = "closed-sale-seen-v1";

function readSeen(): string[] {
  try {
    const raw = sessionStorage.getItem(SEEN_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === "string");
  } catch {
    return [];
  }
}

function writeSeen(ids: string[]): void {
  try {
    sessionStorage.setItem(SEEN_KEY, JSON.stringify(ids.slice(-100)));
  } catch {
    /* storage unavailable — the notice simply reappears next load */
  }
}

/**
 * F6/F7-b — the side notification. Renders the three-field announcement
 * ("John closed an FE policy with AP") for sales the viewer has not seen yet,
 * from the platform-wide outbox feed. No timestamp is displayed.
 */
export default function ClosedSaleSideNotice() {
  const [items, setItems] = useState<FeedEntry[]>([]);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await fetch("/api/v1/closed-sales?limit=6");
        if (!res.ok) return;
        const body = await res.json();
        const feed: unknown = body?.data?.feed;
        if (!active || !Array.isArray(feed)) return;
        const seen = new Set(readSeen());
        const next = feed
          .filter(
            (f): f is FeedEntry =>
              Boolean(f) &&
              typeof f.id === "string" &&
              typeof f.announcement === "string" &&
              !seen.has(f.id),
          )
          .slice(0, 3);
        setItems(next);
      } catch {
        /* best-effort notice */
      }
    }
    void load();
    const timer = window.setInterval(load, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  function dismiss(id: string) {
    const seen = readSeen();
    if (!seen.includes(id)) writeSeen([...seen, id]);
    setItems((prev) => prev.filter((item) => item.id !== id));
  }

  if (items.length === 0) return null;

  return (
    <aside className="closed-sale-side" aria-label="Closed sale announcements" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className="closed-sale-side__item">
          <span className="closed-sale-side__icon" aria-hidden>
            <Trophy size={16} />
          </span>
          <p className="closed-sale-side__text">{item.announcement}</p>
          <button
            type="button"
            className="closed-sale-side__close"
            onClick={() => dismiss(item.id)}
            aria-label={`Dismiss: ${item.announcement}`}
          >
            <X size={16} aria-hidden />
          </button>
        </div>
      ))}
    </aside>
  );
}
