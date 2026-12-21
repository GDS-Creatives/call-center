"use client";

import { useState, useCallback, useEffect } from "react";
import { useRouter } from "next/navigation";
import { showToast } from "@/lib/use-toast";
import { usePublishers } from "@/features/publishers/use-publishers";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge } from "@/components/ui/badge";

export default function NewCampaignPage() {
  const router = useRouter();
  const { publishers } = usePublishers();
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [minSeconds, setMinSeconds] = useState("60");
  const [bufferSeconds, setBufferSeconds] = useState("30");
  const [routingStrategy, setRoutingStrategy] = useState("priority");
  const [recordCalls, setRecordCalls] = useState(true);
  const [publisherIds, setPublisherIds] = useState<string[]>([]);
  const [agencyId, setAgencyId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [loadingAgency, setLoadingAgency] = useState(true);
  const [step, setStep] = useState<1 | 2>(1);

  const fetchAgency = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/agencies");
      if (res.ok) {
        const body = await res.json();
        if (body.data?.length > 0) setAgencyId(body.data[0].id);
      }
    } catch {} finally {
      setLoadingAgency(false);
    }
  }, []);

  useEffect(() => { fetchAgency(); }, [fetchAgency]);

  function canContinueStep1() {
    return name.trim().length > 0;
  }

  function handleContinue() {
    if (!canContinueStep1()) {
      setError("Campaign name is required");
      return;
    }
    setError("");
    setStep(2);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name || !price || !agencyId) { setError("Name, price, and agency are required"); return; }
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/v1/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agency_id: agencyId,
          name,
          routing_strategy: routingStrategy,
          record_calls: recordCalls,
          price_cents: Math.round(parseFloat(price) * 100),
          min_connected_seconds: parseInt(minSeconds) || 60,
          buffer_seconds: parseInt(bufferSeconds) || 30,
          publisher_ids: publisherIds,
        }),
      });
      if (res.ok) {
        const body = await res.json();
        showToast("Campaign created", "success");
        router.push(`/dashboard/campaigns/${body.data.id}`);
      } else {
        const body = await res.json();
        setError(body.message ?? "Failed to create campaign");
        showToast(body.message ?? "Failed to create campaign", "error");
      }
    } catch {
      setError("Network error — is the server running?");
      showToast("Network error — is the server running?", "error");
    }
    setSaving(false);
  }

  const strategyHelp: Record<string, string> = {
    priority: "Agents with lowest priority number are tried first.",
    round_robin: "Incoming calls cycle evenly through all available agents.",
  };

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow={`Campaigns · Step ${step} of 2`}
        title={step === 1 ? "Create Campaign" : "Pricing & Publishers"}
        description={step === 1 ? "Start with the basics — name and how calls will be routed." : "Set what a qualified call is worth and who can send traffic."}
        actions={
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => router.push("/dashboard/campaigns")}>
            Back to Campaigns
          </button>
        }
      />

      {/* progress */}
      <div className="card u-padding-10px-14px u-display-flex u-align-items-center u-gap-var-space-2 u-flex-wrap-wrap" aria-label="Progress">
        <Badge variant={step === 1 ? "purple" : "success"} dot>1 · Basic Info</Badge>
        <Badge variant={step === 2 ? "purple" : "neutral"} dot>2 · Pricing & Publishers</Badge>
      </div>

      <form onSubmit={handleSubmit} className="u-display-contents">
        <div className="split u-gap-var-space-6">
          <div className="stack u-flex-2 u-gap-var-space-5 u-min-width-0">

            {step === 1 && (
              <section className="card card--form">
                <SectionHeader
                  title="Basic Info"
                  description="Name and routing for this campaign."
                  actions={<Badge variant="neutral">STEP 1</Badge>}
                />
                <div className="form-group">
                  <label className="form-label" htmlFor="name">Campaign name <span className="u-color-var-acid">*</span></label>
                  <input id="name" className="input" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Illinois Auto Leads" required autoFocus />
                  <span className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-1 u-display-block">Give your campaign a clear, identifiable name.</span>
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="strategy">Routing strategy</label>
                  <select id="strategy" className="input u-max-width-280px" value={routingStrategy} onChange={(e) => setRoutingStrategy(e.target.value)}>
                    <option value="priority">Priority</option>
                    <option value="round_robin">Round robin</option>
                  </select>
                  <span className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-1 u-display-block">{strategyHelp[routingStrategy]}</span>
                </div>
                <div className="form-group">
                  <label className="form-label u-display-flex u-align-items-center u-gap-var-space-2 u-cursor-pointer u-font-size-var-text-xs">
                    <input type="checkbox" checked={recordCalls} onChange={(e) => setRecordCalls(e.target.checked)} />
                    Record calls
                  </label>
                  <span className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-1 u-display-block">When enabled, qualified calls are recorded for QA and dispute review. Can be changed later in General tab.</span>
                </div>
                {error && <p className="form-error" role="alert">{error}</p>}
                <div className="u-display-flex u-gap-10px u-margin-top-2px">
                  <button type="button" className="btn btn-secondary u-flex-1 u-justify-content-center" onClick={() => router.push("/dashboard/campaigns")}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-primary u-flex-1 u-justify-content-center" onClick={handleContinue} disabled={!canContinueStep1()}>
                    Continue → Pricing
                  </button>
                </div>
              </section>
            )}

            {step === 2 && (
              <>
                <section className="card card--form">
                  <SectionHeader
                    title="Pricing"
                    description="What a qualified call is worth."
                    actions={<Badge variant="neutral">STEP 2</Badge>}
                  />
                  <div className="form-group">
                    <label className="form-label" htmlFor="price">Price per qualified call <span className="u-color-var-acid">*</span></label>
                    <div className="u-display-flex u-align-items-center u-gap-var-space-2">
                      <span className="text-mono-sm u-color-var-muted u-font-size-var-text-base">$</span>
                      <input id="price" className="input u-max-width-160px" type="number" step="0.01" min="0.01" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" required />
                    </div>
                    <span className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-1 u-display-block">
                      {price ? `$${parseFloat(price || "0").toFixed(2)} per call (${Math.round(parseFloat(price || "0") * 100)}¢)` : "Enter a price above $0.00"}
                    </span>
                  </div>
                  <div className="u-display-grid u-grid-template-columns-1fr-1fr u-gap-var-space-4">
                    <div className="form-group">
                      <label className="form-label" htmlFor="minSeconds">Minimum connected seconds</label>
                      <input id="minSeconds" className="input u-max-width-140px" type="number" min="0" value={minSeconds} onChange={(e) => setMinSeconds(e.target.value)} />
                      <span className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-1 u-display-block">Calls shorter than this won&apos;t be charged.</span>
                    </div>
                    <div className="form-group">
                      <label className="form-label" htmlFor="bufferSeconds">Buffer seconds</label>
                      <input id="bufferSeconds" className="input u-max-width-140px" type="number" min="0" value={bufferSeconds} onChange={(e) => setBufferSeconds(e.target.value)} />
                      <span className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-1 u-display-block">Non-billable listening period before pitching.</span>
                    </div>
                  </div>
                </section>

                <section className="card card--form">
                  <SectionHeader
                    title="Publishers"
                    description="Select one or more publishers sending traffic for this campaign. Leave empty for none."
                    actions={<Badge variant="neutral">{publisherIds.length} selected</Badge>}
                  />
                  <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-max-height-200px u-overflow-y-auto u-border-1px-solid-var-line u-border-radius-8px u-padding-10px">
                    {publishers.length === 0 ? (
                      <span className="text-muted text-mono-sm u-font-size-var-text-xs">No publishers yet — create one in Admin → Publishers.</span>
                    ) : (
                      publishers.map((p) => {
                        const checked = publisherIds.includes(p.id);
                        return (
                          <label
                            key={p.id}
                            className={`u-display-flex u-align-items-center u-gap-10px u-font-size-var-text-sm u-cursor-pointer u-padding-6px-10px u-border-radius-8px u-border-1px-solid-var-line${checked ? " u-background-var-panel" : ""}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setPublisherIds((prev) => (e.target.checked ? [...prev, p.id] : prev.filter((id) => id !== p.id)));
                              }}
                            />
                            <span className={checked ? "u-font-weight-600" : "u-font-weight-400"}>{p.name}</span>
                            {checked && <Badge variant="success" className="u-margin-left-auto u-font-size-var-text-xs">selected</Badge>}
                          </label>
                        );
                      })
                    )}
                  </div>
                </section>

                {error && <p className="form-error" role="alert">{error}</p>}
              </>
            )}
          </div>

          <div className="stack u-flex-1 u-gap-var-space-4 u-min-width-260px">
            <section className="card card--form">
              <SectionHeader title="Summary" description="Review before creating." />
              {loadingAgency ? (
                <div className="skeleton skeleton-text u-width-100" />
              ) : (
                <dl className="data-list">
                  <dt>Agency</dt>
                  <dd className="text-mono-sm">{agencyId ? agencyId.slice(0, 8) + "…" : "—"}</dd>
                  <dt>Strategy</dt>
                  <dd className="text-mono-sm u-text-transform-capitalize">{routingStrategy.replace("_", " ")}</dd>
                  <dt>Record</dt>
                  <dd className="text-mono-sm">{recordCalls ? "Yes" : "No"}</dd>
                  <dt>Price</dt>
                  <dd className="text-mono-sm">{price ? `$${parseFloat(price).toFixed(2)}` : "—"}</dd>
                  <dt>Min connect</dt>
                  <dd className="text-mono-sm">{minSeconds || "60"}s</dd>
                  <dt>Buffer</dt>
                  <dd className="text-mono-sm">{bufferSeconds || "30"}s</dd>
                  <dt>Publishers</dt>
                  <dd className="text-mono-sm">{publisherIds.length ? `${publisherIds.length} selected` : "None"}</dd>
                </dl>
              )}
              <div className="u-margin-top-var-space-2 u-padding-8px-10px u-border-radius-8px u-background-var-panel">
                <p className="text-muted text-mono-sm u-font-size-var-text-xs u-margin-0 u-line-height-1-5">
                  {step === 1 ? "Step 1 of 2 — finish basic info to unlock pricing." : "Ready to create — review pricing and publishers, then save."}
                </p>
              </div>
            </section>

            {step === 2 && (
              <div className="card u-padding-var-space-4">
                <p className="u-margin-0 u-font-size-var-text-xs u-color-var-muted u-line-height-1-6">
                  Publishers use the <span className="u-color-var-ink u-font-weight-600">campaign_publishers</span> join (multi-select). Leave empty to keep campaign open.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* sticky save bar */}
        <div
          className="u-position-sticky u-display-flex u-align-items-center u-gap-var-space-3 u-margin-top-var-space-6 u-padding-12px-14px u-background-var-panel u-border-1px-solid-var-line u-border-radius-var-radius-card"
          style={{ bottom: 0, zIndex: 20 }}
        >
          <div className="u-display-flex u-align-items-center u-gap-var-space-2 u-min-width-0">
            <Badge variant="neutral" className="u-font-size-var-text-xs u-letter-spacing-0-7px">STEP {step} / 2</Badge>
            <span className="text-mono-sm u-font-size-var-text-xs u-color-var-muted u-overflow-hidden u-text-overflow-ellipsis u-white-space-nowrap">
              {step === 1 ? (name ? `"${name}"` : "Name required to continue") : (price ? `Will create at $${parseFloat(price || "0").toFixed(2)}/call • ${publisherIds.length} publisher${publisherIds.length === 1 ? "" : "s"}` : "Price required")}
            </span>
          </div>
          <div className="u-margin-left-auto u-display-flex u-gap-var-space-2 u-align-items-center">
            {step === 2 && (
              <button type="button" className="btn btn-secondary u-white-space-nowrap" onClick={() => setStep(1)}>
                ← Back
              </button>
            )}
            <button type="button" className="btn btn-secondary u-white-space-nowrap" onClick={() => router.push("/dashboard/campaigns")}>
              Cancel
            </button>
            {step === 1 ? (
              <button type="button" className="btn btn-primary u-min-width-128px u-justify-content-center" onClick={handleContinue} disabled={!canContinueStep1()}>
                Continue
              </button>
            ) : (
              <button className="btn btn-primary u-min-width-148px u-justify-content-center" type="submit" disabled={saving || !agencyId || !price}>
                {saving ? <span className="spinner" /> : "Create campaign"}
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
