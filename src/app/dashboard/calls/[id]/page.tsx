"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { Clock, PhoneOff, StickyNote } from "lucide-react";
import { formatDuration, formatCents } from "@/lib/format";
import { showToast } from "@/lib/use-toast";
import { DISPOSITION_OUTCOMES, DISPOSITION_LABELS } from "@/server/constants";
import EmptyState from "@/components/empty-state";
import Skeleton from "@/components/skeleton";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { maskCallerNumber } from "../caller-display";

interface CallDetail {
  id: string;
  campaign_id: string;
  agent_id: string | null;
  provider: string;
  provider_call_id: string;
  state: string;
  from_hash: string | null;
  caller_revealed?: boolean;
  caller_number?: string | null;
  /** Last four digits only — safe to show masked before the buffer crosses. */
  caller_number_last4?: string | null;
  retreaver_caller?: string | null;
  retreaver_caller_revealed?: boolean;
  caller_state: string | null;
  started_at: string | null;
  connected_at: string | null;
  ended_at: string | null;
  routing_snapshot: Record<string, unknown>;
  qualification_snapshot: Record<string, unknown>;
  events: CallEvent[];
}

interface CallEvent {
  id: string;
  type: string;
  provider: string;
  raw_redacted: Record<string, unknown>;
  occurred_at: string;
}

interface Recording {
  id: string;
  storage_path: string;
  content_type: string;
  duration_seconds: number | null;
  created_at: string;
}

interface Disposition {
  id: string;
  outcome: string;
  notes: string | null;
  annual_premium_cents: number | null;
  admin_confirmed: boolean;
  created_at: string;
}

const OUTCOMES = DISPOSITION_OUTCOMES;

const OUTCOME_LABELS = DISPOSITION_LABELS;

const STATE_META: Record<string, { label: string; variant: BadgeVariant; icon: string }> = {
  received: { label: "Received", variant: "default", icon: "○" },
  validating: { label: "Validating", variant: "default", icon: "◎" },
  routing: { label: "Routing", variant: "default", icon: "↻" },
  ringing: { label: "Ringing", variant: "default", icon: "♪" },
  accepted: { label: "Accepted", variant: "info", icon: "✓" },
  connecting: { label: "Connecting", variant: "info", icon: "⟳" },
  connected: { label: "Connected", variant: "success", icon: "●" },
  ended: { label: "Ended", variant: "default", icon: "■" },
  failed: { label: "Failed", variant: "danger", icon: "✕" },
  missed: { label: "Missed", variant: "warning", icon: "◌" },
  cancelled: { label: "Cancelled", variant: "default", icon: "—" },
  disputed: { label: "Disputed", variant: "danger", icon: "⚠" },
};

function shortId(id: string | null | undefined): string {
  if (!id) return "—";
  return id.length <= 8 ? id : `${id.slice(0, 8)}…`;
}

/** Human-readable routing summary + marketplace economics. Raw JSON stays
 * available inside a collapsed <details> for debugging. */
function RoutingCard({ snapshot }: { snapshot: Record<string, unknown> }) {
  const get = (k: string) => (snapshot as Record<string, unknown>)[k];
  const strategy = typeof get("strategy") === "string" ? get("strategy") as string : "—";
  const candidates = typeof get("candidateCount") === "number" ? get("candidateCount") as number : null;
  const rejected = typeof get("rejectedCount") === "number" ? get("rejectedCount") as number : null;
  const eligible = candidates !== null && rejected !== null ? candidates - rejected : null;
  const tried = Array.isArray(get("triedAgentIds")) ? (get("triedAgentIds") as unknown[]).map(String) : [];
  const noAnswerReason = typeof get("noAnswerReason") === "string" ? get("noAnswerReason") as string : null;
  const noEligible = get("noEligible") === true;
  const ringError = typeof get("ringError") === "string" ? get("ringError") as string : null;
  const excluded = typeof get("excludedCount") === "number" ? get("excludedCount") as number : 0;
  const stamp = typeof get("timestamp") === "string" ? get("timestamp") as string : null;
  const rejectionReasons = (get("rejectionReasons") ?? {}) as Record<string, unknown>;
  const rejectionEntries = Object.entries(rejectionReasons).slice(0, 8);
  const extraRejected = Object.keys(rejectionReasons).length - rejectionEntries.length;
  return (
    <section className="card card--spacious" aria-label="Routing">
      <SectionHeader
        title="Routing"
        actions={<Badge variant="neutral">{strategy.replace(/_/g, " ")}</Badge>}
      />
      <dl className="data-list u-margin-top-var-space-4">
        <dt>Agents considered</dt>
        <dd className="text-mono-sm">{candidates ?? "—"}{eligible !== null ? ` (${eligible} eligible)` : ""}</dd>
        <dt>Connected to</dt>
        <dd className="text-mono-sm">{shortId(typeof get("selectedAgent") === "string" ? get("selectedAgent") as string : null)}</dd>
        {tried.length > 0 && (
          <>
            <dt>Agents tried</dt>
            <dd className="text-mono-sm" title="Ring-timeout failover: each agent that didn't pick up was skipped and the call re-routed">
              {tried.map((a) => a.slice(0, 8)).join(" → ")}{noAnswerReason ? ` (${noAnswerReason})` : ""}
            </dd>
          </>
        )}
        {excluded > 0 && (
          <>
            <dt>Skipped (already tried)</dt>
            <dd className="text-mono-sm">{excluded}</dd>
          </>
        )}
        {noEligible && (
          <>
            <dt>Outcome</dt>
            <dd><Badge variant="warning">No eligible agent — caller hung up</Badge></dd>
          </>
        )}
        {ringError && (
          <>
            <dt>Dial error</dt>
            <dd className="text-mono-sm">{ringError}</dd>
          </>
        )}
        {stamp && (
          <>
            <dt>Decided at</dt>
            <dd className="text-mono-sm">{new Date(stamp).toLocaleString()}</dd>
          </>
        )}
      </dl>
      {rejectionEntries.length > 0 && (
        <div className="u-margin-top-var-space-3">
          <p className="subtle-meta u-margin-0-0-6px">Why others were skipped</p>
          <div className="u-display-flex u-flex-direction-column u-gap-6px">
            {rejectionEntries.map(([agentId, reasons]) => (
              <div key={agentId} className="subtle-meta">
                <span className="u-color-var-ink">{agentId.slice(0, 8)}…</span>{" "}
                {(Array.isArray(reasons) ? (reasons as unknown[]).map(String) : [String(reasons)]).map((r) => (
                  <Badge key={r} variant="neutral" className="u-margin-left-6px">{r.replace(/_/g, " ")}</Badge>
                ))}
              </div>
            ))}
            {extraRejected > 0 && <span className="subtle-meta">+{extraRejected} more</span>}
          </div>
        </div>
      )}
      <details className="u-margin-top-var-space-3">
        <summary className="subtle-meta u-cursor-pointer">Raw routing JSON</summary>
        <pre className="call-detail-json">{JSON.stringify(snapshot, null, 2)}</pre>
      </details>
    </section>
  );
}

function QualificationCard({ snapshot }: { snapshot: Record<string, unknown> }) {
  const get = (k: string) => (snapshot as Record<string, unknown>)[k];
  const marketplace = (get("marketplace") ?? null) as {
    revenue_cents?: number | null; cost_cents?: number | null; margin_cents?: number | null;
    qualified?: boolean; reason?: string | null;
  } | null;
  const extraEntries = Object.entries(snapshot).filter(([k]) => k !== "marketplace");
  return (
    <section className="card card--spacious" aria-label="Billing and qualification">
      <SectionHeader
        title="Billing & qualification"
        actions={marketplace && (
          <Badge variant={marketplace.qualified ? "success" : "default"}>
            {marketplace.qualified ? "Qualified" : "Not qualified"}
          </Badge>
        )}
      />
      {marketplace && (
        <dl className="data-list u-margin-top-var-space-4">
          <dt>Buyer revenue</dt>
          <dd className="text-mono-sm">{marketplace.revenue_cents != null ? formatCents(marketplace.revenue_cents) : "—"}</dd>
          <dt>Publisher cost</dt>
          <dd className="text-mono-sm">{marketplace.cost_cents != null ? formatCents(marketplace.cost_cents) : "—"}</dd>
          <dt>Margin</dt>
          <dd className="text-mono-sm">{marketplace.margin_cents != null ? formatCents(marketplace.margin_cents) : "—"}</dd>
          {marketplace.reason && (
            <>
              <dt>Why</dt>
              <dd className="text-mono-sm">{marketplace.reason.replace(/_/g, " ")}</dd>
            </>
          )}
        </dl>
      )}
      {extraEntries.length > 0 && (
        <dl className={marketplace ? "data-list u-margin-top-var-space-3" : "data-list"}>
          {extraEntries.map(([k, v]) => (
            <div key={k} className="u-display-contents">
              <dt>{k.replace(/_/g, " ")}</dt>
              <dd className="text-mono-sm">{typeof v === "object" ? JSON.stringify(v) : String(v ?? "—")}</dd>
            </div>
          ))}
        </dl>
      )}
      <details className="u-margin-top-var-space-3">
        <summary className="subtle-meta u-cursor-pointer">Raw qualification JSON</summary>
        <pre className="call-detail-json">{JSON.stringify(snapshot, null, 2)}</pre>
      </details>
    </section>
  );
}

function AudioPlayer({ recording, onDelete }: { recording: Recording; onDelete?: () => void }) {
  return (
    <div className="audio-player">
      <div className="audio-player-meta">
        <Badge variant="info">{recording.content_type}</Badge>
        <span className="text-mono-sm">{formatDuration(recording.duration_seconds)}</span>
        <span className="text-mono-sm">{new Date(recording.created_at).toLocaleString()}</span>
      </div>
      <audio controls className="audio-element" preload="metadata">
        <source src={`/api/v1/recordings/${recording.id}/download`} type={recording.content_type} />
      </audio>
      <div className="audio-player-actions u-margin-top-var-space-2 u-display-flex u-gap-var-space-2">
        <a href={`/api/v1/recordings/${recording.id}/download`} className="btn btn-secondary btn-sm" download>
          Download
        </a>
        {onDelete && (
          <button className="btn btn-danger btn-sm" onClick={onDelete}>Delete</button>
        )}
      </div>
    </div>
  );
}

export default function CallDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const [call, setCall] = useState<CallDetail | null>(null);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [disposition, setDisposition] = useState<Disposition | null>(null);
  const [dispOutcome, setDispOutcome] = useState<string>(OUTCOMES[0]);
  const [dispNotes, setDispNotes] = useState("");
  const [dispPremium, setDispPremium] = useState("");
  const [dispSubmitting, setDispSubmitting] = useState(false);
  const [dispError, setDispError] = useState<string | null>(null);
  const [agentMeta, setAgentMeta] = useState<{ code: string; name: string } | null>(null);
  const [callNotes, setCallNotes] = useState<{ id: string; body: string; created_at: string }[]>([]);

  useEffect(() => {
    fetch(`/api/v1/calls/${id}`).then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setCall(body.data);
        if (body.data?.agent_id) {
          fetch(`/api/v1/agents/${body.data.agent_id}`).then(async (r) => {
            if (r.ok) {
              const b = await r.json();
              const a = b.data;
              if (a) setAgentMeta({ code: a.display_code ?? a.id.slice(0, 8), name: a.user_name ?? a.user_email ?? "" });
            }
          }).catch(() => {});
        }
      }
      setLoading(false);
    });
    fetch(`/api/v1/recordings?call_id=${encodeURIComponent(id)}`).then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        const list = body.data as Recording[];
        if (list.length > 0) setRecording(list[0]);
      }
    });
    fetch(`/api/v1/dispositions?call_id=${encodeURIComponent(id)}`).then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        const list = body.data as Disposition[];
        if (list.length > 0) setDisposition(list[0]);
      }
    });
    fetch(`/api/v1/calls/${id}/notes`).then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setCallNotes(body.data ?? []);
      }
    });
  }, [id]);

  if (loading) return (
    <div className="dashboard-page">
      <PageHeader eyebrow="Calls / Detail" title="Call detail" />
      <Skeleton variant="text" count={6} />
    </div>
  );

  if (!call) return (
    <div className="dashboard-page">
      <PageHeader eyebrow="Calls / Detail" title="Call not found" />
      <div className="card card--spacious">
        <EmptyState
          icon={<PhoneOff size={22} strokeWidth={2} />}
          title="Call not found"
          message="This call may have been removed, or you may not have access to it."
          action={{ label: "Back to calls", onClick: () => router.push("/dashboard/calls") }}
        />
      </div>
    </div>
  );

  const sm = STATE_META[call.state] ?? { label: call.state, variant: "default" as BadgeVariant, icon: "?" };
  const connectedSeconds = call.connected_at && call.ended_at
    ? Math.round((new Date(call.ended_at).getTime() - new Date(call.connected_at).getTime()) / 1000)
    : 0;

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Calls / Detail"
        title={`Call ${call.id.slice(0, 8)}`}
        description={call.started_at ? `Started ${new Date(call.started_at).toLocaleString()}` : undefined}
        actions={
          <>
            <Badge variant={sm.variant}>{sm.icon} {sm.label}</Badge>
            <button className="btn btn-ghost btn-sm" onClick={() => router.push("/dashboard/calls")}>Back</button>
          </>
        }
      />

      <div className="call-detail-layout">
        <div className="call-detail-primary">
          <section className="card card--spacious" aria-label="Overview">
            <SectionHeader title="Overview" />
            <div className="call-detail-grid">
              <div className="call-detail-field">
                <span className="call-detail-label">Caller</span>
                {call.caller_number ? (
                  <span className="call-detail-value u-font-weight-600">{call.caller_number}</span>
                ) : maskCallerNumber(call.caller_number_last4) ? (
                  // The caller number unlocks only after the campaign buffer
                  // crosses (and the wallet can cover it). Until then only
                  // the last four digits are shown — the hash is never
                  // rendered here, it would let the agent recover the number.
                  <span className="call-detail-value text-muted">
                    {maskCallerNumber(call.caller_number_last4)}
                  </span>
                ) : (
                  <span className="call-detail-value text-muted">Locked</span>
                )}
              </div>
              <div className="call-detail-field">
                <span className="call-detail-label">Caller State</span>
                <span className="call-detail-value"><Badge variant="info">{call.caller_state ?? "—"}</Badge></span>
              </div>
              {call.retreaver_caller && (
                <div className="call-detail-field">
                  <span className="call-detail-label">Retreaver CLI</span>
                  <span className="call-detail-value" title={call.retreaver_caller_revealed ? "Full number — buffer passed" : "Masked until the call passes the billing buffer"}>
                    {call.retreaver_caller} {!call.retreaver_caller_revealed && <Badge variant="neutral" className="u-margin-left-6px">masked</Badge>}
                  </span>
                </div>
              )}
              <div className="call-detail-field">
                <span className="call-detail-label">Campaign</span>
                <span className="call-detail-value text-mono-sm">{call.campaign_id.slice(0, 12)}</span>
              </div>
              <div className="call-detail-field">
                <span className="call-detail-label">Provider</span>
                <span className="call-detail-value text-mono-sm">{call.provider}</span>
              </div>
              <div className="call-detail-field">
                <span className="call-detail-label">Provider Call ID</span>
                <span className="call-detail-value text-mono-sm">{call.provider_call_id.slice(0, 16)}</span>
              </div>
              <div className="call-detail-field">
                <span className="call-detail-label">Agent</span>
                <span className="call-detail-value text-mono-sm">{call.agent_id ? (agentMeta ? `${agentMeta.code} — ${agentMeta.name}` : `${call.agent_id.slice(0, 8)}…`) : "Unassigned"}</span>
              </div>
              {Array.isArray((call.routing_snapshot as Record<string, unknown>)?.triedAgentIds) && ((call.routing_snapshot as Record<string, unknown>).triedAgentIds as string[]).length > 0 && (
                <div className="call-detail-field">
                  <span className="call-detail-label">Agents tried</span>
                  <span className="call-detail-value text-mono-sm" title="See the Routing card below for the full failover chain">
                    {((call.routing_snapshot as Record<string, unknown>).triedAgentIds as string[]).map((a) => a.slice(0, 8)).join(" → ")}
                  </span>
                </div>
              )}
              <div className="call-detail-field">
                <span className="call-detail-label">Duration</span>
                <span className="call-detail-value text-mono-sm">{connectedSeconds > 0 ? formatDuration(connectedSeconds) : "—"}</span>
              </div>
              <div className="call-detail-field">
                <span className="call-detail-label">Started</span>
                <span className="call-detail-value text-mono-sm">{call.started_at ? new Date(call.started_at).toLocaleString() : "—"}</span>
              </div>
              <div className="call-detail-field">
                <span className="call-detail-label">Connected</span>
                <span className="call-detail-value text-mono-sm">{call.connected_at ? new Date(call.connected_at).toLocaleString() : "—"}</span>
              </div>
              <div className="call-detail-field">
                <span className="call-detail-label">Ended</span>
                <span className="call-detail-value text-mono-sm">{call.ended_at ? new Date(call.ended_at).toLocaleString() : "—"}</span>
              </div>
            </div>
          </section>

          {recording && (
            <section className="card card--spacious" aria-label="Recording">
              <SectionHeader title="Recording" />
              <div className="u-margin-top-var-space-3">
                <AudioPlayer
                  recording={recording}
                  onDelete={async () => {
                    if (deleting) return;
                    setDeleting(true);
                    try {
                      const res = await fetch(`/api/v1/recordings/${recording.id}`, { method: "DELETE" });
                      if (res.ok) {
                        setRecording(null);
                        showToast("Recording deleted", "success");
                      } else {
                        showToast("Failed to delete recording", "error");
                      }
                    } catch {
                      showToast("Network error deleting recording", "error");
                    } finally {
                      setDeleting(false);
                    }
                  }}
                />
              </div>
            </section>
          )}

          <section className="card card--spacious" aria-label="Disposition">
            <SectionHeader title="Disposition" />
            {disposition ? (
              <div className="u-margin-top-var-space-3">
                <div className="call-disp-row u-gap-var-space-2 u-flex-wrap-wrap">
                  <Badge variant={disposition.outcome === "sold" ? "success" : "default"}>{OUTCOME_LABELS[disposition.outcome] ?? disposition.outcome}</Badge>
                  {disposition.admin_confirmed ? (
                    <Badge variant="success">Confirmed</Badge>
                  ) : (
                    <Badge variant="warning">Pending Review</Badge>
                  )}
                </div>
                {disposition.notes && <p className="text-mono-sm u-margin-top-var-space-3">{disposition.notes}</p>}
                {disposition.annual_premium_cents !== null && disposition.annual_premium_cents !== undefined && (
                  <p className="u-margin-top-var-space-3 u-font-size-var-text-sm">Annual premium: <strong>${(disposition.annual_premium_cents / 100).toFixed(2)}</strong></p>
                )}
                <p className="subtle-meta u-margin-top-var-space-3">Submitted {new Date(disposition.created_at).toLocaleString()}</p>
              </div>
            ) : call.state === "ended" ? (
              <div className="stack u-gap-var-space-3 u-margin-top-var-space-3">
                <div className="form-group">
                  <label className="form-label" htmlFor="disp-outcome">Outcome</label>
                  <select id="disp-outcome" className="select" value={dispOutcome} onChange={(e) => { setDispOutcome(e.target.value); setDispPremium(""); }}>
                    {OUTCOMES.map((o) => <option key={o} value={o}>{OUTCOME_LABELS[o]}</option>)}
                  </select>
                </div>
                {dispOutcome === "sold" && (
                  <div className="form-group">
                    <label className="form-label" htmlFor="disp-premium">Annual Premium (USD)</label>
                    <div className="u-display-flex u-gap-var-space-2 u-align-items-center">
                      <span className="u-font-16px-var-sans u-color-var-muted">$</span>
                      <input id="disp-premium" className="input u-max-width-180px" type="number" min="1" step="0.01" placeholder="0.00" value={dispPremium} onChange={(e) => setDispPremium(e.target.value)} />
                    </div>
                    <span className="form-hint">Required for sold dispositions. Reported on leads and exports.</span>
                  </div>
                )}
                <div className="form-group">
                  <label className="form-label" htmlFor="disp-notes">Notes</label>
                  <textarea id="disp-notes" className="textarea" rows={3} value={dispNotes} onChange={(e) => setDispNotes(e.target.value)} placeholder="Optional notes..." />
                </div>
                {dispError && <p className="form-error">{dispError}</p>}
                <div>
                  <button
                    className="btn btn-primary"
                    disabled={dispSubmitting}
                    onClick={async () => {
                      setDispSubmitting(true);
                      setDispError(null);
                      try {
                        const premiumCents = dispPremium !== "" ? Math.round(parseFloat(dispPremium) * 100) : undefined;
                        if (dispOutcome === "sold" && (!premiumCents || premiumCents <= 0)) {
                          setDispError("Annual premium is required for sold dispositions");
                          setDispSubmitting(false);
                          return;
                        }
                        const res = await fetch(`/api/v1/calls/${id}/disposition`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ outcome: dispOutcome, notes: dispNotes || undefined, annual_premium_cents: premiumCents }),
                        });
                        const body = await res.json();
                        if (res.ok) {
                          setDisposition(body.data);
                          showToast("Disposition submitted", "success");
                        } else {
                          setDispError(body.message ?? "Failed to submit");
                          showToast(body.message ?? "Failed to submit disposition", "error");
                        }
                      } catch {
                        setDispError("Network error");
                        showToast("Network error submitting disposition", "error");
                      } finally {
                        setDispSubmitting(false);
                      }
                    }}
                  >
                    {dispSubmitting ? "Submitting..." : "Submit Disposition"}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-muted u-margin-top-var-space-3">Awaiting call completion.</p>
            )}
          </section>

          {call.routing_snapshot && Object.keys(call.routing_snapshot).length > 0 && (
            <RoutingCard snapshot={call.routing_snapshot} />
          )}

          <section className="card card--spacious" aria-label="Agent notes">
            <SectionHeader title={`Agent Notes (${callNotes.length})`} />
            {callNotes.length === 0 ? (
              <EmptyState
                compact
                icon={<StickyNote size={22} strokeWidth={2} />}
                message="No notes yet. Notes saved in the softphone during the call appear here."
              />
            ) : (
              <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-margin-top-var-space-3">
                {callNotes.map((n) => (
                  <div key={n.id} className="ticket-reply">
                    <div className="u-font-size-var-text-sm u-line-height-1-5">{n.body}</div>
                    <div className="subtle-meta u-margin-top-var-space-1">{new Date(n.created_at).toLocaleString()}</div>
                  </div>
                ))}
              </div>
            )}
            {(call.state === "connected" || call.state === "ended") && (
              <div className="u-display-flex u-gap-var-space-2 u-margin-top-var-space-3">
                <button className="btn btn-ghost btn-sm" onClick={() => {
                  const body = prompt("Add a quick note for this call:");
                  if (!body?.trim()) return;
                  fetch(`/api/v1/calls/${id}/notes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: body.trim() }) }).then(async (r) => {
                    if (r.ok) { const b = await r.json(); setCallNotes((prev) => [...prev, b.data]); showToast("Note saved", "success"); } else showToast("Failed to save note", "error");
                  });
                }}>+ Add note</button>
                {call.state === "connected" && (
                  <button className="btn btn-warning btn-sm" onClick={async () => {
                    const res = await fetch(`/api/v1/calls/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state: "disputed" }) });
                    if (res.ok) { setCall({ ...call, state: "disputed" } as any); showToast("Call marked as disputed — will appear in Admin → Disputes", "success"); } else { const b = await res.json().catch(() => ({})); showToast(b.message ?? "Failed to dispute", "error"); }
                  }}>Mark disputed</button>
                )}
              </div>
            )}
          </section>

          {call.qualification_snapshot && Object.keys(call.qualification_snapshot).length > 0 && (
            <QualificationCard snapshot={call.qualification_snapshot} />
          )}
        </div>

        <div className="call-detail-sidebar">
          <section className="card card--spacious" aria-label="Events">
            <SectionHeader title={`Events (${call.events.length})`} />
            {call.events.length === 0 ? (
              <EmptyState
                compact
                icon={<Clock size={22} strokeWidth={2} />}
                message="No events recorded."
              />
            ) : (
              <div className="timeline call-detail-timeline u-margin-top-var-space-3">
                {call.events.map((event) => (
                  <div key={event.id} className="timeline-item">
                    <time>{new Date(event.occurred_at).toLocaleTimeString()}</time>
                    <div className="call-event-content">
                      <Badge variant={event.type === "connected" ? "success" : event.type === "inbound" ? "info" : "default"}>{event.type}</Badge>
                      <p className="text-mono-sm u-font-size-var-text-xs u-margin-top-3px u-color-var-muted">{event.provider}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
