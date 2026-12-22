"use client";

import { Suspense, useState, useEffect, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { showToast } from "@/lib/use-toast";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { Mail, Building2 } from "lucide-react";

interface Invite {
  id: string;
  invitee_email: string;
  token: string;
  status: string;
  created_at: string;
  expires_at: string;
}
const PAGE_SIZE = 10;

function RecruitInner() {
  const { data: session } = authClient.useSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [invites, setInvites] = useState<Invite[]>([]);
  const [subAgencies, setSubAgencies] = useState<any[]>([]);
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showCreateSub, setShowCreateSub] = useState(false);
  const [subName, setSubName] = useState("");
  const [subSlug, setSubSlug] = useState("");
  const [subCommission, setSubCommission] = useState(10);
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [page, setPage] = useState(initialPage);
  const [subQ, setSubQ] = useState("");
  const hasMounted = useRef(false);

  useEffect(() => {
    Promise.all([
      fetch("/api/v1/invites").then(r => r.ok ? r.json() : { data: [] }),
      fetch("/api/v1/agencies").then(r => r.ok ? r.json() : { data: [] }),
    ]).then(([invitesBody, agenciesBody]) => {
      setInvites(invitesBody.data ?? []);
      setSubAgencies((agenciesBody.data ?? []).filter((a: any) => a.parent_agency_id));
      setLoading(false);
    });
  }, []);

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

  const handleSendInvite = async () => {
    if (!email) return;
    setSending(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/v1/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invitee_email: email }),
      });
      const body = await res.json();
      if (res.ok) {
        setInvites((prev) => [body.data, ...prev]);
        setEmail("");
        setSuccess("Invite sent!");
        showToast("Invite sent!", "success");
      } else {
        setError(body.message ?? "Failed to send invite");
        showToast(body.message ?? "Failed to send invite", "error");
      }
    } catch {
      setError("Network error");
      showToast("Network error", "error");
    } finally {
      setSending(false);
    }
  };

  const handleCreateSub = async () => {
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/agencies/sub", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: subName, slug: subSlug, commission_rate: subCommission }),
      });
      const body = await res.json();
      if (res.ok) {
        setSubAgencies((prev) => [...prev, body.data]);
        setShowCreateSub(false);
        setSubName("");
        setSubSlug("");
        setSuccess("Sub-agency created!");
        showToast("Sub-agency created!", "success");
      } else {
        setError(body.message ?? "Failed to create sub-agency");
        showToast(body.message ?? "Failed to create sub-agency", "error");
      }
    } catch {
      setError("Network error");
      showToast("Network error", "error");
    } finally {
      setSending(false);
    }
  };

  // Hooks must run on EVERY render — keep them above the loading early-return
  // (a hook after `if (loading) return` throws React error 310 when loading flips).
  const filteredInvites = useMemo(() => {
    if (!debouncedQ) return invites;
    const q = debouncedQ;
    return invites.filter((inv) => inv.invitee_email.toLowerCase().includes(q) || inv.status.toLowerCase().includes(q));
  }, [invites, debouncedQ]);

  const filteredSubs = useMemo(() => {
    if (!subQ.trim()) return subAgencies;
    const q = subQ.trim().toLowerCase();
    return subAgencies.filter((a) => a.name.toLowerCase().includes(q) || a.slug.toLowerCase().includes(q));
  }, [subAgencies, subQ]);

  const totalPages = Math.max(1, Math.ceil(filteredInvites.length / PAGE_SIZE));
  const paginatedInvites = useMemo(() => filteredInvites.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filteredInvites, page]);

  if (loading) return (
    <div className="dashboard-page">
      <div className="skeleton skeleton-text u-height-38px u-width-280px" />
      <div className="stack u-gap-var-space-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
    </div>
  );

  const origin = typeof window !== "undefined" ? window.location.origin : "";

  function inviteStatusVariant(status: string): BadgeVariant {
    if (status === "accepted") return "success";
    if (status === "pending") return "warning";
    if (status === "expired") return "danger";
    return "neutral";
  }

  const inviteColumns: Column<Invite>[] = [
    { key: "invitee_email", header: "Email", render: (inv) => <span className="text-mono-sm u-font-weight-500">{inv.invitee_email}</span> },
    { key: "status", header: "Status", render: (inv) => <Badge variant={inviteStatusVariant(inv.status)}>{inv.status}</Badge> },
    { key: "token", header: "Link", nowrap: true, render: (inv) => <span className="text-mono-sm u-font-size-var-text-xs">{origin}/register?invite={inv.token.slice(0, 8)}…</span> },
    { key: "created_at", header: "Date", nowrap: true, render: (inv) => <span className="text-mono-sm">{new Date(inv.created_at).toLocaleDateString()}</span> },
  ];

  const subColumns: Column<any>[] = [
    { key: "name", header: "Name", render: (a) => <span className="u-font-weight-500">{a.name}</span> },
    { key: "slug", header: "Slug", nowrap: true, render: (a) => <span className="text-mono-sm">{a.slug}</span> },
    { key: "commission_rate", header: "Commission", render: (a) => <Badge variant="info">{a.commission_rate}%</Badge> },
  ];

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Recruit"
        title="Recruit"
        description="Invite agents to the platform and manage sub-agencies under your account."
        actions={<Badge variant="neutral">{invites.length} invites sent</Badge>}
      />

      {error && <p className="form-error" role="alert">{error}</p>}
      {success && <p className="form-success u-color-var-acid">{success}</p>}

      <FilterBar meta={`${filteredInvites.length} invite(s)${debouncedQ ? " (filtered)" : ""}`}>
        <div className="u-position-relative u-flex-1-1-220px u-max-width-340px">
          <input className="input" type="search" aria-label="Search invites" placeholder="Search invites..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          {searchInput && (
            <button
              onClick={() => setSearchInput("")}
              aria-label="Clear search"
              className="u-position-absolute u-right-8px u-top-50 u-transform-translatey-50 u-background-none u-border-none u-cursor-pointer u-color-var-muted u-font-size-var-text-md"
            >
              ×
            </button>
          )}
        </div>
      </FilterBar>

      <section className="card" aria-label="Sub-agencies">
        <SectionHeader
          title="Sub-Agencies"
          description="Agencies you created under your parent account."
          actions={
            <input className="input u-max-width-260px" type="search" aria-label="Search sub-agencies" placeholder="Search sub-agencies..." value={subQ} onChange={(e) => setSubQ(e.target.value)} />
          }
        />
        <div className="u-margin-top-var-space-3">
          {filteredSubs.length === 0 ? (
            <EmptyState
              compact
              icon={<Building2 size={22} aria-hidden />}
              title={subAgencies.length === 0 ? "No sub-agencies yet" : "No matching sub-agencies"}
              message={subAgencies.length === 0 ? "Create one below." : `No sub-agencies match "${subQ}".`}
              action={subAgencies.length > 0 ? { label: "Clear search", onClick: () => setSubQ("") } : undefined}
            />
          ) : (
            <DataTable
              columns={subColumns as any}
              data={filteredSubs}
              emptyTitle="No sub-agencies yet"
              emptyIcon={<Building2 size={22} aria-hidden />}
              emptyMessage="Create one below."
              page={1}
              totalPages={1}
              total={filteredSubs.length}
              onPageChange={() => {}}
              sortBy="name"
              order="asc"
              onSort={() => {}}
              ariaLabel="Sub-agencies"
            />
          )}
        </div>
        <button className="btn btn-primary btn-sm u-margin-top-var-space-4" onClick={() => setShowCreateSub(!showCreateSub)}>
          {showCreateSub ? "Cancel" : "Create Sub-Agency"}
        </button>
        {showCreateSub && (
          <div className="u-display-grid u-grid-template-columns-1fr-1fr u-gap-var-space-4 u-margin-top-var-space-4 u-padding-var-space-4 u-border-1px-solid-var-line u-border-radius-var-radius-input">
            <div className="form-group">
              <label className="form-label" htmlFor="sub-name">Agency name</label>
              <input id="sub-name" className="input" placeholder="Acme Sub" value={subName} onChange={(e) => setSubName(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="sub-slug">Slug</label>
              <input id="sub-slug" className="input" placeholder="acme-sub" value={subSlug} onChange={(e) => setSubSlug(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="sub-commission">Commission Rate (%)</label>
              <input id="sub-commission" className="input" type="number" min={0} max={100} value={subCommission} onChange={(e) => setSubCommission(Number(e.target.value))} />
            </div>
            <div className="u-display-flex u-align-items-flex-end">
              <button className="btn btn-primary btn-sm u-height-42px u-width-100" onClick={handleCreateSub} disabled={sending || !subName || !subSlug}>Create</button>
            </div>
          </div>
        )}
      </section>

      <section className="card" aria-label="Send invite">
        <SectionHeader title="Send Invite" description="The invitee receives a registration link by email." />
        <div className="u-display-flex u-gap-var-space-3 u-margin-top-var-space-3 u-flex-wrap-wrap">
          <input className="input u-flex-1 u-min-width-220px" type="email" aria-label="Invite email" placeholder="email@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn btn-primary btn-sm u-min-height-40px u-white-space-nowrap" onClick={handleSendInvite} disabled={sending || !email}>{sending ? "Sending..." : "Send Invite"}</button>
        </div>
      </section>

      <section className="card" aria-label="Invites sent">
        <SectionHeader title={`Invites Sent (${filteredInvites.length})`} description="Every invite sent from this account." />
        <div className="u-margin-top-var-space-3">
          {filteredInvites.length === 0 ? (
            <EmptyState
              compact
              icon={<Mail size={22} aria-hidden />}
              title={invites.length === 0 ? "No invites sent yet" : "No matching invites"}
              message={invites.length === 0 ? "Send your first invite above." : `No invites match "${debouncedQ}".`}
              action={invites.length > 0 ? { label: "Clear search", onClick: () => setSearchInput("") } : undefined}
            />
          ) : (
            <DataTable
              columns={inviteColumns}
              data={paginatedInvites}
              emptyTitle="No invites sent yet"
              emptyIcon={<Mail size={22} aria-hidden />}
              emptyMessage="Send your first invite above."
              page={page}
              totalPages={totalPages}
              total={filteredInvites.length}
              onPageChange={setPage}
              sortBy="created_at"
              order="desc"
              onSort={() => {}}
              ariaLabel="Invites sent"
            />
          )}
        </div>
      </section>
    </div>
  );
}

export default function RecruitPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text" /></div>}>
      <RecruitInner />
    </Suspense>
  );
}
