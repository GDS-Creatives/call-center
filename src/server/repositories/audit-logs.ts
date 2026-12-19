import { query, queryOne } from "@/server/db";
import type { PoolClient } from "pg";

/**
 * Phase E4 — the canonical agent-scoped audit reader for Agent 360.
 *
 * Currently ONE evidence shape is needed: caller-reveal evidence. The
 * caller-reveal writer (`recordCallerReveals()` in
 * `src/server/services/caller-reveal.ts`) persists a row in `app.audit_logs`
 * with `action = 'caller_revealed'`, `target_type = 'call'`, the call id in
 * `target_id` and safe viewer metadata. It never stores a raw caller number.
 *
 * THE JOIN
 * --------
 * The row is joined to `app.calls` through `calls.id::text = target_id`. A
 * `target_id` that is NOT a call id simply does not match (the comparison is
 * text, so an invalid / non-UUID id can never raise a cast error), and the
 * call's CURRENT `agent_id` must equal the subject — another agent's call
 * never appears for this agent.
 *
 * THE PROJECTION
 * --------------
 * The SELECT names ONLY: audit id, reveal time, call id/display code, the
 * call's campaign id (+ name), viewer role, viewer identity when resolvable
 * and the audit IP. No caller-number field (escrow, HMAC, last-four, from
 * hash, dialled number, caller state or routing/qualification snapshot) is
 * selected or returned.
 */

export interface CallerRevealEvidenceRow {
  id: string;
  created_at: string | Date;
  call_id: string;
  call_code: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  viewer_role: string | null;
  viewer_identity: string;
  ip_address: string | null;
}

/**
 * The exact SQL the reader sends — exported so the suite can assert the join,
 * scope, ordering and the absence of caller-number columns on the SHIPPING
 * string, not on a copy of it.
 */
export function buildCallerRevealEvidenceQuery(
  agentId: string,
  limit: number,
  offset: number = 0,
): { sql: string; params: unknown[] } {
  const skip = Math.max(0, Math.trunc(Number.isFinite(offset) ? offset : 0));
  return {
    sql: `
      SELECT al.id::text AS id,
             al.created_at,
             c.id::text AS call_id,
             c.display_code AS call_code,
             c.campaign_id::text AS campaign_id,
             camp.name AS campaign_name,
             al.metadata->>'viewer_role' AS viewer_role,
             COALESCE(u.name, u.email, '') AS viewer_identity,
             al.ip_address
        FROM app.audit_logs al
        JOIN app.calls c ON c.id::text = al.target_id
        LEFT JOIN app.campaigns camp ON camp.id = c.campaign_id
        LEFT JOIN "user" u ON u.id = al.actor_user_id
       WHERE al.action = 'caller_revealed'
         AND al.target_type = 'call'
         AND c.agent_id::text = $1
       ORDER BY al.created_at DESC, al.id DESC
       LIMIT $2 OFFSET $3`,
    params: [agentId, limit, skip],
  };
}

export async function findCallerRevealEvidenceForAgent(
  agentId: string,
  limit: number,
  client?: PoolClient,
  offset: number = 0,
): Promise<CallerRevealEvidenceRow[]> {
  const built = buildCallerRevealEvidenceQuery(agentId, limit, offset);
  return query<CallerRevealEvidenceRow>(built.sql, built.params, client);
}

/**
 * Total caller-reveal evidence rows for ONE agent — the same join and scope
 * as the reader above, so the pagination denominator can never count rows
 * the reader would not return.
 */
export async function countCallerRevealEvidenceForAgent(
  agentId: string,
  client?: PoolClient,
): Promise<number> {
  const row = await queryOne<{ count: number | string }>(
    `SELECT COUNT(*)::int AS count
       FROM app.audit_logs al
       JOIN app.calls c ON c.id::text = al.target_id
      WHERE al.action = 'caller_revealed'
        AND al.target_type = 'call'
        AND c.agent_id::text = $1`,
    [agentId],
    client,
  );
  return Number(row?.count ?? 0);
}

export const auditLogs = {
  findCallerRevealEvidenceForAgent,
  countCallerRevealEvidenceForAgent,
};
