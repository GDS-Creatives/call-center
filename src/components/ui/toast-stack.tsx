"use client";

import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
} from "lucide-react";
import type { Toast, ToastType } from "@/lib/use-toast";

const ICONS: Record<ToastType, typeof Info> = {
  success: CheckCircle2,
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
};

/**
 * Shared top-right notification stack for the dashboard and auth layouts.
 * Fixed to the viewport's top-right corner, below the floating action
 * capsule, and stacked vertically so multiple toasts never overlap.
 */
export default function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: Toast[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => {
        const Icon = ICONS[toast.type] ?? Info;
        return (
          <div
            key={toast.id}
            className={`toast-item toast-item--${toast.type}`}
            role={toast.type === "error" ? "alert" : "status"}
          >
            <span className="toast-item__icon" aria-hidden>
              <Icon size={16} strokeWidth={2.2} />
            </span>
            <span className="toast-item__msg">{toast.message}</span>
            <button
              type="button"
              className="toast-item__close"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}
