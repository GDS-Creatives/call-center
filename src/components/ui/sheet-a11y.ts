export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  "object",
  "embed",
  "[contenteditable='true']",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/** Return the next focusable index, wrapping at either end of the list. */
export function nextFocusIndex(currentIndex: number, direction: number, count: number): number {
  if (count <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= count) {
    return direction < 0 ? count - 1 : 0;
  }
  return (currentIndex + direction + count) % count;
}

export function isDismissKey(key: string): boolean {
  return key === "Escape";
}

export function isBackdropClick(target: EventTarget | null, backdrop: EventTarget | null): boolean {
  return target !== null && backdrop !== null && target === backdrop;
}
