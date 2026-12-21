"use client";

import { useState, useEffect, useCallback } from "react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import Modal from "@/components/modal";
import { showToast } from "@/lib/use-toast";
import {
  AGENCY_BILLING_MODE_LABELS,
  billingModeFromFlag,
  billingModeToFlag,
  type AgencyBillingMode,
} from "@/domain/agency-billing";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { CreditCard } from "lucide-react";

interface AgentPlan {
  id: string;
  name: string;
  price_cents: number;
  call_allowance: number;
  features: Record<string, unknown>;
  active: boolean;
  billing_type: string;
}

/**
 * D6 — the agency row the billing-mode control writes to.
 *
 * `require_subscription_for_online` is the single writable source of truth:
 * false = pay-as-you-go, true = subscription + wallet. The radio below only
 * translates that boolean into the two labels the client uses.
 */
export interface BillingAgency {
  id: string;
  name: string;
  slug: string;
  require_subscription_for_online?: boolean | null;
}

const BILLING_MODES: AgencyBillingMode[] = ["pay-as-you-go", "subscription"];

/** The two billing modes as a radio group for one agency. */
export function AgencyBillingModeControl({
  agency,
  mode,
  disabled,
  onChange,
}: {
  agency: BillingAgency;
  mode: AgencyBillingMode;
  disabled?: boolean;
  onChange: (mode: AgencyBillingMode) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={`Billing mode for ${agency.name}`}
      className="u-display-flex u-gap-var-space-4 u-flex-wrap-wrap u-align-items-center"
    >
      {BILLING_MODES.map((option) => (
        <label
          key={option}
          className="u-display-flex u-align-items-center u-gap-var-space-2 u-cursor-pointer u-font-size-var-text-sm"
        >
          <input
            type="radio"
            name={`billing-mode-${agency.id}`}
            value={option}
            checked={mode === option}
            disabled={disabled}
            onChange={() => onChange(option)}
          />
          {AGENCY_BILLING_MODE_LABELS[option]}
        </label>
      ))}
    </div>
  );
}

const emptyForm = { name: "", priceCents: 0, callAllowance: 0 };

export default function AdminPlansPage() {
  const [plans, setPlans] = useState<AgentPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingPlan, setEditingPlan] = useState<AgentPlan | null>(null);
  const [name, setName] = useState("");
  const [priceCents, setPriceCents] = useState(0);
  const [callAllowance, setCallAllowance] = useState(0);
  const [billingType, setBillingType] = useState<'prepaid' | 'postpaid'>('prepaid');
  const [featuresText, setFeaturesText] = useState("");
  const [agencies, setAgencies] = useState<BillingAgency[]>([]);
  const [billingModes, setBillingModes] = useState<Record<string, AgencyBillingMode>>({});
  const [savingAgencyId, setSavingAgencyId] = useState<string | null>(null);

  /** Feature bullet points live as { list: string[] } (homepage renders them verbatim). */
  function featuresFromPlan(plan: { features?: Record<string, unknown> }): string {
    const f = plan.features ?? {};
    const raw = Array.isArray((f as { list?: unknown }).list)
      ? ((f as { list?: unknown }).list as unknown[])
      : Array.isArray(f)
        ? (f as unknown[])
        : [];
    return raw.map((x) => String(x ?? "")).filter((s) => s.trim()).join("\n");
  }

  function featuresToRecord(): Record<string, unknown> {
    const list = featuresText.split("\n").map((s) => s.trim()).filter(Boolean);
    return { list };
  }
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;

  useEffect(() => {
    fetch("/api/v1/agent-plans").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setPlans(body.data ?? []);
      }
      setLoading(false);
    });
  }, []);

  // D6 — the per-agency billing mode. New agencies default to pay-as-you-go
  // (the column default); every agency keeps the setting it has until an
  // admin changes it here.
  useEffect(() => {
    fetch("/api/v1/agencies").then(async (res) => {
      if (!res.ok) return;
      const body = await res.json();
      const rows: BillingAgency[] = body.data ?? [];
      setAgencies(rows);
      setBillingModes(
        Object.fromEntries(
          rows.map((agency) => [agency.id, billingModeFromFlag(agency.require_subscription_for_online)]),
        ),
      );
    }).catch(() => {});
  }, []);

  const setAgencyBillingMode = async (agencyId: string, mode: AgencyBillingMode) => {
    setSavingAgencyId(agencyId);
    try {
      const res = await fetch(`/api/v1/agencies/${agencyId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ require_subscription_for_online: billingModeToFlag(mode) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(body.message ?? "Failed to update the billing mode", "error");
        return;
      }
      setBillingModes((prev) => ({ ...prev, [agencyId]: mode }));
      showToast("Billing mode updated", "success");
    } catch {
      showToast("Network error", "error");
    } finally {
      setSavingAgencyId(null);
    }
  };

  const resetForm = useCallback(() => {
    setShowForm(false);
    setEditingPlan(null);
    setName(""); setPriceCents(0); setCallAllowance(0); setBillingType('prepaid'); setFeaturesText("");
  }, []);

  const openEditForm = (plan: AgentPlan) => {
    setEditingPlan(plan);
    setName(plan.name);
    setPriceCents(plan.price_cents);
    setCallAllowance(plan.call_allowance);
    setBillingType((plan.billing_type as 'prepaid' | 'postpaid') ?? 'prepaid');
    setFeaturesText(featuresFromPlan(plan as { features?: Record<string, unknown> }));
    setShowForm(true);
  };

  const handleSave = async () => {
    if (!name || callAllowance < 0) return;
    setSaving(true);
    try {
      const isEdit = !!editingPlan;
      const res = await fetch(
        isEdit ? `/api/v1/agent-plans/${editingPlan.id}` : "/api/v1/agent-plans",
        {
          method: isEdit ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, price_cents: priceCents, call_allowance: callAllowance, billing_type: billingType, features: featuresToRecord() }),
        },
      );
      if (res.ok) {
        const body = await res.json();
        if (isEdit) {
          setPlans((prev) => prev.map((p) => p.id === editingPlan.id ? { ...p, ...body.data } : p));
          showToast("Plan updated", "success");
        } else {
          setPlans((prev) => [...prev, body.data]);
          showToast("Plan created", "success");
        }
        resetForm();
      } else {
        showToast(`Failed to ${isEdit ? "update" : "create"} plan`, "error");
      }
    } catch {
      showToast("Network error", "error");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (plan: AgentPlan) => {
    try {
      const res = await fetch(`/api/v1/agent-plans/${plan.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !plan.active }),
      });
      if (res.ok) {
        setPlans((prev) => prev.map((p) => p.id === plan.id ? { ...p, active: !p.active } : p));
        showToast(`Plan ${plan.active ? "deactivated" : "activated"}`, "success");
      } else {
        showToast("Failed to toggle plan", "error");
      }
    } catch {
      showToast("Network error toggling plan", "error");
    }
  };

  const deletePlan = async (plan: AgentPlan) => {
    // Soft-delete: API deactivates — renamed to Archive (additive, no DB migration)
    if (!window.confirm(`Archive "${plan.name}"? This will deactivate it.`)) return;
    try {
      const res = await fetch(`/api/v1/agent-plans/${plan.id}`, { method: "DELETE" });
      if (res.ok) {
        setPlans((prev) => prev.map((p) => p.id === plan.id ? { ...p, active: false } : p));
        showToast("Plan deactivated", "success");
      } else {
        showToast("Failed to delete plan", "error");
      }
    } catch {
      showToast("Network error deleting plan", "error");
    }
  };

    const columns: Column<AgentPlan>[] = [
    { key: "name", header: "Name", render: (p) => <strong>{p.name}</strong> },
    // Price stored as integer cents to avoid float drift (display via /100)
    { key: "price_cents", header: "Price", nowrap: true, render: (p) => <span className="text-mono-sm">${(p.price_cents / 100).toFixed(2)}</span> },
    { key: "call_allowance", header: "Call Allowance", render: (p) => p.call_allowance === 0 ? <Badge variant="info">Unlimited</Badge> : <span className="text-mono-sm">{p.call_allowance}</span> },
    {
      key: "billing_type", header: "Billing",
      render: (p) => <Badge variant={p.billing_type === 'postpaid' ? 'info' : 'success'}>{p.billing_type ?? 'prepaid'}</Badge>,
    },
    {
      key: "active", header: "Status",
      render: (p) => <Badge variant={p.active ? "success" : "neutral"}>{p.active ? "Active" : "Inactive"}</Badge>,
    },
    {
      key: "actions", header: "", align: "right",
      render: (p) => (
        <div className="u-display-flex u-gap-6px u-justify-content-flex-end">
          <button className="btn btn-sm" onClick={() => openEditForm(p)}>Edit</button>
          <button className={`btn btn-sm ${p.active ? "" : "btn-primary"}`} onClick={() => toggleActive(p)}>
            {p.active ? "Deactivate" : "Activate"}
          </button>
          <button className="btn btn-sm btn-danger" onClick={() => deletePlan(p)}>Archive</button>
        </div>
      ),
    },
  ];

  if (loading) return (
    <div className="dashboard-page">
      <div className="skeleton skeleton-text u-height-38px u-width-280px" />
      <div className="stack u-gap-var-space-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
    </div>
  );

  const totalPages = Math.max(1, Math.ceil(plans.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedPlans = plans.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Plans"
        title="Agent Plans"
        description="Subscription tiers agents can buy, plus the billing mode each agency runs on."
        actions={
          <button className="btn btn-primary btn-sm" onClick={() => { resetForm(); setShowForm(true); }}>
            New Plan
          </button>
        }
      />

      {showForm && (
        <Modal label={editingPlan ? "Edit Plan" : "Create New Plan"} onClose={resetForm}>
        <div className="card u-padding-var-space-6 u-width-min-520px-100">
          <h2 className="u-font-500-18px-var-serif u-margin-0-0-var-space-4 u-letter-spacing-0-03em">
            {editingPlan ? "Edit Plan" : "Create New Plan"}
          </h2>
          <div className="stack u-gap-var-space-4">
            <div className="form-group">
              <label className="form-label">Plan Name</label>
              <input className="input" placeholder="e.g. Starter, Pro, Enterprise" value={name} onChange={(e) => setName(e.target.value)} />
              <span className="form-hint">A short name to identify this subscription tier.</span>
            </div>
            <div className="form-group">
              <label className="form-label">Price</label>
              <div className="u-display-flex u-gap-var-space-2 u-align-items-center">
                <span className="u-font-16px-var-sans u-color-var-muted">$</span>
                {/* cents: integer cents in state avoids float drift; display as dollars */}
                <input className="input u-max-width-160px" type="number" min="0" step="0.01" placeholder="0.00" value={priceCents ? (priceCents / 100).toFixed(2) : ""} onChange={(e) => setPriceCents(Math.round(parseFloat(e.target.value || "0") * 100))} />
                <span className="text-muted u-font-size-var-text-xs">USD / month</span>
              </div>
              <span className="form-hint">Set to $0.00 for a free plan. Stored as integer cents.</span>
            </div>
            <div className="form-group">
              <label className="form-label">Call Allowance</label>
              <div className="u-display-flex u-gap-var-space-2 u-align-items-center">
                <input className="input u-max-width-120px" type="number" min="0" step="1" placeholder="0" value={callAllowance || ""} onChange={(e) => setCallAllowance(Number(e.target.value))} />
                <span className="text-muted u-font-size-var-text-xs">calls / month</span>
              </div>
              <span className="form-hint">The number of calls included each billing cycle. Use 0 for unlimited.</span>
            </div>
            <div className="form-group">
              <label className="form-label">Billing Type</label>
              <select className="input u-max-width-200px" value={billingType} onChange={(e) => setBillingType(e.target.value as 'prepaid' | 'postpaid')}>
                <option value="prepaid">Prepaid</option>
                <option value="postpaid">Postpaid</option>
              </select>
              <span className="form-hint">Prepaid charges upfront; postpaid bills after usage.</span>
            </div>
            <div className="form-group">
              <label className="form-label">Feature points (one per line — shown on the homepage pricing cards)</label>
              <textarea className="textarea" rows={4} value={featuresText} onChange={(e) => setFeaturesText(e.target.value)} placeholder={"Live inbound calls\nFull call logs & recordings\nScripts & lead context"} />
            </div>
            <div className="u-display-flex u-gap-var-space-3 u-padding-top-var-space-2">
              <button className="btn btn-primary" onClick={handleSave} disabled={!name || callAllowance < 0 || saving}>
                {saving ? "Saving..." : editingPlan ? "Update Plan" : "Create Plan"}
              </button>
              <button className="btn btn-ghost" onClick={resetForm}>Cancel</button>
            </div>
          </div>
        </div>
        </Modal>
      )}

      <section className="card">
        <SectionHeader
          eyebrow="Agency billing mode"
          title="Pay-as-you-go or Subscription + wallet"
          description="New agencies default to Pay-as-you-go. Every agency keeps the mode it has until an admin changes it here."
        />
        {agencies.length === 0 ? (
          <EmptyState compact title="No agencies yet" message="Agencies appear here once created under Admin → Agencies." />
        ) : (
          <div className="u-overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr><th>Agency</th><th>Billing mode</th></tr>
              </thead>
              <tbody>
                {agencies.map((agency) => (
                  <tr key={agency.id}>
                    <td>
                      <span className="u-font-weight-500">{agency.name}</span>
                      <span className="text-mono-sm u-color-var-muted u-margin-left-var-space-2">{agency.slug}</span>
                    </td>
                    <td>
                      <AgencyBillingModeControl
                        agency={agency}
                        mode={billingModes[agency.id] ?? "pay-as-you-go"}
                        disabled={savingAgencyId === agency.id}
                        onChange={(mode) => setAgencyBillingMode(agency.id, mode)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <DataTable
        columns={columns}
        data={pagedPlans}
        emptyTitle="No plans created yet"
        emptyIcon={<CreditCard size={22} aria-hidden />}
        emptyMessage="Create a plan so agents can subscribe."
        emptyAction={{ label: "New Plan", onClick: () => { resetForm(); setShowForm(true); } }}
        page={safePage}
        totalPages={totalPages}
        total={plans.length}
        onPageChange={setPage}
        sortBy=""
        order="desc"
        onSort={() => {}}
        ariaLabel="Agent plans"
      />
    </div>
  );
}
