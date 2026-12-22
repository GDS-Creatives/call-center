"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Megaphone, Settings2, Trophy } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import ErrorState from "@/components/error-state";
import Skeleton from "@/components/skeleton";
import { showToast } from "@/lib/use-toast";

interface LeaderboardEntry {
  agent_id: string;
  name: string;
  closed_count: number;
}

interface FeedEntry {
  id: string;
  announcement: string;
}

interface ClosedSaleData {
  leaderboard: LeaderboardEntry[];
  feed: FeedEntry[];
  basis: string;
}

interface OptInState {
  opt_in: boolean;
  applicable: boolean;
}

/**
 * F6 — Closed Sales surface (admin + agents). One leaderboard ranked by count
 * (ties broken by name) and the platform feed of three-field announcements.
 * There is deliberately no timestamp column, filter or relative time anywhere.
 */
export default function ClosedSalesPage() {
  const [data, setData] = useState<ClosedSaleData | null>(null);
  const [optIn, setOptIn] = useState<OptInState | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingOptIn, setSavingOptIn] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [salesRes, optRes, meRes] = await Promise.all([
          fetch("/api/v1/closed-sales"),
          fetch("/api/v1/showcase/opt-in"),
          fetch("/api/v1/me"),
        ]);
        if (!salesRes.ok) {
          if (active) setError("You do not have permission to view Closed Sales.");
          return;
        }
        const salesBody = await salesRes.json();
        const optBody = optRes.ok ? await optRes.json() : null;
        const meBody = meRes.ok ? await meRes.json() : null;
        if (!active) return;
        setData({
          leaderboard: Array.isArray(salesBody?.data?.leaderboard) ? salesBody.data.leaderboard : [],
          feed: Array.isArray(salesBody?.data?.feed) ? salesBody.data.feed : [],
          basis: typeof salesBody?.data?.basis === "string" ? salesBody.data.basis : "Ranked by count of closed sales",
        });
        setOptIn(
          optBody?.data && typeof optBody.data.opt_in === "boolean"
            ? { opt_in: optBody.data.opt_in, applicable: optBody.data.applicable === true }
            : null,
        );
        setIsAdmin(meBody?.data?.user?.role === "admin");
      } catch {
        if (active) setError("Unable to load Closed Sales right now.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [reloadKey]);

  async function toggleOptIn() {
    if (!optIn || savingOptIn) return;
    const next = !optIn.opt_in;
    setSavingOptIn(true);
    try {
      const res = await fetch("/api/v1/showcase/opt-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ opt_in: next }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(body?.message ?? "Could not update showcase opt-in", "error");
        return;
      }
      setOptIn({ ...optIn, opt_in: next });
      showToast(next ? "You are opted in to the showcase" : "Removed from the showcase", "success");
    } catch {
      showToast("Network error updating showcase opt-in", "error");
    } finally {
      setSavingOptIn(false);
    }
  }

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Workspace"
        title="Closed Sales"
        description="Real closed sales only — ranked by count. No timestamps are shown."
        actions={
          isAdmin ? (
            <Link href="/dashboard/admin/closed-sales" className="btn btn-sm">
              <Settings2 size={15} aria-hidden />
              Record a sale &amp; manage showcase
            </Link>
          ) : undefined
        }
      />

      {loading ? (
        <div className="stack u-gap-var-space-3">
          <Skeleton variant="card" />
          <Skeleton variant="table-row" count={4} />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : data ? (
        <div className="closed-sale-grid">
          <section className="card closed-sale-card" aria-label="Closed sales leaderboard">
            <SectionHeader
              title="Leaderboard"
              description={data.basis}
              eyebrow="Count of closed sales"
            />
            {data.leaderboard.length === 0 ? (
              <EmptyState
                compact
                icon={<Trophy size={22} aria-hidden />}
                title="No closed sales yet"
                message="The leaderboard will fill up as real sales are recorded."
              />
            ) : (
              <div className="data-table-wrap">
                <table className="data-table closed-sale-table" aria-label="Closed sales leaderboard">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Agent</th>
                      <th className="u-text-align-right">Closed sales</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.leaderboard.map((row, index) => (
                      <tr key={row.agent_id}>
                        <td className="text-mono-sm">{index + 1}</td>
                        <td>{row.name}</td>
                        <td className="text-mono-sm u-text-align-right">{row.closed_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="closed-sale-column">
            <section className="card closed-sale-card" aria-label="Recent closed sale announcements">
              <SectionHeader
                title="Announcements"
                description="First name, policy type and carrier only."
                eyebrow="Platform feed"
              />
              {data.feed.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Megaphone size={22} aria-hidden />}
                  title="No announcements yet"
                  message="Closed sale announcements will appear here for everyone."
                />
              ) : (
                <ul className="closed-sale-feed" role="list">
                  {data.feed.map((entry) => (
                    <li key={entry.id} className="closed-sale-feed__item">
                      <Megaphone size={15} aria-hidden className="closed-sale-feed__icon" />
                      <span>{entry.announcement}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {optIn?.applicable && (
              <section className="card closed-sale-card" aria-label="Showcase opt-in">
                <SectionHeader
                  title="Showcase opt-in"
                  description="Let your first name, policy type and carrier appear as a success story on the public sign-up page. You can opt out at any time and it disappears immediately."
                  eyebrow="Marketing showcase"
                />
                <div className="closed-sale-optin__row">
                  <Badge variant={optIn.opt_in ? "success" : "neutral"} dot>
                    {optIn.opt_in ? "Opted in" : "Not opted in"}
                  </Badge>
                  <button
                    type="button"
                    className={`btn btn-sm${optIn.opt_in ? " btn-ghost" : ""}`}
                    onClick={toggleOptIn}
                    disabled={savingOptIn}
                    aria-busy={savingOptIn}
                  >
                    {savingOptIn ? "Saving…" : optIn.opt_in ? "Remove me from showcase" : "Include me in showcase"}
                  </button>
                </div>
              </section>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
