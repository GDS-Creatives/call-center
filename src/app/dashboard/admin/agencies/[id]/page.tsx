"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { showToast } from "@/lib/use-toast";
import { AGENCY_BILLING_MODE_LABELS } from "@/domain/agency-billing";

interface Agency {
  id: string;
  name: string;
  slug: string;
  status: string;
  currency: string;
  recording_retention_days: number;
  postpaid_bypass: boolean;
  require_subscription_for_online?: boolean | null;
  created_at: string;
  parent_agency_id?: string | null;
}

export default function AgencyDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const [agency, setAgency] = useState<Agency | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [status, setStatus] = useState("active");
  const [currency, setCurrency] = useState("USD");
  const [retention, setRetention] = useState("90");
  const [postpaid, setPostpaid] = useState(false);
  const [requireSub, setRequireSub] = useState(true);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState("");
  const [members, setMembers] = useState<{ id: string; user_id: string; role: string; status: string }[]>([]);
  const [userMap, setUserMap] = useState<Record<string, { name: string; email: string }>>({});

  useEffect(() => {
    fetch(`/api/v1/memberships`).then(async (res) => {
      if (res.ok) {
        const b = await res.json();
        setMembers(((b.data ?? []) as { id: string; user_id: string; agency_id: string; role: string; status: string }[]).filter((m) => m.agency_id === id));
      }
    }).catch(() => {});
    fetch(`/api/v1/users`).then(async (res) => {
      if (res.ok) {
        const b = await res.json();
        const map: Record<string, { name: string; email: string }> = {};
        for (const u of (b.data ?? []) as any[]) {
          if (u?.id) map[u.id] = { name: u.name ?? "", email: u.email ?? "" };
        }
        setUserMap(map);
      }
    }).catch(() => {});
  }, [id]);

  useEffect(() => {
    fetch(`/api/v1/agencies/${id}`).then(async (res) => {
      if (res.ok) {
        const b = await res.json();
        const a: Agency = b.data;
        setAgency(a);
        setName(a.name);
        setSlug(a.slug);
        setStatus(a.status);
        setCurrency(a.currency);
        setRetention(String(a.recording_retention_days));
        setPostpaid(a.postpaid_bypass === true);
        setRequireSub(a.require_subscription_for_online !== false);
      } else {
        showToast("Agency not found", "error");
      }
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [id]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!name || !slug) { setError("Name and slug required"); return; }
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/v1/agencies/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          slug: slug.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, ""),
          status,
          currency: currency.toUpperCase().slice(0,3),
          recording_retention_days: parseInt(retention) || 90,
          postpaid_bypass: postpaid,
          require_subscription_for_online: requireSub,
        }),
      });
      const body = await res.json();
      if (res.ok) {
        setAgency(body.data);
        showToast("Agency updated", "success");
      } else {
        setError(body.message ?? "Failed to update");
        showToast(body.message ?? "Failed to update", "error");
      }
    } catch {
      setError("Network error");
    }
    setSaving(false);
  }

  async function handleDelete() {
    if (!confirm(`Delete agency "${agency?.name}"? This soft-deletes it. Campaigns will remain but agency will be hidden.`)) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/v1/agencies/${id}`, { method: "DELETE" });
      if (res.ok || res.status === 204) {
        showToast("Agency deleted", "success");
        router.push("/dashboard/admin/agencies");
      } else {
        const b = await res.json().catch(()=>({message:"Failed"}));
        showToast(b.message ?? "Failed to delete", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
    setDeleting(false);
  }

  if (loading) return <div className="dashboard-page"><div className="stack gap-3">{Array.from({length:4}).map((_,i)=><div key={i} className="skeleton skeleton-text"/>)}</div></div>;
  if (!agency) return <div className="dashboard-page"><div className="dashboard-page-header"><div><p className="eyebrow"><i/> ADMIN / AGENCIES</p><h1>Agency not found</h1></div><Link href="/dashboard/admin/agencies" className="btn btn-secondary">Back to agencies</Link></div></div>;

  return (
    <div className="dashboard-page">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i/> ADMIN / AGENCIES / {agency.slug}</p>
          <h1>{agency.name}</h1>
          <p className="text-muted u-font-size-var-text-xs u-margin-6px-0-0">Agency {agency.id.slice(0,8)} · Created {new Date(agency.created_at).toLocaleDateString()}</p>
        </div>
        <div className="u-display-flex u-gap-var-space-2">
          <Link href="/dashboard/admin/agencies" className="btn btn-secondary">Back</Link>
          <button className="btn btn-danger" onClick={handleDelete} disabled={deleting}>{deleting ? "Deleting..." : "Delete"}</button>
        </div>
      </div>

      <form onSubmit={handleSave}>
        <div className="split" style={{["--gap" as string]:"var(--space-6)"}}>
          <div className="stack u-flex-2 u-gap-var-space-5">
            <section className="card u-padding-var-space-6">
              <h2 className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">Agency Details</h2>
              <div className="form-group">
                <label className="form-label" htmlFor="name">Agency Name</label>
                <input id="name" className="input" value={name} onChange={(e)=>setName(e.target.value)} required />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="slug">Slug</label>
                <input id="slug" className="input" value={slug} onChange={(e)=>setSlug(e.target.value)} required />
                <span className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-1 u-display-block">Lowercase alphanumeric + hyphens, unique.</span>
              </div>
              <div className="split u-gap-var-space-4">
                <div className="form-group flex-1">
                  <label className="form-label" htmlFor="status">Status</label>
                  <select id="status" className="input" value={status} onChange={(e)=>setStatus(e.target.value)}>
                    <option value="active">Active</option>
                    <option value="pending">Pending</option>
                    <option value="suspended">Suspended</option>
                    <option value="closed">Closed</option>
                  </select>
                </div>
                <div className="form-group flex-1">
                  <label className="form-label" htmlFor="currency">Currency</label>
                  <input id="currency" className="input" value={currency} onChange={(e)=>setCurrency(e.target.value)} maxLength={3} />
                </div>
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="retention">Recording Retention (days)</label>
                <input id="retention" className="input" type="number" min={1} max={3650} value={retention} onChange={(e)=>setRetention(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label u-display-flex u-align-items-center u-gap-var-space-2 u-cursor-pointer">
                  <input type="checkbox" checked={postpaid} onChange={(e)=>setPostpaid(e.target.checked)} />
                  Postpaid agency
                </label>
                <span className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-1 u-display-block">Members take calls without prepay (billed post-usage). Admin-only.</span>
              </div>
              <div className="form-group">
                <label className="form-label u-display-flex u-align-items-center u-gap-var-space-2 u-cursor-pointer">
                  <input type="checkbox" checked={requireSub} onChange={(e)=>setRequireSub(e.target.checked)} />
                  {AGENCY_BILLING_MODE_LABELS.subscription}
                </label>
                <span className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-1 u-display-block">
                  {AGENCY_BILLING_MODE_LABELS.subscription}: agents need a plan plus a funded wallet.{" "}
                  {AGENCY_BILLING_MODE_LABELS["pay-as-you-go"]}: a funded wallet alone unlocks Go Online. Admin-only.
                </span>
              </div>
              {error && <p className="form-error" style={{marginTop:12, color:UI_COLORS.dangerText, fontSize: 13}}>{error}</p>}
            </section>
          </div>
          <div className="stack u-flex-1 u-gap-var-space-5">
            <section className="card u-padding-var-space-6">
              <h2 className="u-font-500-18px-var-serif u-margin-0-0-6px u-letter-spacing-0-03em">Invite agents</h2>
              <p className="text-muted u-font-size-var-text-xs u-margin-0-0-12px">Email invite scoped to this agency — they register, join as members, and get an agent profile automatically.</p>
              <div className="u-display-flex u-gap-var-space-2">
                <input
                  className="input flex-1"
                  type="email"
                  value={inviteEmail}
                  onChange={(e)=>setInviteEmail(e.target.value)}
                  placeholder="agent@example.com"
                  aria-label="Agent email to invite"
                />
                <button
                  className="btn btn-secondary btn-sm"
                  disabled={inviting || !inviteEmail.trim()}
                  onClick={async () => {
                    if (!inviteEmail.trim() || inviting) return;
                    setInviting(true);
                    try {
                      const res = await fetch("/api/v1/invites", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ invitee_email: inviteEmail.trim(), agency_id: id }),
                      });
                      const b = await res.json().catch(()=>({}));
                      if (res.ok) {
                        setInviteEmail("");
                        showToast("Invite sent", "success");
                      } else {
                        showToast(b.message ?? "Invite failed", "error");
                      }
                    } catch {
                      showToast("Network error", "error");
                    }
                    setInviting(false);
                  }}
                >
                  {inviting ? "Sending…" : "Invite"}
                </button>
              </div>
            </section>
            <section className="card u-padding-var-space-6">
              <h2 className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">Summary</h2>
              <dl className="data-list">
                <dt>ID</dt><dd className="text-mono-sm">{agency.id}</dd>
                <dt>Name</dt><dd className="text-mono-sm">{name || "—"}</dd>
                <dt>Slug</dt><dd className="text-mono-sm">{slug || "—"}</dd>
                <dt>Status</dt><dd><span className={`badge ${status==="active"?"badge-success": status==="suspended"?"badge-danger":""}`}>{status}</span></dd>
                <dt>Currency</dt><dd className="text-mono-sm">{currency}</dd>
                <dt>Retention</dt><dd className="text-mono-sm">{retention} days</dd>
                <dt>Created</dt><dd className="text-mono-sm">{new Date(agency.created_at).toLocaleString()}</dd>
              </dl>
            </section>
            <button className="btn btn-primary u-width-100 u-justify-content-center" type="submit" disabled={saving}>{saving ? "Saving..." : "Save changes"}</button>
            <Link href="/dashboard/admin/agencies" className="btn btn-secondary u-width-100 u-justify-content-center">Cancel</Link>
          </div>
        </div>
      </form>

      <section className="card u-padding-var-space-6 u-margin-top-var-space-5">
        <h2 className="u-font-500-18px-var-serif u-margin-0-0-4px u-letter-spacing-0-03em">Members <span className="text-mono-sm text-muted">({members.length})</span></h2>
        <p className="text-muted u-font-size-var-text-xs u-margin-0-0-12px">Everyone in this agency. Manage roles in Admin → Users.</p>
        {members.length === 0 ? (
          <div className="empty-state"><p>No members yet — invite them with the box above.</p></div>
        ) : (
          <div className="u-overflow-x-auto">
            <table className="data-table">
              <thead><tr><th>Member</th><th>Role</th><th>Status</th></tr></thead>
              <tbody>
                {members.map((m) => {
                  const u = userMap[m.user_id];
                  return (
                    <tr key={m.id}>
                      <td>
                        <div className="u-display-flex u-flex-direction-column u-gap-2px">
                          <span className="u-font-weight-500">{u?.name || u?.email || m.user_id.slice(0, 8)}</span>
                          {u?.name && u?.email && <span className="text-mono-sm u-color-var-muted u-font-size-var-text-xs">{u.email}</span>}
                        </div>
                      </td>
                      <td><span className="badge">{m.role}</span></td>
                      <td><span className={`badge${m.status === "active" ? " badge-success" : m.status === "suspended" ? " badge-danger" : ""}`}>{m.status}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
