"use client";

import { useState, useEffect, useMemo } from "react";
import { formatCents } from "@/lib/format";
import Sparkline from "@/components/sparkline";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { FilterBar } from "@/components/ui/filter-bar";
import { StatCard } from "@/components/ui/stat-card";
import EmptyState from "@/components/empty-state";
import { TrendingUp } from "lucide-react";

interface RevenueDay {
  date: string;
  revenue_cents: number;
  count: number;
}

/** Fill missing calendar dates with zero rows so avg/day is correct (additive, non-breaking). */
function fillMissingDates(rows: RevenueDay[], days: number): RevenueDay[] {
  if (rows.length === 0) return [];
  const map = new Map<string, RevenueDay>();
  for (const r of rows) map.set(r.date.slice(0, 10), r);
  // Build last `days` dates including today
  const out: RevenueDay[] = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    const hit = map.get(key);
    out.push(hit ? { date: key, revenue_cents: Number(hit.revenue_cents), count: hit.count } : { date: key, revenue_cents: 0, count: 0 });
  }
  // If API returned older dates outside window (edge), merge them first
  // Already covered; just return window.
  return out;
}

export default function AdminRevenuePage() {
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<RevenueDay[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/v1/reports/revenue?days=${days}`).then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setRows(body.data ?? []);
      }
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [days]);

  // Additive: filled series for chart/avg correctness; raw rows kept for table if needed
  const filled = useMemo(() => fillMissingDates(rows, days), [rows, days]);
  // Use filled for stats when we have data, else fall back to rows
  const chartRows = filled.length > 0 ? filled : rows;

  const total = rows.reduce((s, r) => s + Number(r.revenue_cents), 0);
  const totalInvoices = rows.reduce((s, r) => s + r.count, 0);
  const avgPerDay = days > 0 ? Math.round(total / days) : 0;

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Finance"
        title="Revenue"
        description="Paid invoices over the selected window — zero-filled so daily averages stay correct."
      />

      <FilterBar meta={loading ? "Loading…" : `${totalInvoices} paid invoices`}>
        <select
          className="input u-max-width-160px"
          aria-label="Revenue period"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </FilterBar>

      <section className="grid-4" aria-label="Revenue summary">
        <StatCard label="Total revenue" value={formatCents(total)} sub="Paid invoices in period" accent="purple" />
        <StatCard label="Invoice count" value={totalInvoices} sub={`Paid invoices in last ${days} days`} accent="blue" />
        <StatCard label="Avg / day" value={formatCents(avgPerDay)} sub={`Total ÷ ${days} days (zero-filled)`} accent="amber" />
        <StatCard label="Period" value={`${days}d`} sub="Selected window" accent="green" />
      </section>

      {chartRows.length > 1 && (
        <section className="card" aria-label="Revenue trend">
          <SectionHeader
            title="Revenue Trend"
            description={`Zero-filled to ${days} days for correct averaging`}
          />
          <div className="u-width-100 u-overflow-hidden u-margin-top-var-space-3">
            <Sparkline data={chartRows.map((r) => Number(r.revenue_cents))} width={720} height={64} responsive />
          </div>
        </section>
      )}

      <section className="card" aria-label="Daily breakdown">
        <SectionHeader title="Daily Breakdown" description="Revenue and invoice count per day." />
        {loading ? (
          <div className="stack u-gap-var-space-3 u-margin-top-var-space-3">
            {Array.from({ length: 5 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            compact
            icon={<TrendingUp size={22} aria-hidden />}
            title="No paid invoices yet"
            message="No paid invoices in this period. Pick a longer window or check back after the next billing run."
          />
        ) : (
          <div className="data-table-wrap u-margin-top-var-space-3">
            <table className="data-table" aria-label="Daily revenue">
              <thead><tr><th>Date</th><th>Invoices</th><th className="cell-right">Revenue</th></tr></thead>
              <tbody>
                {[...rows].reverse().map((r) => (
                  <tr key={r.date}>
                    <td className="cell-nowrap">{r.date.slice(0, 10)}</td>
                    <td className="cell-nowrap">{r.count}</td>
                    <td className="cell-right cell-nowrap text-mono-sm">{formatCents(Number(r.revenue_cents))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
