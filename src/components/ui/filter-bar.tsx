"use client";

import * as React from "react";
import { Sheet } from "./sheet";
import styles from "./filter-bar.module.css";

export interface FilterBarProps {
  children: React.ReactNode;
  className?: string;
  /** Collapse the controls into a Sheet below 1024px. */
  collapsible?: boolean;
  sheetTitle?: string;
  mobileTriggerLabel?: string;
  /** Optional controlled state for the mobile Sheet. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Quiet meta text pinned to the right edge of the single row (e.g. "42 results"). */
  meta?: React.ReactNode;
  /** Optional trailing actions (e.g. export buttons) pinned right after the filters. */
  actions?: React.ReactNode;
}

/**
 * FilterBar — ONE row of filters that wraps gracefully when the viewport is
 * too narrow. Controls keep one height (40px); meta/actions right-align.
 */
export function FilterBar({
  children,
  className,
  collapsible = false,
  sheetTitle = "Filters",
  mobileTriggerLabel = "Filters",
  open,
  onOpenChange,
  meta,
  actions,
}: FilterBarProps) {
  const [internalOpen, setInternalOpen] = React.useState(false);
  const sheetOpen = open ?? internalOpen;

  const setSheetOpen = (next: boolean) => {
    if (open === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };

  const controls = (
    <>
      {children}
      {meta != null && meta !== "" && <span className="filter-bar__meta">{meta}</span>}
      {actions != null && <div className="filter-bar__actions">{actions}</div>}
    </>
  );

  if (!collapsible) {
    return (
      <div
        className={["filter-bar", className].filter(Boolean).join(" ")}
      >
        {controls}
      </div>
    );
  }

  return (
    <div className={styles.root}>
      <div className={["filter-bar", styles.desktop, className].filter(Boolean).join(" ")}>
        {controls}
      </div>
      <div className={styles.mobileControls}>
        <button
          type="button"
          className={styles.mobileTrigger}
          aria-expanded={sheetOpen}
          onClick={() => setSheetOpen(true)}
        >
          {mobileTriggerLabel}
        </button>
      </div>
      <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title={sheetTitle}>
        <div className={styles.sheetContent}>{controls}</div>
      </Sheet>
    </div>
  );
}

export interface FilterGroupProps extends React.HTMLAttributes<HTMLDivElement> {
  label?: string;
  className?: string;
}

export function FilterGroup({ label, className, ...props }: FilterGroupProps) {
  return (
    <div
      className={["filter-group", className].filter(Boolean).join(" ")}
      {...props}
    >
      {label && <span className="filter-group-label">{label}</span>}
    </div>
  );
}

export interface FilterButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  onClick?: () => void;
  className?: string;
}

export function FilterButton({ active, onClick, className, ...props }: FilterButtonProps) {
  return (
    <button
      type="button"
      data-filter-button
      data-active={active || undefined}
      onClick={onClick}
      className={["filter-button", active ? "filter-button--active" : "", className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}
