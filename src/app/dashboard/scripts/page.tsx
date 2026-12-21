"use client";

import { Suspense, useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { FileText } from "lucide-react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { showToast } from "@/lib/use-toast";
import EmptyState from "@/components/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { Badge } from "@/components/ui/badge";

interface Script {
  id: string;
  title: string;
  category: string;
  tags: string[];
  created_at: string;
}
const PAGE_SIZE = 10;

function ScriptsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";
  const initialCat = searchParams.get("category") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [scripts, setScripts] = useState<Script[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState(initialCat);
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [page, setPage] = useState(initialPage);
  const hasMounted = useRef(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fetchScripts = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (category) params.set("category", category);
    if (debouncedQ) params.set("search", debouncedQ);
    const res = await fetch(`/api/v1/scripts?${params}`);
    if (res.ok) {
      const body = await res.json();
      setScripts(body.data ?? []);
    }
    setLoading(false);
  }, [category, debouncedQ]);

  // Publishers don't get scripts (removed from their nav): resolve the role
  // first and skip the list fetch for them — otherwise every direct visit
  // fires doomed 403s before the bounce below kicks in.
  const [isPublisher, setIsPublisher] = useState<boolean | null>(null);
  useEffect(() => {
    fetch("/api/v1/me").then(async (res) => {
      if (!res.ok) { setIsPublisher(false); return; }
      const body = await res.json();
      setIsPublisher(body.data?.user?.role === "publisher");
      setIsAdmin(body.data?.user?.role === "admin");
    }).catch(() => setIsPublisher(false));
  }, []);
  useEffect(() => {
    if (isPublisher === null || isPublisher) return;
    fetchScripts();
  }, [fetchScripts, isPublisher]);

  // Bounce direct publisher visitors back to the portal instead of rendering
  // agent content.
  useEffect(() => {
    if (isPublisher) router.replace("/dashboard/publisher");
  }, [isPublisher, router]);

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
    if (category) p.set("category", category);
    if (page > 1) p.set("page", String(page));
    const qs = p.toString();
    if (qs === searchParams.toString()) return;
    router.replace(qs ? `?${qs}` : "?", { scroll: false });
  }, [debouncedQ, category, page, router, searchParams]);

  const categories = useMemo(() => [...new Set(scripts.map((s) => s.category))].filter(Boolean) as string[], [scripts]);

  const filtered = useMemo(() => {
    if (!debouncedQ) return scripts;
    const q = debouncedQ;
    return scripts.filter((s) => s.title.toLowerCase().includes(q) || s.category.toLowerCase().includes(q) || s.tags.join(" ").toLowerCase().includes(q));
  }, [scripts, debouncedQ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);

  async function handleDelete(s: Script) {
    if (!confirm(`Delete script "${s.title}"? It will disappear from every agent library.`)) return;
    setDeletingId(s.id);
    try {
      const res = await fetch(`/api/v1/scripts/${s.id}`, { method: "DELETE" });
      if (res.ok) {
        setScripts((prev) => prev.filter((x) => x.id !== s.id));
        showToast("Script deleted", "success");
      } else {
        const body = await res.json().catch(() => ({}));
        showToast(body.message ?? "Failed to delete script", "error");
      }
    } catch {
      showToast("Network error deleting script", "error");
    }
    setDeletingId(null);
  }

  const columns: Column<Script>[] = [
    { key: "title", header: "Title", render: (s) => <Link href={`/dashboard/scripts/${s.id}`} className="clickable u-font-weight-500">{s.title}</Link> },
    { key: "category", header: "Category", render: (s) => <Badge variant="info">{s.category}</Badge> },
    { key: "tags", header: "Tags", render: (s) => <span className="text-mono-sm">{s.tags.slice(0, 3).join(", ") || "—"}</span> },
    { key: "created_at", header: "Created", nowrap: true, render: (s) => <span className="text-mono-sm">{new Date(s.created_at).toLocaleDateString()}</span> },
    ...(isAdmin ? [{
      key: "actions", header: "", className: "actions-cell",
      render: (s: Script) => (
        <button className="btn btn-ghost btn-sm u-padding-6px-8px u-line-height-1 u-color-var-danger" aria-label={`Delete ${s.title}`} title="Delete script"
          disabled={deletingId === s.id}
          onClick={() => handleDelete(s)}>
          {deletingId === s.id ? "…" : "×"}
        </button>
      ),
    } as Column<Script>] : []),
  ];

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Resources"
        title="Scripts"
        description="Call scripts your team can open in the softphone — placeholders auto-fill during live calls."
        actions={<Link href="/dashboard/scripts/new" className="btn btn-primary u-white-space-nowrap">+ New Script</Link>}
      />
      <FilterBar
        meta={`${filtered.length} scripts`}
        actions={category ? <button className="btn btn-ghost btn-sm" onClick={() => setCategory("")}>Clear</button> : undefined}
      >
        <input className="input u-min-width-200px" type="search" aria-label="Search scripts" placeholder="Search scripts..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        <select className="select u-max-width-180px" aria-label="Filter by category" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}>
            <option value="">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
      </FilterBar>
      {loading ? (
        <div className="stack u-gap-var-space-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
      ) : filtered.length === 0 ? (
        scripts.length === 0 ? (
          <EmptyState
            icon={<FileText size={22} strokeWidth={2} />}
            title="No scripts yet"
            message="Create your first Final Expense script. Use chips like [Your Name] [State] [Beneficiary Name] — they auto-fill during calls."
            action={{ label: "Create your sales script", href: "/dashboard/scripts/new" }}
          >
            <p className="text-mono-sm u-margin-top-var-space-3 u-color-var-muted u-font-size-var-text-xs">Placeholders: [Your Name] · [Phone Number] · [NPN Number] · [State] · [Beneficiary Name]</p>
          </EmptyState>
        ) : (
          <EmptyState
            compact
            icon={<FileText size={22} strokeWidth={2} />}
            title="No matching scripts"
            message={`No scripts match "${debouncedQ}".`}
            action={{ label: "Clear filters", onClick: () => { setSearchInput(""); setCategory(""); } }}
          />
        )
      ) : (
        <DataTable
            columns={columns}
            data={paginated}
            emptyMessage="No scripts"
            emptyTitle="No scripts"
            emptyIcon={<FileText size={22} strokeWidth={2} />}
            page={page}
            totalPages={totalPages}
            total={filtered.length}
            onPageChange={setPage}
            sortBy="title"
            order="asc"
            onSort={() => {}}
          />
      )}
    </div>
  );
}

export default function ScriptsPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text" /></div>}>
      <ScriptsInner />
    </Suspense>
  );
}
