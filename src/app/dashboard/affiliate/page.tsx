"use client";

import { useState, useEffect } from "react";
import { Link2 } from "lucide-react";
import { showToast } from "@/lib/use-toast";
import EmptyState from "@/components/empty-state";
import Skeleton from "@/components/skeleton";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";

interface Affiliate {
  id: string;
  agent_id: string;
  code: string;
  commission_pct: number;
  total_earned_cents: number;
  created_at: string;
}

export default function AffiliatePage() {
  const [affiliate, setAffiliate] = useState<Affiliate | null>(null);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [newCode, setNewCode] = useState("");

  useEffect(() => {
    fetch("/api/v1/affiliates").then(async (res) => {
      if (res.ok) {
        const b = await res.json();
        if (b.data?.length) setAffiliate(b.data[0]);
      }
      setLoading(false);
    });
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newCode.trim()) return;
    try {
      const res = await fetch("/api/v1/affiliates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent_id: "current", code: newCode.trim() }),
      });
      const b = await res.json();
      if (res.ok) {
        setAffiliate(b.data);
        setShowCreate(false);
        setNewCode("");
        showToast("Affiliate code created", "success");
      } else {
        showToast(b.message ?? "Failed to create affiliate code", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
  }

  function formatCents(cents: number) {
    return `$${(cents / 100).toFixed(2)}`;
  }

  if (loading) return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Affiliate"
        title="Affiliate Program"
        description="Share your code — earn commission when referrals sign up and run campaigns."
      />
      <Skeleton variant="text" count={4} />
    </div>
  );

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Affiliate"
        title="Affiliate Program"
        description="Share your code — earn commission when referrals sign up and run campaigns."
      />

      {!affiliate && !showCreate ? (
        <div className="card card--spacious">
          <EmptyState
            icon={<Link2 size={22} strokeWidth={2} />}
            title="No affiliate code yet"
            message="You don't have an affiliate code yet. Create one to start earning commission on referrals."
            action={{ label: "Create Affiliate Code", onClick: () => setShowCreate(true) }}
          />
        </div>
      ) : showCreate ? (
        <section className="card card--spacious u-max-width-480px" aria-label="Create affiliate code">
          <SectionHeader
            title="Create Affiliate Code"
            description="Pick a short code prospects can share — e.g. agent-sarah."
          />
          <form onSubmit={handleCreate} className="stack u-gap-var-space-3 u-margin-top-var-space-4">
            <div className="form-group">
              <label className="form-label" htmlFor="affiliate-code">Affiliate code</label>
              <input id="affiliate-code" className="input" value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="e.g. agent-sarah" />
            </div>
            <div className="u-display-flex u-gap-var-space-2">
              <button className="btn btn-primary" type="submit" disabled={!newCode.trim()}>Create</button>
              <button className="btn btn-ghost" type="button" onClick={() => setShowCreate(false)}>Cancel</button>
            </div>
          </form>
        </section>
      ) : affiliate ? (
        <div className="split">
          <section className="card card--spacious" aria-label="Your affiliate code">
            <SectionHeader title="Your Affiliate Code" />
            <p className="text-mono-sm u-font-size-24px u-letter-spacing-1px u-margin-var-space-3-0 u-color-var-accent">{affiliate.code}</p>
            <dl className="data-list">
              <dt>Commission Rate</dt><dd className="text-mono-sm">{affiliate.commission_pct}%</dd>
              <dt>Total Earned</dt><dd className="text-mono-sm u-font-size-20px">{formatCents(affiliate.total_earned_cents)}</dd>
              <dt>Created</dt><dd className="text-mono-sm">{new Date(affiliate.created_at).toLocaleDateString()}</dd>
            </dl>
          </section>
          <section className="card card--spacious" aria-label="How it works">
            <SectionHeader title="How It Works" />
            <div className="stack u-gap-var-space-3 u-font-size-var-text-sm u-margin-top-var-space-3">
              <p><strong>1.</strong> Share your affiliate code with prospects</p>
              <p><strong>2.</strong> When they sign up and run campaigns, you earn {affiliate.commission_pct}% commission</p>
              <p><strong>3.</strong> Commissions are credited to your wallet automatically</p>
              <p><strong>4.</strong> Track your earnings and referrals here</p>
            </div>
            <p className="text-muted u-font-size-var-text-sm u-margin-top-var-space-4">
              Share link: <span className="text-mono-sm">{typeof window !== "undefined" ? `${window.location.origin}/register?ref=${affiliate.code}` : ""}</span>
            </p>
          </section>
        </div>
      ) : null}
    </div>
  );
}
