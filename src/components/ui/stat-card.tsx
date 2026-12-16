"use client";

import * as React from "react";
import { Card } from "./card";

export interface StatCardProps {
  label: string;
  value: string | number;
  delta?: string;
  accent?: "purple" | "blue" | "amber" | "red";
  className?: string;
}

const accentColors: Record<string, string> = {
  purple: "var(--acid)",
  blue: "var(--cyan)",
  amber: "var(--amber)",
  red: "var(--orange)",
};

export function StatCard({ label, value, delta, accent = "purple", className }: StatCardProps) {
  const accentColor = accentColors[accent] ?? accentColors.purple;
  return (
    <Card variant="default" className={["stat-card", className].filter(Boolean).join(" ")}>
      <div className="stat-card-body">
        <div className="stat-card-label">{label}</div>
        <div className="stat-card-value" style={{ color: accentColor }}>{value}</div>
        {delta && <div className="stat-card-delta">{delta}</div>}
      </div>
    </Card>
  );
}
