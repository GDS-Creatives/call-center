import { queryOne } from "@/server/db";

export interface AccessLogRow {
  id: string;
  created_at: string | Date;
  user_id: string | null;
  membership_id: string | null;
  agent_id: string | null;
  agency_id: string | null;
  session_id: string | null;
  event: string;
  method: string | null;
  path: string | null;
  status: number | null;
  duration_ms: number | null;
  /** The resolved address, or `unknown` when the database stored NULL. */
  ip: string;
  ip_source: string | null;
  ip_trusted: boolean;
  user_agent: string | null;
  device_fingerprint: string | null;
  request_id: string | null;
}

export interface AppendAccessLogInput {
  userId: string | null;
  membershipId: string | null;
  agentId: string | null;
  agencyId: string | null;
  sessionId: string | null;
  event: string;
  method: string | null;
  path: string | null;
  status: number | null;
  durationMs: number | null;
  /** NULL when no trusted address could be resolved. */
  ip: string | null;
  ipSource: string | null;
  ipTrusted: boolean;
  userAgent: string | null;
  deviceFingerprint: string | null;
  requestId: string | null;
}

interface AccessLogDbRow extends Omit<AccessLogRow, "ip"> {
  ip: string | null;
}

/**
 * Append ONE access-evidence row.
 *
 * This repository intentionally exposes no read methods: Phase E1 owns the
 * write path, while the admin log centre owns the read path in E3. Keeping
 * that boundary explicit prevents the evidence table from becoming a second,
 * competing source of truth.
 */
export async function appendAccessLog(input: AppendAccessLogInput): Promise<AccessLogRow> {
  const row = await queryOne<AccessLogDbRow>(
    `INSERT INTO app.access_logs
       (user_id, membership_id, agent_id, agency_id, session_id,
        event, method, path, status, duration_ms,
        ip, ip_source, ip_trusted, user_agent, device_fingerprint, request_id)
     VALUES ($1, $2, $3, $4, $5,
             $6, $7, $8, $9, $10,
             $11::inet, $12, $13, $14, $15, $16)
     RETURNING *`,
    [
      input.userId,
      input.membershipId,
      input.agentId,
      input.agencyId,
      input.sessionId,
      input.event,
      input.method,
      input.path,
      input.status,
      input.durationMs,
      input.ip,
      input.ipSource,
      input.ipTrusted,
      input.userAgent,
      input.deviceFingerprint,
      input.requestId,
    ],
  );

  if (!row) throw new Error("Access log row was not written");

  // PostgreSQL's inet column cannot contain the literal "unknown". An
  // unresolved address is therefore persisted as NULL and exposed as the
  // explicit value `unknown` to application readers.
  return { ...row, ip: row.ip ?? "unknown" };
}
