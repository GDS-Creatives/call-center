"use client";

import { useState, useEffect, useCallback } from "react";
import { Lightbulb } from "lucide-react";
import { showToast } from "@/lib/use-toast";
import { authClient } from "@/lib/auth-client";
import EmptyState from "@/components/empty-state";
import Skeleton from "@/components/skeleton";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Tabs, TabTrigger } from "@/components/ui/tabs";
import { Badge, statusVariant } from "@/components/ui/badge";

interface FeatureRequestRow {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  status: string;
  votes: number;
  created_at: string;
}

const STATUS_LABELS: Record<string, string> = {
  open: "Open",
  in_review: "In Review",
  planned: "Planned",
  in_progress: "In Progress",
  completed: "Completed",
  declined: "Declined",
};

export default function FeatureRequestsPage() {
  const { data: session } = authClient.useSession();
  const sessionRole = (session?.user as { role?: string } | undefined)?.role;
  // Server truth from /api/v1/me (mirrors the dashboard layout: an explicit
  // publisher linkage wins over a stale session role string).
  const [serverRole, setServerRole] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/v1/me").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        if (body.data?.publisherId || body.data?.publisher?.id) setServerRole("publisher");
        else setServerRole(body.data?.user?.role ?? sessionRole ?? null);
      } else {
        setServerRole(sessionRole ?? null);
      }
    }).catch(() => setServerRole(sessionRole ?? null));
  }, [sessionRole]);
  const isAdmin = (serverRole ?? sessionRole) === "admin";
  const [requests, setRequests] = useState<FeatureRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"open" | "all">("open");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [voting, setVoting] = useState<string | null>(null);

  const fetchRequests = useCallback(async () => {
    const endpoint = tab === "open" ? "/api/v1/feature-requests?status=open" : "/api/v1/feature-requests";
    const res = await fetch(endpoint);
    if (res.ok) {
      const body = await res.json();
      setRequests(body.data ?? []);
    }
    setLoading(false);
  }, [tab]);

  useEffect(() => {
    setLoading(true);
    fetchRequests();
  }, [fetchRequests]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/feature-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim(), description: description.trim() || undefined }),
      });
      const body = await res.json();
      if (res.ok) {
        setTitle("");
        setDescription("");
        showToast("Feature request submitted", "success");
        fetchRequests();
      } else {
        showToast(body.message ?? "Failed to submit", "error");
      }
    } catch {
      showToast("Network error submitting feature request", "error");
    }
    setSubmitting(false);
  }

  async function handleVote(id: string) {
    if (voting) return;
    setVoting(id);
    try {
      const res = await fetch(`/api/v1/feature-requests/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vote: true }),
      });
      if (res.ok) {
        const body = await res.json();
        setRequests((prev) => prev.map((r) => (r.id === id ? body.data : r)));
        showToast("Vote recorded", "success");
      } else {
        showToast("Failed to vote", "error");
      }
    } catch {
      showToast("Network error voting", "error");
    }
    setVoting(null);
  }

  async function handleStatus(id: string, status: string) {
    const res = await fetch(`/api/v1/feature-requests/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      const body = await res.json();
      setRequests((prev) => prev.map((r) => (r.id === id ? body.data : r)));
      showToast("Status updated", "success");
    } else {
      showToast("Failed to update status", "error");
    }
  }

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Feedback"
        title="Feature Requests"
        description="Suggest improvements, vote on ideas and follow what is planned."
        tabs={
          <Tabs value={tab} onValueChange={(value) => setTab(value as "open" | "all")}>
            <TabTrigger value="open">Open</TabTrigger>
            <TabTrigger value="all">All</TabTrigger>
          </Tabs>
        }
      />

      {/* Admin keeps the list + status management; the submit form is for
          agents/publishers only. */}
      {!isAdmin && (
        <section className="card card--spacious" aria-label="Suggest a feature">
          <SectionHeader
            title="Suggest a feature"
            description="Tell us what would make your day easier — the team reviews every request."
          />
          <form onSubmit={handleSubmit} className="stack u-gap-var-space-3 u-margin-top-var-space-4">
            <div className="form-group">
              <label className="form-label" htmlFor="fr-title">Title</label>
              <input id="fr-title" className="input" type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Export calls to Excel" required maxLength={255} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="fr-desc">Description</label>
              <textarea id="fr-desc" className="textarea" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What should this feature do?" maxLength={5000} />
            </div>
            <div>
              <button className="btn btn-primary" type="submit" disabled={submitting || !title.trim()}>
                {submitting ? <span className="spinner" /> : "Submit"}
              </button>
            </div>
          </form>
        </section>
      )}

      {loading ? (
        <Skeleton variant="card" count={3} />
      ) : requests.length === 0 ? (
        <div className="card card--spacious">
          <EmptyState
            icon={<Lightbulb size={22} strokeWidth={2} />}
            title={tab === "open" ? "No open feature requests" : "No feature requests yet"}
            message={
              tab === "open"
                ? "Nothing is waiting on votes right now. Switch to All to see the full history."
                : isAdmin
                  ? "Requests submitted by agents and publishers will show up here."
                  : "Be the first — use the form above to suggest a feature."
            }
          />
        </div>
      ) : (
        <div className="stack u-gap-var-space-3">
          {requests.map((r) => (
            <article key={r.id} className="card card--default">
              <div className="u-display-flex u-align-items-flex-start u-gap-var-space-4">
                <div className="u-flex-1 u-min-width-0">
                  <div className="u-display-flex u-align-items-center u-gap-var-space-2 u-flex-wrap-wrap">
                    <h2 className="section-header-title">{r.title}</h2>
                    <Badge variant={statusVariant(r.status)}>{STATUS_LABELS[r.status] ?? r.status}</Badge>
                  </div>
                  {r.description && <p className="text-muted u-font-size-var-text-sm u-margin-8px-0-0">{r.description}</p>}
                  <p className="subtle-meta u-margin-top-var-space-2">{new Date(r.created_at).toLocaleDateString()}</p>
                </div>
                <div className="u-display-flex u-flex-direction-column u-align-items-flex-end u-gap-var-space-2">
                  <button className="btn btn-sm btn-secondary u-white-space-nowrap" onClick={() => handleVote(r.id)} disabled={voting === r.id}>
                    {r.votes} {r.votes === 1 ? "vote" : "votes"}
                  </button>
                  {isAdmin && (
                    <select
                      className="select u-max-width-140px"
                      aria-label={`Status for ${r.title}`}
                      value={r.status}
                      onChange={(e) => handleStatus(r.id, e.target.value)}
                    >
                      {Object.entries(STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
