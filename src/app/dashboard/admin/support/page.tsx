"use client";

import { Suspense, useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { showToast } from "@/lib/use-toast";
import { PageHeader } from "@/components/ui/page-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { LifeBuoy } from "lucide-react";

interface Reply {
  id: string;
  body: string;
  author_membership_id: string;
  created_at: string;
}
interface Ticket {
  id: string;
  subject: string;
  status: string;
  priority: string;
  created_at: string;
  requester_membership_id: string;
}

const STATUS_VARIANTS: Record<string, BadgeVariant> = {
  open: "warning",
  in_progress: "info",
  resolved: "success",
  closed: "neutral",
};

const PRIORITY_VARIANTS: Record<string, BadgeVariant> = {
  low: "neutral",
  normal: "info",
  high: "warning",
  urgent: "danger",
};

const PAGE_SIZE = 10;

function AdminSupportInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialStatus = searchParams.get("status") ?? "";
  const initialQ = searchParams.get("q") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<(Ticket & { replies?: Reply[] }) | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replying, setReplying] = useState(false);
  const [statusFilter, setStatusFilter] = useState(initialStatus);

  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [page, setPage] = useState(initialPage);
  const hasMounted = useRef(false);

  const refresh = useCallback(() => {
    fetch(`/api/v1/support/tickets${statusFilter ? `?status=${statusFilter}` : ""}`)
      .then(async (res) => {
        if (res.ok) {
          const body = await res.json();
          setTickets(body.data ?? []);
        }
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [statusFilter]);

  useEffect(refresh, [refresh]);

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

  // URL sync ?q=&status=&page
  useEffect(() => {
    if (!hasMounted.current) {
      hasMounted.current = true;
      return;
    }
    const params = new URLSearchParams();
    if (statusFilter) params.set("status", statusFilter);
    if (debouncedQ) params.set("q", debouncedQ);
    if (page > 1) params.set("page", String(page));
    const qs = params.toString();
    if (qs === searchParams.toString()) return;
    router.replace(qs ? `?${qs}` : "?", { scroll: false });
  }, [statusFilter, debouncedQ, page, router, searchParams]);

  async function openTicket(id: string) {
    const res = await fetch(`/api/v1/support/tickets/${id}`);
    if (res.ok) {
      const body = await res.json();
      setActive(body.data);
      setReplyText("");
    }
  }

  async function setStatus(id: string, status: string) {
    if (!confirm(`Change ticket status to "${status}"?`)) return;
    try {
      const res = await fetch(`/api/v1/support/tickets/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const body = await res.json();
      if (res.ok) {
        showToast(`Status -> ${status}`, "success");
        refresh();
        if (active && active.id === id) {
          // Update active ticket status optimistically
          setActive((prev) => (prev ? { ...prev, status } : prev));
        }
      } else {
        showToast(body.message ?? "Failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
  }

  async function sendReply() {
    if (!active || !replyText.trim()) return;
    setReplying(true);
    try {
      const res = await fetch(`/api/v1/support/tickets/${active.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: replyText.trim() }),
      });
      if (res.ok) {
        setReplyText("");
        openTicket(active.id);
        showToast("Reply sent", "success");
      } else {
        showToast("Failed to send reply", "error");
      }
    } finally {
      setReplying(false);
    }
  }

  const filtered = useMemo(() => {
    if (!debouncedQ) return tickets;
    const q = debouncedQ.toLowerCase();
    return tickets.filter((t) => t.subject.toLowerCase().includes(q) || t.status.toLowerCase().includes(q) || t.priority.toLowerCase().includes(q));
  }, [tickets, debouncedQ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  const columns: Column<Ticket>[] = [
    {
      key: "subject",
      header: "Subject",
      render: (t) => (
        <button
          type="button"
          className="u-background-none u-border-0 u-padding-0 u-cursor-pointer u-text-align-left u-font-weight-500 clickable"
          onClick={() => openTicket(t.id)}
          title={t.subject}
        >
          {t.subject}
        </button>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (t) => <Badge variant={STATUS_VARIANTS[t.status] ?? "neutral"}>{t.status}</Badge>,
    },
    {
      key: "priority",
      header: "Priority",
      render: (t) => <Badge variant={PRIORITY_VARIANTS[t.priority] ?? "neutral"}>{t.priority}</Badge>,
    },
    {
      key: "created_at",
      header: "Created",
      nowrap: true,
      render: (t) => <span className="text-mono-sm">{new Date(t.created_at).toLocaleDateString()}</span>,
    },
    {
      key: "actions",
      header: "Actions",
      render: (t) => (
        <div className="u-display-flex u-gap-var-space-1 u-flex-wrap-wrap">
          <button className="btn btn-sm" onClick={() => setStatus(t.id, "in_progress")} disabled={t.status === "in_progress" || t.status === "resolved" || t.status === "closed"} title={t.status !== "open" ? "Only open tickets can be started" : undefined}>
            Start
          </button>
          <button className="btn btn-sm" onClick={() => setStatus(t.id, "resolved")} disabled={t.status === "resolved" || t.status === "closed"} title={t.status === "closed" ? "Closed tickets cannot be resolved" : undefined}>
            Resolve
          </button>
          <button className="btn btn-sm" onClick={() => setStatus(t.id, "closed")} disabled={t.status === "closed"}>
            Close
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
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="skeleton skeleton-text" />
          ))}
        </div>
      </div>
    );

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Support"
        title="Support Queue"
        description="Every member ticket in one queue — open a ticket to read the thread and reply, or change its status inline."
        actions={
          <>
            <Link href="/dashboard/feature-requests" className="btn btn-ghost btn-sm">
              Feature Requests →
            </Link>
            <Badge variant="neutral">{filtered.length} tickets</Badge>
          </>
        }
      />

      <FilterBar
        meta={`${filtered.length} result(s)${filtered.length > PAGE_SIZE ? ` — page ${safePage}/${totalPages}` : ""}`}
        actions={
          searchInput ? (
            <button className="btn btn-sm btn-ghost" onClick={() => setSearchInput("")}>Clear search</button>
          ) : undefined
        }
      >
        <select
          className="input u-max-width-160px"
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All statuses</option>
          <option value="open">Open</option>
          <option value="in_progress">In progress</option>
          <option value="resolved">Resolved</option>
          <option value="closed">Closed</option>
        </select>
        <div className="u-position-relative u-flex-1-1-220px u-max-width-340px">
          <input
            className="input"
            placeholder="Search subject…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search tickets"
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

      <div className="split">
        <div className="card u-flex-1 u-min-width-320px">
          <SectionHeader title="Tickets" description="Click a subject to open the thread." />
          {filtered.length === 0 ? (
            <EmptyState
              compact
              icon={<LifeBuoy size={22} aria-hidden />}
              title={debouncedQ ? "No matching tickets" : "No tickets yet"}
              message={debouncedQ ? `No tickets match “${debouncedQ}”.` : "No tickets match."}
              action={debouncedQ ? { label: "Clear search", onClick: () => setSearchInput("") } : undefined}
            />
          ) : (
            <div className="u-margin-top-var-space-3">
              <DataTable
                columns={columns}
                data={paged}
                loading={false}
                emptyTitle="No tickets yet"
                emptyIcon={<LifeBuoy size={22} aria-hidden />}
                emptyMessage={debouncedQ ? `No tickets match “${debouncedQ}”.` : "No tickets match."}
                page={safePage}
                totalPages={totalPages}
                total={filtered.length}
                onPageChange={(p) => setPage(p)}
                sortBy=""
                order="desc"
                onSort={() => {}}
                ariaLabel="Support tickets"
              />
            </div>
          )}
        </div>

        {active && (
          <div className="card u-flex-1-2 u-min-width-320px u-position-relative">
            <SectionHeader
              title={active.subject}
              actions={
                <button
                  className="btn btn-ghost btn-sm u-flex-shrink-0"
                  onClick={() => setActive(null)}
                  aria-label="Close detail"
                >
                  ✕
                </button>
              }
            />
            <div className="u-display-flex u-gap-var-space-2 u-margin-top-var-space-2 u-flex-wrap-wrap">
              <Badge variant={STATUS_VARIANTS[active.status] ?? "neutral"}>{active.status}</Badge>
              <Badge variant={PRIORITY_VARIANTS[active.priority] ?? "neutral"}>{active.priority}</Badge>
              <span className="text-mono-sm u-font-size-var-text-xs u-color-var-muted u-align-self-center">
                {new Date(active.created_at).toLocaleString()}
              </span>
            </div>
            <div className="stack u-gap-var-space-2 u-margin-top-var-space-3 u-max-height-360px u-overflow-auto">
              {active.replies?.length === 0 && <p className="text-muted u-font-size-var-text-xs">No replies yet.</p>}
              {active.replies?.map((r) => (
                <div key={r.id} className="u-border-1px-solid-var-line u-border-radius-8px u-padding-10px">
                  <p className="u-font-size-var-text-xs u-white-space-pre-wrap u-margin-0">{r.body}</p>
                  <p className="text-mono-sm u-font-size-var-text-xs u-margin-top-6px">
                    {new Date(r.created_at).toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
            <div className="u-display-flex u-gap-var-space-2 u-align-items-flex-end u-margin-top-var-space-3">
              <textarea
                className="textarea u-flex-1"
                placeholder="Reply… (Ctrl+Enter to send)"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    sendReply();
                  }
                }}
                rows={3}
                aria-label="Reply to ticket"
                autoFocus
              />
              <button className="btn btn-primary btn-sm u-align-self-flex-end u-height-36px" onClick={sendReply} disabled={replying || !replyText.trim()}>
                {replying ? "Sending..." : "Send"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AdminSupportPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text u-height-18px u-width-200px" /></div>}>
      <AdminSupportInner />
    </Suspense>
  );
}
