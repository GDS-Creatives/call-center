import {
  parseCallFilters,
  serializeCallFilters,
  type CallFilters,
} from "./url-state";

/** Browser-local namespace for Calls Hub saved views. */
export const SAVED_VIEWS_STORAGE_KEY = "cc.calls.savedViews";

export interface SavedCallView {
  name: string;
  filters: CallFilters;
}

/** Parse persisted saved views defensively; malformed entries are ignored. */
export function parseSavedViews(raw: string | null | undefined): SavedCallView[] {
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const views: SavedCallView[] = [];
  const names = new Set<string>();
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const candidate = entry as { name?: unknown; filters?: unknown };
    if (typeof candidate.name !== "string") continue;
    const name = candidate.name.trim();
    if (!name || names.has(name)) continue;
    if (!candidate.filters || typeof candidate.filters !== "object") continue;

    const query = new URLSearchParams(serializeCallFilters(candidate.filters as Partial<CallFilters>));
    views.push({ name, filters: parseCallFilters(query.toString()) });
    names.add(name);
  }
  return views;
}

/** Serialise saved views for localStorage. */
export function serializeSavedViews(views: SavedCallView[]): string {
  return JSON.stringify(views.map((view) => ({
    name: view.name.trim(),
    filters: serializeCallFilters(view.filters),
  })));
}

/** Insert a view or replace the existing view with the same name. */
export function upsertSavedView(
  views: SavedCallView[],
  name: string,
  filters: CallFilters,
): SavedCallView[] {
  const cleanName = name.trim();
  if (!cleanName) return views;
  const next = views.filter((view) => view.name !== cleanName);
  next.push({ name: cleanName, filters: { ...filters } });
  return next;
}

/** Remove a saved view by name. */
export function removeSavedView(views: SavedCallView[], name: string): SavedCallView[] {
  return views.filter((view) => view.name !== name);
}
