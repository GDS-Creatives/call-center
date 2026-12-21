"use client";

import * as React from "react";
import Link from "next/link";

interface NavItemProps {
  href: string;
  label: string;
  /** Icon node (lucide icon) or legacy icon code string. */
  icon: React.ReactNode;
  /** Whether this item is the current page. Optional — defaults to inactive. */
  active?: boolean;
  onClick?: () => void;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

export function NavItem({ href, label, icon, active = false, onClick, className, style, children }: NavItemProps) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={[
        "nav-item",
        active ? "nav-item--active" : "",
        className,
      ].filter(Boolean).join(" ")}
      title={label}
      aria-current={active ? "page" : undefined}
      style={style}
    >
      <span className="nav-item-icon" aria-hidden>{icon}</span>
      <span className="nav-item-label">{label}</span>
      {children}
    </Link>
  );
}
