"use client";

/**
 * Admin › Payments › Credits — Phase D3 (UI).
 *
 * Money that moves without a Stripe receipt behind it has to answer four
 * questions later: who moved it, how much, to whose wallet, and from which
 * IP. This screen is the write side of that trail — one credit or debit, a
 * bulk CSV import, and the audit trail that proves what happened.
 *
 * The rules the UI enforces (the API enforces them again, server side):
 *   * the amount is DOLLARS, parsed with `parseAmountToCents` — never a float;
 *   * the amount is positive; the DIRECTION carries the sign;
 *   * every submission carries one idempotency key, reused on a retry of the
 *     SAME submission and replaced only when the form is reset;
 *   * the CSV import is all-or-nothing — one bad line applies nothing.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  ChangeEvent,
  FormEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from "react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { formatCents } from "@/lib/format";
import { parseAmountToCents, parseCreditCsv } from "@/domain/credit-csv";
import { showToast } from "@/lib/use-toast";

type CreditKind = "agent" | "agency";
type CreditDirection = "credit" | "debit";
type KindFilter = "all" | CreditKind;

const TRAIL_PAGE_SIZE = 25;
const TARGET_PAGE_SIZE = 100;
/** Browsing is capped at five agent pages and the agencies endpoint's first
 *  page. Exact codes, emails, slugs and ids remain usable as direct targets
 *  even when the target is outside those browsable rows. */
const MAX_TARGET_PAGES = 5;
/** How many matches the listbox renders at once. */
const MAX_VISIBLE_TARGETS = 50;
const MAX_REASON_LENGTH = 240;
/** Money requests get a finite wait. A timeout is an UNKNOWN outcome: the
 *  server may already have committed the adjustment. */
const MONEY_REQUEST_TIMEOUT_MS = 30_000;

const CSV_SAMPLE = `kind,target,amount,direction,reason
agent,AG-0002,250.00,credit,Goodwill credit
agency,AC-0001,100,,Move funds to the agency`;

export function buildCreditsExportUrl(
  agencyId: string,
  agentId: string,
  format: "csv" | "xlsx",
): string {
  const params = new URLSearchParams({ format });
  if (agencyId.trim()) params.set("agency_id", agencyId.trim());
  if (agentId.trim()) params.set("agent_id", agentId.trim());
  return `/api/v1/admin/credits/export?${params.toString()}`;
}

interface AgentOptionRow {
  id: string;
  display_code: string | null;
  user_name: string;
  user_email: string;
  agency_id: string | null;
}

interface AgencyOptionRow {
  id: string;
  name: string;
  slug: string;
  display_code: string | null;
}

interface TargetOption {
  id: string;
  kind: CreditKind;
  code: string | null;
  name: string;
  secondary: string;
  search: string;
  /** An exact backend identifier typed by the admin, not a loaded row. */
  direct?: boolean;
}

export interface CsvFileSelection {
  name: string;
  text: string;
}

interface TrailRow {
  id: string;
  created_at: string;
  agency_name: string | null;
  agency_code: string | null;
  agent_id: string | null;
  agent_code: string | null;
  agent_name: string | null;
  amount_cents: number | null;
  reason: string | null;
  actor_name: string | null;
  ip_address: string | null;
  ip_source: string | null;
  source: string | null;
  balance_after: number | null;
}

type TrailRowResponse = Omit<TrailRow, "amount_cents" | "balance_after"> & {
  amount_cents: number | string | null;
  balance_after: number | string | null;
};

interface BulkLineResult {
  line: number;
  kind: CreditKind;
  target: string;
  label: string | null;
  amountCents: number;
  reason: string | null;
  status: "applied" | "skipped";
  entryId: string | null;
  balanceAfter: number | null;
  message: string | null;
}

export interface BulkResult {
  batchId: string;
  contentFingerprint: string;
  applied: number;
  skipped: number;
  lines: BulkLineResult[];
  errors: Array<{ line: number; message: string }>;
}

/** The import outcome is ONE discriminated state. The renderer consumes this
 *  union, so a success can never be shown beside an error (or an empty state)
 *  through two independent pieces of component state. */
export type ImportState =
  | { kind: "idle"; message: string | null }
  | { kind: "loading"; message: string }
  | { kind: "success"; message: string; result: BulkResult }
  | { kind: "partial"; message: string; result: BulkResult; errors: string[] }
  | {
      kind: "error";
      message: string;
      errors: string[];
      conflict: boolean;
      outcome: "failed" | "unknown";
    };

interface Notice {
  tone: "ok" | "error";
  text: string;
}

/**
 * One idempotency key per submission attempt. `crypto.randomUUID()` is the
 * source; the getRandomValues branch only covers a non-secure context (the
 * console opened over plain http on a LAN), where randomUUID does not exist.
 */
function newIdempotencyKey(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const SINGLE_UNKNOWN_OUTCOME_MESSAGE =
  "We could not confirm the result — check the ledger before retrying. The connection ended before the server confirmed the adjustment.";
export const IMPORT_UNKNOWN_OUTCOME_MESSAGE =
  "We could not confirm the result — check the ledger before retrying. The connection ended before the server confirmed the import.";

export interface AdjustmentSubmission {
  kind: CreditKind;
  target: string;
  amount_cents: number;
  direction: CreditDirection;
  reason: string;
}

export interface AdjustmentAttempt {
  signature: string;
  key: string;
}

/** The signature covers every money-affecting field and the optional reason. */
export function adjustmentSignature(submission: AdjustmentSubmission): string {
  return JSON.stringify({
    kind: submission.kind,
    target: submission.target,
    amount_cents: submission.amount_cents,
    direction: submission.direction,
    reason: submission.reason,
  });
}

/** Reuse a key only for a byte-for-byte identical retry. */
export function resolveAdjustmentAttempt(
  current: AdjustmentAttempt | null,
  signature: string,
  createKey: () => string = newIdempotencyKey,
): AdjustmentAttempt {
  if (current?.signature === signature) return current;
  return { signature, key: createKey() };
}

/** PostgreSQL bigint arrives through `pg` as a string. Never round it into an
 *  unsafe JavaScript number: an unreadable money value renders as an em dash. */
export function normalizeTrailAmount(value: number | string | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "string" && !/^-?\d+$/.test(value.trim())) return null;
  const parsed = typeof value === "number" ? value : Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function normalizeTrailRow(row: TrailRowResponse): TrailRow {
  return {
    ...row,
    amount_cents: normalizeTrailAmount(row.amount_cents),
    balance_after: normalizeTrailAmount(row.balance_after),
  };
}

/** A file read is allowed to update the panel only if no newer selection or
 *  clear operation has superseded it. */
export function resolveCsvSelection(
  currentGeneration: number,
  candidate: { generation: number; name: string; text: string },
): CsvFileSelection | null {
  if (candidate.generation !== currentGeneration) return null;
  return { name: candidate.name, text: candidate.text };
}

/** Build the import body from the exact atomic file object captured at click. */
export function buildCreditImportBody(
  file: CsvFileSelection,
  confirmRepeat: boolean,
): { csv: string; confirm_repeat: boolean } {
  return { csv: file.text, confirm_repeat: confirmRepeat };
}

/** The API envelope declares errors as strings; do not cast arbitrary JSON. */
export function readStringArrayErrors(body: unknown): string[] {
  if (!body || typeof body !== "object") return [];
  const errors = (body as { errors?: unknown }).errors;
  if (!Array.isArray(errors)) return [];
  return errors.filter((error): error is string => typeof error === "string");
}

/** These HTTP statuses come from a timeout or an intermediary. They do not
 *  prove that the origin transaction failed, so the outcome remains unknown. */
export function isUnknownOutcomeStatus(status: number): boolean {
  return status === 408 || status === 502 || status === 503 || status === 504;
}

export function readApiMessage(body: unknown): string | null {
  if (!isRecord(body)) return null;
  return typeof body.message === "string" ? body.message : null;
}

const UUID_TARGET = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_TARGET = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AGENT_CODE_TARGET = /^AG-[A-Z0-9][A-Z0-9-]*$/i;
const AGENCY_CODE_TARGET = /^AC-[A-Z0-9][A-Z0-9-]*$/i;
const AGENCY_SLUG_TARGET = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;

/** True only for an identifier the API can resolve without a display label.
 *  Agent names are never accepted. Agency names are also refused as direct
 *  input: an agency selected from the list is sent by its UUID instead. */
export function isExactTargetIdentifier(kind: CreditKind, target: string): boolean {
  const value = target.trim();
  if (!value) return false;
  if (UUID_TARGET.test(value)) return true;
  if (kind === "agent") {
    return AGENT_CODE_TARGET.test(value) || EMAIL_TARGET.test(value);
  }
  return AGENCY_CODE_TARGET.test(value) || AGENCY_SLUG_TARGET.test(value);
}

export type ExactTargetResolution =
  | { ok: true; target: string }
  | { ok: false; message: string };

/** Refuse an unresolved/display-only target BEFORE a money request. */
export function resolveExactTarget(kind: CreditKind, target: string): ExactTargetResolution {
  const value = target.trim();
  if (!value) {
    return { ok: false, message: "Enter an exact target identifier." };
  }
  if (!isExactTargetIdentifier(kind, value)) {
    return {
      ok: false,
      message:
        kind === "agent"
          ? "Use the agent code (AG-0002), email, or uuid — not the agent's display name."
          : "Use the agency code (AC-0001), slug, or uuid — not the agency's display name.",
    };
  }
  return { ok: true, target: value };
}

/** Match the backend resolver without treating a display name as an exact
 *  identifier. UUIDs stay ambiguous under the All filter, so the admin chooses
 *  the wallet kind explicitly. */
export function directTargetKinds(query: string, kindFilter: KindFilter): CreditKind[] {
  const target = query.trim();
  if (!target) return [];
  const agentCode = AGENT_CODE_TARGET.test(target);
  const agencyCode = AGENCY_CODE_TARGET.test(target);
  const uuid = UUID_TARGET.test(target);
  const agentIdentifier = agentCode || EMAIL_TARGET.test(target) || uuid;
  const agencyIdentifier = agencyCode || AGENCY_SLUG_TARGET.test(target) || uuid;

  if (kindFilter === "agent") return agentIdentifier ? ["agent"] : [];
  if (kindFilter === "agency") return agencyIdentifier ? ["agency"] : [];
  if (agentCode || EMAIL_TARGET.test(target)) return ["agent"];
  if (agencyCode) return ["agency"];
  if (uuid) return ["agent", "agency"];
  return agencyIdentifier ? ["agency"] : [];
}

/** Parse money into cents and re-check the JavaScript safe-integer boundary
 *  explicitly. No float is ever allowed into a request body. */
export function normalizeSafeAmountCents(raw: string): number | null {
  const cents = parseAmountToCents(raw);
  if (cents === null || !Number.isSafeInteger(cents)) return null;
  return cents;
}

export type CsvImportPreflight =
  | { ok: true }
  | { ok: false; errors: string[] };

/** Parse the file in the browser before sending it. The server parser remains
 *  authoritative, but invalid decimals/scientific notation are refused here
 *  with the offending row named instead of travelling in the request. */
export function validateCsvImport(text: string): CsvImportPreflight {
  const parsed = parseCreditCsv(text);
  const errors = parsed.errors.map((error) => `Row ${error.line}: ${error.message}`);
  if (errors.length > 0) return { ok: false, errors };

  for (const row of parsed.rows) {
    if (!Number.isSafeInteger(row.amountCents)) {
      errors.push(`Row ${row.line}: the amount is outside the supported integer range.`);
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  if (parsed.rows.length === 0) {
    return { ok: false, errors: ["Row 1: the file has no adjustment rows."] };
  }
  return { ok: true };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isNullableSafeInteger(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value));
}

export interface SingleAdjustmentSuccess {
  entryId: string;
  amountCents: number;
  balanceAfter: number;
  label: string;
}

/** A 2xx response is not enough to claim success: the envelope must contain
 *  the explicit success flag and a complete, safe-integer money result. */
export function readSingleAdjustmentSuccess(
  body: unknown,
): { ok: true; data: SingleAdjustmentSuccess } | { ok: false } {
  if (!isRecord(body) || body.success !== true || !isRecord(body.data)) return { ok: false };
  const data = body.data;
  if (typeof data.entryId !== "string" || data.entryId.trim().length === 0) return { ok: false };
  if (typeof data.label !== "string") return { ok: false };
  if (typeof data.amountCents !== "number" || !Number.isSafeInteger(data.amountCents)) {
    return { ok: false };
  }
  if (typeof data.balanceAfter !== "number" || !Number.isSafeInteger(data.balanceAfter)) {
    return { ok: false };
  }
  return {
    ok: true,
    data: {
      entryId: data.entryId,
      amountCents: data.amountCents,
      balanceAfter: data.balanceAfter,
      label: data.label,
    },
  };
}

/** Read and validate the bulk result before the UI calls it successful. */
export function readBulkImportSuccess(
  body: unknown,
): { ok: true; data: BulkResult } | { ok: false } {
  if (!isRecord(body) || body.success !== true || !isRecord(body.data)) return { ok: false };
  const data = body.data;
  if (typeof data.batchId !== "string" || typeof data.contentFingerprint !== "string") {
    return { ok: false };
  }
  if (
    typeof data.applied !== "number" ||
    !Number.isSafeInteger(data.applied) ||
    data.applied < 0 ||
    typeof data.skipped !== "number" ||
    !Number.isSafeInteger(data.skipped) ||
    data.skipped < 0
  ) {
    return { ok: false };
  }
  if (!Array.isArray(data.lines) || !Array.isArray(data.errors)) return { ok: false };

  const lines: BulkLineResult[] = [];
  for (const value of data.lines) {
    if (!isRecord(value)) return { ok: false };
    if (typeof value.line !== "number" || !Number.isSafeInteger(value.line)) return { ok: false };
    if (value.kind !== "agent" && value.kind !== "agency") return { ok: false };
    if (typeof value.target !== "string") return { ok: false };
    if (typeof value.amountCents !== "number" || !Number.isSafeInteger(value.amountCents)) {
      return { ok: false };
    }
    if (value.status !== "applied" && value.status !== "skipped") return { ok: false };
    if (
      value.label !== null &&
      value.label !== undefined &&
      typeof value.label !== "string"
    ) {
      return { ok: false };
    }
    if (value.reason !== null && value.reason !== undefined && typeof value.reason !== "string") {
      return { ok: false };
    }
    if (value.entryId !== null && value.entryId !== undefined && typeof value.entryId !== "string") {
      return { ok: false };
    }
    if (!isNullableSafeInteger(value.balanceAfter)) return { ok: false };
    if (value.message !== null && value.message !== undefined && typeof value.message !== "string") {
      return { ok: false };
    }
    lines.push({
      line: value.line,
      kind: value.kind,
      target: value.target,
      label: value.label ?? null,
      amountCents: value.amountCents,
      reason: value.reason ?? null,
      status: value.status,
      entryId: value.entryId ?? null,
      balanceAfter: value.balanceAfter ?? null,
      message: value.message ?? null,
    });
  }

  const errors: Array<{ line: number; message: string }> = [];
  for (const value of data.errors) {
    if (!isRecord(value)) return { ok: false };
    if (typeof value.line !== "number" || !Number.isSafeInteger(value.line)) return { ok: false };
    if (typeof value.message !== "string") return { ok: false };
    errors.push({ line: value.line, message: value.message });
  }

  return {
    ok: true,
    data: {
      batchId: data.batchId,
      contentFingerprint: data.contentFingerprint,
      applied: data.applied,
      skipped: data.skipped,
      lines,
      errors,
    },
  };
}

export function classifyBulkImportResult(result: BulkResult): "success" | "partial" {
  return result.skipped > 0 || result.errors.length > 0 ? "partial" : "success";
}

export function createImportErrorState(
  message: string,
  errors: string[] = [],
  conflict = false,
  outcome: "failed" | "unknown" = "failed",
): ImportState {
  return { kind: "error", message, errors, conflict, outcome };
}

export function createImportSuccessState(message: string, result: BulkResult): ImportState {
  if (classifyBulkImportResult(result) === "partial") {
    return {
      kind: "partial",
      message,
      result,
      errors: result.errors.map((error) => `Row ${error.line}: ${error.message}`),
    };
  }
  return { kind: "success", message, result };
}

export type TrailState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "success"; rowCount: number }
  | { kind: "error"; message: string }
  | { kind: "partial"; rowCount: number; message: string };

/** The trail renderer consumes ONE discriminated state. Loading wins over a
 *  stale error, an empty trail is idle, and an error after rows were loaded
 *  is partial. No branch can render both an empty state and an error. */
export function getTrailViewState(
  error: string | null,
  loading: boolean,
  rowCount: number,
): TrailState {
  if (loading) return { kind: "loading" };
  if (error) {
    return rowCount > 0
      ? { kind: "partial", rowCount, message: error }
      : { kind: "error", message: error };
  }
  if (rowCount === 0) return { kind: "idle" };
  return { kind: "success", rowCount };
}

/** `+ $50.00` / `− $50.00` — the sign is explicit, never left to colour. */
function signedAmount(cents: number): string {
  return cents < 0 ? `−${formatCents(Math.abs(cents))}` : `+${formatCents(Math.abs(cents))}`;
}

/**
 * The trail timestamp. Explicit on purpose: a bare `toLocaleString()` renders
 * as "21:42:03 PM" on some ICU builds (24-hour clock AND a day period), which
 * reads like a broken clock on an audit row. An audit trail has to be
 * unambiguous, so the format is pinned: "Dec 14, 2026" + "02:42 PM".
 */
function stampParts(iso: string): { date: string; time: string } {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return { date: "—", time: "—" };
  const date = when.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
  const time = when.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  return { date, time };
}

function formatStampDate(iso: string): string {
  return stampParts(iso).date;
}

function formatStampTime(iso: string): string {
  return stampParts(iso).time;
}

/** Wait for a money request, but not forever. A timeout is handled as an
 *  unknown outcome, never as proof that the server rejected the request. */
async function fetchMoneyRequest(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), MONEY_REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * The dollar amount the admin typed, checked against the same rules the CSV
 * parser uses. Returns integer cents — the UI never multiplies a float.
 */
function validateAmount(raw: string): { cents: number | null; error: string | null } {
  const text = raw.trim().replace(/^\$/, "");
  if (!text) return { cents: null, error: "Enter an amount." };
  if (text.includes(",")) {
    return { cents: null, error: "Use a number like 250 or 250.00 — no thousands separators." };
  }
  if (/^-?\d+\.\d{3,}$/.test(text)) {
    return { cents: null, error: "Use at most two decimal places — $250.00, not $250.005." };
  }
  const cents = normalizeSafeAmountCents(text);
  if (cents === null) {
    return { cents: null, error: "Use a number like 250 or 250.00 — no letters, spaces or symbols." };
  }
  if (cents === 0) return { cents: null, error: "The amount cannot be zero." };
  if (cents < 0) {
    return { cents: null, error: "The amount must be positive — choose Debit to remove money." };
  }
  return { cents, error: null };
}

export default function CreditsPanel() {
  // ── Trail ────────────────────────────────────────────────────────────────
  const [trail, setTrail] = useState<TrailRow[]>([]);
  const [trailLoading, setTrailLoading] = useState(true);
  const [trailPage, setTrailPage] = useState(1);
  const [trailPages, setTrailPages] = useState(1);
  const [trailTotal, setTrailTotal] = useState(0);
  const [trailError, setTrailError] = useState<string | null>(null);
  const [trailAgencyId, setTrailAgencyId] = useState("");
  const [trailAgentId, setTrailAgentId] = useState("");

  const loadTrail = useCallback(async (page: number) => {
    setTrailLoading(true);
    setTrailError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(TRAIL_PAGE_SIZE),
      });
      if (trailAgencyId.trim()) params.set("agency_id", trailAgencyId.trim());
      if (trailAgentId.trim()) params.set("agent_id", trailAgentId.trim());
      const res = await fetch(`/api/v1/admin/credits?${params.toString()}`);
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setTrailError(body?.message ?? "The credits trail could not be loaded.");
        return;
      }
      const rows = Array.isArray(body?.data) ? (body.data as TrailRowResponse[]) : [];
      setTrail(rows.map(normalizeTrailRow));
      setTrailError(null);
      const pagination = body?.meta?.pagination;
      setTrailPages(pagination?.totalPages ?? 1);
      setTrailTotal(pagination?.total ?? 0);
      setTrailPage(pagination?.page ?? page);
    } catch {
      setTrailError("Network error loading the credits trail.");
    } finally {
      setTrailLoading(false);
    }
  }, [trailAgencyId, trailAgentId]);

  useEffect(() => {
    void loadTrail(1);
  }, [loadTrail]);

  // ── Targets (agents + agencies) ─────────────────────────────────────────
  const [agents, setAgents] = useState<AgentOptionRow[]>([]);
  const [extraAgents, setExtraAgents] = useState<AgentOptionRow[]>([]);
  const [agencies, setAgencies] = useState<AgencyOptionRow[]>([]);
  const [agentsTotal, setAgentsTotal] = useState(0);

  const loadTargets = useCallback(async () => {
    // Agencies: the endpoint returns the first 100 rows, with no paging.
    try {
      const res = await fetch("/api/v1/agencies");
      if (res.ok) {
        const body = await res.json();
        const rows = (body?.data ?? body ?? []) as AgencyOptionRow[];
        setAgencies(rows.filter((r) => r?.id));
      }
    } catch {
      /* the picker simply stays empty */
    }

    // Agents: page through up to MAX_TARGET_PAGES so a code like AG-0123 is
    // reachable by search even when the platform has more than 100 agents.
    let page = 1;
    let total = 0;
    const collected: AgentOptionRow[] = [];
    while (page <= MAX_TARGET_PAGES) {
      let body: { data?: AgentOptionRow[]; pagination?: { total?: number } } | null = null;
      try {
        const res = await fetch(`/api/v1/agents?limit=${TARGET_PAGE_SIZE}&page=${page}`);
        if (!res.ok) break;
        body = await res.json();
      } catch {
        break;
      }
      const rows = (body?.data ?? []).filter((r) => r?.id);
      total = body?.pagination?.total ?? total;
      collected.push(...rows);
      if (rows.length < TARGET_PAGE_SIZE) break;
      page += 1;
    }
    setAgents(collected);
    setAgentsTotal(total || collected.length);
  }, []);

  useEffect(() => {
    void loadTargets();
  }, [loadTargets]);

  // ── Combobox state ──────────────────────────────────────────────────────
  const [targetQuery, setTargetQuery] = useState("");
  // The display label (for example "Name (AG-0002)") is not a filter query.
  const [targetFilterQuery, setTargetFilterQuery] = useState("");
  const [targetOpen, setTargetOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [selected, setSelected] = useState<TargetOption | null>(null);
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const listRef = useRef<HTMLUListElement | null>(null);
  const comboboxRef = useRef<HTMLDivElement | null>(null);

  // A name/email search reaches agents beyond the loaded pages. Exact codes
  // and ids do not depend on this endpoint's name/email-only search.
  useEffect(() => {
    const q = targetFilterQuery.trim();
    if (q.length < 2) {
      setExtraAgents([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/v1/agents?limit=${TARGET_PAGE_SIZE}&search=${encodeURIComponent(q)}`,
          { signal: controller.signal },
        );
        if (!res.ok) return;
        const body = await res.json();
        const rows = ((body?.data ?? []) as AgentOptionRow[]).filter((r) => r?.id);
        setExtraAgents(rows);
      } catch {
        /* aborted or offline — the loaded rows and exact target still work */
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [targetFilterQuery]);

  const options = useMemo<TargetOption[]>(() => {
    const seen = new Set<string>();
    const out: TargetOption[] = [];
    const push = (option: TargetOption) => {
      const key = `${option.kind}:${option.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(option);
    };
    for (const agent of [...agents, ...extraAgents]) {
      const name =
        agent.user_name?.trim() || agent.user_email?.trim() || agent.display_code || agent.id.slice(0, 8);
      push({
        id: agent.id,
        kind: "agent",
        code: agent.display_code,
        name,
        secondary: agent.user_email ?? "",
        search: `${agent.display_code ?? ""} ${name} ${agent.user_email ?? ""} ${agent.id}`.toLowerCase(),
      });
    }
    for (const agency of agencies) {
      const name = agency.name || agency.slug || agency.id.slice(0, 8);
      push({
        id: agency.id,
        kind: "agency",
        code: agency.display_code,
        name,
        secondary: agency.slug ?? "",
        search: `${agency.display_code ?? ""} ${name} ${agency.slug ?? ""} ${agency.id}`.toLowerCase(),
      });
    }
    return out;
  }, [agents, extraAgents, agencies]);

  const matches = useMemo(() => {
    const q = targetFilterQuery.trim().toLowerCase();
    return options.filter((option) => {
      if (kindFilter !== "all" && option.kind !== kindFilter) return false;
      if (!q) return true;
      return option.search.includes(q);
    });
  }, [options, targetFilterQuery, kindFilter]);

  const directTargets = useMemo<TargetOption[]>(() => {
    const query = targetFilterQuery.trim();
    const normalized = query.toLowerCase();
    return directTargetKinds(query, kindFilter)
      .filter((kind) => !options.some((option) => {
        if (option.kind !== kind) return false;
        const identifiers = kind === "agent"
          ? [option.id, option.code, option.secondary]
          : [option.id, option.code, option.secondary, option.name];
        return identifiers.some((value) => value?.trim().toLowerCase() === normalized);
      }))
      .map((kind) => ({
        id: query,
        kind,
        code: null,
        name: query,
        secondary: "Use as-is · exact target",
        search: "",
        direct: true,
      }));
  }, [targetFilterQuery, kindFilter, matches.length, options]);

  const visibleTargets = useMemo(
    () => [...directTargets, ...matches].slice(0, MAX_VISIBLE_TARGETS),
    [directTargets, matches],
  );

  // Keep the highlighted option inside the scroll viewport.
  useEffect(() => {
    if (!targetOpen || activeIndex < 0) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: "auto" });
  }, [activeIndex, targetOpen]);

  // Clicking anywhere else closes the listbox.
  useEffect(() => {
    if (!targetOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!comboboxRef.current?.contains(event.target as Node)) {
        setTargetOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [targetOpen]);

  function selectTarget(option: TargetOption) {
    setSelected(option);
    setTargetQuery(option.code ? `${option.name} (${option.code})` : option.name);
    setTargetFilterQuery("");
    setTargetOpen(false);
    setActiveIndex(-1);
    setFieldErrors((prev) => ({ ...prev, target: undefined }));
  }

  function onTargetKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!targetOpen) {
        setTargetOpen(true);
        setActiveIndex(visibleTargets.length > 0 ? 0 : -1);
        return;
      }
      setActiveIndex((i) => (visibleTargets.length === 0 ? -1 : (i + 1) % visibleTargets.length));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!targetOpen) {
        setTargetOpen(true);
        setActiveIndex(visibleTargets.length - 1);
        return;
      }
      setActiveIndex((i) => (visibleTargets.length === 0 ? -1 : i <= 0 ? visibleTargets.length - 1 : i - 1));
      return;
    }
    if (event.key === "Enter") {
      if (targetOpen && activeIndex >= 0 && visibleTargets[activeIndex]) {
        event.preventDefault();
        selectTarget(visibleTargets[activeIndex]);
      }
      return;
    }
    if (event.key === "Escape") {
      if (targetOpen) {
        event.preventDefault();
        setTargetOpen(false);
        setActiveIndex(-1);
      }
      return;
    }
    if (event.key === "Tab") {
      setTargetOpen(false);
      setActiveIndex(-1);
    }
  }

  // ── Single adjustment ───────────────────────────────────────────────────
  const [direction, setDirection] = useState<CreditDirection>("credit");
  const [amountInput, setAmountInput] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    target?: string;
    amount?: string;
    reason?: string;
  }>({});
  /** The key of the submission in flight (or of the failed one being retried). */
  const attemptRef = useRef<AdjustmentAttempt | null>(null);
  /** Roving focus for the direction radio group. */
  const directionRefs = useRef<Record<CreditDirection, HTMLButtonElement | null>>({
    credit: null,
    debit: null,
  });

  function resetForm() {
    setSelected(null);
    setTargetQuery("");
    setTargetFilterQuery("");
    setDirection("credit");
    setAmountInput("");
    setReason("");
    setFieldErrors({});
    // A reset is a new submission — the spent key is dropped. The notice is
    // NOT cleared here: the success message is set right after the reset and
    // must survive it (it is what the live region announces).
    attemptRef.current = null;
  }

  async function submitAdjustment(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;

    const errors: { target?: string; amount?: string; reason?: string } = {};
    const targetResolution = selected ? resolveExactTarget(selected.kind, selected.id) : null;
    if (!selected) {
      errors.target = targetQuery.trim()
        ? "Choose an exact target: agent code/email/uuid, or agency code/slug/uuid."
        : "Pick the agent or agency to adjust.";
    } else if (!targetResolution?.ok) {
      errors.target = targetResolution?.message ?? "Choose an exact target identifier.";
    }
    const { cents, error } = validateAmount(amountInput);
    if (error) errors.amount = error;
    if (reason.trim().length > MAX_REASON_LENGTH) {
      errors.reason = `The reason is limited to ${MAX_REASON_LENGTH} characters.`;
    }
    setFieldErrors(errors);
    if (error || !selected || cents === null || !targetResolution?.ok) {
      setNotice({ tone: "error", text: "Fix the highlighted fields before applying the adjustment." });
      return;
    }

    // One key per submission. A retry of the SAME submission reuses it; a
    // changed form is a new submission and gets a new key.
    const signature = adjustmentSignature({
      kind: selected.kind,
      target: targetResolution.target,
      amount_cents: cents,
      direction,
      reason: reason.trim(),
    });
    const attempt = resolveAdjustmentAttempt(attemptRef.current, signature);
    attemptRef.current = attempt;
    const key = attempt.key;

    setSubmitting(true);
    setNotice(null);
    try {
      const res = await fetchMoneyRequest("/api/v1/admin/credits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: selected.kind,
          target: targetResolution.target,
          amount_cents: cents,
          direction,
          reason: reason.trim() || undefined,
          idempotency_key: key,
        }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (res.ok) {
        const success = readSingleAdjustmentSuccess(body);
        const expectedAmount = direction === "debit" ? -cents : cents;
        if (!success.ok || success.data.amountCents !== expectedAmount) {
          // The transport said 2xx, but there is no complete explicit success
          // result. Do not claim that money moved.
          setNotice({ tone: "error", text: SINGLE_UNKNOWN_OUTCOME_MESSAGE });
          setTrailPage(1);
          void loadTrail(1);
          return;
        }
        const label = success.data.label || selected.name;
        const balanceAfter = success.data.balanceAfter;
        const verb = direction === "debit" ? "Debited" : "Credited";
        setNotice({
          tone: "ok",
          text: `${verb} ${formatCents(cents)} — ${label}. New balance ${formatCents(balanceAfter)}.`,
        });
        showToast(`${verb} ${formatCents(cents)} · ${label}`, "success");
        // The submission succeeded — the form resets and the next submission
        // gets a fresh idempotency key.
        resetForm();
        setTrailPage(1);
        void loadTrail(1);
      } else {
        if (isUnknownOutcomeStatus(res.status)) {
          setNotice({ tone: "error", text: SINGLE_UNKNOWN_OUTCOME_MESSAGE });
          setTrailPage(1);
          void loadTrail(1);
          return;
        }
        // The server message is shown verbatim — an overdraw says exactly how
        // much was available, and the admin must read that, not a paraphrase.
        const message = readApiMessage(body) ?? "The adjustment could not be applied.";
        setNotice({ tone: "error", text: message });
        showToast(message, "error");
        if (res.status === 409) {
          // The idempotency replay proves a previous attempt landed. Show it.
          setTrailPage(1);
          void loadTrail(1);
        }
      }
    } catch {
      setNotice({ tone: "error", text: SINGLE_UNKNOWN_OUTCOME_MESSAGE });
      // A rejected/expired fetch says nothing about whether the server committed.
      setTrailPage(1);
      void loadTrail(1);
    } finally {
      setSubmitting(false);
    }
  }

  // ── Bulk CSV import ─────────────────────────────────────────────────────
  const [csvFile, setCsvFile] = useState<CsvFileSelection | null>(null);
  const [csvPendingName, setCsvPendingName] = useState("");
  const [csvReading, setCsvReading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importState, setImportState] = useState<ImportState>({ kind: "idle", message: null });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const csvGenerationRef = useRef(0);

  // A file read cannot be cancelled, but its result can be ignored. Bumping
  // the generation on unmount prevents a late read from updating dead state.
  useEffect(() => {
    return () => {
      csvGenerationRef.current += 1;
    };
  }, []);

  async function onPickFile(file: File | null) {
    if (!file || importing) return;
    const generation = ++csvGenerationRef.current;
    // The old contents are unusable from the instant a new file is chosen.
    setCsvFile(null);
    setCsvPendingName(file.name);
    setCsvReading(true);
    setImportState({ kind: "loading", message: `Reading ${file.name}…` });
    try {
      const text = await file.text();
      const selection = resolveCsvSelection(csvGenerationRef.current, {
        generation,
        name: file.name,
        text,
      });
      if (!selection) return;
      setCsvFile(selection);
      setCsvPendingName("");
      setImportState({
        kind: "idle",
        message: `Loaded ${selection.name} — check the rules below, then apply.`,
      });
    } catch {
      if (generation !== csvGenerationRef.current) return;
      setCsvFile(null);
      setCsvPendingName("");
      setImportState(createImportErrorState("The file could not be read."));
    } finally {
      if (generation === csvGenerationRef.current) setCsvReading(false);
    }
  }

  async function applyImport(confirmRepeat: boolean) {
    // Capture the exact name+text object. A later render cannot change this
    // request's contents, and stale completions are discarded below.
    const file = csvFile;
    if (!file || csvReading || importing) return;

    // Reject malformed/unsafe amounts before a request leaves the browser.
    // The message names the offending row.
    const preflight = validateCsvImport(file.text);
    if (!preflight.ok) {
      setImportState(
        createImportErrorState(
          "Nothing was submitted — fix the invalid rows before importing.",
          preflight.errors,
        ),
      );
      return;
    }

    const generation = csvGenerationRef.current;
    setImporting(true);
    setImportState({
      kind: "loading",
      message: confirmRepeat ? "Confirming and importing…" : "Importing…",
    });
    try {
      const res = await fetchMoneyRequest("/api/v1/admin/credits/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildCreditImportBody(file, confirmRepeat)),
      });
      const body: unknown = await res.json().catch(() => null);
      if (generation !== csvGenerationRef.current) return;
      if (res.status === 409) {
        // The same adjustments were imported before — nothing was applied.
        setImportState(
          createImportErrorState(
            readApiMessage(body) ??
              "These adjustments were already imported. Confirm to apply them again.",
            [],
            true,
          ),
        );
        return;
      }
      if (res.status === 422) {
        // All-or-nothing: show EVERY line error, nothing was applied.
        setImportState(
          createImportErrorState(
            readApiMessage(body) ?? "Nothing was applied — the file has errors.",
            readStringArrayErrors(body),
          ),
        );
        return;
      }
      if (!res.ok) {
        if (isUnknownOutcomeStatus(res.status)) {
          setImportState(
            createImportErrorState(IMPORT_UNKNOWN_OUTCOME_MESSAGE, [], false, "unknown"),
          );
          setTrailPage(1);
          void loadTrail(1);
          return;
        }
        setImportState(
          createImportErrorState(
            readApiMessage(body) ?? "The import could not be applied.",
            readStringArrayErrors(body),
          ),
        );
        return;
      }
      const success = readBulkImportSuccess(body);
      if (!success.ok) {
        setImportState(createImportErrorState(IMPORT_UNKNOWN_OUTCOME_MESSAGE, [], false, "unknown"));
        setTrailPage(1);
        void loadTrail(1);
        return;
      }
      setImportState(
        createImportSuccessState(
          readApiMessage(body) ?? "The import completed successfully.",
          success.data,
        ),
      );
      setTrailPage(1);
      void loadTrail(1);
    } catch {
      if (generation !== csvGenerationRef.current) return;
      setImportState(createImportErrorState(IMPORT_UNKNOWN_OUTCOME_MESSAGE, [], false, "unknown"));
      setTrailPage(1);
      void loadTrail(1);
    } finally {
      if (generation === csvGenerationRef.current) setImporting(false);
    }
  }

  function clearImport() {
    if (importing || csvReading) return;
    csvGenerationRef.current += 1;
    setCsvFile(null);
    setCsvPendingName("");
    setCsvReading(false);
    setImportState({ kind: "idle", message: null });
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  // ── Trail columns ───────────────────────────────────────────────────────
  const trailColumns = useMemo<Column<TrailRow>[]>(
    () => [
      {
        key: "created_at",
        header: "Date",
        render: (row) => (
          /* Date over time on two lines — the same reading, without a 200px
             column that pushed the balance off the right edge. */
          <span className="u-display-block u-white-space-nowrap">
            <span className="text-mono-sm u-font-size-var-text-xs u-display-block">
              {formatStampDate(row.created_at)}
            </span>
            <span className="text-mono-sm u-font-size-var-text-xs u-display-block text-muted">
              {formatStampTime(row.created_at)}
            </span>
          </span>
        ),
      },
      {
        key: "agency",
        header: "Account",
        render: (row) => (
          <span className="u-font-size-var-text-xs">
            <strong>{row.agency_name ?? "—"}</strong>
            {row.agency_code ? (
              <span className="text-muted u-margin-left-6px">{row.agency_code}</span>
            ) : null}
          </span>
        ),
      },
      {
        key: "agent",
        header: "Agent",
        render: (row) =>
          row.agent_id ? (
            <span className="u-font-size-var-text-xs">
              <strong>{row.agent_name || "—"}</strong>
              {row.agent_code ? (
                <span className="text-muted u-margin-left-6px">{row.agent_code}</span>
              ) : null}
            </span>
          ) : (
            <span className="text-muted u-font-size-var-text-xs">Agency pot</span>
          ),
      },
      {
        key: "amount_cents",
        header: "Amount",
        render: (row) => {
          if (row.amount_cents == null) {
            return <span className="text-muted u-font-size-var-text-xs">—</span>;
          }
          const isCredit = row.amount_cents >= 0;
          return (
            <span
              className={`text-mono-sm u-font-size-var-text-xs ${
                isCredit ? "u-color-var-success" : "u-color-var-danger"
              }`}
            >
              <strong>{signedAmount(row.amount_cents)}</strong>
            </span>
          );
        },
      },
      {
        key: "reason",
        header: "Reason",
        render: (row) => (
          <span className="u-font-size-var-text-xs">{row.reason || "—"}</span>
        ),
      },
      {
        key: "actor_name",
        header: "By",
        render: (row) => (
          <span className="u-font-size-var-text-xs">{row.actor_name || "—"}</span>
        ),
      },
      {
        key: "ip_address",
        header: "IP",
        render: (row) => (
          /* The address is the audit fact; the header it arrived in is the
             provenance. Two lines keeps the address readable and the column
             narrow enough for the whole row to fit at 1440. */
          <span className="u-display-block">
            <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
              {row.ip_address || "—"}
            </span>
            {row.ip_source && row.ip_source !== "unknown" ? (
              <span className="text-muted u-display-block u-font-size-var-text-xs">
                {row.ip_source}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        key: "balance_after",
        header: "Balance after",
        render: (row) => (
          <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">
            {row.balance_after == null ? "—" : formatCents(row.balance_after)}
          </span>
        ),
      },
      {
        key: "source",
        header: "Source",
        render: (row) => (
          <span className="cc-badge">
            {row.source === "admin_credits_bulk" ? "CSV import" : "Single"}
          </span>
        ),
      },
    ],
    [],
  );

  const agentCount = agents.length;
  const agencyCount = agencies.length;
  const loadedMoreThanShown = matches.length > MAX_VISIBLE_TARGETS;
  const trailState = getTrailViewState(trailError, trailLoading, trail.length);
  const trailErrorMessage =
    trailState.kind === "error" || trailState.kind === "partial"
      ? trailState.message
      : trailError;
  const importToneClass =
    importState.kind === "success"
      ? "cc-credits__status--ok"
      : importState.kind === "idle" || importState.kind === "loading"
        ? ""
        : "cc-credits__status--error";
  const importMessage = importState.message;
  const importErrors =
    importState.kind === "error" || importState.kind === "partial"
      ? importState.errors
      : [];
  const importResult =
    importState.kind === "success" || importState.kind === "partial"
      ? importState.result
      : null;
  const importConflict = importState.kind === "error" && importState.conflict;

  return (
    <div className="cc-credits">
      <div className="cc-credits__grid">
        {/* ── One credit or debit ───────────────────────────────────────── */}
        <section className="card card--spacious u-padding-18px" aria-labelledby="credit-single-title">
          <h2 id="credit-single-title" className="settings-card-title u-font-size-var-text-sm">
            Adjust one wallet
          </h2>
          <p className="settings-card-sub">
            Credits add money to a pot, debits take it out. A debit can never overdraw — the
            server refuses it and says how much was actually there.
          </p>

          <form onSubmit={submitAdjustment} className="cc-credits__stack u-margin-top-var-space-3" aria-busy={submitting}>
            {/* Target */}
            <div className="cc-credits__field">
              <label className="cc-credits__label" htmlFor="credit-target">
                Target
              </label>
              <div className="u-display-flex u-gap-var-space-2 u-flex-wrap-wrap u-align-items-center">
                <div className="cc-credits__seg" role="group" aria-label="Filter targets by kind">
                  {(
                    [
                      { value: "all", label: "All" },
                      { value: "agent", label: "Agents" },
                      { value: "agency", label: "Agencies" },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={kindFilter === option.value}
                      onClick={() => {
                        setKindFilter(option.value);
                        setActiveIndex(-1);
                      }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <span className="cc-credits__hint">
                  {agentCount} agents loaded
                  {agentsTotal > agentCount ? ` of ${agentsTotal}` : ""} · {agencyCount} agencies
                </span>
              </div>

              <div className="cc-combobox" ref={comboboxRef}>
                <input
                  id="credit-target"
                  className="input"
                  role="combobox"
                  aria-haspopup="listbox"
                  aria-expanded={targetOpen}
                  aria-controls="credit-target-listbox"
                  aria-autocomplete="list"
                  aria-activedescendant={
                    targetOpen && activeIndex >= 0 && visibleTargets[activeIndex]
                      ? `credit-target-option-${activeIndex}`
                      : undefined
                  }
                  aria-invalid={fieldErrors.target ? true : undefined}
                  aria-describedby={fieldErrors.target ? "credit-target-error" : "credit-target-hint"}
                  autoComplete="off"
                  spellCheck={false}
                  value={targetQuery}
                  placeholder="Search by name, email or code (AG-0002 / AC-0001)…"
                  onChange={(event) => {
                    setTargetQuery(event.target.value);
                    setTargetFilterQuery(event.target.value);
                    setSelected(null);
                    setTargetOpen(true);
                    setActiveIndex(-1);
                  }}
                  onFocus={() => {
                    // A completed selection stays closed. Typing (or pressing
                    // an arrow key) can still open it explicitly.
                    if (!selected) setTargetOpen(true);
                  }}
                  onBlur={() => {
                    setTargetOpen(false);
                    setActiveIndex(-1);
                  }}
                  onKeyDown={onTargetKeyDown}
                />
                {targetOpen ? (
                  <ul id="credit-target-listbox" role="listbox" className="cc-combobox__list" ref={listRef}>
                    {visibleTargets.length === 0 ? (
                      <li className="cc-combobox__empty" role="option" aria-disabled="true" aria-selected="false">
                        No target matches that search.
                      </li>
                    ) : (
                      visibleTargets.map((option, index) => (
                        <li
                          key={`${option.kind}:${option.id}`}
                          id={`credit-target-option-${index}`}
                          data-index={index}
                          role="option"
                          aria-selected={selected?.id === option.id && selected?.kind === option.kind}
                          data-active={index === activeIndex}
                          className="cc-combobox__option"
                          onMouseDown={(event) => {
                            event.preventDefault();
                            selectTarget(option);
                          }}
                          onMouseEnter={() => setActiveIndex(index)}
                        >
                          <span>
                            {option.direct ? `Use ${option.name} as-is` : option.name}
                            {option.code ? (
                              <span className="cc-combobox__meta u-margin-left-6px">
                                {option.code}
                              </span>
                            ) : null}
                          </span>
                          <span className="cc-combobox__meta">
                            {option.kind === "agent" ? "Agent" : "Agency"}
                            {option.secondary ? ` · ${option.secondary}` : ""}
                          </span>
                        </li>
                      ))
                    )}
                  </ul>
                ) : null}
              </div>

              {fieldErrors.target ? (
                <p className="cc-credits__error" id="credit-target-error">
                  {fieldErrors.target}
                </p>
              ) : (
                <p className="cc-credits__hint" id="credit-target-hint">
                  Use the arrow keys to move through the list and Enter to pick one.
                  {loadedMoreThanShown
                    ? ` Refine the search — ${matches.length} targets match.`
                    : ""}
                </p>
              )}
              {selected ? (
                <p className="cc-credits__hint">
                  Selected: <strong>{selected.name}</strong>
                  {selected.code ? ` (${selected.code})` : ""} ·{" "}
                  {selected.kind === "agent" ? "Agent wallet" : "Agency wallet"}
                </p>
              ) : null}
            </div>

            {/* Direction */}
            <div className="cc-credits__field">
              <span className="cc-credits__label" id="credit-direction-label">
                Direction
              </span>
              <div
                className="cc-credits__seg"
                role="radiogroup"
                aria-labelledby="credit-direction-label"
              >
                {(["credit", "debit"] as const).map((value) => (
                  <button
                    key={value}
                    ref={(node) => {
                      directionRefs.current[value] = node;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={direction === value}
                    tabIndex={direction === value ? 0 : -1}
                    className={value === "credit" ? "cc-credits__seg--credit" : "cc-credits__seg--debit"}
                    onClick={() => setDirection(value)}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowRight" && event.key !== "ArrowDown" && event.key !== "ArrowLeft" && event.key !== "ArrowUp") {
                        return;
                      }
                      event.preventDefault();
                      const next: CreditDirection = value === "credit" ? "debit" : "credit";
                      setDirection(next);
                      directionRefs.current[next]?.focus();
                    }}
                  >
                    {value === "credit" ? "Credit" : "Debit"}
                  </button>
                ))}
              </div>
            </div>

            {/* Amount */}
            <div className="cc-credits__field">
              <label className="cc-credits__label" htmlFor="credit-amount">
                Amount (dollars)
              </label>
              <div className="cc-credits__amount">
                <span className="cc-credits__prefix" aria-hidden="true">
                  $
                </span>
                <input
                  id="credit-amount"
                  className="input"
                  inputMode="decimal"
                  autoComplete="off"
                  value={amountInput}
                  placeholder="0.00"
                  aria-invalid={fieldErrors.amount ? true : undefined}
                  aria-describedby={fieldErrors.amount ? "credit-amount-error" : "credit-amount-hint"}
                  onChange={(event) => {
                    setAmountInput(event.target.value);
                    setFieldErrors((prev) => ({ ...prev, amount: undefined }));
                  }}
                />
              </div>
              {fieldErrors.amount ? (
                <p className="cc-credits__error" id="credit-amount-error">
                  {fieldErrors.amount}
                </p>
              ) : (
                <p className="cc-credits__hint" id="credit-amount-hint">
                  Up to two decimal places. The amount is always positive — the direction above
                  decides the sign.
                </p>
              )}
            </div>

            {/* Reason */}
            <div className="cc-credits__field">
              <label className="cc-credits__label" htmlFor="credit-reason">
                Reason (optional)
              </label>
              <input
                id="credit-reason"
                className="input"
                value={reason}
                maxLength={MAX_REASON_LENGTH}
                placeholder="Goodwill credit"
                aria-invalid={fieldErrors.reason ? true : undefined}
                aria-describedby={fieldErrors.reason ? "credit-reason-error" : undefined}
                onChange={(event) => {
                  setReason(event.target.value);
                  setFieldErrors((prev) => ({ ...prev, reason: undefined }));
                }}
              />
              {fieldErrors.reason ? (
                <p className="cc-credits__error" id="credit-reason-error">
                  {fieldErrors.reason}
                </p>
              ) : null}
            </div>

            <div className="cc-credits__actions u-display-flex u-gap-var-space-2 u-flex-wrap-wrap">
              <button className="btn btn-primary" type="submit" disabled={submitting} aria-busy={submitting}>
                {submitting
                  ? "Applying…"
                  : direction === "debit"
                    ? "Apply debit"
                    : "Apply credit"}
              </button>
              <button className="btn btn-ghost" type="button" onClick={() => { resetForm(); setNotice(null); }} disabled={submitting}>
                Clear
              </button>
            </div>

            <div role="status" aria-live="polite" aria-atomic="true">
              {notice ? (
                <p className={`cc-credits__status cc-credits__status--${notice.tone}`}>{notice.text}</p>
              ) : null}
            </div>
          </form>
        </section>

        {/* ── Bulk CSV import ──────────────────────────────────────────── */}
        <section
          className="card card--spacious u-padding-18px"
          aria-labelledby="credit-import-title"
          aria-busy={importing || csvReading}
        >
          <h2 id="credit-import-title" className="settings-card-title u-font-size-var-text-sm">
            Bulk import (CSV)
          </h2>
          <p className="settings-card-sub">
            The whole file lands in one transaction. One bad line applies nothing.
          </p>

          <div className="cc-credits__stack u-margin-top-var-space-3">
            <div className="cc-credits__field">
              <label className="cc-credits__label" htmlFor="credit-csv-file">
                CSV file
              </label>
              <input
                id="credit-csv-file"
                ref={fileInputRef}
                className="input"
                type="file"
                accept=".csv,text/csv"
                disabled={importing}
                aria-busy={csvReading}
                onChange={(event: ChangeEvent<HTMLInputElement>) => {
                  void onPickFile(event.target.files?.[0] ?? null);
                }}
              />
              <p className="cc-credits__hint">
                {csvFile
                  ? `Selected: ${csvFile.name}`
                  : csvReading
                    ? `Reading: ${csvPendingName}`
                    : "No file selected yet."}
              </p>
            </div>

            <div className="cc-credits__field">
              <span className="cc-credits__label">Required header and format</span>
              <pre className="cc-credits__code">{CSV_SAMPLE}</pre>
              <ul className="cc-credits__rules">
                <li>
                  The header row is <code>kind,target,amount,direction,reason</code>. Only{" "}
                  <code>target</code> and <code>amount</code> are required;{" "}
                  <code>kind</code>, <code>direction</code> and <code>reason</code> are optional.
                </li>
                <li>
                  <code>target</code> is the agent code (AG-0002), email or uuid — or the agency
                  code (AC-0001), slug, name or uuid.
                </li>
                <li>
                  <code>amount</code> is in dollars with up to two decimals. A negative amount is a
                  debit; a <code>direction</code> column overrides the sign.
                </li>
                <li>Maximum 500 rows per import.</li>
                <li>
                  The same adjustments are recognised on a re-import — you will be asked to confirm
                  before money moves again.
                </li>
              </ul>
            </div>

            <div className="cc-credits__actions u-display-flex u-gap-var-space-2 u-flex-wrap-wrap">
              <button
                className="btn btn-primary"
                type="button"
                disabled={!csvFile?.text || csvReading || importing}
                aria-busy={importing}
                onClick={() => {
                  void applyImport(false);
                }}
              >
                {importing ? "Importing…" : "Apply CSV"}
              </button>
              {importConflict ? (
                <button
                  className="btn btn-danger"
                  type="button"
                  disabled={csvReading || importing}
                  aria-busy={importing}
                  onClick={() => {
                    void applyImport(true);
                  }}
                >
                  Confirm / Apply anyway
                </button>
              ) : null}
              <button
                className="btn btn-ghost"
                type="button"
                onClick={clearImport}
                disabled={csvReading || importing}
              >
                Clear file
              </button>
            </div>

            <div role="status" aria-live="polite" aria-atomic="true">
              {importMessage ? (
                <p className={`cc-credits__status ${importToneClass}`}>{importMessage}</p>
              ) : null}
              {importErrors.length > 0 ? (
                <ul className="cc-credits__errors">
                  {importErrors.map((line, index) => (
                    <li key={`${index}-${line}`}>{line}</li>
                  ))}
                </ul>
              ) : null}
            </div>

            {importResult ? (
              <div className="cc-credits__field">
                <span className="cc-credits__label">
                  Results — {importResult.applied} applied · {importResult.skipped} skipped
                </span>
                <div className="cc-credits__lines">
                  {importResult.lines.map((line) => (
                    <div key={line.line} className="cc-credits__line">
                      <span>
                        <span className="cc-credits__line__meta u-margin-right-6px">
                          L{line.line}
                        </span>
                        {line.label ?? line.target}
                      </span>
                      <span className="cc-credits__line__meta">
                        <span
                          className={
                            line.amountCents >= 0 ? "u-color-var-success" : "u-color-var-danger"
                          }
                        >
                          {signedAmount(line.amountCents)}
                        </span>
                        {" · "}
                        {line.status === "applied" ? "applied" : "skipped"}
                        {line.balanceAfter != null ? ` · balance ${formatCents(line.balanceAfter)}` : ""}
                        {line.message ? ` · ${line.message}` : ""}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </section>
      </div>

      {/* ── The trail ───────────────────────────────────────────────────── */}
      <section
        className="card card--spacious u-padding-18px"
        aria-labelledby="credit-trail-title"
        aria-busy={trailLoading}
      >
        <div className="u-display-flex u-align-items-center u-justify-content-space-between u-gap-var-space-3 u-flex-wrap-wrap">
          <div>
            <h2 id="credit-trail-title" className="settings-card-title u-font-size-var-text-sm">
              Adjustment trail
            </h2>
            <p className="settings-card-sub">
              Every manual credit and debit, with the admin who made it and the IP it came from.
            </p>
          </div>
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            onClick={() => {
              void loadTrail(trailPage);
            }}
            disabled={trailLoading}
          >
            {trailLoading ? "Refreshing…" : "Refresh"}
          </button>
        </div>

        <div className="filter-bar filter-bar--plain u-margin-top-var-space-3" aria-label="Credits trail filters">
          <div className="filter-bar__primary">
            <label className="form-label u-margin-0" htmlFor="credits-trail-agency">Agency</label>
            <select
              id="credits-trail-agency"
              className="input u-max-width-180px"
              value={trailAgencyId}
              onChange={(event) => {
                setTrailAgencyId(event.target.value);
                setTrailPage(1);
              }}
            >
              <option value="">All agencies</option>
              {agencies.map((agency) => (
                <option key={agency.id} value={agency.id}>
                  {agency.name || agency.slug || agency.display_code || agency.id.slice(0, 8)}
                </option>
              ))}
            </select>
            <label className="form-label u-margin-0" htmlFor="credits-trail-agent">Agent</label>
            <select
              id="credits-trail-agent"
              className="input u-max-width-180px"
              value={trailAgentId}
              onChange={(event) => {
                setTrailAgentId(event.target.value);
                setTrailPage(1);
              }}
            >
              <option value="">All agents</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.user_name || agent.user_email || agent.display_code || agent.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </div>
          <div className="filter-bar__group">
            {trailAgencyId || trailAgentId ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setTrailAgencyId("");
                  setTrailAgentId("");
                  setTrailPage(1);
                }}
              >
                Clear
              </button>
            ) : null}
            <a className="btn btn-secondary btn-sm" href={buildCreditsExportUrl(trailAgencyId, trailAgentId, "csv")}>CSV</a>
            <a className="btn btn-secondary btn-sm" href={buildCreditsExportUrl(trailAgencyId, trailAgentId, "xlsx")}>XLSX</a>
            <span className="filter-bar__meta">up to 5,000 rows</span>
          </div>
        </div>

        {trailState.kind === "error" || trailState.kind === "partial" ? (
          <div
            className="cc-credits__stack u-margin-top-var-space-3"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            <p className="cc-credits__status cc-credits__status--error">
              {trailErrorMessage}
            </p>
            <div>
              <button
                className="btn btn-secondary btn-sm"
                type="button"
                onClick={() => {
                  void loadTrail(trailPage);
                }}
              >
                Retry
              </button>
            </div>
          </div>
        ) : (
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="u-overflow-x-auto u-margin-top-var-space-3"
          >
            <DataTable
              columns={trailColumns}
              data={trail}
              loading={trailState.kind === "loading"}
              emptyMessage="No manual adjustments yet."
              page={trailPage}
              totalPages={trailPages}
              total={trailTotal}
              onPageChange={(page) => {
                void loadTrail(page);
              }}
              sortBy="created_at"
              order="desc"
              onSort={() => {}}
            />
          </div>
        )}
      </section>
    </div>
  );
}
