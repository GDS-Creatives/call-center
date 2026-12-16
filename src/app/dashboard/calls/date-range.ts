import type { CallFilters } from "./url-state";

export type CallsDatePreset = "7d" | "30d" | "90d" | "custom";

const PRESET_DAYS: Record<Exclude<CallsDatePreset, "custom">, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

/**
 * Format a UTC calendar date as YYYY-MM-DD for date inputs and URLs.
 *
 * The server interprets a date-only bound as a UTC day boundary (see
 * `dateBoundary` in `src/server/services/calls-filters.ts`), so the client
 * MUST build its calendar keys on the same clock. Using the local calendar
 * here would silently shift the selected day for every user whose local date
 * is behind the UTC date.
 */
export function formatDateInput(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Return the inclusive calendar range for one of the quick date presets. */
export function dateRangeForPreset(
  preset: Exclude<CallsDatePreset, "custom">,
  today: Date = new Date(),
): { from: string; to: string } {
  const to = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
  );
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - PRESET_DAYS[preset] + 1);
  return { from: formatDateInput(from), to: formatDateInput(to) };
}

/** Identify the active quick preset, or `custom` for a hand-picked range. */
export function datePresetForFilters(
  filters: Pick<CallFilters, "from" | "to">,
  today: Date = new Date(),
): CallsDatePreset {
  for (const preset of ["7d", "30d", "90d"] as const) {
    const range = dateRangeForPreset(preset, today);
    if (filters.from === range.from && filters.to === range.to) return preset;
  }
  return "custom";
}

/**
 * Validate a date range.
 *
 * An inverted range (`from` after `to`) matches nothing, so the table would
 * silently render an empty result set with no explanation. Returns a
 * human-readable problem, or null when the range is usable.
 */
export function dateRangeError(from: string, to: string): string | null {
  if (!from || !to) return null;
  if (from > to) return "Start date must be on or before the end date.";
  return null;
}
