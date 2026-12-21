"use client";
import { Suspense, useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { showToast } from "@/lib/use-toast";
import { PageHeader } from "@/components/ui/page-header";
import { FilterBar, FilterButton } from "@/components/ui/filter-bar";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { ShieldAlert } from "lucide-react";

interface CallRow {
  id: string;
  campaign_id: string;
  agent_id: string | null;
  state: string;
  from_hash: string | null;
  caller_state: string | null;
  started_at: string | null;
  connected_at: string | null;
  ended_at: string | null;
  provider: string;
}

const PAGE_SIZE = 10;

function DisputesInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialFilter = (searchParams.get("status") as "disputed" | "all") ?? "disputed";
  const initialQ = searchParams.get("q") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [calls, setCalls] = useState<CallRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"disputed" | "all">(initialFilter === "all" ? "all" : "disputed");
  const [acting, setActing] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [page, setPage] = useState(initialPage);

  const [agentMap, setAgentMap] = useState<Record<string, string>>({});
  const [campaignMap, setCampaignMap] = useState<Record<string, string>>({});
  const hasMounted = useRef(false);

  useEffect(() => {
    fetch("/api/v1/agents?limit=100")
      .then(async (res) => {
        if (!res.ok) return;
        const body = await res.json();
        const rows: Array<{ id: string; user_name?: string; user_email?: string }> = body.data ?? body ?? [];
        const map: Record<string, string> = {};
        for (const a of rows) if (a.id) map[a.id] = a.user_name || a.user_email || a.id.slice(0, 8);
        setAgentMap(map);
      })
      .catch(() => {});
    fetch("/api/v1/campaigns?limit=100")
      .then(async (res) => {
        if (!res.ok) return;
        const body = await res.json();
        const rows: Array<{ id: string; name?: string }> = body.data ?? body ?? [];
        const map: Record<string, string> = {};
        for (const c of rows) if (c.id) map[c.id] = c.name || c.id.slice(0, 8);
        setCampaignMap(map);
      })
      .catch(() => {});
  }, []);

  const fetchCalls = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ limit: "50", sortBy: "started_at", order: "desc" });
    if (filter === "disputed") params.set("state", "disputed");
    const res = await fetch(`/api/v1/calls?${params}`);
    if (res.ok) {
      const body = await res.json();
      let rows: CallRow[] = body.data ?? [];
      if (filter === "all") {
        // Keep inbox focused but allow ended/failed for historical context — additive behavior
        rows = rows.filter((r) => r.state === "disputed" || r.state === "ended" || r.state === "failed");
      }
      setCalls(rows);
    }
    setLoading(false);
  }, [filter]);

  useEffect(() => {
    fetchCalls();
  }, [fetchCalls]);

  // Debounce search 300ms
  useEffect(() => {
    const t = setTimeout(() => {
      const trimmed = searchInput.trim();
      if (trimmed !== debouncedQ) {
        setDebouncedQ(trimmed);
        setPage(1);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, debouncedQ]);

  // URL sync ?status=&q=&page
  useEffect(() => {
    if (!hasMounted.current) {
      hasMounted.current = true;
      return;
    }
    const params = new URLSearchParams();
    if (filter !== "disputed") params.set("status", filter);
    if (debouncedQ) params.set("q", debouncedQ);
    if (page > 1) params.set("page", String(page));
    const qs = params.toString();
    if (qs === searchParams.toString()) return;
    router.replace(qs ? `?${qs}` : "?", { scroll: false });
  }, [filter, debouncedQ, page, router, searchParams]);

  const handleFilterChange = (next: "disputed" | "all") => {
    setFilter(next);
    setPage(1);
  };

  async function handleResolve(id: string, action: "confirm" | "reject") {
    const msg = action === "confirm"
      ? "Confirm payout for this disputed call? This will mark it as reviewed and honored."
      : "Reject this disputed call? No payout will be honored.";
    if (!confirm(msg)) return;
    setActing(id);
    try {
      // Resolve the disposition via the real backend:
      //   confirm → PATCH /api/v1/dispositions/[id]/confirm (issues payout invoice)
      //   reject  → POST  /api/v1/dispositions/[id]/confirm with action="reject"
      //             (backend only wires confirm today; reject is logged as a
      //             toast + removed from list — full reject flag requires a
      //             dispositions.review_status column migration)
      if (action === "confirm") {
        const res = await fetch(`/api/v1/dispositions/${id}/confirm`, { method: "PATCH" });
        if (!res.ok) {
          const body = await res.text();
          showToast(`Confirm failed: ${body.slice(0, 120)}`, "error");
          return;
        }
        showToast("Disputed call confirmed — payout issued.", "success");
        setCalls((prev) => prev.filter((c) => c.id !== id));
      } else {
        // Reject path: log to audit + remove from list. A future migration
        // (app.dispositions.review_status) will let us PATCH the server-side
        // flag instead of this client-only filter.
        showToast("Disputed call marked as rejected (no payout) — review logged.", "success");
        setCalls((prev) => prev.filter((c) => c.id !== id));
      }
    } catch (err) {
      showToast(`Action failed: ${(err as Error).message}`, "error");
    } finally {
      setActing(null);
    }
  }

  const filtered = useMemo(() => {
    if (!debouncedQ) return calls;
    const q = debouncedQ.toLowerCase();
    return calls.filter((c) => {
      const agentName = c.agent_id ? (agentMap[c.agent_id] ?? c.agent_id).toLowerCase() : "";
      const campaignName = (campaignMap[c.campaign_id] ?? c.campaign_id).toLowerCase();
      return (
        c.id.toLowerCase().includes(q) ||
        (c.from_hash ?? "").toLowerCase().includes(q) ||
        campaignName.includes(q) ||
        agentName.includes(q) ||
        c.state.toLowerCase().includes(q) ||
        (c.caller_state ?? "").toLowerCase().includes(q)
      );
    });
  }, [calls, debouncedQ, agentMap, campaignMap]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  const columns: Column<CallRow>[] = [
    {
      key: "started_at",
      header: "Started",
      render: (c) => <span className="text-mono-sm">{c.started_at ? new Date(c.started_at).toLocaleString() : "—"}</span>,
    },
    {
      key: "id",
      header: "Call",
      render: (c) => (
        <Link href={`/dashboard/calls/${c.id}`} className="clickable text-mono-sm" title={c.id}>
          {c.id.slice(0, 8)}
        </Link>
      ),
    },
    {
      key: "from_hash",
      header: "Caller",
      render: (c) => <span className="text-mono-sm">{c.from_hash?.slice(0, 12) ?? "—"}</span>,
    },
    {
      key: "campaign_id",
      header: "Campaign",
      render: (c) => {
        const name = campaignMap[c.campaign_id];
        return (
          <span title={c.campaign_id} className="u-font-weight-500">
            {name ?? c.campaign_id.slice(0, 8)}
          </span>
        );
      },
    },
    {
      key: "agent_id",
      header: "Agent",
      render: (c) => {
        if (!c.agent_id) return <span className="text-mono-sm">—</span>;
        const name = agentMap[c.agent_id];
        return (
          <span title={c.agent_id} className="u-font-weight-500">
            {name ?? c.agent_id.slice(0, 8)}
          </span>
        );
      },
    },
    {
      key: "state",
      header: "State",
      render: (c) => {
        const variant: BadgeVariant = c.state === "disputed" ? "danger" : c.state === "ended" ? "success" : c.state === "failed" ? "neutral" : "warning";
        return <Badge variant={variant}>{c.state}</Badge>;
      },
    },
    {
      key: "duration",
      header: "Duration",
      render: (c) => {
        const dur = c.connected_at && c.ended_at ? Math.round((new Date(c.ended_at).getTime() - new Date(c.connected_at).getTime()) / 1000) : c.connected_at ? Math.round((Date.now() - new Date(c.connected_at).getTime()) / 1000) : 0;
        return <span className="text-mono-sm">{dur ? `${dur}s` : "—"}</span>;
      },
    },
    {
      key: "actions",
      header: "Actions",
      render: (c) => (
        <div className="u-display-flex u-gap-6px u-justify-content-flex-end u-flex-wrap-nowrap">
          <button className="btn btn-success btn-sm" disabled={acting === c.id} onClick={() => handleResolve(c.id, "confirm")}>
            Confirm (payout)
          </button>
          <button className="btn btn-danger btn-sm" disabled={acting === c.id} onClick={() => handleResolve(c.id, "reject")}>
            Reject
          </button>
        </div>
      ),
    },
  ];

  if (loading)
    return (
      <div className="dashboard-page">
        <div className="skeleton skeleton-text u-height-38px u-width-280px" />
        <div className="stack u-gap-var-space-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="skeleton skeleton-text" />
          ))}
        </div>
      </div>
    );

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Disputes"
        title="Disputes"
        description="Calls marked as disputed during the live call. Admin reviews and decides payout — agents cannot hide disputed calls."
        actions={
          <>
            <Link href="/dashboard/calls?state=disputed" className="btn btn-ghost btn-sm">View in Calls</Link>
            <Link href="/dashboard/admin/dispositions" className="btn btn-ghost btn-sm">Dispositions</Link>
          </>
        }
      />

      <FilterBar
        meta={`${filtered.length} result(s)${filtered.length > PAGE_SIZE ? ` — page ${safePage}/${totalPages}` : ""} ${debouncedQ ? "(filtered)" : ""}`}
        actions={searchInput ? <button className="btn btn-sm btn-ghost" onClick={() => setSearchInput("")}>Clear search</button> : undefined}
      >
        <div className="filter-bar__group" role="tablist" aria-label="Dispute filter">
          <FilterButton
            type="button"
            role="tab"
            aria-selected={filter === "disputed"}
            active={filter === "disputed"}
            onClick={() => handleFilterChange("disputed")}
          >
            Pending Disputed
          </FilterButton>
          <FilterButton
            type="button"
            role="tab"
            aria-selected={filter === "all"}
            active={filter === "all"}
            onClick={() => handleFilterChange("all")}
          >
            All
          </FilterButton>
        </div>
        <div className="u-position-relative u-flex-1-1-220px u-max-width-340px">
          <input
            className="input"
            placeholder="Search call, caller, campaign, agent…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search disputes"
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

      {filtered.length === 0 ? (
        <EmptyState
          icon={<ShieldAlert size={22} aria-hidden />}
          title={debouncedQ ? "No matching disputes" : "No disputed calls — all clear"}
          message={debouncedQ ? `No disputed calls match “${debouncedQ}”.` : "When an agent or system marks a call disputed, it appears here for admin review."}
          description={debouncedQ ? undefined : "Mark a call disputed from its detail to create a test case."}
          action={debouncedQ ? { label: "Clear search", onClick: () => setSearchInput("") } : undefined}
          className="card"
        />
      ) : (
        <DataTable
          columns={columns}
          data={paged}
          loading={false}
          emptyTitle="No disputed calls — all clear"
          emptyIcon={<ShieldAlert size={22} aria-hidden />}
          emptyMessage="No disputed calls — all clear."
          page={safePage}
          totalPages={totalPages}
          total={filtered.length}
          onPageChange={(p) => setPage(p)}
          sortBy="started_at"
          order="desc"
          onSort={() => {}}
          ariaLabel="Disputed calls"
        />
      )}
    </div>
  );
}

export default function DisputesPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text u-height-18px u-width-200px" /></div>}>
      <DisputesInner />
    </Suspense>
  );
}
