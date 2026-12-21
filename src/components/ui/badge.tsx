"use client";

import * as React from "react";

export type BadgeVariant =
  | "default"
  | "neutral"
  | "success"
  | "warning"
  | "error"
  | "danger"
  | "info"
  | "purple"
  | "blue"
  | "amber";

export interface BadgeProps {
  children: React.ReactNode;
  variant?: BadgeVariant;
  className?: string;
  /** Render a small status dot before the label. */
  dot?: boolean;
  title?: string;
}

/**
 * Variant -> stylesheet class.
 *
 * The stylesheet (`src/styles/components.css`) owns every badge colour via
 * `.badge-success` / `.badge-warning` / `.badge-danger` / `.badge-info` /
 * `.badge-neutral` / `.badge-purple`, so a badge is theme-aware in BOTH light
 * and dark mode.
 *
 * `error` maps to the `danger` class and `blue`/`amber` map to `info`/
 * `warning` because those are the canonical names in the stylesheet.
 * `neutral` is the quiet default chip.
 */
const variantClass: Record<BadgeVariant, string | null> = {
  default: null,
  neutral: "neutral",
  success: "success",
  warning: "warning",
  error: "danger",
  danger: "danger",
  info: "info",
  purple: "purple",
  blue: "info",
  amber: "warning",
};

export function Badge({ children, variant = "default", className, dot, title }: BadgeProps) {
  const suffix = variantClass[variant] ?? null;
  return (
    <span
      title={title}
      className={[
        "badge",
        suffix ? `badge-${suffix}` : null,
        dot ? "badge--dot" : null,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {dot && <span className="badge-dot" aria-hidden />}
      {children}
    </span>
  );
}

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";

/**
 * Canonical status vocabulary -> semantic tone. Every dashboard renders the
 * same words the same colour (active / pending / rejected / approved /
 * online / offline / …). Unknown statuses fall back to `neutral`.
 */
const STATUS_TONES: Record<string, StatusTone> = {
  // healthy / complete
  active: "success",
  approved: "success",
  online: "success",
  available: "success",
  paid: "success",
  completed: "success",
  complete: "success",
  connected: "success",
  qualified: "success",
  live: "success",
  verified: "success",
  success: "success",
  enabled: "success",
  done: "success",
  reconciled: "success",
  settled: "success",
  // waiting / in between
  pending: "warning",
  in_review: "warning",
  review: "warning",
  planned: "warning",
  draft: "warning",
  paused: "warning",
  scheduled: "warning",
  warning: "warning",
  unpaid: "warning",
  short: "warning",
  // failed / blocked
  rejected: "danger",
  declined: "danger",
  suspended: "danger",
  failed: "danger",
  error: "danger",
  cancelled: "danger",
  canceled: "danger",
  missed: "danger",
  disabled: "danger",
  blocked: "danger",
  overdue: "danger",
  mismatch: "danger",
  disputed: "danger",
  disqualified: "danger",
  // informational / neutral progression
  new: "info",
  open: "info",
  info: "info",
  in_progress: "info",
  processing: "info",
  routing: "info",
  ringing: "info",
  connecting: "info",
  assigned: "info",
  queued: "info",
  contacted: "info",
  // lead / request progression
  converted: "success",
  lost: "warning",
  // explicitly inactive
  offline: "neutral",
  inactive: "neutral",
  archived: "neutral",
  unknown: "neutral",
};

/** Semantic tone for a free-form status string ("In Review", "ACTIVE", …). */
export function statusTone(status: string | null | undefined): StatusTone {
  if (!status) return "neutral";
  const key = String(status).trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (key in STATUS_TONES) return STATUS_TONES[key];
  if (typeof status === "string") {
    const spaced = status.trim().toLowerCase();
    if (spaced in STATUS_TONES) return STATUS_TONES[spaced];
  }
  return "neutral";
}

/** Badge variant for a free-form status string. */
export function statusVariant(status: string | null | undefined): BadgeVariant {
  return statusTone(status);
}
