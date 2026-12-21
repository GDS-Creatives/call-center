"use client";

import { Suspense, useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Bell } from "lucide-react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { showToast } from "@/lib/use-toast";
import { useSocket } from "@/lib/use-socket";
import EmptyState from "@/components/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { Badge, type BadgeVariant } from "@/components/ui/badge";

interface Notification {
  id: string;
  topic: string;
  payload: Record<string, unknown>;
  occurred_at: string;
  dispatched_at: string | null;
}
const PAGE_SIZE = 10;
const TOPIC_COLORS: Record<string, BadgeVariant> = {
  "call.new": "info",
  "call.ended": "success",
  "lead.assigned": "warning",
  "support.new": "warning",
  "support.reply": "info",
  default: "neutral",
};

function NotificationsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [membershipId, setMembershipId] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [page, setPage] = useState(initialPage);
  const hasMounted = useRef(false);

  useEffect(() => {
    fetch("/api/v1/me").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setMembershipId(body.data.membership?.id ?? null);
      }
    }).catch(() => {});
  }, []);

  const { socket } = useSocket(membershipId);

  const refresh = () => {
    fetch("/api/v1/notifications").then(async (res) => {
      if (res.ok) { const b = await res.json(); setNotifications(b.data ?? []); }
      setLoading(false);
    });
  };

  useEffect(refresh, []);

  useEffect(() => {
    if (!socket) return;
    const handler = () => {
      refresh();
      showToast("New notification", "info");
    };
    socket.on("notification:new", handler);
    return () => { socket.off("notification:new", handler); };
  }, [socket]);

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

  const markRead = useCallback(async (id: string) => {
    const res = await fetch(`/api/v1/notifications/${id}`, { method: "PATCH" });
    if (res.ok) {
      setNotifications((prev) => prev.map((n) => n.id === id ? { ...n, dispatched_at: new Date().toISOString() } : n));
      showToast("Notification marked as read", "success");
    }
  }, []);

  async function markAllRead() {
    try {
      const res = await fetch("/api/v1/notifications/mark-all-read", { method: "POST" });
      if (res.ok) {
        setNotifications((prev) => prev.map((n) => ({ ...n, dispatched_at: new Date().toISOString() })));
        showToast("All notifications marked as read", "success");
      }
    } catch {}
  }

  const filtered = useMemo(() => {
    if (!debouncedQ) return notifications;
    const q = debouncedQ;
    return notifications.filter((n) => n.topic.toLowerCase().includes(q) || JSON.stringify(n.payload).toLowerCase().includes(q));
  }, [notifications, debouncedQ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);
  const unread = filtered.filter((n) => !n.dispatched_at).length;

  // Memoized so DataTable doesn't re-render every row on each keystroke/socket tick.
  // No raw Payload column — users get a human Message instead (topic +
  // message); search still matches payload internals invisibly.
  const columns: Column<Notification>[] = useMemo(() => [
    { key: "topic", header: "Topic", render: (n) => <Badge variant={TOPIC_COLORS[n.topic] ?? TOPIC_COLORS.default}>{n.topic}</Badge> },
    { key: "message", header: "Message", render: (n) => <span className="u-font-size-var-text-xs u-max-width-420px u-overflow-hidden u-text-overflow-ellipsis u-display-inline-block u-white-space-nowrap" title={typeof n.payload?.message === "string" ? n.payload.message as string : n.topic}>{typeof n.payload?.message === "string" && (n.payload.message as string) ? n.payload.message as string : n.topic}</span> },
    { key: "occurred_at", header: "When", nowrap: true, render: (n) => <time className="text-mono-sm u-font-size-var-text-xs u-color-var-muted u-white-space-nowrap">{new Date(n.occurred_at).toLocaleString()}</time> },
    { key: "dispatched_at", header: "Status", render: (n) => !n.dispatched_at ? <Badge variant="info" dot>Unread</Badge> : <Badge variant="neutral">read</Badge> },
    { key: "actions", header: "", className: "actions-cell", render: (n) => !n.dispatched_at ? <button className="btn btn-sm btn-secondary u-white-space-nowrap" onClick={() => markRead(n.id)}>Mark read</button> : null },
  ], [markRead]);

  if (loading) return <div className="dashboard-page"><div className="stack u-gap-var-space-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div></div>;

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Account"
        title="Notifications"
        description="Call, lead and system alerts for your account — newest first."
        actions={unread > 0 ? <button className="btn btn-secondary btn-sm u-white-space-nowrap" onClick={markAllRead}>Mark all read</button> : undefined}
      />
      <FilterBar meta={`${unread} unread · ${filtered.length} total`}>
        <input className="input u-min-width-200px" type="search" aria-label="Search notifications" placeholder="Search notifications..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
      </FilterBar>
      {notifications.length === 0 ? (
        <EmptyState
          icon={<Bell size={22} strokeWidth={2} />}
          title="No notifications yet"
          message="You'll see calls, leads and system alerts here."
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          compact
          icon={<Bell size={22} strokeWidth={2} />}
          title="No matching notifications"
          message={`No notifications match “${debouncedQ}”.`}
          action={{ label: "Clear search", onClick: () => setSearchInput("") }}
        />
      ) : (
        <DataTable
            columns={columns}
            data={paginated}
            emptyMessage="No notifications"
            emptyTitle="No notifications"
            emptyIcon={<Bell size={22} strokeWidth={2} />}
            page={page}
            totalPages={totalPages}
            total={filtered.length}
            onPageChange={setPage}
            sortBy="occurred_at"
            order="desc"
            onSort={() => {}}
          />
      )}
    </div>
  );
}

export default function NotificationsPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text" /></div>}>
      <NotificationsInner />
    </Suspense>
  );
}
