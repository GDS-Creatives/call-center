"use client";

import { Suspense, useState, useEffect, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Users } from "lucide-react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import Skeleton from "@/components/skeleton";
import { PageHeader } from "@/components/ui/page-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { Badge } from "@/components/ui/badge";
import { showToast } from "@/lib/use-toast";

interface Membership {
  id: string;
  agency_id: string;
  user_id: string;
  role: string;
  status: string;
}

const ROLE_OPTIONS = ["admin", "agent"];
const PAGE_SIZE = 10;

function MembersInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";
  const initialRole = searchParams.get("role") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [members, setMembers] = useState<Membership[]>([]);
  const [loading, setLoading] = useState(true);
  const [agentsMap, setAgentsMap] = useState<Record<string, { name: string; email: string }>>({});
  // Admin is platform-level: this agency-scoped tab redirects to the platform view.
  const [roleChecked, setRoleChecked] = useState(false);
  // Phone Numbers is head-managed infra — hidden here for plain agents.
  const [isHead, setIsHead] = useState<boolean | null>(null);
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [roleFilter, setRoleFilter] = useState(initialRole);
  const [page, setPage] = useState(initialPage);
  const hasMounted = useRef(false);

  useEffect(() => {
    fetch("/api/v1/me").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        const r = body.data?.publisherId || body.data?.publisher?.id ? "publisher" : body.data?.user?.role;
        if (r === "admin") { router.replace("/dashboard/settings"); return; }
        const head = body.data?.isHead === true;
        setIsHead(head);
        // Plain agents always 403 on the members API — send them back to
        // Settings instead of an erroring table (mirrors phone-numbers).
        if (!head && r !== "publisher") { router.replace("/dashboard/settings"); return; }
      }
      setRoleChecked(true);
    }).catch(() => setRoleChecked(true));
  }, [router]);

  useEffect(() => {
    if (!roleChecked) return;
    fetch("/api/v1/memberships").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setMembers(body.data ?? []);
      } else {
        const body = await res.json().catch(() => ({}));
        showToast(body.message ?? "Failed to load members", "error");
      }
      setLoading(false);
    }).catch(() => {
      showToast("Network error loading members", "error");
      setLoading(false);
    });
    // Names for member rows (agents endpoint carries the joined user identity;
    // heads can read it, unlike the users endpoint).
    fetch("/api/v1/agents?limit=100").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        const map: Record<string, { name: string; email: string }> = {};
        for (const a of (body.data ?? []) as any[]) {
          if (a.membership_id) map[a.membership_id] = { name: a.user_name ?? "", email: a.user_email ?? "" };
        }
        setAgentsMap(map);
      }
    }).catch(() => {});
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
    if (roleFilter) p.set("role", roleFilter);
    if (page > 1) p.set("page", String(page));
    const qs = p.toString();
    if (qs === searchParams.toString()) return;
    router.replace(qs ? `?${qs}` : "?", { scroll: false });
  }, [debouncedQ, roleFilter, page, router, searchParams]);

  async function updateRole(membershipId: string, role: string) {
    try {
      const res = await fetch(`/api/v1/memberships/${membershipId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      const body = await res.json();
      if (res.ok) {
        setMembers((prev) => prev.map((m) => m.id === membershipId ? body.data : m));
        showToast("Role updated", "success");
      } else {
        showToast(body.message ?? "Failed to update role", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
  }

  async function updateStatus(membershipId: string, status: string) {
    try {
      const res = await fetch(`/api/v1/memberships/${membershipId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const body = await res.json();
      if (res.ok) {
        setMembers((prev) => prev.map((m) => m.id === membershipId ? body.data : m));
        showToast("Status updated", "success");
      } else {
        showToast(body.message ?? "Failed to update status", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
  }

  const filtered = useMemo(() => {
    let rows = members;
    if (roleFilter) rows = rows.filter((m) => m.role === roleFilter);
    if (debouncedQ) {
      const q = debouncedQ;
      rows = rows.filter((m) => {
        const info = agentsMap[m.id];
        return (
          m.user_id.toLowerCase().includes(q) ||
          m.role.toLowerCase().includes(q) ||
          m.status.toLowerCase().includes(q) ||
          (info?.name ?? "").toLowerCase().includes(q) ||
          (info?.email ?? "").toLowerCase().includes(q)
        );
      });
    }
    return rows;
  }, [members, debouncedQ, roleFilter, agentsMap]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);

  const columns: Column<Membership>[] = [
    { key: "user_id", header: "Member", render: (m) => {
      const info = agentsMap[m.id];
      if (info?.name || info?.email) {
        return (
          <div className="u-display-flex u-flex-direction-column u-gap-2px">
            <span className="u-font-weight-500">{info.name || info.email}</span>
            {info.name && info.email && <span className="text-mono-sm u-color-var-muted u-font-size-var-text-xs">{info.email}</span>}
          </div>
        );
      }
      return <span className="text-mono-sm" title={m.user_id}>{m.user_id.slice(0, 12)}</span>;
    } },
    {
      key: "role", header: "Role",
      render: (m) => (
        <select className="select u-max-width-140px" aria-label="Member role" value={m.role} onChange={(e) => updateRole(m.id, e.target.value)}>
          {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      ),
    },
    { key: "status", header: "Status", render: (m) => <Badge variant={m.status === "active" ? "success" : m.status === "suspended" ? "danger" : "warning"}>{m.status}</Badge> },
    {
      key: "actions", header: "Actions", className: "actions-cell",
      render: (m) => m.status === "active" ? (
        <button className="btn btn-secondary btn-sm u-white-space-nowrap" onClick={() => updateStatus(m.id, "suspended")}>Suspend</button>
      ) : m.status === "suspended" ? (
        <button className="btn btn-primary btn-sm u-white-space-nowrap" onClick={() => updateStatus(m.id, "active")}>Activate</button>
      ) : null,
    },
  ];

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Settings"
        title="Members"
        description="Everyone who belongs to your agency — change a role or suspend access."
        tabs={
          <nav className="tabs" aria-label="Settings views">
            <Link className="tab-trigger" href="/dashboard/settings">Agency</Link>
            <Link className="tab-trigger tab-trigger--active" href="/dashboard/settings/members" aria-current="page">Members</Link>
            {isHead && <Link className="tab-trigger" href="/dashboard/settings/phone-numbers">Phone Numbers</Link>}
          </nav>
        }
      />

      <FilterBar meta={`${filtered.length} total`}>
        <input className="input u-min-width-200px" type="search" aria-label="Search members" placeholder="Search members..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        <select className="select u-max-width-140px" aria-label="Filter by role" value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }}>
          <option value="">All roles</option>
          {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </FilterBar>

      {!roleChecked || loading ? (
        <Skeleton variant="text" count={4} />
      ) : (
        <div className="u-overflow-x-auto">
          <DataTable
            columns={columns}
            data={paginated}
            emptyTitle={members.length === 0 ? "No members yet" : "No matching members"}
            emptyMessage={members.length === 0 ? "No members found. Invite colleagues from your agency." : `No members match "${debouncedQ}".`}
            emptyIcon={<Users size={22} strokeWidth={2} />}
            page={page}
            totalPages={totalPages}
            total={filtered.length}
            onPageChange={setPage}
            sortBy="role"
            order="asc"
            onSort={() => {}}
          />
        </div>
      )}
    </div>
  );
}

export default function MembersPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text" /></div>}>
      <MembersInner />
    </Suspense>
  );
}
