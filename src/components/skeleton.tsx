"use client";

import type { CSSProperties } from "react";

type SkeletonVariant =
  | "text"
  | "heading"
  | "avatar"
  | "card"
  | "stat"
  | "chart"
  | "table-row";

interface SkeletonProps {
  variant?: SkeletonVariant;
  width?: string | number;
  height?: string | number;
  count?: number;
  className?: string;
}

const variantClass: Record<SkeletonVariant, string> = {
  text: "skeleton skeleton-text",
  heading: "skeleton skeleton-heading",
  avatar: "skeleton skeleton-avatar",
  card: "skeleton skeleton-card",
  stat: "skeleton skeleton-stat",
  chart: "skeleton skeleton-chart",
  "table-row": "skeleton skeleton-table-row",
};

/**
 * Skeleton — loading shapes that mirror the real primitives: card/stat/chart
 * placeholders + 44px table rows, so loading states no longer jump.
 */
export default function Skeleton({
  variant = "text",
  width,
  height,
  count = 1,
  className,
}: SkeletonProps) {
  const cls = [variantClass[variant], className].filter(Boolean).join(" ");
  const style = { width, height } as CSSProperties;
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={cls} style={style} aria-hidden />
      ))}
    </>
  );
}
