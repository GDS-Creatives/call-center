"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { showToast } from "@/lib/use-toast";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { Phone, History } from "lucide-react";
import { CARRIERS, POLICY_TYPES } from "@/domain/closed-sale";

interface LeadDetail {
  id: string;
  email_hash: string | null;
  phone_hash: string | null;
  source: string | null;
  status: string;
  assigned_agent_id: string | null;
  created_at: string;
  updated_at: string;
}

interface TimelineEvent {
  id: string;
  type: string;
  body: Record<string, unknown>;
  actor_membership_id: string | null;
  created_at: string;
}

interface CallHistoryRow {
  id: string;
  state: string;
  started_at: string | null;
  connected_at: string | null;
  ended_at: string | null;
  from_hash: string | null;
  duration_seconds: number | null;
  disposition_outcome: string | null;
  annual_premium_cents: number | null;
  disposition_notes: string | null;
}

function dispositionOutcomeVariant(outcome: string): BadgeVariant {
  if (outcome === "sold") return "success";
  if (outcome === "no_answer") return "warning";
  if (outcome === "disqualified") return "danger";
  return "info";
}

function formatDurationSec(sec: number | null) {
  if (sec === null || sec === undefined) return "—";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

function formatTimelineEvent(type: string, body: Record<string, unknown>): string {
  if (type === "lead.created") return "Lead created";
  if (type === "lead.assigned") return `Assigned to agent ${body.agent_id ?? "unknown"}`;
  if (type === "lead.status_changed") return `Status changed to ${body.status ?? "unknown"}`;
  if (type === "lead.note_added") return "Note added";
  if (type === "lead.tag_added") return `Tag added: ${body.tag ?? "unknown"}`;
  if (type === "lead.tag_removed") return `Tag removed: ${body.tag ?? "unknown"}`;
  return type;
}

export default function LeadDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [notes, setNotes] = useState<{ id: string; content: string; created_at: string }[]>([]);
  const [calls, setCalls] = useState<CallHistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [newTag, setNewTag] = useState("");
  const [newNote, setNewNote] = useState("");
  const [status, setStatus] = useState("");
  const [closedPolicy, setClosedPolicy] = useState<string>(POLICY_TYPES[0].code);
  const [closedCarrier, setClosedCarrier] = useState<string>(CARRIERS[0].code);
  const [recordingSale, setRecordingSale] = useState(false);

  const fetchData = () => {
    Promise.all([
      fetch(`/api/v1/leads/${id}`),
      fetch(`/api/v1/leads/${id}/timeline`),
      fetch(`/api/v1/leads/${id}/tags`),
      fetch(`/api/v1/leads/${id}/notes`),
      fetch(`/api/v1/leads/${id}/calls`),
    ]).then(async ([leadRes, tlRes, tagRes, noteRes, callRes]) => {
      if (leadRes.ok) { const b = await leadRes.json(); setLead(b.data); setStatus(b.data.status ?? ""); }
      if (tlRes.ok) { const b = await tlRes.json(); setTimeline(b.data); }
      if (tagRes.ok) { const b = await tagRes.json(); setTags(b.data); }
      if (noteRes.ok) { const b = await noteRes.json(); setNotes(b.data); }
      if (callRes.ok) { const b = await callRes.json(); setCalls(b.data); }
      setLoading(false);
    });
  };

  useEffect(() => { fetchData(); }, [id]);

  async function addTag() {
    if (!newTag.trim()) return;
    try {
      const res = await fetch(`/api/v1/leads/${id}/tags`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: newTag.trim() }),
      });
      if (res.ok) {
        setNewTag("");
        fetchData();
        showToast("Tag added", "success");
      } else {
        const body = await res.json();
        showToast(body.message ?? "Failed to add tag", "error");
      }
    } catch {
      showToast("Network error adding tag", "error");
    }
  }

  async function removeTag(tag: string) {
    try {
      const res = await fetch(`/api/v1/leads/${id}/tags?tag=${encodeURIComponent(tag)}`, { method: "DELETE" });
      if (res.ok) {
        fetchData();
        showToast("Tag removed", "success");
      } else {
        const body = await res.json();
        showToast(body.message ?? "Failed to remove tag", "error");
      }
    } catch {
      showToast("Network error removing tag", "error");
    }
  }

  async function addNote() {
    if (!newNote.trim()) return;
    try {
      const res = await fetch(`/api/v1/leads/${id}/notes`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: newNote.trim() }),
      });
      if (res.ok) {
        setNewNote("");
        fetchData();
        showToast("Note added", "success");
      } else {
        const body = await res.json();
        showToast(body.message ?? "Failed to add note", "error");
      }
    } catch {
      showToast("Network error adding note", "error");
    }
  }

  async function updateStatus(s: string) {
    try {
      const res = await fetch(`/api/v1/leads/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: s }),
      });
      if (res.ok) {
        setStatus(s);
        fetchData();
        showToast("Status updated", "success");
      } else {
        const body = await res.json();
        showToast(body.message ?? "Failed to update status", "error");
      }
    } catch {
      showToast("Network error updating status", "error");
    }
  }

  async function recordClosedSale() {
    if (recordingSale) return;
    setRecordingSale(true);
    try {
      const res = await fetch(`/api/v1/leads/${id}/closed-sale`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ policy_type: closedPolicy, carrier: closedCarrier }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(body?.message ?? "Failed to record closed sale", "error");
        return;
      }
      setStatus("converted");
      fetchData();
      showToast(body?.data?.announcement ?? "Closed sale recorded", "success");
    } catch {
      showToast("Network error recording closed sale", "error");
    } finally {
      setRecordingSale(false);
    }
  }

  async function deleteLead() {
    if (!confirm("Delete this lead permanently?")) return;
    try {
      const res = await fetch(`/api/v1/leads/${id}`, { method: "DELETE" });
      if (res.ok) {
        router.push("/dashboard/calls?tab=leads");
        showToast("Lead deleted", "success");
      } else {
        const body = await res.json();
        showToast(body.message ?? "Failed to delete lead", "error");
      }
    } catch {
      showToast("Network error deleting lead", "error");
    }
  }

  if (loading) return (
    <div className="dashboard-page">
      <div className="skeleton skeleton-text u-height-38px u-width-280px" />
      <div className="stack u-gap-var-space-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
    </div>
  );

  if (!lead) return (
    <div className="dashboard-page">
      <PageHeader eyebrow="Lead" title="Lead not found" description="This lead may have been deleted." />
      <EmptyState
        compact
        icon={<Phone size={22} aria-hidden />}
        title="Lead not found"
        message="The lead you opened does not exist any more."
        action={{ label: "Back to leads", onClick: () => router.push("/dashboard/calls?tab=leads") }}
      />
    </div>
  );

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Lead"
        title={`Lead ${lead.id.slice(0, 8)}`}
        description="Lead details, call history, tags, notes and the event timeline."
        actions={
          <>
            <button className="btn btn-ghost btn-sm btn-danger" onClick={deleteLead}>Delete</button>
            <button className="btn btn-ghost btn-sm" onClick={() => router.push("/dashboard/calls?tab=leads")}>Back</button>
          </>
        }
      />
      <div className="detail-grid">
        <div>
          <div className="card detail-section">
            <SectionHeader title="Details" description="Hashed identifiers and routing state." />
            <dl className="data-list">
              <dt>Email hash</dt><dd className="text-mono-sm">{lead.email_hash ?? "—"}</dd>
              <dt>Phone hash</dt><dd className="text-mono-sm">{lead.phone_hash ?? "—"}</dd>
              <dt>Source</dt><dd><Badge variant="neutral">{lead.source ?? "direct"}</Badge></dd>
              <dt>Status</dt>
              <dd>
                <select className="input u-width-160px u-padding-4px-8px u-font-size-var-text-xs" aria-label="Lead status" value={status} onChange={(e) => updateStatus(e.target.value)}>
                  <option value="new">New</option>
                  <option value="contacted">Contacted</option>
                  <option value="qualified">Qualified</option>
                  <option value="converted">Converted</option>
                  <option value="lost">Lost</option>
                  <option value="disqualified">Disqualified</option>
                </select>
              </dd>
              <dt>Assigned agent</dt><dd className="text-mono-sm">{lead.assigned_agent_id ?? "Unassigned"}</dd>
              <dt>Created</dt><dd className="text-mono-sm">{new Date(lead.created_at).toLocaleString()}</dd>
              <dt>Updated</dt><dd className="text-mono-sm">{new Date(lead.updated_at).toLocaleString()}</dd>
            </dl>
            {lead.status !== "converted" ? (
              <div className="closed-sale-lead-form">
                <SectionHeader
                  as="h3"
                  title="Record Closed Sale"
                  description="Marks this lead converted and announces the win with agent first name, policy type and carrier only."
                />
                <div className="closed-sale-form">
                  <div className="form-group">
                    <label className="form-label" htmlFor="lead-sale-policy">Policy type</label>
                    <select
                      id="lead-sale-policy"
                      className="select"
                      value={closedPolicy}
                      onChange={(e) => setClosedPolicy(e.target.value)}
                    >
                      {POLICY_TYPES.map((p) => (
                        <option key={p.code} value={p.code}>{p.code} — {p.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="lead-sale-carrier">Carrier</label>
                    <select
                      id="lead-sale-carrier"
                      className="select"
                      value={closedCarrier}
                      onChange={(e) => setClosedCarrier(e.target.value)}
                    >
                      {CARRIERS.map((c) => (
                        <option key={c.code} value={c.code}>{c.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="closed-sale-form__actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={recordClosedSale}
                      disabled={recordingSale || !lead.assigned_agent_id}
                      aria-busy={recordingSale}
                    >
                      {recordingSale ? "Recording…" : "Record Closed Sale"}
                    </button>
                  </div>
                </div>
                {!lead.assigned_agent_id && (
                  <p className="closed-sale-note">Assign this lead to an agent before recording a closed sale.</p>
                )}
              </div>
            ) : (
              <p className="closed-sale-note u-margin-top-var-space-3">
                This lead is converted. Closed Sale announcements never include lead details.
              </p>
            )}
          </div>

          <div className="card detail-section">
            <SectionHeader title={`Call History (${calls.length})`} description="Every call attributed to this caller." />
            {calls.length === 0 ? (
              <EmptyState
                compact
                icon={<Phone size={22} aria-hidden />}
                title="No calls yet"
                message="No calls recorded for this caller."
              />
            ) : (
              <div className="data-table-wrap u-margin-top-var-space-3">
                <table className="data-table" aria-label="Call history">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Duration</th>
                      <th>Disposition</th>
                      <th>Premium</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {calls.map((c) => (
                      <tr key={c.id}>
                        <td className="text-mono-sm cell-nowrap">{c.started_at ? new Date(c.started_at).toLocaleString() : "—"}</td>
                        <td className="text-mono-sm cell-nowrap">{formatDurationSec(c.duration_seconds)}</td>
                        <td>{c.disposition_outcome ? <Badge variant={dispositionOutcomeVariant(c.disposition_outcome)}>{c.disposition_outcome}</Badge> : <span className="text-muted">—</span>}</td>
                        <td className="text-mono-sm u-color-var-accent cell-nowrap">{c.annual_premium_cents !== null && c.annual_premium_cents !== undefined ? `$${(c.annual_premium_cents / 100).toFixed(2)}` : "—"}</td>
                        <td className="u-text-align-right cell-nowrap"><Link href={`/dashboard/calls/${c.id}`} className="text-mono-sm u-color-var-cyan">View →</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card detail-section">
            <SectionHeader title="Tags" description="Click a tag to remove it." />
            <div className="u-display-flex u-flex-wrap-wrap u-gap-6px u-margin-top-var-space-3 u-margin-bottom-var-space-3">
              {tags.length === 0 ? <span className="text-muted u-font-size-var-text-xs">No tags</span> : tags.map((t) => (
                <button key={t} type="button" className="u-background-none u-border-0 u-padding-0 u-cursor-pointer" onClick={() => removeTag(t)} aria-label={`Remove tag ${t}`}>
                  <Badge variant="neutral">{t} ×</Badge>
                </button>
              ))}
            </div>
            <div className="u-display-flex u-gap-var-space-2">
              <input className="input u-flex-1" aria-label="Add tag" placeholder="Add tag..." value={newTag} onChange={(e) => setNewTag(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addTag()} />
              <button className="btn btn-sm" onClick={addTag}>+</button>
            </div>
          </div>

          <div className="card detail-section">
            <SectionHeader title="Notes" description="Internal notes for this lead." />
            {notes.length === 0 && <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-3">No notes yet.</p>}
            {notes.map((n) => (
              <div key={n.id} className="u-padding-var-space-3-0 u-border-bottom-1px-solid-var-line">
                <p className="u-font-size-var-text-xs u-margin-0">{n.content}</p>
                <small className="text-mono-sm">{new Date(n.created_at).toLocaleString()}</small>
              </div>
            ))}
            <div className="u-display-flex u-gap-var-space-2 u-margin-top-var-space-3">
              <textarea className="textarea u-flex-1 u-min-height-40px" aria-label="Add a note" placeholder="Add a note..." value={newNote} onChange={(e) => setNewNote(e.target.value)} />
              <button className="btn btn-sm u-align-self-flex-end" onClick={addNote}>Add</button>
            </div>
          </div>
        </div>

        <div className="card detail-section">
          <SectionHeader title={`Timeline (${timeline.length})`} description="Newest events first." />
          {timeline.length === 0 ? (
            <EmptyState compact icon={<History size={22} aria-hidden />} title="No timeline events yet" message="Lead activity will show up here." />
          ) : (
            <div className="timeline u-margin-top-var-space-3">
              {timeline.map((event) => (
                <div key={event.id} className="timeline-item">
                  <time>{new Date(event.created_at).toLocaleTimeString()}</time>
                  <div className="event">
                    <Badge variant="neutral">{event.type}</Badge>
                    <p className="text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-1">{formatTimelineEvent(event.type, event.body)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
