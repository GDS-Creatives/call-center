/**
 * F6/F7 — Closed Sale domain vocabulary.
 *
 * The announcement is a SECURITY boundary, not copy. It is built from exactly
 * three non-identifying fields — first name, policy type, carrier — so the
 * same string can safely appear on the leaderboard/side notification, in the
 * agent portal, and on the public sign-up page. A lead's phone, full name,
 * premium, carrier notes or notes can never reach it.
 */

export const POLICY_TYPES = [
  { code: "FE", label: "Final Expense" },
  { code: "TERM", label: "Term" },
  { code: "WL", label: "Whole Life" },
  { code: "IUL", label: "IUL" },
  { code: "MEDICARE", label: "Medicare" },
  { code: "ANNUITY", label: "Annuity" },
] as const;

export const CARRIERS = [
  { code: "AP", label: "AP" },
  { code: "MOO", label: "Mutual of Omaha" },
  { code: "GERBER", label: "Gerber Life" },
  { code: "FORESTERS", label: "Foresters Financial" },
  { code: "TRANSAMERICA", label: "Transamerica" },
  { code: "COREBRIDGE", label: "Corebridge Financial" },
  { code: "ETHOS", label: "Ethos" },
  { code: "OTHER", label: "Other" },
] as const;

export type PolicyType = (typeof POLICY_TYPES)[number]["code"];
export type Carrier = (typeof CARRIERS)[number]["code"];

export const POLICY_TYPE_CODES = POLICY_TYPES.map((p) => p.code) as [PolicyType, ...PolicyType[]];
export const CARRIER_CODES = CARRIERS.map((c) => c.code) as [Carrier, ...Carrier[]];

const POLICY_TYPE_SET = new Set<string>(POLICY_TYPE_CODES);
const CARRIER_SET = new Set<string>(CARRIER_CODES);

export function isPolicyType(value: unknown): value is PolicyType {
  return typeof value === "string" && POLICY_TYPE_SET.has(value);
}

export function isCarrier(value: unknown): value is Carrier {
  return typeof value === "string" && CARRIER_SET.has(value);
}

/**
 * First name only: trims, takes the first whitespace-delimited token, strips
 * anything that is not a letter/apostrophe/hyphen and caps at 40 chars.
 */
export function firstNameOnly(fullName: string): string {
  const token = String(fullName ?? "").trim().split(/\s+/)[0] ?? "";
  return token.replace(/[^\p{L}'-]/gu, "").slice(0, 40);
}

export interface AnnouncementFields {
  first_name: string;
  policy_type: PolicyType;
  carrier: Carrier;
}

export interface ClosedSaleAnnouncement extends AnnouncementFields {
  announcement: string;
}

/** "an FE policy", "a TERM policy" — the canonical FE wording stays "an FE". */
export function policyArticle(policyType: PolicyType): "a" | "an" {
  return policyType === "FE" || policyType === "IUL" || policyType === "ANNUITY" ? "an" : "a";
}

/** The canonical sentence: "John closed an FE policy with AP". */
export function formatClosedSaleAnnouncement(fields: AnnouncementFields): string {
  return `${fields.first_name} closed ${policyArticle(fields.policy_type)} ${fields.policy_type} policy with ${fields.carrier}`;
}

/**
 * Builds the ONLY payload that may leave the sale: first name, policy type,
 * carrier and the rendered sentence. Nothing else is accepted or returned.
 */
export function buildClosedSaleAnnouncement(
  firstName: string,
  policyType: PolicyType,
  carrier: Carrier,
): ClosedSaleAnnouncement {
  const fields: AnnouncementFields = {
    first_name: firstNameOnly(firstName),
    policy_type: policyType,
    carrier,
  };
  return { ...fields, announcement: formatClosedSaleAnnouncement(fields) };
}

/**
 * F7 — builds the public-safe fields from a raw record. Only `first_name`,
 * `policy_type` and `carrier` are read; any other property on the input
 * (phone, full name, email, notes, premium, timestamp) is ignored by
 * construction, never by filtering.
 */
export function buildAnnouncementFromRecord(record: Record<string, unknown>): string | null {
  const first = typeof record.first_name === "string" ? firstNameOnly(record.first_name) : "";
  if (!first || !isPolicyType(record.policy_type) || !isCarrier(record.carrier)) return null;
  return formatClosedSaleAnnouncement({
    first_name: first,
    policy_type: record.policy_type,
    carrier: record.carrier,
  });
}

export const LEADERBOARD_BASIS = "Ranked by count of closed sales";

export interface LeaderboardEntry {
  agent_id: string;
  name: string;
  closed_count: number;
}

/**
 * Stable leaderboard ordering: count descending, ties broken by name
 * ascending, then agent id so two agents with the same name never jitter.
 */
export function compareLeaderboardEntries(a: LeaderboardEntry, b: LeaderboardEntry): number {
  if (b.closed_count !== a.closed_count) return b.closed_count - a.closed_count;
  const byName = a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  if (byName !== 0) return byName;
  return a.agent_id.localeCompare(b.agent_id);
}

export function sortLeaderboard(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  return [...entries].sort(compareLeaderboardEntries);
}
