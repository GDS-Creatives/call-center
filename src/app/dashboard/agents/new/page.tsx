"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Modal from "@/components/modal";
import { showToast } from "@/lib/use-toast";
import { useSkills } from "@/features/skills/use-skills";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge } from "@/components/ui/badge";

export default function NewAgentPage() {
  const router = useRouter();
  const { names: SKILL_OPTIONS, refresh: refreshSkills } = useSkills();
  const [email, setEmail] = useState("");
  const [skills, setSkills] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [showNewVertical, setShowNewVertical] = useState(false);
  const [newVerticalName, setNewVerticalName] = useState("");
  const [creatingVertical, setCreatingVertical] = useState(false);

  function toggleSkill(skill: string) {
    setSkills((prev) => prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]);
  }

  async function handleCreateVertical(e: React.FormEvent) {
    e.preventDefault();
    if (!newVerticalName.trim()) return;
    setCreatingVertical(true);
    try {
      const res = await fetch("/api/v1/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newVerticalName.trim(), sort: 0 }),
      });
      const body = await res.json();
      if (res.ok) {
        showToast("Vertical created", "success");
        setNewVerticalName("");
        setShowNewVertical(false);
        await refreshSkills();
        setSkills((prev) => [...prev, body.data.name]);
      } else {
        showToast(body.message ?? "Failed to create vertical", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
    setCreatingVertical(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email) return;
    setSaving(true);
    try {
      const res = await fetch("/api/v1/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invitee_email: email }),
      });
      const body = await res.json();
      if (res.ok) {
        showToast("Invite sent!", "success");
        router.push("/dashboard/agents");
      } else {
        showToast(body.message ?? "Failed to send invite", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
    setSaving(false);
  }

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Agents"
        title="Invite Agent"
        description="Send an invite email and pre-select the vertical this agent should receive calls for."
        actions={
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => router.push("/dashboard/agents")}>
            Back to Agents
          </button>
        }
      />

      <form onSubmit={handleSubmit}>
        <div className="split u-gap-var-space-6">
          <div className="stack u-flex-2 u-gap-var-space-5">
            <section className="card card--form">
              <SectionHeader title="Agent Email" description="An invite email will be sent to this address." />
              <div className="form-group">
                <label className="form-label" htmlFor="email">Email address</label>
                <input
                  id="email"
                  className="input"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="agent@agency.com"
                  required
                  autoComplete="off"
                />
              </div>
            </section>

            <section className="card card--form">
              <SectionHeader
                title="Vertical"
                description="Vertical can also be changed after the agent registers."
                actions={
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => setShowNewVertical(true)}>+ New vertical</button>
                }
              />
              <div className="form-group">
                <label className="form-label">Select vertical for this agent</label>
                <div className="stack-h u-gap-var-space-2 u-flex-wrap-wrap u-margin-top-var-space-1">
                  {SKILL_OPTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="u-background-none u-border-0 u-padding-0 u-cursor-pointer"
                      aria-pressed={skills.includes(s)}
                      onClick={() => toggleSkill(s)}
                    >
                      <Badge variant={skills.includes(s) ? "success" : "neutral"} className="u-font-family-var-mono">
                        {s}
                      </Badge>
                    </button>
                  ))}
                  {SKILL_OPTIONS.length === 0 && <span className="text-muted text-mono-sm u-font-size-var-text-xs">No verticals yet — add one.</span>}
                </div>
              </div>
            </section>
          </div>

          <div className="stack u-flex-1 u-gap-var-space-4">
            <section className="card card--form">
              <SectionHeader title="Summary" description="What the invite will include." />
              <dl className="data-list">
                <dt>Email</dt>
                <dd className="text-mono-sm">{email || "—"}</dd>
                <dt>Products</dt>
                <dd className="text-mono-sm">{skills.length ? skills.join(", ") : "None selected"}</dd>
              </dl>
            </section>

            <button className="btn btn-primary u-width-100 u-justify-content-center" type="submit" disabled={saving || !email}>
              {saving ? <span className="spinner" /> : "Send invite"}
            </button>

            <button type="button" className="btn btn-secondary u-width-100 u-justify-content-center" onClick={() => router.push("/dashboard/agents")}>
              Cancel
            </button>
          </div>
        </div>
      </form>
      {showNewVertical && (
        <Modal label="New vertical" onClose={() => setShowNewVertical(false)}>
          <form onSubmit={handleCreateVertical} className="card u-width-min-420px-100 u-padding-var-space-6">
            <h3 className="u-font-500-16px-var-serif u-margin-0-0-var-space-3 u-letter-spacing-0-02em">New vertical</h3>
            <p className="text-muted u-font-size-var-text-xs u-margin-0-0-var-space-4">Add a vertical that will appear as a selectable badge for agents and campaigns.</p>
            <div className="form-group">
              <label className="form-label" htmlFor="new-vertical-name">Name</label>
              <input id="new-vertical-name" className="input" value={newVerticalName} onChange={(e) => setNewVerticalName(e.target.value)} placeholder="e.g. final_expense" required maxLength={100} autoFocus />
            </div>
            <div className="u-display-flex u-gap-var-space-2 u-margin-top-var-space-4">
              <button type="button" className="btn btn-secondary u-flex-1" onClick={() => setShowNewVertical(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary u-flex-1" disabled={creatingVertical || !newVerticalName.trim()}>{creatingVertical ? "Creating..." : "Create"}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
