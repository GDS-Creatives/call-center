"use client";

import * as React from "react";

/**
 * PageHeader — the ONE page anatomy for every dashboard surface:
 * optional eyebrow · title · one-line description · the ONE primary action
 * (plus secondary ghost buttons) · optional tabs row.
 *
 * Type scale is fixed here so pages stop inventing their own header: the
 * title is capped (28–30px) so a heading like "User Management" never wraps
 * at 1280px, and it wraps gracefully on narrow viewports instead of clipping.
 */
export interface PageHeaderProps {
  title: string;
  /** One-line description under the title. */
  description?: string;
  /** Legacy alias of `description` (kept so existing callers compile). */
  subtitle?: string;
  /** Restrained uppercase label above the title. Use sparingly. */
  eyebrow?: React.ReactNode;
  /** The ONE primary action plus secondary ghost buttons. */
  actions?: React.ReactNode;
  /** Optional tab strip rendered on its own row (e.g. `<Tabs …>`). */
  tabs?: React.ReactNode;
  /** Legacy breadcrumb slot (kept for compatibility). */
  breadcrumb?: React.ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  subtitle,
  eyebrow,
  actions,
  tabs,
  breadcrumb,
  className,
}: PageHeaderProps) {
  const supporting = description ?? subtitle;
  return (
    <header className={["page-header", className].filter(Boolean).join(" ")}>
      {breadcrumb && <div className="page-header-breadcrumb">{breadcrumb}</div>}
      {eyebrow && <div className="page-header-eyebrow">{eyebrow}</div>}
      <div className="page-header-row">
        <div className="page-header-body">
          <h1 className="page-header-title">{title}</h1>
          {supporting && <p className="page-header-subtitle">{supporting}</p>}
        </div>
        {actions && <div className="page-header-actions">{actions}</div>}
      </div>
      {tabs && <div className="page-header-tabs">{tabs}</div>}
    </header>
  );
}
