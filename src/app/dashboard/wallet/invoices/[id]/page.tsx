"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { Badge, statusVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";

interface InvoiceDetail {
  id: string;
  call_id: string | null;
  total_cents: number;
  currency: string;
  status: string;
  created_at: string;
}

export default function InvoiceDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/v1/invoices/${id}`).then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setInvoice(body.data);
      }
      setLoading(false);
    });
  }, [id]);

  if (loading) return (
    <div className="dashboard-page">
      <div className="stack u-gap-var-space-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
    </div>
  );

  if (!invoice) return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Finance"
        title="Invoice not found"
        description="This invoice does not exist or you do not have access to it."
        actions={<button className="btn btn-secondary btn-sm" onClick={() => router.push("/dashboard/wallet/invoices")}>Back to invoices</button>}
      />
      <EmptyState
        icon={<span aria-hidden>?</span>}
        title="Nothing to show"
        message="The invoice may have been removed. Go back to the invoice list and pick another one."
      />
    </div>
  );

  function formatCents(cents: number) {
    return `$${(cents / 100).toFixed(2)}`;
  }

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Finance"
        title={`Invoice ${invoice.id.slice(0, 8)}`}
        description={`Issued ${new Date(invoice.created_at).toLocaleDateString()} · ${invoice.currency}`}
        actions={<button className="btn btn-ghost btn-sm" onClick={() => router.push("/dashboard/wallet/invoices")}>← Back</button>}
      />
      <div className="card u-max-width-480px">
        <dl className="data-list">
          <dt>Invoice ID</dt><dd className="text-mono-sm">{invoice.id}</dd>
          <dt>Status</dt><dd><Badge variant={statusVariant(invoice.status)}>{invoice.status}</Badge></dd>
          <dt>Amount</dt><dd className="text-mono-sm u-font-size-24px">{formatCents(invoice.total_cents)} {invoice.currency}</dd>
          <dt>Call</dt><dd className="text-mono-sm">{invoice.call_id ?? "—"}</dd>
          <dt>Created</dt><dd className="text-mono-sm">{new Date(invoice.created_at).toLocaleString()}</dd>
        </dl>
      </div>
    </div>
  );
}
