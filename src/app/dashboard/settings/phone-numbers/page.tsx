"use client";

import { Suspense, useState, useEffect, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Lock, Phone } from "lucide-react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import Modal from "@/components/modal";
import EmptyState from "@/components/empty-state";
import Skeleton from "@/components/skeleton";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { Badge } from "@/components/ui/badge";
import { showToast } from "@/lib/use-toast";

interface PhoneNumber {
  id: string;
  campaign_id: string | null;
  provider: string;
  e164: string;
  status: string;
}

interface Campaign {
  id: string;
  name: string;
  display_code?: string | null;
}

const PAGE_SIZE = 10;

function PhoneNumbersInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [numbers, setNumbers] = useState<PhoneNumber[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  // Admin is platform-level: this agency-scoped tab redirects to the platform view.
  const [roleChecked, setRoleChecked] = useState(false);
  // Tracking numbers are head-managed routing infra — plain agents get a
  // notice instead of the management table (API stays the enforcer).
  const [isHead, setIsHead] = useState<boolean | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [number, setNumber] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [provider, setProvider] = useState("telnyx");
  const [saving, setSaving] = useState(false);
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [page, setPage] = useState(initialPage);
  const hasMounted = useRef(false);

  useEffect(() => {
    fetch("/api/v1/me").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        const r = body.data?.publisherId || body.data?.publisher?.id ? "publisher" : body.data?.user?.role;
        if (r === "admin") { router.replace("/dashboard/settings"); return; }
        setIsHead(body.data?.isHead === true);
      }
      setRoleChecked(true);
    }).catch(() => setRoleChecked(true));
  }, [router]);

  useEffect(() => {
    if (!roleChecked) return;
    Promise.all([
      fetch("/api/v1/phone-numbers").then((r) => r.ok ? r.json() : { data: [] }),
      fetch("/api/v1/campaigns").then((r) => r.ok ? r.json() : { data: [] }),
    ]).then(([numBody, campBody]) => {
      setNumbers(numBody.data ?? []);
      setCampaigns(campBody.data ?? []);
      setLoading(false);
    });
  }, [roleChecked]);

  useEffect(() => {
    const t = setTimeout(() => {
      const trimmed = searchInput.trim().toLowerCase();
      if (trimmed !== debouncedQ) { setDebouncedQ(trimmed); setPage(1); }
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, debouncedQ]);

  useEffect(() => {
    if (!hasMounted.current) { hasMounted.current = true; return; }
    const p = new URLSearchParams();
    if (debouncedQ) p.set("q", debouncedQ);
    if (page > 1) p.set("page", String(page));
    const qs = p.toString();
    if (qs === searchParams.toString()) return;
    router.replace(qs ? `?${qs}` : "?", { scroll: false });
  }, [debouncedQ, page, router, searchParams]);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!number || !campaignId) return;
    setSaving(true);
    try {
      const res = await fetch("/api/v1/phone-numbers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ number, campaign_id: campaignId, provider }),
      });
      const body = await res.json();
      if (res.ok) {
        showToast("Phone number added", "success");
        setNumbers((prev) => [...prev, body.data]);
        setNumber("");
        setCampaignId("");
        setShowForm(false);
      } else {
        showToast(body.message ?? "Failed to add number", "error");
      }
    } catch { showToast("Network error", "error"); }
    setSaving(false);
  }

  const campaignMap = useMemo(() => {
    const m: Record<string, { name: string; display_code?: string | null }> = {};
    for (const c of campaigns) m[c.id] = { name: c.name, display_code: c.display_code };
    return m;
  }, [campaigns]);

  const filtered = useMemo(() => {
    if (!debouncedQ) return numbers;
    const q = debouncedQ;
    return numbers.filter((n) => n.e164.toLowerCase().includes(q) || n.provider.toLowerCase().includes(q) || (n.campaign_id ? (campaignMap[n.campaign_id]?.name ?? n.campaign_id) : "unassigned").toLowerCase().includes(q) || n.status.toLowerCase().includes(q));
  }, [numbers, debouncedQ, campaignMap]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);

  async function moveNumber(id: string, campaignId: string | null) {
    try {
      const res = await fetch(`/api/v1/phone-numbers/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaign_id: campaignId }),
      });
      const body = await res.json();
      if (res.ok) {
        setNumbers((prev) => prev.map((n) => (n.id === id ? body.data : n)));
        showToast(campaignId ? "Number moved" : "Number unassigned — parked as spare", "success");
      } else {
        showToast(body.message ?? "Failed to move number", "error");
      }
    } catch {
      showToast("Network error moving number", "error");
    }
  }

  const columns: Column<PhoneNumber>[] = [
    { key: "e164", header: "Number", nowrap: true, render: (n) => <span className="text-mono-sm u-font-weight-500">{n.e164}</span> },
    { key: "provider", header: "Provider", render: (n) => <Badge variant={n.provider === "telnyx" ? "info" : "default"}>{n.provider}</Badge> },
    {
      key: "campaign_id", header: "Campaign", render: (n) => {
        const known = n.campaign_id ? campaignMap[n.campaign_id] : undefined;
        return (
          <span className="u-display-inline-flex u-align-items-center u-gap-var-space-2 u-flex-wrap-wrap">
            {known ? (
              <span className="text-mono-sm u-font-weight-500" title={n.campaign_id ?? ""}>
                {known.name}
                {known.display_code && <span className="u-margin-left-6px u-color-var-muted u-font-size-var-text-xs">{known.display_code}</span>}
              </span>
            ) : n.campaign_id ? (
              <Badge variant="warning" title={n.campaign_id}>Unknown campaign · {n.campaign_id.slice(0, 8)}</Badge>
            ) : (
              <Badge variant="neutral">Unassigned</Badge>
            )}
            <select
              className="select u-max-width-190px u-font-size-var-text-xs u-padding-4px-6px"
              aria-label={`Move ${n.e164} to campaign`}
              value={n.campaign_id ?? ""}
              onChange={(e) => moveNumber(n.id, e.target.value || null)}
            >
              <option value="">Unassigned (spare)</option>
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.display_code ? `${c.display_code} · ` : ""}{c.name}
                </option>
              ))}
            </select>
          </span>
        );
      },
    },
    { key: "status", header: "Status", render: (n) => <Badge variant={n.status === "active" ? "success" : n.status === "inactive" ? "neutral" : "warning"}>{n.status}</Badge> },
  ];

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Settings"
        title="Phone Numbers"
        description="Tracking numbers route live calls to campaigns. One number lives on one campaign at a time."
        actions={isHead === true ? <button className="btn btn-primary btn-sm" onClick={() => setShowForm(true)}>+ Add number</button> : undefined}
        tabs={
          <nav className="tabs" aria-label="Settings views">
            <Link className="tab-trigger" href="/dashboard/settings">Agency</Link>
            <Link className="tab-trigger" href="/dashboard/settings/members">Members</Link>
            <Link className="tab-trigger tab-trigger--active" href="/dashboard/settings/phone-numbers" aria-current="page">Phone Numbers</Link>
          </nav>
        }
      />

      {showForm && (
        <Modal label="Add new number" onClose={() => setShowForm(false)}>
        <form onSubmit={handleAdd} className="card card--spacious u-width-min-560px-100">
          <SectionHeader
            title="Add new number"
            description="One number lives on one campaign at a time. To reuse a number, move it from the list below instead of adding it again."
          />
          <div className="split u-gap-var-space-3 u-align-items-end u-flex-wrap-wrap u-margin-top-var-space-4">
            <div className="form-group u-flex-2 u-min-width-160px">
              <label className="form-label" htmlFor="pn-number">Phone number</label>
              <input id="pn-number" className="input" type="text" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="+155****4567" required />
            </div>
            <div className="form-group u-flex-2 u-min-width-160px">
              <label className="form-label" htmlFor="pn-campaign">Campaign</label>
              <select id="pn-campaign" className="select" value={campaignId} onChange={(e) => setCampaignId(e.target.value)} required>
                <option value="">Select campaign...</option>
                {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="form-group u-flex-1 u-min-width-120px">
              <label className="form-label" htmlFor="pn-provider">Provider</label>
              <select id="pn-provider" className="select" value={provider} onChange={(e) => setProvider(e.target.value)}>
                <option value="telnyx">Telnyx</option>
                <option value="twilio">Twilio</option>
              </select>
            </div>
            <button className="btn btn-primary u-margin-bottom-2px" type="submit" disabled={saving || !number || !campaignId}>
              {saving ? "..." : "Add"}
            </button>
            <button className="btn btn-ghost u-margin-bottom-2px" type="button" onClick={() => setShowForm(false)}>
              Cancel
            </button>
          </div>
        </form>
        </Modal>
      )}

      {isHead !== false && (
        <FilterBar meta={`${filtered.length} total`}>
          <input className="input u-min-width-200px" type="search" aria-label="Search numbers" placeholder="Search numbers..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        </FilterBar>
      )}

      {!roleChecked || loading ? (
        <Skeleton variant="text" count={4} />
      ) : isHead === false ? (
        <div className="card card--spacious u-max-width-560px">
          <EmptyState
            icon={<Lock size={22} strokeWidth={2} />}
            title="Heads only"
            message="Tracking numbers route live calls to campaigns — only your agency head can view and assign them. Ask your head if a number looks wrong."
            action={{ label: "Back to Settings →", href: "/dashboard/settings" }}
          />
        </div>
      ) : (
        <div className="u-overflow-x-auto">
          <DataTable
            columns={columns}
            data={paginated}
            emptyTitle={numbers.length === 0 ? "No phone numbers yet" : "No matching numbers"}
            emptyMessage={numbers.length === 0 ? "No phone numbers configured. Add your first tracking number." : `No numbers match "${debouncedQ}".`}
            emptyIcon={<Phone size={22} strokeWidth={2} />}
            emptyAction={numbers.length === 0 && isHead === true ? { label: "Add number", onClick: () => setShowForm(true) } : undefined}
            page={page}
            totalPages={totalPages}
            total={filtered.length}
            onPageChange={setPage}
            sortBy="e164"
            order="asc"
            onSort={() => {}}
          />
        </div>
      )}
    </div>
  );
}

export default function PhoneNumbersPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text" /></div>}>
      <PhoneNumbersInner />
    </Suspense>
  );
}
