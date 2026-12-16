/**
 * Pure URL-state helpers for the merged /dashboard/calls page.
 *
 * History: the page used to run one `router.replace()` effect per tab (calls,
 * leads, recordings). Each effect wrote its OWN `tab` value into the query
 * string and each effect listed `searchParams` in its dependency array, so
 * every URL change re-triggered all three effects and they ping-ponged
 * (`?tab=leads` -> `?tab=recordings` -> `?tab=leads` -> ...) forever.
 *
 * These helpers keep the query-string logic in ONE pure, side-effect free,
 * unit-testable place: exactly one writer owns the URL and it only ever
 * writes the params of the ACTIVE tab.
 *
 * Invariant: the params of the three tabs are namespaced (`q`/`state`/`page`
 * vs `lq`/`lstatus`/... vs `rq`/`rpage`), so the tabs can never collide and
 * a tab can never write another tab's params.
 */

/** The three tabs rendered by /dashboard/calls. */
export type CallsTab = "all" | "leads" | "recordings";

/**
 * The nine Calls Hub filters. Date is one filter backed by two canonical
 * params (`from` and `to`); the remaining filters use one param each.
 */
export const CALL_FILTER_KEYS = [
  "from",
  "to",
  "caller",
  "campaign",
  "agent",
  "account",
  "publisher",
  "converted",
  "buffer",
  "state",
] as const;

export type CallFilterKey = (typeof CALL_FILTER_KEYS)[number];
export type CallFilters = Record<CallFilterKey, string>;

export const EMPTY_CALL_FILTERS: CallFilters = Object.freeze({
  from: "",
  to: "",
  caller: "",
  campaign: "",
  agent: "",
  account: "",
  publisher: "",
  converted: "",
  buffer: "",
  state: "",
});

/** A managed query: trimmed string values. Empty/undefined means "omit". */
export type ManagedQuery = Record<string, string>;

/**
 * Parse the canonical Calls Hub filter params from a query string.
 * Boolean filters are normalised to `true`/`false`; malformed dates and
 * unknown boolean spellings are ignored so the URL has one stable form.
 */
export function parseCallFilters(query: string): CallFilters {
  const params = new URLSearchParams(query);
  return {
    from: parseDateParam(params.get("from")),
    to: parseDateParam(params.get("to")),
    caller: cleanParam(params.get("caller")),
    campaign: cleanParam(params.get("campaign")),
    agent: cleanParam(params.get("agent")),
    account: cleanParam(params.get("account")),
    publisher: cleanParam(params.get("publisher")),
    converted: parseBooleanParam(params.get("converted")),
    buffer: parseBufferParam(params.get("buffer")),
    state: parseStateParam(params.get("state")),
  };
}

/**
 * Serialise only non-empty Calls Hub filters. The key names are the backend's
 * canonical names and are never aliased or invented by the client.
 */
export function serializeCallFilters(filters: Partial<CallFilters>): ManagedQuery {
  const out: ManagedQuery = {};
  for (const key of CALL_FILTER_KEYS) {
    const value = cleanParam(filters[key]);
    if (value) out[key] = value;
  }
  return out;
}

/** True when two parsed filter sets contain the same values. */
export function sameCallFilters(a: CallFilters, b: CallFilters): boolean {
  return CALL_FILTER_KEYS.every((key) => a[key] === b[key]);
}

/**
 * Every namespaced query key this page owns, i.e. the union of the params of
 * the three tabs. `buildQuery` strips all of them from the base query string
 * before writing the active tab's params, which is what keeps a single
 * writer in charge of the whole URL.
 */
export const MANAGED_KEYS: readonly string[] = [
  // "all" tab (calls)
  "q",
  "from",
  "to",
  "caller",
  "campaign",
  "agent",
  "account",
  "publisher",
  "converted",
  "buffer",
  "state",
  "page",
  // "leads" tab
  "lq",
  "lstatus",
  "lsource",
  "lagent",
  "lstart",
  "lend",
  "lpage",
  // "recordings" tab
  "rq",
  "rpage",
];

/**
 * The tab marker. It is owned by the page as well (it is not an unknown
 * param), so `buildQuery` always strips it from the base query string before
 * writing the active tab's marker. Without that, switching back to the
 * default tab would leave `?tab=leads` in the URL while the UI showed
 * "all" — and the next render would read that stale value and flip the tab
 * back again.
 */
const TAB_KEY = "tab";

/**
 * The slice of page state that can end up in the query string. Each tab only
 * ever reads its own namespaced fields.
 */
export interface CallsQueryState extends Partial<CallFilters> {
  // "all" tab (calls)
  q?: string;
  page?: number;
  // "leads" tab
  lq?: string;
  lstatus?: string;
  lsource?: string;
  lagent?: string;
  lstart?: string;
  lend?: string;
  lpage?: number;
  // "recordings" tab
  rq?: string;
  rpage?: number;
}

function put(out: ManagedQuery, key: string, value: string | undefined | null): void {
  const trimmed = (value ?? "").trim();
  if (trimmed) out[key] = trimmed;
}

function putPage(out: ManagedQuery, key: string, value: number | undefined | null): void {
  const page = Number(value);
  if (Number.isFinite(page) && page > 1) out[key] = String(page);
}

/**
 * The params belonging to ONE tab. The returned object never contains the
 * params of another tab (and never contains the `tab` marker), which is the
 * invariant the old ping-pong bug violated.
 */
export function managedForTab(tab: CallsTab, state: CallsQueryState): ManagedQuery {
  const out: ManagedQuery = {};
  if (tab === "leads") {
    put(out, "lq", state.lq);
    put(out, "lstatus", state.lstatus);
    put(out, "lsource", state.lsource);
    put(out, "lagent", state.lagent);
    put(out, "lstart", state.lstart);
    put(out, "lend", state.lend);
    putPage(out, "lpage", state.lpage);
    return out;
  }
  if (tab === "recordings") {
    put(out, "rq", state.rq);
    putPage(out, "rpage", state.rpage);
    return out;
  }
  put(out, "q", state.q);
  for (const [key, value] of Object.entries(serializeCallFilters(state))) {
    out[key] = value;
  }
  putPage(out, "page", state.page);
  return out;
}

/**
 * The complete managed query for the active tab: that tab's own params plus
 * the `tab` marker. The default tab ("all") is represented by the ABSENCE of
 * the `tab` param so the canonical URL stays bare and the first render does
 * not trigger a redundant `router.replace()`.
 */
export function managedQueryFor(tab: CallsTab, state: CallsQueryState): ManagedQuery {
  const managed = managedForTab(tab, state);
  if (tab !== "all") managed[TAB_KEY] = tab;
  return managed;
}

/**
 * Build a query string from a base query string plus the managed params.
 *
 * - every key in MANAGED_KEYS is removed from the base first
 * - the `tab` marker is removed from the base as well (it is owned here)
 * - only the keys present in `managed` are written back (empty values are
 *   skipped)
 * - unmanaged/unknown params already present in the base are preserved
 */
export function buildQuery(base: string, managed: ManagedQuery): string {
  const params = new URLSearchParams(base);
  for (const key of MANAGED_KEYS) params.delete(key);
  params.delete(TAB_KEY);
  for (const [key, value] of Object.entries(managed)) {
    const trimmed = (value ?? "").trim();
    if (!trimmed) continue;
    params.set(key, trimmed);
  }
  return params.toString();
}

/** Order-insensitive comparison of two query strings. */
export function sameQuery(a: string, b: string): boolean {
  const left = sortedEntries(a);
  const right = sortedEntries(b);
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i][0] !== right[i][0] || left[i][1] !== right[i][1]) return false;
  }
  return true;
}

/** The active tab encoded in a query string. Anything unknown means "all". */
export function tabFromQuery(query: string): CallsTab {
  const value = new URLSearchParams(query).get(TAB_KEY);
  if (value === "leads" || value === "recordings") return value;
  return "all";
}

/**
 * Read a 1-based page number out of a query value. Anything missing or
 * malformed falls back to page 1 — a shared link with `?page=abc` must not
 * produce an empty, unreachable result set.
 */
export function readPageParam(value: string | null | undefined): number {
  const parsed = Number(value ?? "1");
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.floor(parsed);
}

/**
 * The complete URL-backed view state, read from one query string.
 *
 * The page keeps its working state in React and mirrors the ACTIVE tab into
 * the URL. The URL can also change for reasons this page did not author:
 * browser back/forward, a shared link opened in this tab (a client-side
 * navigation keeps the component mounted, so the state is NOT re-created),
 * or a manual edit of the address bar. In those cases the React state is
 * stale and the single URL writer would immediately overwrite the URL the
 * user is actually looking at.
 *
 * This snapshot is the one place the page rebuilds its state from, so every
 * URL-backed field reads from the same values.
 */
export interface CallsUrlState {
  tab: CallsTab;
  q: string;
  page: number;
  filters: CallFilters;
  lq: string;
  lstatus: string;
  lsource: string;
  lagent: string;
  lstart: string;
  lend: string;
  lpage: number;
  rq: string;
  rpage: number;
}

/** Parse every URL-backed field of the Calls Hub out of one query string. */
export function readCallsUrlState(query: string): CallsUrlState {
  const params = new URLSearchParams(query);
  return {
    tab: tabFromQuery(query),
    q: cleanParam(params.get("q")),
    page: readPageParam(params.get("page")),
    filters: parseCallFilters(query),
    lq: cleanParam(params.get("lq")),
    lstatus: cleanParam(params.get("lstatus")),
    lsource: cleanParam(params.get("lsource")),
    lagent: cleanParam(params.get("lagent")),
    lstart: cleanParam(params.get("lstart")),
    lend: cleanParam(params.get("lend")),
    lpage: readPageParam(params.get("lpage")),
    rq: cleanParam(params.get("rq")),
    rpage: readPageParam(params.get("rpage")),
  };
}

function cleanParam(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseDateParam(value: string | null | undefined): string {
  const cleaned = cleanParam(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return "";
  const [year, month, day] = cleaned.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return "";
  }
  return cleaned;
}

function parseBooleanParam(value: string | null | undefined): string {
  const cleaned = cleanParam(value).toLowerCase();
  if (cleaned === "true" || cleaned === "1" || cleaned === "yes") return "true";
  if (cleaned === "false" || cleaned === "0" || cleaned === "no") return "false";
  return "";
}

function parseBufferParam(value: string | null | undefined): string {
  const cleaned = cleanParam(value).toLowerCase();
  if (cleaned === "crossed" || cleaned === "not_crossed") return cleaned;
  return "";
}

function parseStateParam(value: string | null | undefined): string {
  const states = cleanParam(value)
    .split(",")
    .map((state) => state.trim())
    .filter(Boolean);
  return Array.from(new Set(states)).join(",");
}

function sortedEntries(query: string): Array<[string, string]> {
  return Array.from(new URLSearchParams(query).entries()).sort((x, y) => {
    if (x[0] !== y[0]) return x[0] < y[0] ? -1 : 1;
    if (x[1] !== y[1]) return x[1] < y[1] ? -1 : 1;
    return 0;
  });
}
