"use client";

import * as React from "react";

interface SidebarProps {
  children: React.ReactNode;
  brand?: React.ReactNode;
  agencyLabel?: string;
  collapsed?: boolean;
  onToggle?: () => void;
  operator?: React.ReactNode;
}

export function Sidebar({ children, brand, agencyLabel, collapsed, onToggle, operator }: SidebarProps) {
  return (
    <aside className={["sidebar", collapsed ? "sidebar--collapsed" : ""].filter(Boolean).join(" ")}>
      <div className="sidebar-top">
        {/* The brand is rendered as-is: callers own the markup (usually a
         * <Link>). Wrapping it here produced nested <a> elements, which
         * React reports as an invalid-HTML hydration error. */}
        {brand}
        {onToggle && (
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={onToggle}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? "»" : "«"}
          </button>
        )}
      </div>
      {agencyLabel && <p className="sidebar-agency">{agencyLabel}</p>}
      <nav className="sidebar-nav">{children}</nav>
      {operator && <div className="sidebar-operator">{operator}</div>}
    </aside>
  );
}
