"use client";

import * as React from "react";
import { Card } from "./card";
import Sparkline from "@/components/sparkline";

export type StatCardAccent = "purple" | "blue" | "amber" | "red" | "green";

export interface StatCardProps {
  label: string;
  value: string | number;
  /** Quiet supporting line under the value (e.g. "vs last week"). */
  sub?: string;
  /** Legacy alias of `sub`. */
  delta?: string;
  /** Optional trend data — renders a readable sparkline under the value. */
  sparkline?: number[];
  accent?: StatCardAccent;
  className?: string;
}

const ACCENT_VAR: Record<StatCardAccent, string> = {
  purple: "--acid",
  blue: "--cyan",
  amber: "--amber",
  red: "--orange",
  green: "--success",
};

/**
 * The ONE dashboard stat card: quiet uppercase label, large value, quiet
 * supporting line and an optional sparkline. Accent is a CSS token (the
 * card's left rule + sparkline) — the value itself stays `--ink` so numbers
 * never lose contrast.
 */
export function StatCard({
  label,
  value,
  sub,
  delta,
  sparkline,
  accent = "purple",
  className,
}: StatCardProps) {
  const supporting = sub ?? delta;
  const accentVar = ACCENT_VAR[accent] ?? ACCENT_VAR.purple;
  return (
    <Card
      variant="default"
      className={["stat-card", `stat-card--${accent}`, className].filter(Boolean).join(" ")}
    >
      <div className="stat-card-body">
        <div className="stat-card-label">{label}</div>
        <div className="stat-card-value">{value}</div>
        {supporting && <div className="stat-card-sub">{supporting}</div>}
        {sparkline && sparkline.length > 1 && (
          <div className="stat-card-spark">
            <Sparkline
              data={sparkline}
              height={36}
              responsive
              accent={accentVar}
              animate={false}
              ariaLabel={`${label} trend`}
            />
          </div>
        )}
      </div>
    </Card>
  );
}
