"use client";

import * as React from "react";

export type BadgeVariant =
  | "default"
  | "success"
  | "warning"
  | "error"
  | "info"
  | "purple"
  | "blue"
  | "amber";

export interface BadgeProps {
  children: React.ReactNode;
  variant?: BadgeVariant;
  className?: string;
}

/**
 * Variant -> stylesheet class.
 *
 * The stylesheet (`src/styles/components.css`) owns every badge colour via
 * `.badge-success` / `.badge-warning` / `.badge-danger` / `.badge-info` /
 * `.badge-purple`, so a badge is theme-aware in BOTH light and dark mode.
 *
 * This component used to emit `badge--${variant}` (double dash) while the
 * stylesheet defines `.badge-${variant}` (single dash). The classes never
 * matched, so no badge ever received its semantic tint, and the component
 * papered over that with an inline `style={{ color }}` — which pinned the
 * text to the raw hue token and left the chip's background and border
 * untinted. Both problems are fixed here: single-dash classes, no inline
 * style.
 *
 * `error` maps to the `danger` class and `blue`/`amber` map to `info`/
 * `warning` because those are the canonical names in the stylesheet.
 */
const variantClass: Record<BadgeVariant, string | null> = {
  default: null,
  success: "success",
  warning: "warning",
  error: "danger",
  info: "info",
  purple: "purple",
  blue: "info",
  amber: "warning",
};

export function Badge({ children, variant = "default", className }: BadgeProps) {
  const suffix = variantClass[variant] ?? null;
  return (
    <span
      className={["badge", suffix ? `badge-${suffix}` : null, className]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </span>
  );
}
