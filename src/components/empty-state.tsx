"use client";

import { ReactNode } from "react";
import Link from "next/link";

export interface EmptyStateAction {
  label: string;
  /** Link target. When omitted, `onClick` renders a button instead. */
  href?: string;
  onClick?: () => void;
}

interface EmptyStateProps {
  /** Icon node rendered in the soft circle above the copy (F3). */
  icon?: ReactNode;
  /** Short heading above the message (F3). */
  title?: string;
  message?: string;
  /** Optional quiet secondary line under the message. */
  description?: string;
  action?: EmptyStateAction;
  children?: ReactNode;
  /** Tighter padding for inline/table empties. */
  compact?: boolean;
  className?: string;
}

/**
 * EmptyState — the shared no-data surface: icon in a soft circle, copy and
 * one CTA. Rendered directly by DataTable and available to pages (F3).
 */
export default function EmptyState({
  icon,
  title,
  message = "Nothing to show yet — new activity will appear here.",
  description,
  action,
  children,
  compact,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={[
        "empty-state",
        compact ? "empty-state--compact" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {icon && <span className="empty-state-icon" aria-hidden>{icon}</span>}
      {title && <p className="empty-state-title">{title}</p>}
      {children}
      {message && <p className="empty-state-message">{message}</p>}
      {description && <p className="empty-state-description">{description}</p>}
      {action && (
        action.href ? (
          <Link href={action.href} className="btn btn-sm empty-state-action">
            {action.label}
          </Link>
        ) : (
          <button type="button" className="btn btn-sm empty-state-action" onClick={action.onClick}>
            {action.label}
          </button>
        )
      )}
    </div>
  );
}
