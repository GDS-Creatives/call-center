"use client";

import { Suspense, useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { LifeBuoy } from "lucide-react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { showToast } from "@/lib/use-toast";
import EmptyState from "@/components/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { Badge, statusVariant, type BadgeVariant } from "@/components/ui/badge";

interface Reply { id: string; body: string; author_membership_id: string; created_at: string; }
interface Ticket {
  id: string;
  subject: string;
  status: string;
  priority: string;
  created_at: string;
  requester_membership_id: string;
}

const STATUS_COLORS: Record<string, BadgeVariant> = {
  open: "warning", in_progress: "info", resolved: "success", closed: "neutral",
};
const PRIORITY_COLORS: Record<string, BadgeVariant> = {
  low: "neutral", normal: "info", high: "warning", urgent: "danger",
};
const PAGE_SIZE = 10;

function SupportInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";
  const initialStatus = searchParams.get("status") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [subject, setSubject] = useState("");
  const [priority, setPriority] = useState("normal");
  const [creating, setCreating] = useState(false);
  const [active, setActive] = useState<Ticket & { replies?: Reply[] } | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replying, setReplying] = useState(false);
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [page, setPage] = useState(initialPage);
  const hasMounted = useRef(false);

  const refresh = useCallback(() => {
    fetch("/api/v1/support/tickets?mine=1").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setTickets(body.data ?? []);
      }
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  useEffect(refresh, [refresh]);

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
    if (statusFilter) p.set("status", statusFilter);
    if (page > 1) p.set("page", String(page));
    const qs = p.toString();
    if (qs === searchParams.toString()) return;
    router.replace(qs ? `?${qs}` : "?", { scroll: false });
  }, [debouncedQ, statusFilter, page, router, searchParams]);

  async function openTicket(id: string) {
    const res = await fetch(`/api/v1/support/tickets/${id}`);
    if (res.ok) {
      const body = await res.json();
      setActive(body.data);
      setReplyText("");
    }
  }

  async function createTicket() {
    if (!subject.trim()) return;
    setCreating(true);
    try {
      const res = await fetch("/api/v1/support/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject, priority }),
      });
      const body = await res.json();
      if (res.ok) {
        setTickets((prev) => [body.data, ...prev]);
        setSubject("");
        showToast("Ticket created", "success");
      } else showToast(body.message ?? "Failed", "error");
    } catch { showToast("Network error", "error"); }
    setCreating(false);
  }

  async function sendReply() {
    if (!active || !replyText.trim()) return;
    setReplying(true);
    try {
      const res = await fetch(`/api/v1/support/tickets/${active.id}/replies`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: replyText }),
      });
      if (res.ok) {
        const body = await res.json();
        setActive(body.data ?? active);
        setReplyText("");
        refresh();
        showToast("Reply sent", "success");
      } else showToast("Failed to send reply", "error");
    } catch { showToast("Network error", "error"); }
    setReplying(false);
  }

  const filtered = useMemo(() => {
    let rows = tickets;
    if (statusFilter) rows = rows.filter((t) => t.status === statusFilter);
    if (debouncedQ) {
      const q = debouncedQ;
      rows = rows.filter((t) => t.subject.toLowerCase().includes(q) || t.status.toLowerCase().includes(q) || t.priority.toLowerCase().includes(q));
    }
    return rows;
  }, [tickets, debouncedQ, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);

  const columns: Column<Ticket>[] = [
    { key: "subject", header: "Subject", render: (t) => <span className="clickable u-font-weight-500 u-cursor-pointer" onClick={() => openTicket(t.id)}>{t.subject}</span> },
    { key: "status", header: "Status", render: (t) => <Badge variant={STATUS_COLORS[t.status] ?? statusVariant(t.status)}>{t.status}</Badge> },
    { key: "priority", header: "Priority", render: (t) => <Badge variant={PRIORITY_COLORS[t.priority] ?? "neutral"}>{t.priority}</Badge> },
    { key: "created_at", header: "Opened", nowrap: true, render: (t) => <span className="text-mono-sm u-white-space-nowrap">{new Date(t.created_at).toLocaleDateString()}</span> },
    { key: "actions", header: "", className: "actions-cell", render: (t) => <button className="btn btn-sm btn-secondary u-white-space-nowrap" onClick={() => openTicket(t.id)}>Open</button> },
  ];

  if (loading) return <div className="dashboard-page"><div className="stack u-gap-var-space-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div></div>;

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Account"
        title="Support"
        description="Raise a ticket and follow the thread — our team replies in the ticket below."
        actions={
          <Link href="/dashboard/feature-requests" className="btn btn-ghost btn-sm">
            Feature Requests →
          </Link>
        }
      />

      <FilterBar
        meta={`${filtered.length} ticket${filtered.length === 1 ? "" : "s"}`}
        actions={
          <input className="input u-min-width-180px" type="search" aria-label="Search tickets" placeholder="Search tickets..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        }
      >
        <select className="select u-max-width-170px" aria-label="Filter by status" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          <option value="open">Open</option>
          <option value="in_progress">In progress</option>
          <option value="resolved">Resolved</option>
          <option value="closed">Closed</option>
        </select>
      </FilterBar>

      <section className="card card--form" aria-label="New ticket">
        <SectionHeader
          title="New ticket"
          description="Describe your issue and set priority — our team will respond in the ticket thread."
        />
        <div className="u-display-flex u-gap-var-space-3 u-flex-wrap-wrap u-align-items-center">
          <input className="input u-flex-1 u-min-width-220px" aria-label="Ticket subject" placeholder="What do you need help with?" value={subject} onChange={(e) => setSubject(e.target.value)} />
          <select className="select u-max-width-140px" aria-label="Ticket priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
          <button className="btn btn-primary btn-sm u-white-space-nowrap" onClick={createTicket} disabled={creating || !subject.trim()}>
            {creating ? "Creating..." : "Submit ticket"}
          </button>
        </div>
      </section>

      <div className="split u-gap-1-5rem u-align-items-flex-start u-flex-wrap-wrap">
        <section className="card u-flex-1 u-min-width-320px u-display-flex u-flex-direction-column u-gap-var-space-3" aria-label="My tickets">
          <SectionHeader title={`My tickets (${filtered.length})`} description="Newest first — click a subject or Open to read the thread." />
          {filtered.length === 0 ? (
            <EmptyState
              compact
              icon={<LifeBuoy size={22} strokeWidth={2} />}
              title={tickets.length === 0 ? "No tickets yet" : "No matching tickets"}
              message={tickets.length === 0 ? "Create one above and our team will respond." : `No tickets match "${debouncedQ}".`}
              action={tickets.length === 0 ? undefined : { label: "Clear filters", onClick: () => { setSearchInput(""); setStatusFilter(""); } }}
            />
          ) : (
            <DataTable
              columns={columns}
              data={paginated}
              emptyMessage="No tickets"
              emptyTitle="No tickets"
              emptyIcon={<LifeBuoy size={22} strokeWidth={2} />}
              page={page}
              totalPages={totalPages}
              total={filtered.length}
              onPageChange={setPage}
              sortBy="created_at"
              order="desc"
              onSort={() => {}}
            />
          )}
        </section>
        {active && (
          <section className="card card--form u-flex-1 u-min-width-320px" aria-label="Ticket thread">
            <SectionHeader
              title={active.subject}
              description={`${active.status} · ${active.priority} · ${new Date(active.created_at).toLocaleString()}`}
              actions={<button className="btn btn-ghost btn-sm u-white-space-nowrap" onClick={() => setActive(null)}>Close</button>}
            />
            <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-max-height-360px u-overflow-y-auto u-padding-right-var-space-1">
              {(active.replies ?? []).map((r) => (
                <div key={r.id} className="ticket-reply">
                  <p className="u-font-size-var-text-xs u-margin-0">{r.body}</p>
                  <small className="text-mono-sm u-font-size-var-text-xs u-color-var-muted">{new Date(r.created_at).toLocaleString()}</small>
                </div>
              ))}
              {(active.replies ?? []).length === 0 && <p className="text-muted u-font-size-var-text-xs">No replies yet.</p>}
            </div>
            <div className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap">
              <input className="input u-flex-1 u-min-width-200px" aria-label="Reply" placeholder="Write a reply..." value={replyText} onChange={(e) => setReplyText(e.target.value)} />
              <button className="btn btn-primary btn-sm u-white-space-nowrap" onClick={sendReply} disabled={replying || !replyText.trim()}>{replying ? "..." : "Reply"}</button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

export default function SupportPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text" /></div>}>
      <SupportInner />
    </Suspense>
  );
}
