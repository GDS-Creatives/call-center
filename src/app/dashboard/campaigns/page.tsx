"use client";

import { Suspense, useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { showToast } from "@/lib/use-toast";
import { PageHeader } from "@/components/ui/page-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Megaphone } from "lucide-react";

interface Campaign {
  id: string;
  name: string;
  status: string;
  routing_strategy: string;
  price_cents: number;
  min_connected_seconds: number;
  retreaver_cid: string | null;
  display_code: string | null;
  created_at: string;
}
function formatCents(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}
const PAGE_SIZE = 10;
function CampaignsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";
  const initialStatus = searchParams.get("status") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [page, setPage] = useState(initialPage);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [sortBy, setSortBy] = useState("created_at");
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const hasMounted = useRef(false);

  const fetchCampaigns = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE), sortBy, order });
    if (debouncedQ) params.set("search", debouncedQ);
    if (statusFilter) params.set("status", statusFilter);
    const res = await fetch(`/api/v1/campaigns?${params}`);
    if (res.ok) {
      const body = await res.json();
      setCampaigns(body.data);
      setTotalPages(body.pagination.totalPages);
      setTotal(body.pagination.total);
    }
    setLoading(false);
  }, [page, sortBy, order, debouncedQ, statusFilter]);

  useEffect(() => { fetchCampaigns(); }, [fetchCampaigns]);

  useEffect(() => {
    const t = setTimeout(() => {
      const trimmed = searchInput.trim();
      if (trimmed !== debouncedQ) { setDebouncedQ(trimmed); setPage(1); }
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, debouncedQ]);

  useEffect(() => {
    if (!hasMounted.current) { hasMounted.current = true; return; }
    const p = new URLSearchParams();
    if (debouncedQ) p.set("q", debouncedQ);
    if (statusFilter) p.set("status", statusFilter);
    if (page > 1) p.set("page", String(page));
    const qs = p.toString();
    if (qs === searchParams.toString()) return;
    router.replace(qs ? `?${qs}` : "?", { scroll: false });
  }, [debouncedQ, statusFilter, page, router, searchParams]);

  function toggleSort(field: string) {
    if (sortBy === field) setOrder(order === "asc" ? "desc" : "asc");
    else { setSortBy(field); setOrder("desc"); }
  }

  async function handleSync() {
    setSyncing(true);
    try {
      const res = await fetch("/api/v1/retreaver/campaigns/sync", { method: "POST" });
      const body = await res.json().catch(() => ({} as { data?: { created?: number; updated?: number; archived?: number }; message?: string }));
      if (res.ok) {
        const { created = 0, updated = 0, archived = 0 } = body.data ?? {};
        const parts = ["Retreaver campaigns synced"];
        if (created > 0) parts.push(`${created} created`);
        if (updated > 0) parts.push(`${updated} updated`);
        if (archived > 0) parts.push(`${archived} archived (deleted in Retreaver)`);
        showToast(parts.join(" — "), "success");
        setLastSync(new Date().toLocaleTimeString());
        fetchCampaigns();
      } else {
        showToast(body.message ?? "Campaign sync failed", "error");
      }
    } catch {
      showToast("Network error syncing campaigns", "error");
    } finally {
      setSyncing(false);
    }
  }

  function statusVariantFor(status: string): BadgeVariant {
    if (status === "active") return "success";
    if (status === "paused") return "warning";
    if (status === "archived") return "danger";
    return "neutral";
  }

  const columns: Column<Campaign>[] = [
    { key: "name", header: "Name", sortable: true, render: (c) => <span><Link href={`/dashboard/campaigns/${c.id}`} className="clickable u-font-weight-500">{c.name}</Link>{c.display_code && <span className="text-mono-sm u-margin-left-var-space-2 u-color-var-muted u-font-size-var-text-xs">{c.display_code}</span>}</span> },
    { key: "status", header: "Status", sortable: true, render: (c) => <Badge variant={statusVariantFor(c.status)}>{c.status}</Badge> },
    { key: "routing_strategy", header: "Strategy", render: (c) => <span className="text-mono-sm">{c.routing_strategy}</span> },
    { key: "price_cents", header: "Price", sortable: true, nowrap: true, render: (c) => <span className="text-mono-sm u-color-var-accent">{c.price_cents != null ? formatCents(c.price_cents) : "\u2014"}</span> },
    { key: "retreaver_cid", header: "Retreaver", nowrap: true, render: (c) => c.retreaver_cid ? <Badge variant="success">Linked · {c.retreaver_cid}</Badge> : <span className="text-muted text-mono-sm">—</span> },
    { key: "min_connected_seconds", header: "Min connect", nowrap: true, render: (c) => <span className="text-mono-sm">{c.min_connected_seconds}s</span> },
    { key: "created_at", header: "Created", sortable: true, nowrap: true, render: (c) => <span className="text-mono-sm">{new Date(c.created_at).toLocaleDateString()}</span> },
  ];

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Campaigns"
        title="Campaigns"
        description="Every campaign, its routing strategy and price. Open a campaign to edit pricing, publishers and assignments."
        actions={
          <>
            <button className="btn btn-ghost btn-sm" onClick={handleSync} disabled={syncing} title="Pull latest campaigns, pause states and deletions from Retreaver (also auto-syncs every 10 minutes)">
              {syncing ? "Syncing…" : "Sync Retreaver"}
            </button>
            <Link href="/dashboard/campaigns/new" className="btn btn-primary btn-sm">+ Create</Link>
          </>
        }
      />

      <FilterBar
        meta={`${total} campaigns${lastSync ? ` · Last Retreaver sync: ${lastSync} · auto-syncs every 10 min` : ""}`}
      >
        <select className="select u-max-width-160px" aria-label="Filter by status" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="">All current</option>
          <option value="draft">Draft</option>
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="archived">Archived</option>
        </select>
        <div className="u-position-relative u-flex-1-1-220px u-max-width-340px">
          <input
            className="input"
            type="search"
            placeholder="Search campaigns..."
            aria-label="Search campaigns"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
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

      <DataTable
        columns={columns}
        data={campaigns}
        loading={loading}
        emptyTitle={debouncedQ || statusFilter ? "No matching campaigns" : "No campaigns yet"}
        emptyIcon={<Megaphone size={22} aria-hidden />}
        emptyMessage={debouncedQ || statusFilter ? "Try adjusting search or filters." : "Create your first campaign to start routing calls."}
        emptyAction={debouncedQ || statusFilter ? { label: "Clear filters", onClick: () => { setSearchInput(""); setStatusFilter(""); setPage(1); } } : { label: "New campaign", href: "/dashboard/campaigns/new" }}
        page={page}
        totalPages={totalPages}
        total={total}
        onPageChange={setPage}
        sortBy={sortBy}
        order={order}
        onSort={toggleSort}
        ariaLabel="Campaigns"
      />
    </div>
  );
}
export default function CampaignsPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text" /></div>}>
      <CampaignsInner />
    </Suspense>
  );
}
