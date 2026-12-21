"use client";

import * as React from "react";

/**
 * SectionHeader — a heading inside a page (above a grid/list of cards or a
 * panel), not a card label. One scale everywhere: 15px section title,
 * optional quiet description, optional right-aligned action.
 */
export interface SectionHeaderProps {
  title: string;
  description?: string;
  /** Optional uppercase micro-label above the title. */
  eyebrow?: string;
  actions?: React.ReactNode;
  as?: "h2" | "h3";
  className?: string;
}

export function SectionHeader({
  title,
  description,
  eyebrow,
  actions,
  as = "h2",
  className,
}: SectionHeaderProps) {
  const Heading = as;
  return (
    <div className={["section-header", className].filter(Boolean).join(" ")}>
      <div className="section-header-body">
        {eyebrow && <span className="section-header-eyebrow">{eyebrow}</span>}
        <Heading className="section-header-title">{title}</Heading>
        {description && <p className="section-header-description">{description}</p>}
      </div>
      {actions && <div className="section-header-actions">{actions}</div>}
    </div>
  );
}
