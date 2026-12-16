/**
 * Phase B1 — signup onboarding (products + licensed states).
 *
 * One module, two consumers:
 *
 *  • CLIENT — the signup wizard (step 2) and the dashboard shell read the
 *    pending signup preferences from localStorage and push them to the server
 *    through `ensureAgentProfile()`.
 *  • SERVER — the agent auto-create route and the signup preferences route
 *    share ONE write path, `applySignupPreferences()`, which validates the
 *    selection and applies it to the (lazily created) agent row.
 *
 * Client components import this module, so it must stay free of server-only
 * imports (db pool / repositories). The server write path therefore receives
 * its store as an argument — the routes own the wiring.
 */

import { US_STATE_CODES } from "@/lib/us-states";
import { ValidationError } from "@/server/errors";

/** localStorage key holding the wizard's product/state selection. */
export const PENDING_SIGNUP_PREFERENCES_KEY = "pending_signup_preferences";
/** localStorage key carrying the signup email from step 1 to step 2. */
export const PENDING_SIGNUP_EMAIL_KEY = "pending_signup_email";
/** Preferences older than 24h are ignored — a stale tab must not re-apply them. */
export const PENDING_SIGNUP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const VALID_STATE_CODES: ReadonlySet<string> = new Set(US_STATE_CODES);

/** The stored signup selection. */
export interface PendingSignupPreferences {
  /** Product NAMES (e.g. "Final Expense") — agents.skills stores names, not slugs. */
  products: string[];
  /** Licensed state CODES (e.g. "TX"). Optional — may be empty. */
  states: string[];
  /** Email the selection was made for. */
  email: string;
  /** Epoch millis the selection was saved. */
  savedAt: number;
}

/** Why a stored selection was not applied. */
export type PendingSignupReason =
  | "missing"
  | "malformed"
  | "expired"
  | "email-mismatch"
  | "not-signed-in"
  | "request-failed";

/** Minimal storage surface (window.localStorage satisfies it). */
export interface PendingSignupStorage {
  getItem(key: string): string | null;
  setItem?(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface PendingSignupReadOptions {
  storage?: PendingSignupStorage | null;
  now?: number;
  /** Signed-in user email — a selection made for another account is ignored. */
  signedInEmail?: string | null;
}

export interface PendingSignupReadResult {
  preferences: PendingSignupPreferences | null;
  reason?: PendingSignupReason;
}

/** Response shape the client helper needs from the server. */
export interface EnsureAgentProfileResponse {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

export type EnsureAgentProfileFetcher = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<EnsureAgentProfileResponse>;

export interface EnsureAgentProfileOptions {
  storage?: PendingSignupStorage | null;
  /** Signed-in user email — mismatches are never applied. */
  signedInEmail?: string | null;
  /** Endpoint that applies the selection (defaults to the signup route). */
  endpoint?: string;
  /** Injectable fetch (tests). */
  fetcher?: EnsureAgentProfileFetcher;
  now?: number;
  /** Post even without a stored selection (the dashboard still creates the row). */
  allowEmpty?: boolean;
  /** Drop the stored selection once the server confirms it. */
  clearOnSuccess?: boolean;
}

export interface EnsureAgentProfileResult {
  /** True when a stored selection was sent and accepted by the server. */
  applied: boolean;
  /** Set when the selection was not applied. */
  reason?: PendingSignupReason;
  /** The selection that was sent (when it was valid) — null/undefined = absent. */
  preferences?: PendingSignupPreferences | null | undefined;
  /** Agent id the server confirmed, when it returned one. */
  agentId?: string | null;
  /** True when the stored selection was removed after the server confirmed. */
  cleared?: boolean;
}

/** The agent row fields the write path touches. */
export interface AgentOnboardingAgentRow {
  id: string;
  agency_id: string | null;
  membership_id: string | null;
  user_id: string | null;
  skills: string[];
  states: string[];
}

/** Server-side dependencies of the single write path (wired by the routes). */
export interface AgentOnboardingStore {
  /** The caller's ACTIVE membership — never an arbitrary agency. */
  findActiveMembership(userId: string): Promise<{ id: string; agency_id: string } | null>;
  findByMembershipId(membershipId: string): Promise<AgentOnboardingAgentRow | null>;
  /** Pending-at-signup row, keyed by login identity. */
  findByUserId(userId: string): Promise<AgentOnboardingAgentRow | null>;
  create(data: {
    agency_id: string | null;
    membership_id: string | null;
    user_id: string;
    skills?: string[];
    states?: string[];
    endpoint_types?: string[];
  }): Promise<AgentOnboardingAgentRow>;
  update(id: string, data: {
    agency_id?: string | null;
    membership_id?: string | null;
    skills?: string[];
    states?: string[];
  }): Promise<AgentOnboardingAgentRow>;
  /** Validates product names against the active catalogue (throws ValidationError). */
  assertValidSkills(names: string[]): Promise<string[]>;
}

/** Preferences as they arrive from a request body. */
export interface SignupPreferenceInput {
  products?: string[];
  states?: string[];
}

export interface ApplySignupPreferencesResult {
  agent: AgentOnboardingAgentRow;
  /** True when the agent row was created by this call. */
  created: boolean;
  /** True when the agent row was updated with the preferences. */
  updated: boolean;
  /** Product names on the row after the write. */
  products: string[];
  /** State codes on the row after the write. */
  states: string[];
}

// ── pure helpers ──────────────────────────────────────────────────────────

/** Trim + de-duplicate product names, preserving order. */
export function normalizePreferenceList(values: unknown): string[] {
  const list = Array.isArray(values) ? values : [];
  const out: string[] = [];
  for (const value of list) {
    if (typeof value !== "string") continue;
    const name = value.trim();
    if (!name) continue;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

/**
 * Normalize state codes. Unknown codes are dropped; with `strict` they are
 * rejected with a ValidationError (server write path).
 */
export function normalizeStateCodes(
  values: unknown,
  options?: { strict?: boolean },
): string[] {
  const list = Array.isArray(values) ? values : [];
  const out: string[] = [];
  const invalid: string[] = [];
  for (const value of list) {
    if (typeof value !== "string") {
      invalid.push(String(value));
      continue;
    }
    const code = value.trim().toUpperCase();
    if (!VALID_STATE_CODES.has(code)) {
      invalid.push(code);
      continue;
    }
    if (!out.includes(code)) out.push(code);
  }
  if (invalid.length > 0 && options?.strict) {
    throw new ValidationError(`Unknown states: ${invalid.join(", ")}`);
  }
  return out;
}

/** Union of two lists, preserving order and dropping duplicates. */
export function mergePreferenceLists(existing: unknown, incoming: unknown): string[] {
  const out: string[] = [];
  for (const list of [existing, incoming]) {
    const values = Array.isArray(list) ? list : [];
    for (const value of values) {
      if (typeof value !== "string") continue;
      const name = value.trim();
      if (!name || out.includes(name)) continue;
      out.push(name);
    }
  }
  return out;
}

/** Case-insensitive email comparison (blank never matches a real address). */
export function emailsMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = (a ?? "").trim().toLowerCase();
  const right = (b ?? "").trim().toLowerCase();
  if (!left || !right) return true;
  return left === right;
}

/** Step 1 gate: the Terms + Privacy checkbox must be accepted. */
export function validateSignupTerms(accepted: boolean): { ok: boolean; message?: string } {
  if (accepted) return { ok: true };
  return {
    ok: false,
    message: "You must accept the Terms of Service and Privacy Policy to create an account.",
  };
}

/** Step 2 gate: at least one product is required (licensed states are optional). */
export function validateSignupProducts(products: unknown): { ok: boolean; message?: string } {
  if (normalizePreferenceList(products).length > 0) return { ok: true };
  return { ok: false, message: "Select at least one product you sell." };
}

// ── client: stored preferences ─────────────────────────────────────────────

function resolveStorage(storage?: PendingSignupStorage | null): PendingSignupStorage | null {
  if (storage !== undefined) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Parse the stored selection. Malformed input yields null (never throws). */
export function parsePendingSignupPreferences(
  raw: string | null,
): PendingSignupPreferences | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record.products)) return null;
  if (typeof record.savedAt !== "number" || !Number.isFinite(record.savedAt)) return null;
  return {
    products: normalizePreferenceList(record.products),
    states: normalizeStateCodes(record.states),
    email: typeof record.email === "string" ? record.email.trim() : "",
    savedAt: record.savedAt,
  };
}

/** True when the stored selection is older than the 24h window. */
export function isPendingSignupExpired(
  preferences: Pick<PendingSignupPreferences, "savedAt">,
  now: number = Date.now(),
): boolean {
  return now - preferences.savedAt > PENDING_SIGNUP_MAX_AGE_MS;
}

/** Read the stored selection with the reason it was rejected (if any). */
export function readPendingSignupPreferencesDetailed(
  options: PendingSignupReadOptions = {},
): PendingSignupReadResult {
  const storage = resolveStorage(options.storage);
  if (!storage) return { preferences: null, reason: "missing" };
  let raw: string | null = null;
  try {
    raw = storage.getItem(PENDING_SIGNUP_PREFERENCES_KEY);
  } catch {
    return { preferences: null, reason: "malformed" };
  }
  if (raw == null) return { preferences: null, reason: "missing" };
  const preferences = parsePendingSignupPreferences(raw);
  if (!preferences) return { preferences: null, reason: "malformed" };
  const now = options.now ?? Date.now();
  if (isPendingSignupExpired(preferences, now)) {
    return { preferences: null, reason: "expired" };
  }
  if (!emailsMatch(preferences.email, options.signedInEmail)) {
    return { preferences: null, reason: "email-mismatch" };
  }
  return { preferences };
}

/** Read the stored selection (null when missing, malformed, expired or foreign). */
export function readPendingSignupPreferences(
  options: PendingSignupReadOptions = {},
): PendingSignupPreferences | null {
  return readPendingSignupPreferencesDetailed(options).preferences;
}

/** Persist the selection for the (still signed out) signup wizard. */
export function writePendingSignupPreferences(
  preferences: { products: unknown; states?: unknown; email?: string },
  options: { storage?: PendingSignupStorage | null; now?: number } = {},
): PendingSignupPreferences {
  const storage = resolveStorage(options.storage);
  const payload: PendingSignupPreferences = {
    products: normalizePreferenceList(preferences.products),
    states: normalizeStateCodes(preferences.states),
    email: (preferences.email ?? "").trim(),
    savedAt: options.now ?? Date.now(),
  };
  try {
    storage?.setItem?.(PENDING_SIGNUP_PREFERENCES_KEY, JSON.stringify(payload));
  } catch {
    /* storage unavailable (private mode / quota) — the server copy still applies */
  }
  return payload;
}

/** Drop the stored selection. */
export function clearPendingSignupPreferences(
  options: { storage?: PendingSignupStorage | null } = {},
): void {
  const storage = resolveStorage(options.storage);
  try {
    storage?.removeItem?.(PENDING_SIGNUP_PREFERENCES_KEY);
  } catch {
    /* best-effort */
  }
}

/** Step 1 hands the signup email to step 2. */
export function writePendingSignupEmail(
  email: string,
  options: { storage?: PendingSignupStorage | null } = {},
): void {
  const storage = resolveStorage(options.storage);
  try {
    storage?.setItem?.(PENDING_SIGNUP_EMAIL_KEY, (email ?? "").trim());
  } catch {
    /* best-effort */
  }
}

/** Read the email handed over by step 1 ("" when unknown). */
export function readPendingSignupEmail(
  options: { storage?: PendingSignupStorage | null } = {},
): string {
  const storage = resolveStorage(options.storage);
  try {
    return (storage?.getItem(PENDING_SIGNUP_EMAIL_KEY) ?? "").trim();
  } catch {
    return "";
  }
}

/** Drop the step-1 email hand-over. */
export function clearPendingSignupEmail(
  options: { storage?: PendingSignupStorage | null } = {},
): void {
  const storage = resolveStorage(options.storage);
  try {
    storage?.removeItem?.(PENDING_SIGNUP_EMAIL_KEY);
  } catch {
    /* best-effort */
  }
}

// ── client: push the stored selection to the server ───────────────────────

/**
 * Read the stored signup selection and POST it to the server.
 *
 * Idempotent by construction: the same selection can be applied repeatedly —
 * the server merges (union) products and states instead of duplicating them.
 * Never throws: a missing, malformed, expired or foreign selection degrades
 * to a no-op.
 */
export async function ensureAgentProfile(
  options: EnsureAgentProfileOptions = {},
): Promise<EnsureAgentProfileResult> {
  const now = options.now ?? Date.now();
  const read = readPendingSignupPreferencesDetailed({
    storage: options.storage,
    now,
    signedInEmail: options.signedInEmail,
  });
  const preferences = read.preferences;

  if (!preferences && !options.allowEmpty) {
    return {
      applied: false,
      reason: read.reason ?? "missing",
      agentId: null,
      cleared: false,
    };
  }

  const fetcher: EnsureAgentProfileFetcher | null =
    options.fetcher ??
    (typeof fetch === "function"
      ? (url, init) => fetch(url, init) as Promise<EnsureAgentProfileResponse>
      : null);
  if (!fetcher) {
    return {
      applied: false,
      reason: "request-failed",
      preferences,
      agentId: null,
      cleared: false,
    };
  }

  const endpoint = options.endpoint ?? "/api/v1/signup/preferences";
  const body = preferences
    ? { products: preferences.products, states: preferences.states }
    : {};

  let response: EnsureAgentProfileResponse;
  try {
    response = await fetcher(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return {
      applied: false,
      reason: "request-failed",
      preferences,
      agentId: null,
      cleared: false,
    };
  }

  if (!response || !response.ok) {
    const status = response?.status ?? 0;
    return {
      applied: false,
      reason: status === 401 || status === 403 ? "not-signed-in" : "request-failed",
      preferences,
      agentId: null,
      cleared: false,
    };
  }

  let agentId: string | null = null;
  try {
    const payload = (await response.json()) as { data?: { id?: string } } | null;
    agentId = payload?.data?.id ?? null;
  } catch {
    /* body was not JSON — the write still succeeded */
  }

  let cleared = false;
  if (preferences && options.clearOnSuccess) {
    clearPendingSignupPreferences({ storage: options.storage });
    cleared = true;
  }

  return {
    applied: Boolean(preferences),
    reason: preferences ? undefined : read.reason,
    preferences,
    agentId,
    cleared,
  };
}

// ── server: the single write path ─────────────────────────────────────────

/**
 * Apply signup preferences to the caller's agent row.
 *
 * Rules:
 *  • products are NAMES and are validated against the active catalogue;
 *  • states are 2-letter US codes (optional, may be empty);
 *  • a membership-scoped agent wins when the caller has an active membership;
 *  • a membership-less signup NEVER lands in an arbitrary agency — it keeps
 *    its own pending row (keyed by login identity), so no second pending row
 *    is ever created;
 *  • applying the same selection twice is a no-op (union, never duplicates).
 */
export async function ensureAgentProfileForUser(
  userId: string,
  preferences: SignupPreferenceInput | undefined,
  store: AgentOnboardingStore,
): Promise<ApplySignupPreferencesResult> {
  const products = normalizePreferenceList(preferences?.products);
  const states = normalizeStateCodes(preferences?.states, { strict: true });
  if (products.length > 0) {
    await store.assertValidSkills(products);
  }

  const membership = await store.findActiveMembership(userId);
  let agent = membership ? await store.findByMembershipId(membership.id) : null;
  const patch: {
    agency_id?: string | null;
    membership_id?: string | null;
    skills?: string[];
    states?: string[];
  } = {};

  if (!agent) {
    const pending = await store.findByUserId(userId);
    if (pending) {
      if (membership) {
        // The account joined an agency AFTER signing up: adopt its OWN pending
        // row instead of stranding a duplicate (one write, merged below).
        patch.agency_id = membership.agency_id;
        patch.membership_id = membership.id;
      }
      agent = pending;
    }
  }

  if (!agent) {
    const created = await store.create({
      agency_id: membership ? membership.agency_id : null,
      membership_id: membership ? membership.id : null,
      user_id: userId,
      endpoint_types: ["webrtc"],
      ...(products.length > 0 ? { skills: products } : {}),
      ...(states.length > 0 ? { states } : {}),
    });
    return {
      agent: created,
      created: true,
      updated: false,
      products: created.skills ?? products,
      states: created.states ?? states,
    };
  }

  const currentSkills = agent.skills ?? [];
  const currentStates = agent.states ?? [];
  const mergedSkills = mergePreferenceLists(currentSkills, products);
  const mergedStates = mergePreferenceLists(currentStates, states);
  if (mergedSkills.length !== currentSkills.length) patch.skills = mergedSkills;
  if (mergedStates.length !== currentStates.length) patch.states = mergedStates;

  if (Object.keys(patch).length > 0) {
    const updated = await store.update(agent.id, patch);
    return {
      agent: updated,
      created: false,
      updated: true,
      products: updated.skills ?? mergedSkills,
      states: updated.states ?? mergedStates,
    };
  }

  return {
    agent,
    created: false,
    updated: false,
    products: currentSkills,
    states: currentStates,
  };
}
