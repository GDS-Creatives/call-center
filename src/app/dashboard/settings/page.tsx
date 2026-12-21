"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { showToast } from "@/lib/use-toast";
import { US_STATES } from "@/lib/us-states";
import Skeleton from "@/components/skeleton";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge, statusVariant } from "@/components/ui/badge";

interface Agency {
  id: string;
  name: string;
  slug: string;
  status: string;
  currency: string;
  recording_retention_days: number;
  created_at: string;
}

const ROLE_LINKS: Record<string, { label: string; href: string; note: string }[]> = {
  agent: [
    { label: "My Wallet", href: "/dashboard/wallet/agent", note: "Balance, top-ups, transactions" },
    { label: "Subscriptions", href: "/dashboard/agents/subscription", note: "Plans and call allowances" },
    { label: "Support", href: "/dashboard/support", note: "Create and track support tickets" },
  ],
};

function RoleShortcuts() {
  const [role, setRole] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/v1/me").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setRole(body.data?.user?.role ?? null);
      }
    }).catch(() => {});
  }, []);

  const links = role ? ROLE_LINKS[role] : undefined;
  if (!links || links.length === 0) return null;

  return (
    <section className="card" aria-label="Quick links">
      <SectionHeader title="Quick Links" description="Shortcuts for your role — grouped for quick access." />
      <div className="u-display-flex u-flex-direction-column u-gap-10px u-margin-top-14px">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className="clickable settings-link-tile">
            <strong className="u-font-size-var-text-sm u-color-var-ink">{l.label}</strong>
            <p className="text-muted u-font-size-var-text-xs u-margin-4px-0-0">{l.note}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}

function AgentStatesSection() {
  const [agentId, setAgentId] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/v1/me").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setRole(body.data?.user?.role ?? null);
        setAgentId(body.data?.agentId ?? null);
      }
    }).catch(() => {});
  }, []);
  if (role !== "agent") return null;
  return <AgentStatesCard agentId={agentId} />;
}

function AgentSkillsSection() {
  const [agentId, setAgentId] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/v1/me").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setRole(body.data?.user?.role ?? null);
        setAgentId(body.data?.agentId ?? null);
      }
    }).catch(() => {});
  }, []);
  if (role !== "agent") return null;
  return <AgentSkillsCard agentId={agentId} />;
}

function AgentSkillsCard({ agentId }: { agentId: string | null }) {
  const [mine, setMine] = useState<string[]>([]);
  const [draft, setDraft] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<string[]>([]);

  useEffect(() => {
    fetch("/api/v1/skills?active=true").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setOptions(((body.data ?? []) as { name: string }[]).map((s) => s.name));
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!agentId) return;
    setLoading(true);
    fetch(`/api/v1/agents/${agentId}`).then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setMine(body.data.skills ?? []);
        setDraft(body.data.skills ?? []);
      }
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [agentId]);

  function toggle(name: string) {
    setDraft((prev) => prev.includes(name) ? prev.filter((s) => s !== name) : [...prev, name]);
  }

  async function save() {
    if (!agentId) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/agents/${agentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skills: draft }),
      });
      if (res.ok) {
        const body = await res.json();
        setMine(body.data.skills ?? draft);
        setEditing(false);
        showToast("Products updated — campaigns matching your products can now route to you", "success");
      } else {
        const body = await res.json();
        showToast(body.message ?? "Failed to update products", "error");
      }
    } catch {
      showToast("Network error", "error");
    } finally {
      setSaving(false);
    }
  }

  if (!agentId) return null;
  if (loading) return <div className="card"><Skeleton variant="text" /></div>;

  return (
    <section className="card" aria-label="My products">
      <SectionHeader
        title="My Products"
        description="Pick the products you sell — campaigns matching your products route to you."
        actions={
          !editing && mine.length > 0 ? (
            <button className="btn btn-sm btn-secondary" onClick={() => { setDraft([...mine]); setEditing(true); }}>Edit</button>
          ) : !editing ? (
            <>
              <Badge variant="warning">Pick yours</Badge>
              <button className="btn btn-sm btn-primary" onClick={() => setEditing(true)}>Pick products</button>
            </>
          ) : undefined
        }
      />
      {editing ? (
        <div className="u-display-flex u-flex-direction-column u-gap-var-space-3 u-margin-top-14px">
          {options.length === 0 ? (
            <p className="text-muted u-font-size-var-text-sm">No products yet — ask your agency head or admin to add verticals first.</p>
          ) : (
            <div className="chip-picker" role="group" aria-label="Products">
              {options.map((name) => (
                <button key={name} type="button" className="chip-option" aria-pressed={draft.includes(name)} onClick={() => toggle(name)}>{name}</button>
              ))}
            </div>
          )}
          <div className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap">
            <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}>{saving ? "Saving..." : "Save"}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
            {draft.length > 0 && <button className="btn btn-ghost btn-sm" onClick={() => setDraft([])}>Clear all</button>}
          </div>
        </div>
      ) : (
        mine.length > 0 && (
          <div className="u-display-flex u-gap-6px u-flex-wrap-wrap u-margin-top-14px">
            {mine.map((s) => <Badge key={s} variant="info">{s}</Badge>)}
          </div>
        )
      )}
    </section>
  );
}

function AgentStatesCard({ agentId }: { agentId: string | null }) {
  const [states, setStates] = useState<string[]>([]);
  const [draft, setDraft] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!agentId) return;
    setLoading(true);
    fetch(`/api/v1/agents/${agentId}`).then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setStates(body.data.states ?? []);
        setDraft(body.data.states ?? []);
      }
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [agentId]);

  function toggle(code: string) {
    setDraft((prev) => prev.includes(code) ? prev.filter((s) => s !== code) : [...prev, code]);
  }

  async function save() {
    if (!agentId) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/agents/${agentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ states: draft }),
      });
      if (res.ok) {
        const body = await res.json();
        setStates(body.data.states ?? draft);
        setEditing(false);
        showToast("States updated", "success");
      } else {
        const body = await res.json();
        showToast(body.message ?? "Failed to update states", "error");
      }
    } catch {
      showToast("Network error", "error");
    } finally {
      setSaving(false);
    }
  }

  if (!agentId) return null;
  if (loading) return <div className="card"><Skeleton variant="text" /></div>;

  return (
    <section className="card" aria-label="Licensed states">
      <SectionHeader
        title="Licensed States"
        description="State-wise routing — leave empty for any."
        actions={
          !editing ? (
            <button className="btn btn-sm btn-secondary" onClick={() => { setDraft([...states]); setEditing(true); }}>Edit</button>
          ) : undefined
        }
      />
      {editing ? (
        <div className="u-display-flex u-flex-direction-column u-gap-var-space-3 u-margin-top-14px">
          <div className="chip-picker" role="group" aria-label="Licensed states">
            {US_STATES.map((s) => (
              <button key={s.code} type="button" className="chip-option" aria-pressed={draft.includes(s.code)} onClick={() => toggle(s.code)} title={s.name}>{s.code}</button>
            ))}
          </div>
          <div className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap">
            <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}>{saving ? "Saving..." : "Save"}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
            {draft.length > 0 && <button className="btn btn-ghost btn-sm" onClick={() => setDraft([])}>Clear all</button>}
          </div>
        </div>
      ) : (
        <div className="u-display-flex u-gap-6px u-flex-wrap-wrap u-margin-top-14px">
          {states.length ? states.map((c) => <Badge key={c} variant="info" className="u-font-family-var-mono">{c}</Badge>) : <span className="text-mono-sm u-color-var-muted u-font-size-var-text-xs">Any state — no restriction</span>}
        </div>
      )}
    </section>
  );
}

export default function SettingsPage() {
  const [agency, setAgency] = useState<Agency | null>(null);
  const [loading, setLoading] = useState(true);
  // Server role from /api/v1/me: admin is platform-level (not agency-scoped)
  // and gets a dedicated platform view below — never the agency tabs.
  const [meRole, setMeRole] = useState<string | null>(null);
  // Tracking-number assignment is head-managed infra: plain agents don't
  // get the Phone Numbers tab (the page itself shows them a notice).
  const [isHead, setIsHead] = useState<boolean | null>(null);
  // Registration approval: agency creation unlocks only once approved.
  const [myApproval, setMyApproval] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/v1/me").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        // Mirror the dashboard layout: an explicit publisher linkage wins over
        // a stale session role string.
        if (body.data?.publisherId || body.data?.publisher?.id) setMeRole("publisher");
        else setMeRole(body.data?.user?.role ?? null);
        setIsHead(body.data?.isHead === true);
        if (body.data?.agentId) {
          fetch(`/api/v1/agents/${body.data.agentId}`).then(async (ar) => {
            if (ar.ok) {
              const ab = await ar.json();
              setMyApproval(ab.data?.approval_status ?? null);
            }
          }).catch(() => {});
        } else {
          setMyApproval(null);
        }
      } else {
        setMeRole(null);
      }
    }).catch(() => setMeRole(null));
    fetch("/api/v1/agency").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        if (body.data) {
          setAgency(body.data);
        }
      }
      setLoading(false);
    });
  }, []);

  const [creationAllowed, setCreationAllowed] = useState<boolean | null>(null);
  const [newAgencyName, setNewAgencyName] = useState("");
  const [newAgencySlug, setNewAgencySlug] = useState("");
  const [inviteEmails, setInviteEmails] = useState("");
  const [creating, setCreating] = useState(false);
  // Phase 3 (point 6): explicit leave-and-create confirmation for members.
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const [platformSaving, setPlatformSaving] = useState(false);

  useEffect(() => {
    fetch("/api/v1/settings/system").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setCreationAllowed(body.data?.allow_agent_agency_creation ?? false);
      }
    }).catch(() => setCreationAllowed(false));
  }, []);

  async function handleCreateAgency(e: React.FormEvent, leave = false) {
    e.preventDefault();
    if (!newAgencyName.trim()) return;
    setCreating(true);
    try {
      const invites = [...new Set(
        inviteEmails.split(/[\n,;]+/).map((s) => s.trim().toLowerCase()).filter((s) => s.includes("@")),
      )].slice(0, 20).map((email) => ({ email }));
      const res = await fetch("/api/v1/agencies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newAgencyName.trim(),
          slug: newAgencySlug.trim() || newAgencyName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
          ...(leave ? { leaveAgency: true } : {}),
          ...(invites.length > 0 ? { invites } : {}),
        }),
      });
      const body = await res.json();
      if (res.ok) {
        const sent = body.data?.invites?.sent ?? 0;
        const failed = body.data?.invites?.failed ?? [];
        if (sent > 0 && failed.length === 0) {
          showToast("Agency created — you are now the head (invites sent)", "success");
        } else if (sent > 0) {
          showToast(`Agency created — ${sent} invite${sent === 1 ? "" : "s"} sent, ${failed.length} failed`, "warning");
        } else if (failed.length > 0) {
          showToast(`Agency created — ${failed.length} invite${failed.length === 1 ? "" : "s"} could not be sent`, "warning");
        } else {
          showToast("Agency created — you are now the head", "success");
        }
        // Membership/headship changed server-side (/me, tabs, head-only UI
        // all derive from it) — reload so nothing renders stale.
        window.location.reload();
      } else {
        showToast(body.message ?? "Failed to create agency", "error");
      }
    } catch {
      showToast("Network error creating agency", "error");
    }
    setCreating(false);
  }

  if (loading || meRole === null) return (
    <div className="dashboard-page">
      <PageHeader eyebrow="Settings" title="Settings" />
      <Skeleton variant="text" count={4} />
    </div>
  );

  // Admin is platform-level, not agency-scoped: platform controls only, no
  // Agency/Members/Phone tabs and no agency-profile editing on this page.
  if (meRole === "admin") {
    async function handlePlatformSave(next: boolean) {
      setPlatformSaving(true);
      try {
        const res = await fetch("/api/v1/settings/system", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ allow_agent_agency_creation: next }),
        });
        if (res.ok) {
          setCreationAllowed(next);
          showToast("System settings saved", "success");
        } else {
          const body = await res.json().catch(() => ({}));
          showToast(body.message ?? "Failed to save", "error");
        }
      } catch {
        showToast("Failed to save", "error");
      } finally {
        setPlatformSaving(false);
      }
    }

    return (
      <div className="dashboard-page">
        <PageHeader
          eyebrow="Settings"
          title="Platform Settings"
          description="Platform-level controls. Agency setup lives under Admin → Agencies; member management under Admin → Users."
        />

        <div className="settings-layout">
          <div className="u-display-flex u-flex-direction-column u-gap-var-space-4">
            <section className="card card--spacious" aria-label="Agency creation">
              <SectionHeader
                title="Agency Creation"
                description="When enabled, agents without an agency can create their own agency and become its head."
              />
              <div className="settings-status-tile">
                <div>
                  <strong className="u-font-size-var-text-sm u-color-var-ink u-display-block">{creationAllowed ? "Allowed" : creationAllowed === null ? "Checking…" : "Disabled"}</strong>
                  <small className="u-font-size-var-text-xs u-color-var-muted">{creationAllowed ? "Agents may create agencies" : "Admin-only creation"}</small>
                </div>
                <label className="toggle u-flex-shrink-0">
                  <input
                    type="checkbox"
                    checked={creationAllowed === true}
                    disabled={creationAllowed === null || platformSaving}
                    onChange={(e) => handlePlatformSave(e.target.checked)}
                  />
                  <span>{creationAllowed ? "On" : "Off"}</span>
                </label>
              </div>
            </section>

            <section className="card card--spacious" aria-label="Full system settings">
              <SectionHeader
                title="Full System Settings"
                description="Stripe keys, retention, encryption and webhook retries."
                actions={
                  <Link href="/dashboard/admin/settings" className="btn btn-primary btn-sm">Open System Settings</Link>
                }
              />
            </section>
          </div>

          <aside className="settings-rail">
            <section className="card" aria-label="Platform links">
              <SectionHeader title="Platform Links" description="Admin consoles for people and agencies." />
              <div className="u-display-flex u-flex-direction-column u-gap-10px u-margin-top-14px">
                {[
                  { label: "Users", href: "/dashboard/admin/users", note: "Memberships, roles, suspend / activate" },
                  { label: "Agencies", href: "/dashboard/admin/agencies", note: "Create, edit, delete agencies" },
                ].map((l) => (
                  <Link key={l.href} href={l.href} className="clickable settings-link-tile">
                    <strong className="u-font-size-var-text-sm u-color-var-ink">{l.label}</strong>
                    <p className="text-muted u-font-size-var-text-xs u-margin-4px-0-0">{l.note}</p>
                  </Link>
                ))}
              </div>
            </section>
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Settings"
        title="Settings"
        description="Agency creation — start your own agency as head. Profile edits live with the platform admin."
        tabs={
          <nav className="tabs" aria-label="Settings views">
            <Link className="tab-trigger tab-trigger--active" href="/dashboard/settings" aria-current="page">Agency</Link>
            {isHead && <Link className="tab-trigger" href="/dashboard/settings/members">Members</Link>}
            {isHead && <Link className="tab-trigger" href="/dashboard/settings/phone-numbers">Phone Numbers</Link>}
          </nav>
        }
      />

      <div className="settings-layout">
        {/* LEFT 2/3 — agency creation only. Editing the current agency
            (name, retention) lives with the platform admin — one card here
            keeps agents from confusing "edit mine" with "start new". */}
        <div className="u-display-flex u-flex-direction-column u-gap-var-space-4">
          {agency ? (
            <>
            <section className="card" aria-label="Current agency">
              <div className="u-display-flex u-align-items-center u-gap-var-space-3 u-flex-wrap-wrap">
                <Badge variant={statusVariant(agency.status)} className="u-text-transform-capitalize">{agency.status}</Badge>
                <div>
                  <strong className="u-font-size-var-text-sm u-color-var-ink u-display-block">{agency.name}</strong>
                  <small className="u-font-size-var-text-xs u-color-var-muted">Your current agency — profile edits live with the platform admin</small>
                </div>
              </div>
            </section>
            {creationAllowed && myApproval !== "approved" && myApproval !== null && (
              <section className="card card--spacious" aria-label="Awaiting approval">
                <SectionHeader title="Awaiting approval" />
                <p className="text-muted u-font-size-var-text-sm u-margin-8px-0-0 u-line-height-1-6">
                  Your registration is <strong className="u-color-var-ink">{myApproval}</strong>. Starting a new agency unlocks once approved.
                </p>
              </section>
            )}
            {creationAllowed && (myApproval === "approved" || myApproval === null) && (
              <section className="card card--spacious" aria-label="Start a new agency">
                <SectionHeader
                  title="Start a New Agency"
                  description={`Leave ${agency.name} and create your own agency as head. Your calls and payouts stay with ${agency.name} — only your membership moves.`}
                />
                <form onSubmit={(e) => handleCreateAgency(e, true)} className="settings-form">
                  <div>
                    <label className="settings-label" htmlFor="leave-agency-name">New Agency Name</label>
                    <input id="leave-agency-name" className="input u-min-height-42px" value={newAgencyName} onChange={(e) => setNewAgencyName(e.target.value)} placeholder="e.g. Northside Insurance" required maxLength={255} />
                  </div>
                  <div>
                    <label className="settings-label" htmlFor="leave-invite-emails">Invite teammates (optional)</label>
                    <textarea id="leave-invite-emails" className="input settings-textarea" value={inviteEmails} onChange={(e) => setInviteEmails(e.target.value)} placeholder="One email per line — they join your new agency" rows={2} />
                  </div>
                  <label className="u-display-flex u-gap-var-space-2 u-align-items-flex-start u-font-size-var-text-sm u-color-var-muted u-cursor-pointer">
                    <input type="checkbox" checked={leaveConfirm} onChange={(e) => setLeaveConfirm(e.target.checked)} className="u-margin-top-3px" />
                    I understand I am leaving {agency.name} and cannot undo this myself
                  </label>
                  <div>
                    <button className="btn btn-primary u-height-42px" type="submit" disabled={creating || !newAgencyName.trim() || !leaveConfirm}>
                      {creating ? <span className="spinner" /> : "Leave & Create Agency"}
                    </button>
                  </div>
                </form>
              </section>
            )}
            {creationAllowed === false && (
              <section className="card card--spacious" aria-label="No actions available">
                <SectionHeader title="No actions available" />
                <p className="text-muted u-font-size-var-text-sm u-margin-8px-0-0 u-line-height-1-6">
                  Agency creation is currently disabled — contact the platform admin if you need changes to {agency.name}.
                </p>
                <div className="u-margin-top-var-space-4">
                  <Link href="/dashboard/support" className="btn btn-secondary btn-sm">Contact Support →</Link>
                </div>
              </section>
            )}
            </>
          ) : creationAllowed === null ? (
            <div className="card card--spacious">
              <Skeleton variant="text" />
            </div>
          ) : myApproval !== null && myApproval !== "approved" ? (
            <section className="card card--spacious" aria-label="Awaiting approval">
              <SectionHeader title="Awaiting approval" />
              <p className="text-muted u-font-size-var-text-sm u-margin-8px-0-0 u-line-height-1-6">
                Your registration is <strong className="u-color-var-ink">{myApproval}</strong>. An admin reviews every signup — you can create an agency once approved.
              </p>
              <div className="u-margin-top-var-space-4">
                <Link href="/dashboard/support" className="btn btn-secondary btn-sm">Contact Support →</Link>
              </div>
            </section>
          ) : creationAllowed ? (
            <section className="card card--spacious" aria-label="Create your agency">
              <SectionHeader
                title="Create Your Agency"
                description="You don't belong to an agency yet. Create your own to become the agency head and manage members."
              />
              <form onSubmit={handleCreateAgency} className="settings-form">
                <div>
                  <label className="settings-label" htmlFor="create-agency-name">Agency Name</label>
                  <input id="create-agency-name" className="input u-min-height-42px" value={newAgencyName} onChange={(e) => setNewAgencyName(e.target.value)} placeholder="e.g. Northside Insurance" required maxLength={255} />
                </div>
                <div>
                  <label className="settings-label" htmlFor="create-agency-slug">Slug (Optional)</label>
                  <input id="create-agency-slug" className="input u-min-height-42px" value={newAgencySlug} onChange={(e) => setNewAgencySlug(e.target.value)} placeholder="auto-generated from name" maxLength={100} />
                </div>
                <div>
                  <label className="settings-label" htmlFor="create-invite-emails">Invite teammates (optional)</label>
                  <textarea id="create-invite-emails" className="input settings-textarea" value={inviteEmails} onChange={(e) => setInviteEmails(e.target.value)} placeholder="One email per line — they join your new agency" rows={2} />
                </div>
                <div>
                  <button className="btn btn-primary u-height-42px" type="submit" disabled={creating || !newAgencyName.trim()}>
                    {creating ? <span className="spinner" /> : "Create Agency"}
                  </button>
                </div>
              </form>
            </section>
          ) : (
            <section className="card card--spacious" aria-label="No agency yet">
              <SectionHeader title="No agency yet" />
              <p className="text-muted u-font-size-var-text-sm u-margin-8px-0-0 u-line-height-1-6">
                You don&apos;t belong to an agency yet. Agency creation is currently disabled — contact the platform admin to be invited to an existing agency.
              </p>
              <div className="u-margin-top-var-space-4">
                <Link href="/dashboard/support" className="btn btn-secondary btn-sm">Contact Support →</Link>
              </div>
            </section>
          )}
        </div>

        {/* RIGHT 1/3 — rail */}
        <aside className="settings-rail">
          <RoleShortcuts />
          <AgentStatesSection />
          <AgentSkillsSection />

          <section className="card" aria-label="Creation control">
            <SectionHeader title="Creation Control" description="Whether agents can create their own agencies." />
            <div className="settings-status-tile">
              <div>
                <strong className="u-font-size-var-text-sm u-color-var-ink u-display-block">{creationAllowed ? "Allowed" : creationAllowed===null ? "Checking…" : "Disabled"}</strong>
                <small className="u-font-size-var-text-xs u-color-var-muted">{creationAllowed ? "Agents may create agencies" : "Admin-only creation"}</small>
              </div>
              <Badge variant={creationAllowed ? "success" : "info"} className="u-text-transform-uppercase">{creationAllowed ? "On" : "Off"}</Badge>
            </div>
            {/* Admin-only console: agents see the read-only status above. No link here —
                /dashboard/admin/* redirects non-admins away, so linking it would dead-end. */}
          </section>

          <section className="card" aria-label="Help">
            <SectionHeader
              title="Need help?"
              description={`Manage members and agency setup from the tabs above.${isHead ? " Heads can also attach phone numbers to campaigns." : ""}`}
            />
          </section>
        </aside>
      </div>
    </div>
  );
}
