"use client";

import { useState, useEffect, useMemo } from "react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { showToast } from "@/lib/use-toast";
import { PageHeader } from "@/components/ui/page-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { Users } from "lucide-react";

function roleVariant(role: string | null): BadgeVariant {
  if (role === "admin") return "danger";
  if (role === "publisher") return "info";
  if (role === "agent") return "success";
  return "neutral";
}

interface Membership {
  id: string;
  agency_id: string;
  user_id: string;
  role: string;
  status: string;
  created_at?: string;
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: string | null;
  createdAt?: string;
  phone_number?: string | null;
  phone_verified_at?: string | null;
}

interface AgencyRow {
  id: string;
  name: string;
  slug: string;
}

const ROLE_OPTIONS = ["admin", "agent", "publisher"];
const PAGE_SIZE = 10;

export default function AdminUsersPage() {
  const [members, setMembers] = useState<Membership[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [agencies, setAgencies] = useState<AgencyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<"users" | "memberships">("users");
  const [sortBy, setSortBy] = useState("created_at");
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const [agentsMap, setAgentsMap] = useState<Record<string, { name: string; email: string }>>({});
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);
  // Login user ids that already own an agent profile row (pending or not).
  const [agentUserIds, setAgentUserIds] = useState<Set<string>>(new Set());
  const [ensuringUserId, setEnsuringUserId] = useState<string | null>(null);

  useEffect(() => {
    async function fetchAll() {
      setLoading(true);
      const [mRes, uRes, aRes, agRes] = await Promise.all([
        fetch("/api/v1/memberships"),
        fetch("/api/v1/users"),
        fetch("/api/v1/agencies"),
        fetch("/api/v1/agents?limit=100"),
      ]);
      if (mRes.ok) {
        const b = await mRes.json();
        setMembers(b.data ?? []);
      }
      if (uRes.ok) {
        const b = await uRes.json();
        // API returns ok(rows) -> body.data
        const rows = b.data ?? b ?? [];
        setUsers(Array.isArray(rows) ? rows : []);
      }
      if (aRes.ok) {
        const b = await aRes.json();
        const rows = b.data ?? [];
        setAgencies(Array.isArray(rows) ? rows : []);
      }
      if (agRes.ok) {
        const b = await agRes.json();
        const rows = b.data ?? [];
        const map: Record<string, { name: string; email: string }> = {};
        const owned = new Set<string>();
        for (const ag of rows as any[]) {
          if (ag.membership_id) map[ag.membership_id] = { name: ag.user_name ?? "", email: ag.user_email ?? "" };
          if (ag.user_id) owned.add(ag.user_id);
        }
        setAgentsMap(map);
        setAgentUserIds(owned);
      }
      setLoading(false);
    }
    fetchAll();
  }, []);

  const userMap = useMemo(() => {
    const m = new Map<string, UserRow>();
    for (const u of users) m.set(u.id, u);
    return m;
  }, [users]);

  const agencyMap = useMemo(() => {
    const m = new Map<string, AgencyRow>();
    for (const a of agencies) m.set(a.id, a);
    return m;
  }, [agencies]);

  async function updateRole(membershipId: string, role: string) {
    if (role === "admin" && !confirm("Grant admin? This gives full platform access. Confirm?")) return;
    try {
      const res = await fetch(`/api/v1/memberships/${membershipId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      if (res.ok) {
        const b = await res.json();
        setMembers((prev) => prev.map((m) => m.id === membershipId ? b.data : m));
        showToast("Role updated", "success");
      } else {
        showToast("Failed to update role", "error");
      }
    } catch {
      showToast("Network error updating role", "error");
    }
  }

  async function toggleStatus(membershipId: string, current: string) {
    try {
      const next = current === "active" ? "suspended" : "active";
      const res = await fetch(`/api/v1/memberships/${membershipId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      if (res.ok) {
        const b = await res.json();
        setMembers((prev) => prev.map((m) => m.id === membershipId ? b.data : m));
        showToast(`Membership ${next}`, "success");
      } else {
        showToast("Failed to update status", "error");
      }
    } catch {
      showToast("Network error updating status", "error");
    }
  }

  async function deleteUser(userId: string, label: string) {
    if (!confirm(`Permanently delete ${label}? This removes the user, their memberships and agent profiles from the database. This cannot be undone.`)) return;
    setDeletingUserId(userId);
    try {
      const res = await fetch(`/api/v1/users/${userId}`, { method: "DELETE" });
      const body = await res.json().catch(() => ({} as { message?: string }));
      if (res.ok) {
        setUsers((prev) => prev.filter((u) => u.id !== userId));
        setMembers((prev) => prev.filter((m) => m.user_id !== userId));
        showToast("User deleted permanently", "success");
      } else {
        showToast(body.message ?? "Failed to delete user", "error");
      }
    } catch {
      showToast("Network error deleting user", "error");
    } finally {
      setDeletingUserId(null);
    }
  }

  async function ensureProfile(userId: string, label: string) {
    setEnsuringUserId(userId);
    try {
      const res = await fetch("/api/v1/agents/ensure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId }),
      });
      const body = await res.json().catch(() => ({} as { message?: string }));
      if (res.ok) {
        setAgentUserIds((prev) => new Set(prev).add(userId));
        showToast(body.message ?? `Agent profile ready for ${label} — approve it on the Agents page`, "success");
      } else {
        showToast(body.message ?? "Failed to create agent profile", "error");
      }
    } catch {
      showToast("Network error creating agent profile", "error");
    } finally {
      setEnsuringUserId(null);
    }
  }

  const membershipsByUser = useMemo(() => {
    const m = new Map<string, Membership[]>();
    for (const ms of members) {
      const list = m.get(ms.user_id) ?? [];
      list.push(ms);
      m.set(ms.user_id, list);
    }
    return m;
  }, [members]);

  const filteredUsers = useMemo(() => {
    let out = [...users];
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      out = out.filter((u) =>
        (u.name ?? "").toLowerCase().includes(q) ||
        (u.email ?? "").toLowerCase().includes(q) ||
        (u.phone_number ?? "").toLowerCase().includes(q) ||
        (u.role ?? "").toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q),
      );
    }
    if (roleFilter) {
      out = out.filter((u) =>
        (u.role ?? "").toLowerCase() === roleFilter.toLowerCase() ||
        (membershipsByUser.get(u.id) ?? []).some((ms) => ms.role === roleFilter),
      );
    }
    out.sort((a, b) => (a.email ?? "").localeCompare(b.email ?? ""));
    return out;
  }, [users, search, roleFilter, membershipsByUser]);

  const filtered = useMemo(() => {
    let out = [...members];
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      out = out.filter((m) => {
        const u = userMap.get(m.user_id);
        const ag = agencyMap.get(m.agency_id);
        const agentInfo = agentsMap[m.id];
        return (
          (u?.name ?? "").toLowerCase().includes(q) ||
          (u?.email ?? "").toLowerCase().includes(q) ||
          (agentInfo?.name ?? "").toLowerCase().includes(q) ||
          (agentInfo?.email ?? "").toLowerCase().includes(q) ||
          m.role.toLowerCase().includes(q) ||
          m.user_id.toLowerCase().includes(q) ||
          (ag?.name ?? "").toLowerCase().includes(q)
        );
      });
    }
    if (roleFilter) out = out.filter((m) => m.role === roleFilter);
    if (statusFilter) out = out.filter((m) => m.status === statusFilter);
    out.sort((a, b) => {
      let cmp = 0;
      if (sortBy === "role") cmp = a.role.localeCompare(b.role);
      else if (sortBy === "status") cmp = a.status.localeCompare(b.status);
      else if (sortBy === "user") {
        const an = userMap.get(a.user_id)?.name ?? agentsMap[a.id]?.name ?? a.user_id;
        const bn = userMap.get(b.user_id)?.name ?? agentsMap[b.id]?.name ?? b.user_id;
        cmp = an.localeCompare(bn);
      } else if (sortBy === "agency") {
        const an = agencyMap.get(a.agency_id)?.name ?? a.agency_id;
        const bn = agencyMap.get(b.agency_id)?.name ?? b.agency_id;
        cmp = an.localeCompare(bn);
      } else if (sortBy === "created_at" && a.created_at && b.created_at) {
        cmp = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      }
      return order === "asc" ? cmp : -cmp;
    });
    return out;
  }, [members, search, roleFilter, statusFilter, userMap, agencyMap, agentsMap, sortBy, order]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, page]);

  useEffect(() => { setPage(1); }, [search, roleFilter, statusFilter]);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [totalPages, page]);

  function handleSort(field: string) {
    if (sortBy === field) setOrder((o) => (o === "asc" ? "desc" : "asc"));
    else { setSortBy(field); setOrder("asc"); }
  }

  const columns: Column<Membership>[] = [
    {
      key: "user", header: "User", sortable: true,
      render: (m) => {
        const u = userMap.get(m.user_id);
        const agentInfo = agentsMap[m.id];
        const name = u?.name || agentInfo?.name || null;
        const email = u?.email || agentInfo?.email || null;
        if (name || email) {
          return (
            <div className="u-display-flex u-flex-direction-column u-gap-2px">
              <span className="u-font-weight-500">{name || email || m.user_id.slice(0, 8)}</span>
              {email && name && <span className="text-mono-sm u-color-var-muted u-font-size-var-text-xs">{email}</span>}
              {!name && email && null}
              <span className="text-mono-sm u-color-var-muted u-font-size-var-text-xs">{m.user_id.slice(0, 8)}…</span>
            </div>
          );
        }
        return <span className="text-mono-sm" title={m.user_id}>{m.user_id.slice(0, 16)}</span>;
      },
    },
    {
      key: "agency", header: "Agency", sortable: true,
      render: (m) => {
        const ag = agencyMap.get(m.agency_id);
        if (ag) return <span className="u-font-weight-400">{ag.name}</span>;
        return <span className="text-mono-sm" title={m.agency_id}>{m.agency_id.slice(0, 8)}</span>;
      },
    },
    {
      key: "role", header: "Role", sortable: true,
      render: (m) => (
        <select className="input u-max-width-150px u-font-size-var-text-xs" value={m.role} onChange={(e) => updateRole(m.id, e.target.value)}>
          {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      ),
    },
    {
      key: "status", header: "Status", sortable: true,
      render: (m) => <Badge variant={m.status === "active" ? "success" : m.status === "suspended" ? "danger" : "neutral"}>{m.status}</Badge>,
    },
    {
      key: "actions", header: "Actions", className: "actions-cell",
      align: "right",
      render: (m) => (
        <button
          className={`btn btn-sm ${m.status === "active" ? "btn-secondary" : "btn-primary"}`}
          onClick={() => toggleStatus(m.id, m.status)}
        >
          {m.status === "active" ? "Suspend" : "Activate"}
        </button>
      ),
    },
  ];

  const userColumns: Column<UserRow>[] = [
    {
      key: "user", header: "User",
      render: (u) => (
        <div className="u-display-flex u-flex-direction-column u-gap-2px">
          <span className="u-font-weight-500">{u.name || u.email || u.id.slice(0, 8)}</span>
          {u.name && <span className="text-mono-sm u-color-var-muted u-font-size-var-text-xs">{u.email}</span>}
          {u.phone_number && <span className="text-mono-sm u-color-var-muted u-font-size-var-text-xs">{u.phone_number}</span>}
          <span className="text-mono-sm u-color-var-muted u-font-size-var-text-xs" title={u.id}>{u.id.slice(0, 8)}…</span>
        </div>
      ),
    },
    {
      key: "role", header: "Platform role",
      render: (u) => (
        <Badge variant={roleVariant(u.role)}>
          {u.role ?? "—"}
        </Badge>
      ),
    },
    {
      key: "phoneVerification", header: "Phone verification",
      render: (u) => (
        <Badge
          variant={u.phone_verified_at ? "success" : "danger"}
          title={u.phone_verified_at ? `Verified ${u.phone_verified_at}` : "Not verified by SMS OTP"}
        >
          {u.phone_verified_at ? "Verified" : "Not verified"}
        </Badge>
      ),
    },
    {
      key: "agencies", header: "Agencies",
      render: (u) => {
        const list = membershipsByUser.get(u.id) ?? [];
        if (list.length === 0) return <span className="text-muted u-font-size-var-text-xs">No agency</span>;
        return (
          <div className="u-display-flex u-flex-direction-column u-gap-var-space-1">
            {list.map((ms) => (
              <span key={ms.id} className="text-mono-sm u-font-size-var-text-xs">
                {agencyMap.get(ms.agency_id)?.name ?? ms.agency_id.slice(0, 8)} · {ms.role} · {ms.status}
              </span>
            ))}
          </div>
        );
      },
    },
    {
      key: "actions", header: "Actions", className: "actions-cell",
      render: (u) => (
        <div className="u-display-flex u-gap-6px u-justify-content-flex-end u-flex-wrap-wrap">
          {u.role === "agent" && !agentUserIds.has(u.id) && (
            <button
              className="btn btn-sm btn-secondary u-font-size-var-text-xs u-white-space-nowrap"
              disabled={ensuringUserId === u.id}
              onClick={() => ensureProfile(u.id, u.email || u.name || u.id.slice(0, 8))}
              title="Create the missing agent profile so this user appears on the Agents page and can be approved"
            >
              {ensuringUserId === u.id ? "Creating…" : "Create profile"}
            </button>
          )}
          <button
            className="btn btn-sm btn-danger u-font-size-var-text-xs u-white-space-nowrap"
            disabled={deletingUserId === u.id}
            onClick={() => deleteUser(u.id, u.email || u.name || u.id.slice(0, 8))}
            title="Permanently delete this user from the database"
          >
            {deletingUserId === u.id ? "Deleting…" : "Delete"}
          </button>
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

  return (
    <div className="dashboard-page">
      <PageHeader
        title="User Management"
        description="Every login user and agency membership on the platform. Delete removes the user from the database permanently."
        actions={<Badge variant="neutral">{filteredUsers.length} of {users.length} users · {filtered.length} memberships</Badge>}
        tabs={
          <div className="tabs" role="tablist" aria-label="User management views">
            {(["users", "memberships"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                className={`tab-trigger${tab === t ? " tab-trigger--active" : ""}`}
                onClick={() => { setTab(t); setPage(1); }}
              >
                {t === "users" ? `All users (${filteredUsers.length})` : `Memberships (${filtered.length})`}
              </button>
            ))}
          </div>
        }
      />

      <FilterBar
        actions={
          (roleFilter || statusFilter || search) ? (
            <button className="btn btn-sm btn-ghost" onClick={() => { setSearch(""); setRoleFilter(""); setStatusFilter(""); }}>Clear filters</button>
          ) : undefined
        }
      >
        <input
          className="input u-min-width-220px"
          type="search"
          placeholder="Search name, email, role…"
          aria-label="Search users and memberships"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="input u-max-width-180px"
          aria-label="Filter by role"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
        >
          <option value="">All roles</option>
          {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        <select
          className="input u-max-width-180px"
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="pending">Pending</option>
        </select>
      </FilterBar>

      {tab === "users" ? (
        <section className="card u-padding-var-space-4" aria-label="All users">
          {filteredUsers.length === 0 ? (
            <EmptyState
              compact
              icon={<Users size={22} aria-hidden />}
              title="No users found"
              message="Try adjusting the search or filters."
              action={{ label: "Clear filters", onClick: () => { setSearch(""); setRoleFilter(""); setStatusFilter(""); } }}
            />
          ) : (
            <div className="u-overflow-x-auto">
              <DataTable
                columns={userColumns}
                data={filteredUsers}
                emptyTitle="No users found"
                emptyMessage="Try adjusting the search or filters."
                page={1}
                totalPages={1}
                total={filteredUsers.length}
                onPageChange={() => {}}
                sortBy="user"
                order="asc"
                ariaLabel="All users"
              />
            </div>
          )}
        </section>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Users size={22} aria-hidden />}
          title="No memberships found"
          message="Try adjusting search or filters."
          action={{ label: "Clear filters", onClick: () => { setSearch(""); setRoleFilter(""); setStatusFilter(""); } }}
        />
      ) : (
        <DataTable
          columns={columns}
          data={paged}
          loading={false}
          emptyTitle="No memberships found"
          emptyMessage="Try adjusting the search or filters."
          page={page}
          totalPages={totalPages}
          total={filtered.length}
          onPageChange={setPage}
          sortBy={sortBy}
          order={order}
          onSort={handleSort}
          ariaLabel="Memberships"
        />
      )}
    </div>
  );
}
