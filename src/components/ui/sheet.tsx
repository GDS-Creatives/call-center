"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import {
  FOCUSABLE_SELECTOR,
  isBackdropClick,
  isDismissKey,
  nextFocusIndex,
} from "./sheet-a11y";
import styles from "./sheet.module.css";

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  className?: string;
  /** Optional explicit id for the element that labels the dialog. */
  titleId?: string;
}

function focusableElements(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => element.getAttribute("aria-hidden") !== "true" && element.tabIndex >= 0,
  );
}

export function Sheet({ open, onClose, title, children, className, titleId }: SheetProps) {
  const generatedTitleId = React.useId();
  const headingId = titleId ?? `sheet-title-${generatedTitleId}`;
  const panelRef = React.useRef<HTMLDivElement>(null);
  const onCloseRef = React.useRef(onClose);
  const pointerDownOnBackdrop = React.useRef(false);
  const pointerUpOnBackdrop = React.useRef(false);

  onCloseRef.current = onClose;

  React.useEffect(() => {
    if (!open) return;

    const panel = panelRef.current;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusFrame = window.requestAnimationFrame(() => {
      if (!panel) return;
      const focusable = focusableElements(panel);
      (focusable[0] ?? panel).focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isDismissKey(event.key)) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel) return;

      const focusable = focusableElements(panel);
      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const currentIndex = focusable.indexOf(document.activeElement as HTMLElement);
      const nextIndex = nextFocusIndex(currentIndex, event.shiftKey ? -1 : 1, focusable.length);
      event.preventDefault();
      focusable[nextIndex]?.focus();
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <>
      <div
        className={`sheet-backdrop ${styles.backdrop}`}
        aria-hidden="true"
        onPointerDown={(event) => {
          pointerDownOnBackdrop.current = event.target === event.currentTarget;
        }}
        onPointerUp={(event) => {
          pointerUpOnBackdrop.current = event.target === event.currentTarget;
        }}
        onClick={(event) => {
          if (
            isBackdropClick(event.target, event.currentTarget) &&
            pointerDownOnBackdrop.current &&
            pointerUpOnBackdrop.current
          ) {
            onCloseRef.current();
          }
        }}
      />
      <div
        ref={panelRef}
        className={["sheet", styles.panel, className].filter(Boolean).join(" ")}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
      >
        <div className={`sheet-header ${styles.header}`}>
          <h2 id={headingId} className={`sheet-title ${styles.title}`}>
            {title ?? <span className={styles.visuallyHidden}>Dialog</span>}
          </h2>
          <button
            type="button"
            onClick={onCloseRef.current}
            className={`sheet-close ${styles.close}`}
            aria-label="Close"
          >
            <X aria-hidden="true" />
          </button>
        </div>
        <div className={`sheet-content ${styles.content}`}>{children}</div>
      </div>
    </>,
    document.body,
  );
}

export { FOCUSABLE_SELECTOR, isBackdropClick, isDismissKey, nextFocusIndex } from "./sheet-a11y";
