"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import { useState, useEffect, useRef, useMemo } from "react";
import { useRouter } from "next/navigation";
import { showToast } from "@/lib/use-toast";

interface Campaign {
  id: string;
  name: string;
  status: string;
}

const PLACEHOLDERS = [
  { chip: "[Your Name]", hint: "agent_name", desc: "Agent full name" },
  { chip: "[Phone Number]", hint: "phone", desc: "Agent phone" },
  { chip: "[NPN Number]", hint: "npn", desc: "Agent NPN" },
  { chip: "[State]", hint: "state", desc: "Caller/agent state" },
  { chip: "[Beneficiary Name]", hint: "beneficiary", desc: "Beneficiary" },
] as const;

function renderPreview(content: string): string {
  const vars: Record<string, string> = {
    "your name": "Alex Johnson",
    "phone number": "+1 (555) 0142",
    "npn number": "12345678",
    npn: "12345678",
    state: "CA",
    "beneficiary name": "Jane Doe",
    beneficiary: "Jane Doe",
    "your_name": "Alex Johnson",
    "agent_name": "Alex Johnson",
    phone: "+1 (555) 0142",
  };
  let out = content;
  // {{var}} style
  out = out.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, k: string) => vars[k.toLowerCase()] ?? _m);
  // [Bracket] style
  out = out.replace(/\[\s*([^\]]+?)\s*\]/g, (m, k: string) => {
    const norm = k.trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ");
    return vars[norm] ?? m;
  });
  return out;
}

export default function NewScriptPage() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [category, setCategory] = useState("general");
  const [tags, setTags] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Admin-only visibility: global (every agency) or one agency. Agents always
  // file into their own agency (server enforces).
  const [isAdmin, setIsAdmin] = useState(false);
  const [visibility, setVisibility] = useState<string>("global");
  const [agencies, setAgencies] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    fetch("/api/v1/campaigns?limit=100").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setCampaigns(body.data ?? []);
      }
    }).catch(() => {});
    fetch("/api/v1/me").then(async (res) => {
      if (!res.ok) return;
      const body = await res.json();
      if (body.data?.user?.role === "admin") {
        setIsAdmin(true);
        fetch("/api/v1/agencies").then(async (r) => {
          if (r.ok) {
            const b = await r.json();
            setAgencies(((b.data ?? []) as any[]).map((a) => ({ id: a.id, name: a.name ?? a.slug ?? a.id.slice(0, 8) })));
          }
        }).catch(() => {});
      }
    }).catch(() => {});
  }, []);

  function insertChip(chip: string) {
    const el = textareaRef.current;
    if (!el) { setContent((c) => c + (c ? " " : "") + chip); return; }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const next = content.slice(0, start) + chip + content.slice(end);
    setContent(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + chip.length;
      el.setSelectionRange(pos, pos);
    });
  }

  const preview = useMemo(() => renderPreview(content), [content]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) { setError("Title is required"); return; }
    if (!content.trim()) { setError("Content is required"); return; }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/scripts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title, content, category,
          tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
          campaign_id: campaignId || null,
          // Admins choose visibility; agents omit it (server files own agency).
          ...(isAdmin ? { agency_id: visibility === "global" ? null : visibility } : {}),
        }),
      });
      if (res.ok) {
        const body = await res.json();
        showToast("Script created", "success");
        router.push(`/dashboard/scripts/${body.data.id}`);
      } else {
        const body = await res.json();
        setError(body.message);
        showToast(body.message ?? "Failed to create script", "error");
      }
    } catch {
      setError("Network error");
      showToast("Network error creating script", "error");
    }
    setSaving(false);
  }

  return (
    <div className="dashboard-page">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i /> OPERATIONS / SCRIPTS / NEW</p>
          <h1>New Script</h1>
          <p className="u-font-size-var-text-xs u-color-var-muted u-margin-top-6px u-max-width-640px">Use chips to insert dynamic placeholders. They render as <span className="u-color-var-accent">[Your Name]</span> in the editor and auto-fill during calls (Final Expense 13-step: intro, trust, WHY, beneficiary, process, health, income, options, trust, benefits, application, banking, close).</p>
        </div>
      </div>
      <div className="split u-gap-var-space-6 u-align-items-start">
        <form onSubmit={handleSubmit} className="card card--form u-flex-1-4 u-min-width-0">
          {error && <div className="error-banner"><p>{error}</p></div>}
          <div className="u-display-grid u-grid-template-columns-1fr-1fr u-gap-var-space-4">
            <div className="form-group">
              <label className="form-label">Script Title</label>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Welcome Call, Follow-up Script" />
              <span className="form-hint">A clear name agents will see when selecting this script.</span>
            </div>
            <div className="form-group">
              <label className="form-label">Category</label>
              <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="general">General</option>
                <option value="sales">Sales</option>
                <option value="support">Support</option>
                <option value="objection_handling">Objection Handling</option>
                <option value="closing">Closing</option>
              </select>
              <span className="form-hint">Used to filter scripts on the agent dashboard.</span>
            </div>
          </div>
          {isAdmin && (
            <div className="form-group">
              <label className="form-label">Visibility</label>
              <select className="select" value={visibility} onChange={(e) => setVisibility(e.target.value)}>
                <option value="global">Global — every agency sees it</option>
                {agencies.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} only</option>
                ))}
              </select>
              <span className="form-hint">Global scripts appear in every agent&apos;s library. Agency scripts stay inside that agency.</span>
            </div>
          )}
          <div className="form-group">
            <label className="form-label">Assigned Campaign</label>
            <select className="select" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
              <option value="">No campaign (available to all calls)</option>
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>{c.name} {c.status !== "active" ? `(${c.status})` : ""}</option>
              ))}
            </select>
            <span className="form-hint">This script shows in the softphone automatically when the agent receives a call for this campaign. Leave empty for a general script used as fallback.</span>
          </div>
          <div className="form-group">
            <label className="form-label">Tags</label>
            <input className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="tag1, tag2, tag3" />
            <span className="form-hint">Comma-separated keywords for quick filtering.</span>
          </div>
          <div className="form-group">
            <label className="form-label">Script Content</label>
            <div className="u-display-flex u-gap-6px u-flex-wrap-wrap u-margin-bottom-var-space-2">
              {PLACEHOLDERS.map((ph) => (
                <button key={ph.chip} type="button" className="badge badge-info u-cursor-pointer u-border-0 u-font-size-var-text-xs u-padding-6px-10px" onClick={() => insertChip(ph.chip)} title={`${ph.desc} - inserts ${ph.chip}`}>
                  + {ph.chip}
                </button>
              ))}
            </div>
            <textarea ref={textareaRef} className="textarea u-font-family-var-mono u-font-size-var-text-sm u-line-height-1-6" rows={14} value={content} onChange={(e) => setContent(e.target.value)} placeholder={"Write the full script here. Include talking points, objection responses, and call flow instructions...\n\nExample: Hello, this is [Your Name] (NPN [NPN Number]) calling from [State]. May I confirm beneficiary [Beneficiary Name]? Call me at [Phone Number]."} />
            <span className="form-hint">
              Click a chip to insert at cursor. Also supports {"{{agent_name}}"}, {"{{phone}}"}, {"{{npn}}"}, {"{{state}}"}, {"{{beneficiary}}"}. Live preview on the right shows filled values.
            </span>
          </div>
          <div className="u-display-flex u-gap-var-space-3 u-padding-top-var-space-4 u-border-top-1px-solid-var-line u-margin-top-var-space-2">
            <button className="btn btn-primary u-white-space-nowrap" type="submit" disabled={saving}>{saving ? "Saving..." : "Create Script"}</button>
            <button className="btn btn-ghost" type="button" onClick={() => router.back()}>Cancel</button>
          </div>
        </form>
        <div className="u-flex-1 u-min-width-280px u-position-sticky u-top-var-space-6 u-align-self-start">
          <div className="card" style={{ background: UI_COLORS.value_qu3c24, border: "1px solid var(--line)", padding: "var(--space-4)", minHeight: 320, maxHeight: "calc(100vh - 120px)", overflow: "auto" }}>
            <p className="u-font-600-10px-var-mono u-letter-spacing-0-12em u-color-var-muted u-margin-0-0-12px u-display-flex u-align-items-center u-gap-6px">
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--accent)", boxShadow: UI_COLORS.value_ieo3hx }} />LIVE PREVIEW — sample agent
            </p>
            {content.trim() ? (
              <pre className="u-white-space-pre-wrap u-font-13px-1-65-var-mono u-margin-0 u-color-var-ink u-word-break-break-word">{preview}</pre>
            ) : (
              <p className="text-muted u-font-size-var-text-xs u-line-height-1-6 u-margin-0 u-font-style-italic">Start typing your script — preview will appear here with sample values:<br />[Your Name] → Alex Johnson<br />[NPN Number] → 12345678<br />[State] → CA<br />[Beneficiary Name] → Jane Doe</p>
            )}
          </div>
          <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-2 u-line-height-1-5 u-text-align-center">Preview updates as you type. Placeholders auto-fill during live calls.</p>
        </div>
      </div>
    </div>
  );
}
