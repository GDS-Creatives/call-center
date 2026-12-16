"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { showToast } from "@/lib/use-toast";

interface Product {
  id: string;
  name: string;
  slug: string;
  active: boolean;
  visibility?: string | null;
  sort: number;
  created_at: string;
}

const DEFAULT_PRODUCTS: Array<{ name: string; slug: string; sort: number }> = [
  { name: "Final Expense", slug: "final_expense", sort: 1 },
  { name: "Medicare", slug: "medicare", sort: 2 },
  { name: "ACA", slug: "aca", sort: 3 },
];

const PAGE_SIZE = 10;

export default function AdminProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  const fetchProducts = useCallback(async () => {
    const res = await fetch("/api/v1/skills");
    if (res.ok) {
      const body = await res.json();
      const rows: Product[] = body.data ?? [];
      // Ensure the 3 default products exist
      const existing = new Set(rows.map((p) => p.slug));
      const missing = DEFAULT_PRODUCTS.filter((p) => !existing.has(p.slug));
      if (missing.length > 0) {
        // Create missing defaults
        for (const p of missing) {
          try {
            const cres = await fetch("/api/v1/skills", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ name: p.name, sort: p.sort }),
            });
            if (cres.ok) {
              const cbody = await cres.json();
              rows.push(cbody.data);
            }
          } catch { /* best effort */ }
        }
        setProducts(rows);
        return;
      }
      setProducts(rows.sort((a, b) => a.sort - b.sort));
    }
    setLoading(false);
  }, []);

  useEffect(() => { fetchProducts(); }, [fetchProducts]);

  async function toggleActive(product: Product) {
    const res = await fetch(`/api/v1/skills/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !product.active }),
    });
    if (res.ok) {
      const body = await res.json();
      setProducts((prev) => prev.map((p) => (p.id === product.id ? body.data : p)));
      showToast(product.active ? "Product disabled" : "Product enabled", "success");
    } else {
      showToast("Failed to update product", "error");
    }
  }

  async function toggleVisibility(product: Product) {
    const next = (product.visibility ?? "default") === "exclusive" ? "default" : "exclusive";
    const res = await fetch(`/api/v1/skills/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visibility: next }),
    });
    if (res.ok) {
      const body = await res.json();
      setProducts((prev) => prev.map((p) => (p.id === product.id ? body.data : p)));
      showToast(next === "exclusive" ? "Product hidden from agents" : "Product visible to agents", "success");
    } else {
      showToast("Failed to update product", "error");
    }
  }

  const columns: Column<Product>[] = [
    { key: "name", header: "Product", render: (p) => <span className="text-mono-sm u-font-weight-500">{p.name}</span> },
    { key: "slug", header: "Slug", render: (p) => <span className="text-mono-sm">{p.slug}</span> },
    { key: "active", header: "Status", render: (p) => <span className={`badge ${p.active ? "badge-success" : "badge-warning"}`}>{p.active ? "Active" : "Inactive"}</span> },
    {
      key: "visibility", header: "Visible to",
      render: (p) => (
        <button className={`badge ${(p.visibility ?? "default") === "exclusive" ? "badge-warning" : "badge-info"}`}
          title="Click to toggle agent visibility" style={{ cursor: "pointer", border: 0 }}
          onClick={() => toggleVisibility(p)}>
          {(p.visibility ?? "default") === "exclusive" ? "Heads only" : "All agents"}
        </button>
      ),
    },
    {
      key: "actions", header: "Actions", className: "actions-cell",
      render: (p) => (
        <button className="btn btn-sm btn-secondary" onClick={() => toggleActive(p)}>{p.active ? "Disable" : "Enable"}</button>
      ),
    },
  ];

  return (
    <div className="dashboard-page">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i /> ADMIN / PRODUCTS</p>
          <h1>Products</h1>
          <p className="u-font-size-var-text-xs u-color-var-muted u-margin-top-var-space-1 u-max-width-720px">
            Three product verticals: Final Expense, Medicare, ACA. Agents pick their products in Settings; campaigns route to matching agents.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="stack u-gap-var-space-3">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
      ) : (
        <section className="card u-padding-var-space-6">
          <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-3">
            Products appear in agent profiles and campaign targeting. Disabling a product hides it from new agent selections but keeps existing tags.
          </p>
          <DataTable
              columns={columns}
              data={products}
              loading={false}
              emptyMessage="No products configured."
              page={1}
              totalPages={1}
              total={products.length}
              onPageChange={() => {}}
              sortBy="sort"
              order="asc"
              onSort={() => {}}
            />
        </section>
      )}
    </div>
  );
}
