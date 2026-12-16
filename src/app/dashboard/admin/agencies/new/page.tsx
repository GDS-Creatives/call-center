"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { showToast } from "@/lib/use-toast";

export default function NewAgencyPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [inviteEmails, setInviteEmails] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function autoSlug(val: string) {
    setName(val);
    setSlug(val.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name || !slug) { setError("Name and slug are required"); return; }
    setSaving(true);
    setError("");
    try {
      const invites = [...new Set(
        inviteEmails.split(/[\n,;]+/).map((s) => s.trim().toLowerCase()).filter((s) => s.includes("@")),
      )].slice(0, 20).map((email) => ({ email }));
      const res = await fetch("/api/v1/agencies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, slug, ...(invites.length > 0 ? { invites } : {}) }),
      });
      if (res.ok) {
        const body = await res.json();
        const sent = body.data?.invites?.sent ?? 0;
        const failed = body.data?.invites?.failed ?? [];
        if (sent > 0 && failed.length === 0) {
          showToast("Agency created (invites sent)", "success");
        } else if (sent > 0 || failed.length > 0) {
          showToast(`Agency created (${sent} invite${sent === 1 ? "" : "s"} sent, ${failed.length} failed)`, "warning");
        } else {
          showToast("Agency created", "success");
        }
        router.push("/dashboard/admin/agencies");
      } else {
        const body = await res.json();
        setError(body.message ?? "Failed to create agency");
        showToast(body.message ?? "Failed to create agency", "error");
      }
    } catch {
      setError("Network error");
      showToast("Network error creating agency", "error");
    }
    setSaving(false);
  }

  return (
    <div className="dashboard-page">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i /> ADMIN / AGENCIES / NEW</p>
          <h1>Create Agency</h1>
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="split" style={{ "--gap": "var(--space-6)" } as React.CSSProperties}>
          <div className="stack u-flex-2 u-gap-var-space-5">
            <section className="card u-padding-var-space-6">
              <h2 className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">Agency Details</h2>

              <div className="form-group">
                <label className="form-label" htmlFor="name">Agency Name</label>
                <input id="name" className="input" type="text" value={name} onChange={(e) => autoSlug(e.target.value)} placeholder="e.g. Acme Insurance" required />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="slug">Slug</label>
                <input id="slug" className="input" type="text" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="e.g. acme-insurance" required />
                <span className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-1 u-display-block">Used in URLs and API routes. Must be unique.</span>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="invites">Invite teammates (optional)</label>
                <textarea id="invites" className="input" value={inviteEmails} onChange={(e) => setInviteEmails(e.target.value)} placeholder={"One email per line"} rows={3} style={{ resize: "vertical" }} />
                <span className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-1 u-display-block">They receive an invite to join this agency.</span>
              </div>
            </section>
          </div>

          <div className="stack u-flex-1 u-gap-var-space-5">
            <section className="card u-padding-var-space-6">
              <h2 className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">Summary</h2>
              <dl className="data-list">
                <dt>Name</dt>
                <dd className="text-mono-sm">{name || "—"}</dd>
                <dt>Slug</dt>
                <dd className="text-mono-sm">{slug || "—"}</dd>
              </dl>
            </section>

            {error && (
              <div className="card" style={{ padding: "var(--space-4)", border: UI_COLORS.value_y80ww4, background: UI_COLORS.value_ttk7mv }}>
                <p style={{ margin: 0, fontSize: 13, color: UI_COLORS.dangerText }}>{error}</p>
              </div>
            )}

            <button className="btn btn-primary u-width-100 u-justify-content-center" type="submit" disabled={saving || !name || !slug}>
              {saving ? <span className="spinner" /> : "Create agency"}
            </button>

            <button type="button" className="btn btn-secondary u-width-100 u-justify-content-center" onClick={() => router.push("/dashboard/admin/agencies")}>
              Cancel
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}