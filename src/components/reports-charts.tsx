"use client";

import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { BarChart3, DollarSign, Percent, Timer } from "lucide-react";
import EmptyState from "@/components/empty-state";

interface VolumePoint { date: string; count: number; }
interface RevenuePoint { date: string; revenue_cents: number; count: number; }
interface ConversionPoint { date: string; total: number; connected: number; conversion_rate: number; }
interface DurationPoint { date: string; avg_seconds: number; total_calls: number; }

export default function ReportsCharts({
  volume, revenue, conversion, duration,
}: {
  volume: VolumePoint[];
  revenue: RevenuePoint[];
  conversion: ConversionPoint[];
  duration: DurationPoint[];
}) {
  return (
    <div className="chart-grid">
      <div className="card chart-card">
        <h2>Call Volume</h2>
        {volume.length === 0 ? (
          <EmptyState
            compact
            icon={<BarChart3 size={20} aria-hidden />}
            title="No call volume yet"
            message="Daily call volume appears here once calls are routed in this range."
          />
        ) : (
          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={volume}>
              <XAxis dataKey="date" tick={{ fontSize: 13, fill: "var(--chart-axis-text)" }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 13, fill: "var(--chart-axis-text)" }} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={{ background: "var(--chart-tooltip-bg)", border: "1px solid var(--chart-tooltip-border)", borderRadius: "var(--radius-card)", fontSize: 13, color: "var(--chart-tooltip-text)" }} />
              <Bar dataKey="count" fill="var(--cyan)" radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
      <div className="card chart-card">
        <h2>Revenue</h2>
        {revenue.length === 0 ? (
          <EmptyState
            compact
            icon={<DollarSign size={20} aria-hidden />}
            title="No revenue yet"
            message="Paid invoices in this range appear here as daily revenue."
          />
        ) : (
          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={revenue.map((r) => ({ ...r, revenue: r.revenue_cents / 100 }))}>
              <XAxis dataKey="date" tick={{ fontSize: 13, fill: "var(--chart-axis-text)" }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 13, fill: "var(--chart-axis-text)" }} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={{ background: "var(--chart-tooltip-bg)", border: "1px solid var(--chart-tooltip-border)", borderRadius: "var(--radius-card)", fontSize: 13, color: "var(--chart-tooltip-text)" }} />
              <Bar dataKey="revenue" fill="var(--success)" radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
      <div className="card chart-card">
        <h2>Conversion Rate</h2>
        {conversion.length === 0 ? (
          <EmptyState
            compact
            icon={<Percent size={20} aria-hidden />}
            title="No conversion data yet"
            message="Conversion rate appears here once calls connect in this range."
          />
        ) : (
          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={conversion}>
              <XAxis dataKey="date" tick={{ fontSize: 13, fill: "var(--chart-axis-text)" }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 13, fill: "var(--chart-axis-text)" }} tickLine={false} axisLine={false} domain={[0, 100]} />
              <Tooltip contentStyle={{ background: "var(--chart-tooltip-bg)", border: "1px solid var(--chart-tooltip-border)", borderRadius: "var(--radius-card)", fontSize: 13, color: "var(--chart-tooltip-text)" }} formatter={(v: unknown) => [`${v}%`, "Rate"] as [string, string]} />
              <Bar dataKey="conversion_rate" fill="var(--acid)" radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
      <div className="card chart-card">
        <h2>Avg Call Duration</h2>
        {duration.length === 0 ? (
          <EmptyState
            compact
            icon={<Timer size={20} aria-hidden />}
            title="No duration data yet"
            message="Average call duration appears here after calls finish in this range."
          />
        ) : (
          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={duration}>
              <XAxis dataKey="date" tick={{ fontSize: 13, fill: "var(--chart-axis-text)" }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 13, fill: "var(--chart-axis-text)" }} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={{ background: "var(--chart-tooltip-bg)", border: "1px solid var(--chart-tooltip-border)", borderRadius: "var(--radius-card)", fontSize: 13, color: "var(--chart-tooltip-text)" }} formatter={(v: unknown) => [`${v}s`, "Avg"] as [string, string]} />
              <Bar dataKey="avg_seconds" fill="var(--orange)" radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
