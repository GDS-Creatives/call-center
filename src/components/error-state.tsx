"use client";

import { AlertTriangle, RotateCw } from "lucide-react";

interface ErrorStateProps {
  message?: string;
  /** Short heading above the message. */
  title?: string;
  onRetry?: () => void;
  className?: string;
}

/**
 * ErrorState — the shared failure surface: warning icon in a soft circle,
 * copy and a Retry action. Pairs visually with EmptyState.
 */
export default function ErrorState({
  message = "Something went wrong.",
  title = "Could not load this data",
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <div
      className={["error-state", className].filter(Boolean).join(" ")}
      role="alert"
    >
      <span className="error-state-icon" aria-hidden>
        <AlertTriangle size={22} strokeWidth={2} />
      </span>
      <div className="error-state-body">
        <p className="error-state-title">{title}</p>
        <p className="error-state-message">{message}</p>
      </div>
      {onRetry && (
        <button type="button" className="btn btn-sm error-state-action" onClick={onRetry}>
          <RotateCw size={14} aria-hidden />
          Retry
        </button>
      )}
    </div>
  );
}
