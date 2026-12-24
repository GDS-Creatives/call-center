import { query, queryOne } from "@/server/db";
import { normalizeIdentityEventCreatedAt } from "@/domain/identity-verification";
import type { PoolClient } from "pg";

/**
 * G1 — the identity-verification repository.
 *
 * One table (`app.identity_verifications`, migration 0083) is the single
 * verdict record. The E4 seam reads ONLY `status` and `decided_at` — never
 * the decision JSON, the session id, the workflow id, the IP or the user id.
 */

export interface IdentityVerificationRow {
  id: string;
  user_id: string | null;
  agent_id: string | null;
  agency_id: string | null;
  provider: string;
  session_id: string;
  workflow_id: string | null;
  status: string;
  decision: Record<string, unknown> | null;
  ip: string | null;
  created_at: string | Date;
  decided_at: string | Date | null;
}

export interface InsertPendingVerificationInput {
  userId: string | null;
  agentId: string;
  agencyId: string | null;
  sessionId: string;
  workflowId: string | null;
  /** The trusted request address, or null when unresolved. */
  ip: string | null;
}

/**
 * Insert the one PENDING row for a freshly created Didit session.
 *
 * Didit returns the SAME open session (same session_id) when an agent clicks
 * "Verify identity" again before finishing. That re-click must resume the
 * existing pending row, not crash on the session_id unique key (23505).
 * The conflict branch is a no-op that only returns the row when it belongs
 * to the same user + agent; a foreign session_id matches nothing and fails
 * closed below.
 */
export async function insertPendingVerification(
  input: InsertPendingVerificationInput,
): Promise<IdentityVerificationRow> {
  const row = await queryOne<IdentityVerificationRow>(
    `INSERT INTO app.identity_verifications
       (user_id, agent_id, agency_id, provider, session_id, workflow_id, status, ip)
     VALUES ($1, $2, $3, 'didit', $4, $5, 'pending', $6::inet)
     ON CONFLICT (session_id) DO UPDATE
       SET session_id = EXCLUDED.session_id
     WHERE identity_verifications.user_id IS NOT DISTINCT FROM EXCLUDED.user_id
       AND identity_verifications.agent_id = EXCLUDED.agent_id
     RETURNING id, user_id, agent_id, agency_id, provider, session_id, workflow_id,
               status, decision, ip::text AS ip, created_at, decided_at`,
    [
      input.userId,
      input.agentId,
      input.agencyId,
      input.sessionId,
      input.workflowId,
      input.ip,
    ],
  );
  if (!row) throw new Error("Identity verification row was not written");
  return row;
}

/** The ONLY columns the E4 seam may read. */
export interface IdentityVerificationVerdictRow {
  status: string;
  decided_at: string | Date | null;
}

/**
 * The latest verdict row for one agent, newest first.
 *
 * SELECTS ONLY status + decided_at on purpose: the canonical reader exposes
 * no artifact, payload, IP or provider identifier.
 */
export async function findLatestVerificationStatusForAgent(
  agentId: string,
): Promise<IdentityVerificationVerdictRow | null> {
  return queryOne<IdentityVerificationVerdictRow>(
    `SELECT status, decided_at
       FROM app.identity_verifications
      WHERE agent_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [agentId],
  );
}

export interface IdentityVerificationSessionRow {
  id: string;
  agent_id: string | null;
  agency_id: string | null;
  status: string;
  /**
   * The stored provider event's `created_at` (unix seconds) from the redacted
   * `decision`, or null when none was stored. Used by the out-of-order guard.
   */
  decision_created_at: number | null;
  /** True when an admin decided the row — a provider event never overwrites it. */
  admin_override: boolean;
}

interface IdentityVerificationSessionQueryRow {
  id: string;
  agent_id: string | null;
  agency_id: string | null;
  status: string;
  decision_created_at: string | number | null;
  admin_override: boolean | null;
}

export async function findVerificationBySessionId(
  sessionId: string,
): Promise<IdentityVerificationSessionRow | null> {
  const row = await queryOne<IdentityVerificationSessionQueryRow>(
    `SELECT id, agent_id, agency_id, status,
            decision->>'created_at' AS decision_created_at,
            COALESCE(decision->>'admin_override' = 'true', false) AS admin_override
       FROM app.identity_verifications
      WHERE session_id = $1`,
    [sessionId],
  );
  if (!row) return null;
  return {
    id: row.id,
    agent_id: row.agent_id,
    agency_id: row.agency_id,
    status: row.status,
    decision_created_at: normalizeIdentityEventCreatedAt(row.decision_created_at),
    admin_override: row.admin_override === true,
  };
}

export interface IdentityVerificationDecisionRow {
  id: string;
  agent_id: string | null;
  agency_id: string | null;
  status: string;
}

export interface ApplyVerificationDecisionInput {
  sessionId: string;
  status: string;
  decision: Record<string, unknown> | null;
  /**
   * The provider event's `created_at` (unix seconds), when known. Defaults to
   * the `created_at` already carried by the redacted `decision`.
   */
  eventCreatedAt?: number | null;
}

/**
 * Apply a Didit webhook verdict — the NEWEST provider event wins.
 *
 * Didit does not guarantee delivery order, so the WHERE clause compares the
 * incoming event's `created_at` with the stored `decision->>'created_at'`:
 *
 *   - an event OLDER than the stored one never overwrites the verdict;
 *   - a NEWER terminal event (approved / declined / expired) supersedes an
 *     older terminal verdict (a newer Declined after an older Approved ends
 *     `declined`, and an older Approved arriving after a newer Declined does
 *     not flip it back);
 *   - a NON-terminal update (`review`) never re-decides an already terminal
 *     verdict;
 *   - a terminal verdict is only superseded when BOTH timestamps are known
 *     and the incoming one is strictly newer;
 *   - a row decided by an admin (`decision->>'admin_override'` = 'true') is
 *     never rewritten by a provider event.
 *
 * The write is idempotent AND final for the same or older event. Returns
 * null when nothing changed (the delivery is then recorded as ignored).
 */
export async function applyVerificationDecision(
  input: ApplyVerificationDecisionInput,
): Promise<IdentityVerificationDecisionRow | null> {
  const rawEventCreatedAt = input.eventCreatedAt ?? input.decision?.created_at;
  const eventCreatedAt = normalizeIdentityEventCreatedAt(rawEventCreatedAt);
  return queryOne<IdentityVerificationDecisionRow>(
    `UPDATE app.identity_verifications
        SET status = $2,
            decision = $3::jsonb,
            decided_at = now()
      WHERE session_id = $1
        AND COALESCE(decision->>'admin_override', '') <> 'true'
        AND CASE
              WHEN status IN ('pending', 'review') THEN
                $4::bigint IS NULL
                OR decision->>'created_at' IS NULL
                OR (decision->>'created_at') !~ '^[0-9]+$'
                OR $4::bigint >= (CASE WHEN (decision->>'created_at') ~ '^[0-9]+$'
                                       THEN (decision->>'created_at')::bigint END)
              WHEN $2 IN ('approved', 'declined', 'expired')
                   AND $4::bigint IS NOT NULL
                   AND (decision->>'created_at') ~ '^[0-9]+$' THEN
                $4::bigint > (decision->>'created_at')::bigint
              ELSE false
            END
      RETURNING id, agent_id, agency_id, status`,
    [
      input.sessionId,
      input.status,
      input.decision ? JSON.stringify(input.decision) : null,
      eventCreatedAt,
    ],
  );
}

/* ------------------------------------------------------------------------- */
/* Compliance queue                                                          */
/* ------------------------------------------------------------------------- */

export interface ComplianceQueueRow {
  id: string;
  agent_id: string | null;
  agency_id: string | null;
  status: string;
  ip: string | null;
  created_at: string | Date;
  decided_at: string | Date | null;
  agent_name: string | null;
  agent_email: string | null;
  agent_code: string | null;
  agency_name: string | null;
  /** The canonical effective owner (membership user, else agent user). */
  effective_user_id: string | null;
}

/** The admin queue: every pending or review verification, oldest first. */
export async function listIdentityComplianceQueue(limit = 100): Promise<ComplianceQueueRow[]> {
  const bounded = Math.min(Math.max(Math.trunc(limit), 1), 500);
  return query<ComplianceQueueRow>(
    `SELECT iv.id,
            iv.agent_id,
            iv.agency_id,
            iv.status,
            iv.ip::text AS ip,
            iv.created_at,
            iv.decided_at,
            u.name AS agent_name,
            u.email AS agent_email,
            a.display_code AS agent_code,
            ag.name AS agency_name,
            COALESCE(m.user_id, a.user_id) AS effective_user_id
       FROM app.identity_verifications iv
       LEFT JOIN app.agents a ON a.id = iv.agent_id
       LEFT JOIN app.memberships m ON m.id = a.membership_id
       LEFT JOIN "user" u ON u.id = COALESCE(m.user_id, a.user_id)
       LEFT JOIN app.agencies ag ON ag.id = iv.agency_id
      WHERE iv.status IN ('pending', 'review')
      ORDER BY iv.created_at ASC, iv.id ASC
      LIMIT $1`,
    [bounded],
  );
}

export interface SharedIpGroup {
  ip: string;
  agents: number;
}

/** IPs used to start verifications for several distinct agents. */
export async function listSharedIdentityIpGroups(minAgents: number): Promise<SharedIpGroup[]> {
  return query<SharedIpGroup>(
    `SELECT ip::text AS ip, COUNT(DISTINCT agent_id)::int AS agents
       FROM app.identity_verifications
      WHERE ip IS NOT NULL
        AND agent_id IS NOT NULL
      GROUP BY ip
     HAVING COUNT(DISTINCT agent_id) >= $1`,
    [Math.max(2, Math.trunc(minAgents))],
  );
}

/** Agents that have a DECLINED row followed by a newer verification attempt. */
export async function listDeclinedThenRetriedAgentIds(): Promise<string[]> {
  const rows = await query<{ agent_id: string }>(
    `SELECT DISTINCT d.agent_id
       FROM app.identity_verifications d
      WHERE d.status = 'declined'
        AND d.agent_id IS NOT NULL
        AND EXISTS (
          SELECT 1
            FROM app.identity_verifications n
           WHERE n.agent_id = d.agent_id
             AND n.created_at > d.created_at
        )`,
  );
  return rows.map((row) => row.agent_id);
}

/**
 * Users whose access-evidence device fingerprint is shared by several
 * distinct login users in the retained access log. Read-only: it never
 * writes a signal anywhere. An empty input list returns no rows.
 */
export async function listSharedDeviceUserIds(
  userIds: string[],
  minUsers: number,
): Promise<string[]> {
  const ids = userIds.filter((id) => typeof id === "string" && id.trim().length > 0);
  if (ids.length === 0) return [];
  const rows = await query<{ user_id: string }>(
    `WITH recent AS (
       SELECT DISTINCT user_id, device_fingerprint
         FROM app.access_logs
        WHERE device_fingerprint IS NOT NULL
          AND user_id IS NOT NULL
          AND created_at >= now() - interval '30 days'
     ),
     shared AS (
       SELECT device_fingerprint
         FROM recent
        GROUP BY device_fingerprint
       HAVING COUNT(DISTINCT user_id) >= $2
     )
     SELECT DISTINCT r.user_id
       FROM recent r
       JOIN shared s ON s.device_fingerprint = r.device_fingerprint
      WHERE r.user_id = ANY($1::text[])`,
    [ids, Math.max(2, Math.trunc(minUsers))],
  );
  return rows.map((row) => row.user_id);
}

/**
 * Look one row up before an admin decision.
 *
 * Pass the transaction's `client` so the read runs INSIDE the same
 * transaction as the conditional UPDATE — the audited `previous_status` can
 * no longer be stale from a read taken before the transaction began.
 */
export async function findVerificationForDecision(
  id: string,
  client?: PoolClient,
): Promise<IdentityVerificationDecisionRow | null> {
  const sql = `SELECT id, agent_id, agency_id, status
       FROM app.identity_verifications
      WHERE id = $1`;
  if (client) {
    const result = await client.query(sql, [id]);
    return (result.rows[0] as IdentityVerificationDecisionRow | undefined) ?? null;
  }
  return queryOne<IdentityVerificationDecisionRow>(sql, [id]);
}

/**
 * The admin decision write, inside the caller's transaction. Only a
 * pending/review row may be decided; an already verdict-ed row returns null
 * (the service maps that to a 409).
 *
 * The redacted `decision` gets a platform-owned `admin_override: true`
 * marker (never provider-supplied — the redactor's allowlist cannot produce
 * that key). The webhook's conditional UPDATE checks it, so a later provider
 * event can never rewrite an admin decision.
 */
export async function applyAdminDecision(
  client: PoolClient,
  input: { id: string; status: string },
): Promise<IdentityVerificationDecisionRow | null> {
  const result = await client.query(
    `UPDATE app.identity_verifications
        SET status = $2,
            decision = COALESCE(decision, '{}'::jsonb) || '{"admin_override": true}'::jsonb,
            decided_at = now()
      WHERE id = $1
        AND status IN ('pending', 'review')
      RETURNING id, agent_id, agency_id, status`,
    [input.id, input.status],
  );
  return (result.rows[0] as IdentityVerificationDecisionRow | undefined) ?? null;
}
