"use client";

import * as React from "react";

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: "default" | "spacious" | "flush";
  className?: string;
}

const variantPadding: Record<string, string> = {
  default: "var(--space-6)",   // 24px
  spacious: "var(--space-8)",  // 32px
  flush: "0",
};

export function Card({ className, variant = "default", ...props }: CardProps) {
  return (
    <div
      data-card
      data-variant={variant}
      className={[
        "card",
        `card--${variant}`,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      style={{
        padding: variantPadding[variant],
        ...(props.style ?? {}),
      }}
      {...props}
    />
  );
}

export interface CardHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
}

export function CardHeader({ className, ...props }: CardHeaderProps) {
  return (
    <div
      className={["card-header", className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}

export interface CardTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  className?: string;
}

export function CardTitle({ className, ...props }: CardTitleProps) {
  return (
    <h3
      className={["card-title", className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}

export interface CardSectionTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  className?: string;
}

export function CardSectionTitle({ className, ...props }: CardSectionTitleProps) {
  return (
    <h4
      className={["card-section-title", className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}

export interface CardContentProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
}

export function CardContent({ className, ...props }: CardContentProps) {
  return (
    <div
      className={["card-content", className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}
