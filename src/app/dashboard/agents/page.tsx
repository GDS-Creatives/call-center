"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import { Suspense, useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { showToast } from "@/lib/use-toast";

interface Agent {
  id: string;
  membership_id: string | null;
  approval_status: string;
  availability: string;
  priority: number;
  states: string[];
  skills: string[];
  licenses: string[];
  endpoint_types: string[];
  last_assigned_at: string | null;
  user_name: string;
  user_email: string;
  display_code: string | null;
  /** D8: the derived funding state (absent until migration 0092 is applied). */
  funding_balance_cents?: number;
  funding_locked?: boolean;
  funding_warning?: boolean;
  days_since_funding?: number | null;
  /** Whether the computed funding lock is actually applied to routing. */
  funding_lock_enforced?: boolean;
}

const PAGE_SIZE = 10;

function AgentsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";
  const initialStatus = searchParams.get("status") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [page, setPage] = useState(initialPage);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const hasMounted = useRef(false);

  const fetchAgents = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (debouncedQ) params.set("search", debouncedQ);
    if (statusFilter) params.set("status", statusFilter);
    const res = await fetch(`/api/v1/agents?${params}`);
    if (res.ok) {
      const body = await res.json();
      setAgents(body.data ?? body);
      setTotalPages(body.pagination?.totalPages ?? 1);
      setTotal(body.pagination?.total ?? 0);
    }
    setLoading(false);
  }, [page, debouncedQ, statusFilter]);

  useEffect(() => { fetchAgents(); }, [fetchAgents]);

  // Pending-approval badge count (cheap: one row fetch, total from pagination).
  useEffect(() => {
    fetch("/api/v1/agents?status=pending&page=1&limit=1").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setPendingCount(body.pagination?.total ?? 0);
      }
    }).catch(() => {});
  }, []);

  // Debounce 300ms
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

  // URL sync ?q=&status=&page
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

  async function updateApproval(id: string, status: string) {
    try {
      const res = await fetch(`/api/v1/agents/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approval_status: status }),
      });
      if (res.ok) {
        showToast(`Agent ${status}`, "success");
        fetchAgents();
      } else {
        const body = await res.json();
        showToast(body.message ?? "Failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
  }

  async function deleteAgent(id: string, label: string) {
    if (!confirm(`Delete agent ${label}? This hides the profile from all lists. Call history is kept. This cannot be undone.`)) return;
    try {
      const res = await fetch(`/api/v1/agents/${id}`, { method: "DELETE" });
      if (res.ok || res.status === 204) {
        showToast("Agent deleted", "success");
        fetchAgents();
      } else {
        const body = await res.json().catch(() => ({} as { message?: string }));
        showToast(body.message ?? "Failed to delete agent", "error");
      }
    } catch {
      showToast("Network error deleting agent", "error");
    }
  }

  function badgeClass(status: string) {
    switch (status) {
      case "approved": return "badge badge-success";
      case "rejected": return "badge badge-danger";
      case "suspended": return "badge badge-warning";
      case "pending": return "badge badge-info";
      default: return "badge";
    }
  }

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const columns: Column<Agent>[] = [
    {
      key: "select", header: "",
      render: (a) => <input type="checkbox" checked={selected.has(a.id)} onChange={() => toggleSelect(a.id)} aria-label={`Select ${a.id}`} style={{ accentColor: "var(--accent)" }} />,
    },
    {
      key: "availability", header: "Status",
      render: (a) => <span className={a.availability === "available" ? "text-success" : "text-muted"} style={{ fontSize: 16 }} title={a.availability}>{a.availability === "available" ? "\u25CF" : "\u25CB"}</span>,
    },
    {
      key: "user_name", header: "Name",
      render: (a) => <span><Link href={`/dashboard/agents/${a.id}`} className="clickable u-font-weight-500">{a.user_name || a.display_code || a.id.slice(0, 8)}</Link>{a.display_code && a.user_name && <span className="text-mono-sm u-white-space-nowrap u-margin-left-var-space-2 u-color-var-muted u-font-size-var-text-xs">{a.display_code}</span>}</span>,
    },
    { key: "user_email", header: "Email", render: (a) => <span className="text-mono-sm">{a.user_email}</span> },
    {
      key: "approval_status", header: "Approval",
      render: (a) => <span className={badgeClass(a.approval_status)}>{a.approval_status}</span>,
    },
    {
      key: "funding", header: "Funding",
      render: (a) => {
        // The funding state is DERIVED from the ledger. It is absent until
        // migration 0092 is applied, and the column says so rather than
        // showing a misleading zero.
        if (a.funding_balance_cents == null) {
          return <span className="text-mono-sm u-color-var-muted">—</span>;
        }
        const balance = new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: "USD",
        }).format(a.funding_balance_cents / 100);
        const days = a.days_since_funding == null
          ? null
          : Math.floor(a.days_since_funding);
        if (a.funding_locked) {
          if (!a.funding_lock_enforced) {
            return (
              <span
                className="badge badge-warning"
                title={`No funding for ${days ?? "?"} days — the funding lock is pending and not enforced; routing is not blocked`}
              >
                Lock pending — not enforced
              </span>
            );
          }
          return (
            <span className="badge badge-danger" title="No funding for 14 days — locked out of routing until funds arrive">
              Locked
            </span>
          );
        }
        if (a.funding_warning) {
          return (
            <span className="badge badge-warning" title={`No funding for ${days ?? "?"} days — the agent locks out on day 14`}>
              Warning · {days ?? "?"}d
            </span>
          );
        }
        return <span className="text-mono-sm">{balance}</span>;
      },
    },
    {
      key: "skills", header: "Skills",
      render: (a) => <span className="text-mono-sm">{a.skills?.slice(0, 3).join(", ") || "\u2014"}</span>,
    },
    {
      key: "actions", header: "Actions", className: "actions-cell",
      render: (a) => (
        <div className="stack-h u-gap-6px u-justify-content-flex-end">
          {a.approval_status !== "approved" && (
            <button className="btn btn-sm" style={{ background: "var(--accent)", color: UI_COLORS.value_ualwzu, border: "none", whiteSpace: "nowrap" }} onClick={() => updateApproval(a.id, "approved")}>Approve</button>
          )}
          {a.approval_status !== "rejected" && (
            <button className="btn btn-sm btn-secondary u-white-space-nowrap" onClick={() => updateApproval(a.id, "rejected")}>Decline</button>
          )}
          {a.approval_status === "approved" && (
            <button className="btn btn-sm btn-secondary u-white-space-nowrap" onClick={() => updateApproval(a.id, "suspended")}>Suspend</button>
          )}
          <button className="btn btn-sm btn-danger u-white-space-nowrap" onClick={() => deleteAgent(a.id, a.user_name || a.display_code || a.id.slice(0, 8))} title="Remove this agent profile from all lists">Delete</button>
        </div>
      ),
    },
  ];

  return (
    <div className="dashboard-page">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i /> OPERATIONS / AGENTS</p>
          <h1>Agents</h1>
        </div>
        <div className="search-bar">
          <input className="input u-min-width-220px" type="search" placeholder="Search by name or email..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          <Link href="/dashboard/agents/new" className="btn btn-primary">+ Invite</Link>
        </div>
      </div>

      <div className="filter-bar u-margin-bottom-var-space-1">
        {["", "pending", "approved", "rejected", "suspended"].map((s) => (
          <button key={s} className={`btn btn-sm${statusFilter === s ? " btn-primary" : " btn-secondary"}`} onClick={() => { setStatusFilter(s); setPage(1); }} style={{ textTransform: "capitalize" }}>
            {s || "All"}
            {s === "pending" && pendingCount != null && pendingCount > 0 && (
              <span className="badge badge-danger u-margin-left-6px u-font-size-var-text-xs">{pendingCount}</span>
            )}
          </button>
        ))}
        <span className="text-mono-sm u-margin-left-auto u-white-space-nowrap u-color-var-muted">{total} total</span>
      </div>

      {selected.size > 0 && (
        <div className="card u-padding-var-space-3-var-space-4 u-margin-bottom-var-space-2 u-display-flex u-gap-var-space-2 u-align-items-center u-background-var-panel">
          <span className="text-mono-sm">{selected.size} selected</span>
          <button className="btn btn-sm btn-ghost" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}

      <DataTable
          columns={columns}
          data={agents}
          loading={loading}
          emptyMessage="No agents found. Try adjusting search or filters, or invite a new agent."
          page={page}
          totalPages={totalPages}
          total={total}
          onPageChange={setPage}
          sortBy=""
          order="desc"
          onSort={() => {}}
        />
    </div>
  );
}

export default function AgentsPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text u-width-200px" /></div>}>
      <AgentsInner />
    </Suspense>
  );
}
