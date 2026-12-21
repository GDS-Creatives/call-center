"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { Receipt } from "lucide-react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { Badge, statusVariant } from "@/components/ui/badge";

interface Invoice {
  id: string;
  call_id: string | null;
  total_cents: number;
  currency: string;
  status: string;
  created_at: string;
}

export default function InvoicesPage() {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState("");

  const fetchInvoices = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), limit: "25" });
    if (statusFilter) params.set("status", statusFilter);
    const res = await fetch(`/api/v1/invoices?${params}`);
    if (res.ok) {
      const body = await res.json();
      setInvoices(body.data);
      setTotalPages(body.pagination.totalPages);
      setTotal(body.pagination.total);
    }
    setLoading(false);
  }, [page, statusFilter]);

  useEffect(() => { fetchInvoices(); }, [fetchInvoices]);

  const columns: Column<Invoice>[] = [
    { key: "created_at", header: "Date", nowrap: true, render: (inv) => <span className="text-mono-sm">{new Date(inv.created_at).toLocaleDateString()}</span> },
    { key: "id", header: "Invoice", nowrap: true, render: (inv) => <Link href={`/dashboard/wallet/invoices/${inv.id}`} className="clickable">{inv.id.slice(0, 8)}</Link> },
    { key: "call_id", header: "Call", nowrap: true, render: (inv) => <span className="text-mono-sm">{inv.call_id ? inv.call_id.slice(0, 8) : "—"}</span> },
    { key: "total_cents", header: "Amount", nowrap: true, align: "right", render: (inv) => <span className="text-mono-sm">${(inv.total_cents / 100).toFixed(2)} {inv.currency}</span> },
    {
      key: "status", header: "Status",
      render: (inv) => <Badge variant={statusVariant(inv.status)}>{inv.status}</Badge>,
    },
  ];

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Finance"
        title="Invoices"
        description="Every invoice raised on this account — open one for the full breakdown."
        actions={<Link href="/dashboard/wallet" className="btn btn-ghost btn-sm">← Back to wallet</Link>}
      />
      <FilterBar meta={`${total} total`}>
        <select className="select u-max-width-180px" aria-label="Filter by status" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          <option value="pending">Pending</option>
          <option value="paid">Paid</option>
          <option value="cancelled">Cancelled</option>
          <option value="disputed">Disputed</option>
        </select>
      </FilterBar>
      <DataTable
        columns={columns}
        data={invoices}
        loading={loading}
        emptyMessage="No invoices found."
        emptyTitle="No invoices"
        emptyIcon={<Receipt size={22} strokeWidth={2} />}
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
