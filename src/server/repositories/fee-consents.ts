import { query, queryOne } from "@/server/db";
import type { PoolClient } from "pg";

export interface FeeConsentEventRow {
  id: string;
  /** bigint — node-postgres returns bigint columns as strings. */
  sequence: string;
  agency_id: string;
  agent_id: string;
  user_id: string | null;
  consented: boolean;
  policy_version: string;
  consent_text: string;
  policy_url: string;
  ip_address: string | null;
  ip_source: string | null;
  ip_trusted: boolean;
  user_agent: string | null;
  device_fingerprint: string | null;
  created_at: string;
}

export interface AppendConsentEventInput {
  /** The agency the consent belongs to — always known (the column is NOT NULL). */
  agencyId: string;
  agentId: string;
  userId: string | null;
  consented: boolean;
  policyVersion: string;
  consentText: string;
  policyUrl: string;
  ipAddress: string | null;
  ipSource: string | null;
  ipTrusted: boolean;
  userAgent: string | null;
  deviceFingerprint: string | null;
}

/**
 * Append ONE consent event.
 *
 * There is no update and no delete on purpose: a revocation is another
 * append, so the history of what was agreed (and when) can never be
 * rewritten. The database rejects UPDATE/DELETE/TRUNCATE on this table.
 */
export async function appendConsentEvent(input: AppendConsentEventInput): Promise<FeeConsentEventRow> {
  const row = await queryOne<FeeConsentEventRow>(
    `INSERT INTO app.fee_consent_events
       (agency_id, agent_id, user_id, consented, policy_version, consent_text, policy_url,
        ip_address, ip_source, ip_trusted, user_agent, device_fingerprint)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING *`,
    [
      input.agencyId,
      input.agentId,
      input.userId,
      input.consented,
      input.policyVersion,
      input.consentText,
      input.policyUrl,
      input.ipAddress,
      input.ipSource,
      input.ipTrusted,
      input.userAgent,
      input.deviceFingerprint,
    ],
  );
  if (!row) throw new Error("Fee consent event was not written");
  return row;
}

/**
 * The current consent for an agent AT ONE POLICY VERSION: the latest event
 * for that agent whose `policy_version` matches. Consent given under an
 * older policy version is deliberately invisible here — it is no longer
 * valid once the policy changes.
 */
export async function findCurrentConsent(
  agentId: string,
  policyVersion: string,
  client?: PoolClient,
): Promise<FeeConsentEventRow | null> {
  return queryOne<FeeConsentEventRow>(
    `SELECT * FROM app.fee_consent_events
      WHERE agent_id = $1 AND policy_version = $2
      ORDER BY "sequence" DESC
      LIMIT 1`,
    [agentId, policyVersion],
    client,
  );
}

/** Hard bound so a caller can never load the whole append-only table. */
export const FEE_CONSENT_HISTORY_MAX_LIMIT = 5001;

/**
 * The full append-only consent history for ONE agent, newest first.
 *
 * Every event is kept — a grant followed by a revoke is two rows, never an
 * edit. The monotonic database `sequence` is the total order (two events
 * written in the same millisecond still have an exact order).
 *
 * This is a read-only history reader: it is not a second consent writer and
 * it never decides which event is legally current — that stays with
 * `resolveCurrentFeeConsent()` at the current policy version.
 */
export async function findHistoryForAgent(
  agentId: string,
  limit: number = 500,
  client?: PoolClient,
  offset: number = 0,
): Promise<FeeConsentEventRow[]> {
  const capped = Math.max(1, Math.min(FEE_CONSENT_HISTORY_MAX_LIMIT, Math.trunc(limit)));
  const skip = Math.max(0, Math.trunc(Number.isFinite(offset) ? offset : 0));
  return query<FeeConsentEventRow>(
    `SELECT * FROM app.fee_consent_events
      WHERE agent_id = $1
      ORDER BY "sequence" DESC, id DESC
      LIMIT $2 OFFSET $3`,
    [agentId, capped, skip],
    client,
  );
}

/**
 * Total consent-history rows for ONE agent — the denominator of the
 * Compliance pagination ("newest N of M"). It uses the same agent scope as
 * the history reader.
 */
export async function countHistoryForAgent(
  agentId: string,
  client?: PoolClient,
): Promise<number> {
  const row = await queryOne<{ count: number | string }>(
    `SELECT COUNT(*)::int AS count FROM app.fee_consent_events WHERE agent_id = $1`,
    [agentId],
    client,
  );
  return Number(row?.count ?? 0);
}
