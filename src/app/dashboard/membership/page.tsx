"use client";

import { Suspense, useState, useEffect, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Users } from "lucide-react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import Skeleton from "@/components/skeleton";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { showToast } from "@/lib/use-toast";

const STATUS_VARIANT: Record<string, BadgeVariant> = {
  active: "success",
  suspended: "warning",
  invited: "info",
};

interface Membership {
  id: string;
  agency_id: string;
  user_id: string;
  role: string;
  status: string;
}

const ROLE_OPTIONS = ["admin", "agent"];
const PAGE_SIZE = 10;

function MembershipInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [members, setMembers] = useState<Membership[]>([]);
  const [loading, setLoading] = useState(true);
  const [agentsMap, setAgentsMap] = useState<Record<string, { name: string; email: string }>>({});
  const [inviteUserId, setInviteUserId] = useState("");
  const [inviteRole, setInviteRole] = useState("agent");
  const [inviting, setInviting] = useState(false);
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [page, setPage] = useState(initialPage);
  const hasMounted = useRef(false);

  useEffect(() => {
    fetch("/api/v1/memberships").then(async (res) => {
      if (res.ok) { const b = await res.json(); setMembers(b.data ?? []); }
      setLoading(false);
    });
    // Names for member rows (agents endpoint carries the joined user identity).
    fetch("/api/v1/agents?limit=100").then(async (res) => {
      if (res.ok) {
        const b = await res.json();
        const map: Record<string, { name: string; email: string }> = {};
        for (const a of (b.data ?? []) as any[]) {
          if (a.membership_id) map[a.membership_id] = { name: a.user_name ?? "", email: a.user_email ?? "" };
        }
        setAgentsMap(map);
      }
    }).catch(() => {});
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

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteUserId.trim()) return;
    setInviting(true);
    try {
      const res = await fetch("/api/v1/memberships/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: inviteUserId.trim(), role: inviteRole }),
      });
      if (res.ok) {
        const b = await res.json();
        if (b.data) setMembers((prev) => [...prev, b.data]);
        setInviteUserId("");
        showToast("Invitation sent", "success");
      } else {
        const body = await res.json().catch(() => ({}));
        showToast(body.message ?? "Failed to send invitation", "error");
      }
    } catch {
      showToast("Failed to send invitation", "error");
    } finally {
      setInviting(false);
    }
  }

  async function updateRole(membershipId: string, role: string) {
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
        const body = await res.json().catch(() => ({}));
        showToast(body.message ?? "Failed to update role", "error");
      }
    } catch {
      showToast("Failed to update role", "error");
    }
  }

  async function toggleStatus(membershipId: string, current: string) {
    const next = current === "active" ? "suspended" : "active";
    try {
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
        const body = await res.json().catch(() => ({}));
        showToast(body.message ?? `Failed to ${next} membership`, "error");
      }
    } catch {
      showToast(`Failed to ${next} membership`, "error");
    }
  }

  const filtered = useMemo(() => {
    if (!debouncedQ) return members;
    const q = debouncedQ;
    return members.filter((m) => {
      const info = agentsMap[m.id];
      return (
        m.user_id.toLowerCase().includes(q) ||
        m.role.toLowerCase().includes(q) ||
        m.status.toLowerCase().includes(q) ||
        (info?.name ?? "").toLowerCase().includes(q) ||
        (info?.email ?? "").toLowerCase().includes(q)
      );
    });
  }, [members, debouncedQ, agentsMap]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);

  const columns: Column<Membership>[] = [
    { key: "user_id", header: "Member", render: (m) => {
      const info = agentsMap[m.id];
      if (info?.name || info?.email) {
        return (
          <div className="u-display-flex u-flex-direction-column u-gap-2px">
            <Link href={`/dashboard/membership/${m.id}`} className="clickable u-font-weight-500">{info.name || info.email}</Link>
            {info.name && info.email && <span className="text-mono-sm u-color-var-muted u-font-size-var-text-xs">{info.email}</span>}
          </div>
        );
      }
      return <Link href={`/dashboard/membership/${m.id}`} className="clickable text-mono-sm">{m.user_id.slice(0, 16)}</Link>;
    } },
    {
      key: "role", header: "Role",
      render: (m) => (
        <select className="select u-max-width-150px" aria-label="Member role" value={m.role} onChange={(e) => updateRole(m.id, e.target.value)}>
          {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      ),
    },
    { key: "status", header: "Status", render: (m) => <Badge variant={STATUS_VARIANT[m.status] ?? "default"}>{m.status}</Badge> },
    { key: "actions", header: "Actions", className: "actions-cell", render: (m) => <button className="btn btn-secondary btn-sm u-white-space-nowrap" onClick={() => toggleStatus(m.id, m.status)}>{m.status === "active" ? "Suspend" : "Activate"}</button> },
  ];

  if (loading) return (
    <div className="dashboard-page">
      <PageHeader eyebrow="Settings" title="Membership" description="Manage who belongs to this agency, their role and their status." />
      <Skeleton variant="text" count={4} />
    </div>
  );

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Settings"
        title="Membership"
        description="Manage who belongs to this agency, their role and their status."
      />

      <FilterBar meta={`${filtered.length} total`}>
        <input className="input u-min-width-200px" type="search" aria-label="Search members" placeholder="Search members..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
      </FilterBar>

      <div className="split u-gap-var-space-6 u-flex-wrap-wrap">
        <div className="u-flex-2 u-min-width-320px">
          <DataTable
            columns={columns}
            data={paginated}
            emptyTitle={members.length === 0 ? "No members yet" : "No matching members"}
            emptyMessage={members.length === 0 ? "No members yet. Invite via user ID on the right." : `No members match "${debouncedQ}".`}
            emptyIcon={<Users size={22} strokeWidth={2} />}
            page={page}
            totalPages={totalPages}
            total={filtered.length}
            onPageChange={setPage}
            sortBy="user_id"
            order="asc"
            onSort={() => {}}
          />
        </div>
        <form onSubmit={handleInvite} className="card card--spacious u-flex-1 u-min-width-280px" aria-label="Invite member">
          <SectionHeader
            title="Invite member"
            description="Add a user to this agency by ID. Find IDs in Admin → Users."
          />
          <div className="stack u-gap-var-space-4 u-margin-top-var-space-1">
            <div className="form-group">
              <label className="form-label" htmlFor="invite-user-id">User ID</label>
              <input id="invite-user-id" className="input" placeholder="User ID (from Users table)" value={inviteUserId} onChange={(e) => setInviteUserId(e.target.value)} required />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="invite-role">Role</label>
              <select id="invite-role" className="select" value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <button className="btn btn-primary u-width-100 u-justify-content-center" type="submit" disabled={inviting || !inviteUserId.trim()}>{inviting ? "..." : "Send invite"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function MembershipPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text" /></div>}>
      <MembershipInner />
    </Suspense>
  );
}
