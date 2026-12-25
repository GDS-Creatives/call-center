"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { showToast } from "@/lib/use-toast";
import { useSkills } from "@/features/skills/use-skills";
import { US_STATES } from "@/lib/us-states";

interface AgentDetail {
  id: string;
  membership_id: string;
  approval_status: string;
  availability: string;
  priority: number;
  states: string[];
  zip_prefixes: string[];
  licenses: string[];
  skills: string[];
  endpoint_types: string[];
  forwarding_number: string | null;
  npn: string | null;
  last_assigned_at: string | null;
  user_name: string;
  user_email: string;
}

interface AgentProfilePanelProps {
  /** Rendered inside the Overview tab: no page header / outer page wrapper. */
  embedded?: boolean;
  /** Defaults to the route id (`useParams()`). */
  agentId?: string;
}

/**
 * The existing editable agent profile sections, moved into Agent 360's
 * Overview tab WITHOUT changing their save contract: the same
 * `GET/PATCH /api/v1/agents/[id]` calls and the same forms. The non-admin
 * profile-only fallback at the same URL renders this same component.
 */
export default function AgentProfilePanel({ embedded = false, agentId }: AgentProfilePanelProps) {
  const params = useParams();
  const router = useRouter();
  const id = agentId ?? (params.id as string);
  const { names: SKILL_OPTIONS } = useSkills();
  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingSkills, setEditingSkills] = useState(false);
  const [skillsDraft, setSkillsDraft] = useState<string[]>([]);
  const [npn, setNpn] = useState("");
  const [softwareFee, setSoftwareFee] = useState("");
  const [statesDraft, setStatesDraft] = useState<string[]>([]);
  const [savingStates, setSavingStates] = useState(false);
  const [editingStates, setEditingStates] = useState(false);
  const [editingEndpoint, setEditingEndpoint] = useState(false);
  const [endpointDraft, setEndpointDraft] = useState<string[]>([]);
  const [forwardingDraft, setForwardingDraft] = useState("");
  const [savingEndpoint, setSavingEndpoint] = useState(false);

  const [notFound, setNotFound] = useState(false);

  useEffect(() => { fetch(`/api/v1/agents/${id}`).then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        if (!body.data) {
          setNotFound(true);
        } else {
          applyAgentUpdate(body.data);
          setNpn(body.data.npn ?? "");
          setSoftwareFee(body.data.software_fee_cents != null ? String(body.data.software_fee_cents / 100) : "");
          setStatesDraft(body.data.states ?? []);
          setEndpointDraft(body.data.endpoint_types ?? []);
          setForwardingDraft(body.data.forwarding_number ?? "");
        }
      } else if (res.status === 404) {
        setNotFound(true);
      } else {
        const body = await res.json().catch(() => ({} as { message?: string }));
        showToast(body.message ?? "Failed to load agent", "error");
      }
      setLoading(false);
    }).catch(() => {
      showToast("Network error loading agent", "error");
      setLoading(false);
    });
  }, [id]);

  // PATCH /agents/[id] returns the raw agent row (no joined user_name /
  // user_email), so replacing state outright blanks the Profile card's Name
  // and Email until a reload. Keep the joined identity fields from the
  // current state.
  function applyAgentUpdate(updated: AgentDetail) {
    setAgent((prev) =>
      prev
        ? { ...prev, ...updated, user_name: prev.user_name, user_email: prev.user_email }
        : updated,
    );
  }

  async function updateApproval(status: string) {
    try {
      const res = await fetch(`/api/v1/agents/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approval_status: status }),
      });
      const body = await res.json();
      if (res.ok) {
        applyAgentUpdate(body.data);
        showToast(`Agent ${status}`, "success");
      } else {
        showToast(body.message ?? "Failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
  }

  function toggleSkill(skill: string) {
    setSkillsDraft((prev) => prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]);
  }

  async function saveSkills() {
    try {
      const res = await fetch(`/api/v1/agents/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skills: skillsDraft }),
      });
      const body = await res.json();
      if (res.ok) {
        applyAgentUpdate(body.data);
        setEditingSkills(false);
        showToast("Products updated", "success");
      } else {
        showToast(body.message ?? "Failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
  }

  async function saveNpn() {
    try {
      const res = await fetch(`/api/v1/agents/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ npn: npn.trim() }),
      });
      const body = await res.json();
      if (res.ok) {
        applyAgentUpdate(body.data);
        showToast("NPN updated", "success");
      } else {
        showToast(body.message ?? "Failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
  }

  async function saveSoftwareFee() {
    try {
      const res = await fetch(`/api/v1/agents/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ software_fee_cents: Math.round((parseFloat(softwareFee) || 0) * 100) }),
      });
      const body = await res.json();
      if (res.ok) {
        applyAgentUpdate(body.data);
        showToast("Software Access fee updated", "success");
      } else {
        showToast(body.message ?? "Failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
  }

  function toggleEndpoint(ep: string) {
    setEndpointDraft((prev) => prev.includes(ep) ? prev.filter((e) => e !== ep) : [...prev, ep]);
  }

  async function saveEndpoint() {
    if (endpointDraft.length === 0) {
      showToast("Select at least one endpoint (webrtc or pstn)", "error");
      return;
    }
    if (endpointDraft.includes("pstn") && !forwardingDraft.trim()) {
      showToast("Forwarding number required for PSTN", "error");
      return;
    }
    setSavingEndpoint(true);
    try {
      const payload: Record<string, unknown> = { endpoint_types: endpointDraft };
      if (endpointDraft.includes("pstn")) payload.forwarding_number = forwardingDraft.trim() || null;
      else payload.forwarding_number = null;
      const res = await fetch(`/api/v1/agents/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (res.ok) {
        applyAgentUpdate(body.data);
        setEndpointDraft(body.data.endpoint_types ?? endpointDraft);
        setForwardingDraft(body.data.forwarding_number ?? "");
        setEditingEndpoint(false);
        showToast("Endpoint updated", "success");
      } else {
        showToast(body.message ?? "Failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    } finally {
      setSavingEndpoint(false);
    }
  }

  function toggleState(code: string) {
    setStatesDraft((prev) => prev.includes(code) ? prev.filter((s) => s !== code) : [...prev, code]);
  }

  async function saveStates() {
    setSavingStates(true);
    try {
      const res = await fetch(`/api/v1/agents/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ states: statesDraft }),
      });
      const body = await res.json();
      if (res.ok) {
        applyAgentUpdate(body.data);
        setStatesDraft(body.data.states ?? statesDraft);
        setEditingStates(false);
        showToast("States updated", "success");
      } else {
        showToast(body.message ?? "Failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    } finally {
      setSavingStates(false);
    }
  }

  if (loading) return (
    <div className={embedded ? "stack u-gap-var-space-3" : "dashboard-page"}>
      <div className="stack u-gap-var-space-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
    </div>
  );

  if (!agent) return (
    <div className={embedded ? "" : "dashboard-page"}>
      <div className="dashboard-page-header"><h1>Agent not found</h1></div>
      <p className="text-muted u-font-size-var-text-xs">
        {notFound
          ? "This agent no longer exists or you don't have access to it. It may have been deleted."
          : "Could not load this agent."}
      </p>
      <button className="btn btn-secondary" onClick={() => router.push("/dashboard/agents")}>Back to agents</button>
    </div>
  );

  const profileSections = (
    <div className="split" style={{ "--gap": "2rem" } as React.CSSProperties}>
      <div className="stack u-flex-1 u-gap-var-space-5">
        <section className="card u-padding-var-space-6">
          <h2 className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">Profile</h2>
          <dl className="data-list">
            <dt>Name</dt><dd>{agent.user_name || "—"}</dd>
            <dt>Email</dt><dd className="text-mono-sm">{agent.user_email || "—"}</dd>
            {/* Membership — internal, hidden from admin view (use DB for debugging) */}
            <dt>Priority</dt><dd className="text-mono-sm">{agent.priority}</dd>
            <dt className="u-display-inline-flex u-align-items-center u-gap-6px">NPN <span title="National Producer Number — 8-10 digit insurance license ID, used to verify agent licensing. Leave blank if not licensed yet." aria-label="What is NPN?" style={{ display: "inline-grid", placeItems: "center", width: 16, height: 16, borderRadius: "50%", border: "1px solid var(--line)", color: "var(--muted)", fontSize: 13, lineHeight: 1, cursor: "help" }}>?</span></dt>
            <dd>
              <div className="stack-h u-gap-var-space-2 u-align-items-center">
                <input
                  className="input u-max-width-200px u-font-size-var-text-xs u-padding-8px-12px u-min-height-38px"
                  value={npn}
                  onChange={(e) => setNpn(e.target.value)}
                  placeholder="e.g. 12345678"
                  title="National Producer Number"
                />
                <button className="btn btn-sm btn-secondary" onClick={saveNpn}>Save</button>
              </div>
              <span className="text-muted u-font-size-var-text-xs u-margin-top-var-space-1 u-display-block">National Producer Number — leave blank if not licensed yet.</span>
            </dd>
            <dt>Software Access (legacy)</dt>
            <dd>
              <div className="stack-h u-gap-var-space-2 u-align-items-center">
                <span className="text-mono-sm">$</span>
                <input
                  className="input u-max-width-140px u-font-size-var-text-xs u-padding-8px-12px u-min-height-38px"
                  type="number"
                  min="0"
                  step="0.01"
                  value={softwareFee}
                  onChange={(e) => setSoftwareFee(e.target.value)}
                  placeholder="0.00"
                />
                <span className="text-muted u-font-size-var-text-xs">/month — not charged (per-call only)</span>
                <button className="btn btn-sm btn-secondary" onClick={saveSoftwareFee}>Save</button>
              </div>
            </dd>
            <dt>Last assigned</dt><dd className="text-mono-sm">{agent.last_assigned_at ? new Date(agent.last_assigned_at).toLocaleString() : "Never"}</dd>
          </dl>
        </section>

        <section className="card u-padding-var-space-6">
          <h2 className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">Approval</h2>
          <div className="stack u-gap-var-space-2">
            <span className={`badge${agent.approval_status === "approved" ? " badge-success" : ""}${agent.approval_status === "rejected" ? " badge-danger" : ""}${agent.approval_status === "suspended" ? " badge-warning" : ""}`}>
              {agent.approval_status}
            </span>
            <div className="split u-gap-var-space-2">
              {agent.approval_status !== "approved" && <button className="btn btn-primary" onClick={() => updateApproval("approved")}>Approve</button>}
              {agent.approval_status !== "rejected" && <button className="btn btn-secondary" onClick={() => updateApproval("rejected")}>Reject</button>}
              {agent.approval_status === "approved" && <button className="btn btn-secondary" onClick={() => updateApproval("suspended")}>Suspend</button>}
            </div>
          </div>
        </section>

        <section className="card u-padding-var-space-6">
          <h2 className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">Availability</h2>
          <div className="stack u-gap-var-space-2">
            <span className="badge">{agent.availability}</span>
          </div>
        </section>
      </div>

      <div className="stack u-flex-2 u-gap-var-space-5">
        <section className="card u-padding-var-space-6">
          <div className="split u-align-items-center u-margin-bottom-var-space-4">
            <h2 className="u-font-500-18px-var-serif u-margin-0 u-letter-spacing-0-03em">Capabilities</h2>
            {!editingSkills && (
              <button className="btn btn-sm btn-secondary" onClick={() => { setSkillsDraft([...agent.skills]); setEditingSkills(true); }}>Edit products</button>
            )}
          </div>
          {editingSkills ? (
            <div className="stack u-gap-var-space-3">
              <div className="stack-h u-gap-6px u-flex-wrap-wrap">
                {SKILL_OPTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={skillsDraft.includes(s) ? "badge badge-success" : "badge"}
                    onClick={() => toggleSkill(s)}
                    style={{ cursor: "pointer", border: 0, fontFamily: "var(--mono)", fontSize: 13 }}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <div className="split u-gap-var-space-2">
                <button className="btn btn-primary btn-sm" onClick={saveSkills}>Save</button>
                <button className="btn btn-secondary btn-sm" onClick={() => setEditingSkills(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <dl className="data-list">
              <dt>Products</dt><dd className="text-mono-sm">{agent.skills?.length ? agent.skills.join(", ") : "None"}</dd>
              <dt>Licenses</dt><dd className="text-mono-sm">{agent.licenses?.length ? agent.licenses.join(", ") : "None"}</dd>
              <dt>States</dt><dd className="text-mono-sm">{agent.states?.length ? agent.states.join(", ") : "Any"}</dd>
              <dt>Endpoint types</dt><dd className="text-mono-sm">{agent.endpoint_types?.length ? agent.endpoint_types.join(", ") : "None"}</dd>
            </dl>
          )}
        </section>

        <section className="card" style={{ padding: "var(--space-6)", borderColor: agent.endpoint_types?.includes("webrtc") ? UI_COLORS.value_ax02uo : "var(--line)" }}>
          <div className="split u-align-items-center u-margin-bottom-var-space-4">
            <h2 className="u-font-500-18px-var-serif u-margin-0 u-letter-spacing-0-03em">Endpoint Configuration</h2>
            {!editingEndpoint ? (
              <button className="btn btn-sm btn-secondary" onClick={() => { setEndpointDraft([...(agent.endpoint_types ?? [])]); setForwardingDraft(agent.forwarding_number ?? ""); setEditingEndpoint(true); }}>Edit</button>
            ) : null}
          </div>
          {editingEndpoint ? (
            <div className="stack u-gap-var-space-4">
              <div>
                <p className="text-muted u-font-size-var-text-xs u-margin-0-0-8px u-font-weight-600 u-letter-spacing-0-06em u-text-transform-uppercase">How will this agent receive calls?</p>
                <div className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap">
                  {[
                    { id: "webrtc", label: "WebRTC", desc: "Browser softphone (recommended)" },
                    { id: "pstn", label: "PSTN", desc: "Forward to phone number" },
                  ].map((ep) => (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => toggleEndpoint(ep.id)}
                      style={{
                        flex: 1, minWidth: 160, textAlign: "left", padding: "12px 14px", borderRadius: 10,
                        border: endpointDraft.includes(ep.id) ? "1.5px solid var(--acid)" : "1px solid var(--line)",
                        background: endpointDraft.includes(ep.id) ? UI_COLORS.value_gqhs8e : UI_COLORS.value_8ufu1l,
                        cursor: "pointer",
                      }}
                    >
                      <div className="u-display-flex u-align-items-center u-gap-var-space-2 u-margin-bottom-var-space-1">
                        <span style={{ width: 16, height: 16, borderRadius: 4, border: "1.5px solid var(--line)", background: endpointDraft.includes(ep.id) ? "var(--acid)" : "transparent", display: "grid", placeItems: "center", fontSize: 13, color: UI_COLORS.value_ualwzu }}>{endpointDraft.includes(ep.id) ? "✓" : ""}</span>
                        <strong className="u-font-size-var-text-xs">{ep.label}</strong>
                      </div>
                      <span className="text-muted u-font-size-var-text-xs">{ep.desc}</span>
                    </button>
                  ))}
                </div>
                {endpointDraft.length === 0 && <p style={{ fontSize: 13, color: UI_COLORS.dangerText, marginTop: 8 }}>Select at least one endpoint.</p>}
              </div>
              {endpointDraft.includes("pstn") && (
                <div>
                  <label className="text-mono-sm u-font-size-var-text-xs u-font-weight-600 u-display-block u-margin-bottom-6px">Forwarding number (E.164) *</label>
                  <input className="input u-max-width-260px" value={forwardingDraft} onChange={(e) => setForwardingDraft(e.target.value)} placeholder="+15551234567" />
                  <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-1">Required for PSTN. Calls will be forwarded via Telnyx when browser is unavailable.</p>
                </div>
              )}
              {endpointDraft.includes("webrtc") && (
                <p className="text-muted" style={{ fontSize: 13, margin: 0, padding: "8px 10px", background: UI_COLORS.value_gqhrmv, borderRadius: 8, border: UI_COLORS.value_7sjctv }}>WebRTC enables in-browser calling. Agent will show “WebRTC Connected” when SIP credentials are valid. Needs <span className="text-mono-sm">TELNYX_WEBRTC_*</span> on server.</p>
              )}
              <div className="u-display-flex u-gap-var-space-2">
                <button className="btn btn-primary btn-sm" onClick={saveEndpoint} disabled={savingEndpoint}>{savingEndpoint ? "Saving..." : "Save endpoint"}</button>
                <button className="btn btn-secondary btn-sm" onClick={() => setEditingEndpoint(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <dl className="data-list">
              <dt>Endpoints</dt>
              <dd>
                <div className="u-display-flex u-gap-6px u-flex-wrap-wrap u-align-items-center">
                  {agent.endpoint_types?.length ? agent.endpoint_types.map((ep) => (
                    <span key={ep} className={`badge ${ep === "webrtc" ? "badge-success" : "badge-info"}`} style={{ textTransform: "uppercase", fontSize: 13 }}>{ep}</span>
                  )) : <span className="badge badge-warning">None — agent cannot receive calls</span>}
                </div>
                {(!agent.endpoint_types || agent.endpoint_types.length === 0) && <p style={{ fontSize: 13, color: UI_COLORS.dangerText, margin: "6px 0 0" }}>Configure at least one endpoint to enable routing.</p>}
              </dd>
              <dt>Forwarding</dt><dd className="text-mono-sm">{agent.forwarding_number ?? "—"}</dd>
              <dt>Status</dt><dd className="text-mono-sm u-font-size-var-text-xs">{agent.endpoint_types?.includes("webrtc") && !agent.endpoint_types?.includes("pstn") ? "Browser only" : agent.endpoint_types?.includes("pstn") && !agent.endpoint_types?.includes("webrtc") ? "Phone forward only" : agent.endpoint_types?.includes("webrtc") && agent.endpoint_types?.includes("pstn") ? "Hybrid (browser + PSTN fallback)" : "Not configured"}</dd>
            </dl>
          )}
        </section>

        <section className="card u-padding-var-space-6">
          <div className="split u-align-items-center u-margin-bottom-var-space-4">
            <h2 className="u-font-500-18px-var-serif u-margin-0 u-letter-spacing-0-03em">Licensed States</h2>
            {!editingStates && (
              <button className="btn btn-sm btn-secondary" onClick={() => { setStatesDraft([...(agent.states ?? [])]); setEditingStates(true); }}>Edit states</button>
            )}
          </div>
          {editingStates ? (
            <div className="stack u-gap-var-space-3">
              <p className="text-muted u-font-size-var-text-xs u-margin-0">Select licensed states (50 + DC). Used for state-wise routing — only calls from these states will route to this agent. Leave empty for “any”.</p>
              <div className="u-display-flex u-gap-7px u-flex-wrap-wrap u-max-height-240px u-overflow-y-auto u-padding-var-space-2 u-border-1px-solid-var-line u-border-radius-var-radius-input">
                {US_STATES.map((s) => (
                  <button
                    key={s.code}
                    type="button"
                    className={statesDraft.includes(s.code) ? "badge badge-success" : "badge"}
                    onClick={() => toggleState(s.code)}
                    style={{ cursor: "pointer", border: 0, fontFamily: "var(--mono)", fontSize: 13, padding: "6px 10px" }}
                    title={s.name}
                  >
                    {s.code}
                  </button>
                ))}
              </div>
              <div className="u-display-flex u-gap-var-space-2">
                <button className="btn btn-primary btn-sm" onClick={saveStates} disabled={savingStates}>{savingStates ? "Saving..." : "Save states"}</button>
                <button className="btn btn-secondary btn-sm" onClick={() => setEditingStates(false)}>Cancel</button>
                {statesDraft.length > 0 && <button className="btn btn-ghost btn-sm" onClick={() => setStatesDraft([])}>Clear all</button>}
              </div>
            </div>
          ) : (
            <div className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap">
              {agent.states?.length ? agent.states.map((c) => <span key={c} className="badge badge-info u-font-size-var-text-xs u-padding-6px-10px">{c}</span>) : <span className="text-mono-sm u-font-size-var-text-xs">Any state (no restriction)</span>}
            </div>
          )}
        </section>
      </div>
    </div>
  );

  if (embedded) {
    return (
      <section className="card card--spacious u-padding-18px" aria-labelledby="agent-360-profile-title">
        <h2 id="agent-360-profile-title" className="settings-card-title u-font-size-var-text-sm">
          Profile and settings
        </h2>
        <p className="settings-card-sub">
          The existing editable agent profile — same forms and the same save contract.
        </p>
        <div className="u-margin-top-var-space-4">{profileSections}</div>
      </section>
    );
  }

  return (
    <div className="dashboard-page">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i /> OPERATIONS / AGENT</p>
          <h1>{agent.user_name || agent.user_email || `Agent ${agent.membership_id.slice(0, 8)}`}</h1>
        </div>
        <button className="btn btn-secondary" onClick={() => router.push("/dashboard/agents")}>Back</button>
      </div>
      {profileSections}
    </div>
  );
}
