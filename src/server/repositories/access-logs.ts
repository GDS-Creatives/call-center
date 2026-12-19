import { accessLogPool } from "@/server/access-log-db";
import { query } from "@/server/db";
import type { AccessEvent } from "@/server/services/access-log";

export interface AccessLogRow {
  id: string;
  created_at: string | Date;
  user_id: string | null;
  membership_id: string | null;
  agent_id: string | null;
  agency_id: string | null;
  session_id: string | null;
  event: AccessEvent;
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
  event: AccessEvent;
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
 * The write and the admin read path live in this repository, but they use
 * different pools deliberately: writes use the dedicated evidence pool, while
 * admin reads use the shared product pool. A hung insert must never hold a
 * connection that product traffic needs — see `src/server/access-log-db.ts`
 * for the full reasoning and the limits.
 */
export async function appendAccessLog(input: AppendAccessLogInput): Promise<AccessLogRow> {
  const result = await accessLogPool().query(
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

  const row = result.rows[0] as AccessLogDbRow | undefined;
  if (!row) throw new Error("Access log row was not written");

  // PostgreSQL's inet column cannot contain the literal "unknown". An
  // unresolved address is therefore persisted as NULL and exposed as the
  // explicit value `unknown` to application readers.
  return { ...row, ip: row.ip ?? "unknown" };
}

export interface AccessLogReadFilters {
  agent_id?: string;
  agency_id?: string;
  from?: string;
  to?: string;
  ip?: string;
  type?: string;
}

export interface AccessLogReadRow {
  id: string;
  created_at: string | Date;
  user_id: string | null;
  membership_id: string | null;
  agent_id: string | null;
  agency_id: string | null;
  session_id: string | null;
  event: AccessEvent;
  method: string | null;
  path: string | null;
  status: number | null;
  duration_ms: number | null;
  ip: string | null;
  ip_source: string | null;
  ip_trusted: boolean;
  user_agent: string | null;
  device_fingerprint: string | null;
  request_id: string | null;
  agent_code?: string | null;
  agent_name?: string | null;
  agency_name?: string | null;
  agency_code?: string | null;
}

export interface AccessLogWhere {
  sql: string;
  params: unknown[];
}

/**
 * THE canonical account (agency) identity for an access-evidence row.
 *
 * A recorded agency is authoritative. When it is absent, the account is
 * resolved from the evidence the row actually carries: first the recorded
 * membership, then the membership-owned agent, then the login-evidence user
 * fallback. The LATERAL branches are ambiguity-safe, so this expression is
 * NULL when they cannot resolve exactly one account.
 *
 * The filter, projection and agency join all use this exact string. The
 * account shown on a row and the account used by the shared Account filter
 * therefore cannot drift apart.
 */
export const ACCESS_LOG_RESOLVED_AGENCY_SQL =
  "COALESCE(l.agency_id, m.agency_id, am.agency_id, au.agency_id)";

export function buildAccessLogWhere(filters: AccessLogReadFilters): AccessLogWhere {
  const conditions: string[] = [];
  const params: unknown[] = [];
  const bind = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  // The writer NEVER invents an agent id (`accessActorFromContext` stores
  // `agentId: null` because AuthContext does not expose one), so filtering
  // on `l.agent_id` alone could never match an API row. The agent is RESOLVED
  // from the evidence the row actually carries: the recorded membership
  // first, then the recorded user. The resolution is the SAME expression the
  // SELECT projects, so the filter and the displayed identity can never
  // disagree.
  if (filters.agent_id) {
    conditions.push(
      `(COALESCE(am.id, au.id, l.agent_id::text) = ${bind(filters.agent_id)})`,
    );
  }
  if (filters.agency_id) {
    conditions.push(`${ACCESS_LOG_RESOLVED_AGENCY_SQL} = ${bind(filters.agency_id)}`);
  }
  if (filters.from) conditions.push(`l.created_at >= ${bind(filters.from)}`);
  if (filters.to) conditions.push(`l.created_at <= ${bind(filters.to)}`);
  if (filters.ip) conditions.push(`l.ip = ${bind(filters.ip)}::inet`);
  if (filters.type) conditions.push(`l.event = ${bind(filters.type)}`);

  return {
    sql: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "",
    params,
  };
}

/**
 * The access-evidence read path.
 *
 * The actor an access row belongs to is RESOLVED, never assumed:
 *  - `am` — the agent whose membership is the membership the row recorded.
 *    `app.agents.membership_id` is UNIQUE, and the `HAVING count(*) = 1`
 *    guard keeps the row unattributed if that ever stops being true.
 *  - `au` — the fallback for LOGIN evidence, which records a user but no
 *    membership (the session does not exist yet). It applies the CANONICAL
 *    ownership rule in reverse: an agent whose effective owner
 *    (`COALESCE(membership.user_id, agents.user_id)`) is the recorded user.
 *    Both shapes are needed — on the live database a membership-owned agent
 *    has `agents.user_id = NULL`, so only the membership branch can find it.
 *    The two branches are UNIONed (not UNION ALLed) so an agent matching
 *    both is counted ONCE, and the count guard leaves the row unattributed
 *    when the user owns more than one agent.
 *  - `u` — the canonical owner, `COALESCE(m.user_id, agent.user_id)`, the
 *    same rule the rest of the app uses (see `AGENT_EFFECTIVE_OWNER_SQL`).
 *
 * `app.access_logs.user_id` is TEXT while the identity columns are UUIDs,
 * so the joins cast explicitly.
 */
const ACCESS_LOG_READ_FROM = `
  FROM app.access_logs l
  LEFT JOIN LATERAL (
    SELECT min(a.id::text) AS id,
           min(a.display_code) AS display_code,
           min(a.user_id::text) AS user_id,
           min(a.agency_id::text)::uuid AS agency_id
      FROM app.agents a
     WHERE a.membership_id = l.membership_id
     HAVING count(*) = 1
  ) am ON TRUE
  LEFT JOIN LATERAL (
    SELECT min(c.id) AS id,
           min(c.display_code) AS display_code,
           min(c.user_id) AS user_id,
           min(c.agency_id)::uuid AS agency_id
      FROM (
        SELECT a.id::text AS id,
               a.display_code,
               a.user_id::text AS user_id,
               COALESCE(m2.agency_id::text, a.agency_id::text) AS agency_id
          FROM app.agents a
          LEFT JOIN app.memberships m2 ON m2.id = a.membership_id
         WHERE a.user_id::text = l.user_id
        UNION
        SELECT a.id::text AS id,
               a.display_code,
               a.user_id::text AS user_id,
               COALESCE(m2.agency_id::text, a.agency_id::text) AS agency_id
          FROM app.agents a
          JOIN app.memberships m2 ON m2.id = a.membership_id
         WHERE m2.user_id::text = l.user_id
      ) c
     WHERE l.membership_id IS NULL
     HAVING count(*) = 1
  ) au ON TRUE
  LEFT JOIN app.memberships m ON m.id = l.membership_id
  LEFT JOIN "user" u
    ON u.id::text = COALESCE(m.user_id::text, am.user_id, au.user_id, l.user_id)
  LEFT JOIN app.agencies ag ON ag.id = ${ACCESS_LOG_RESOLVED_AGENCY_SQL}
`;

const ACCESS_LOG_READ_SELECT = `
  SELECT l.id::text, l.created_at, l.user_id, l.membership_id::text,
         COALESCE(am.id, au.id, l.agent_id::text) AS agent_id,
         ${ACCESS_LOG_RESOLVED_AGENCY_SQL}::text AS agency_id,
         l.session_id, l.event,
         l.method, l.path, l.status, l.duration_ms,
         l.ip::text AS ip, l.ip_source, l.ip_trusted,
         l.user_agent, l.device_fingerprint, l.request_id,
         COALESCE(am.display_code, au.display_code, '') AS agent_code,
         COALESCE(u.name, '') AS agent_name,
         ag.name AS agency_name, ag.display_code AS agency_code
`;

/**
 * The exact SQL the read path sends.
 *
 * It is exported so the live gate can run the SAME string on the SAME
 * connection the test rows were written on. A mocked vitest suite can only
 * prove the string was assembled; it cannot prove PostgreSQL accepts the
 * LATERAL joins or the text/uuid casts.
 *
 * The repository USES this builder — there is no second copy of the SQL to
 * drift away from it.
 */
export function buildAccessLogReadQuery(
  filters: AccessLogReadFilters,
  pagination?: { page: number; limit: number },
): { sql: string; params: unknown[] } {
  const where = buildAccessLogWhere(filters);
  const offset = pagination ? (pagination.page - 1) * pagination.limit : 0;
  const limit = pagination?.limit;

  if (limit === undefined) {
    return {
      sql: `${ACCESS_LOG_READ_SELECT} ${ACCESS_LOG_READ_FROM} ${where.sql}
            ORDER BY l.created_at DESC, l.id DESC`,
      params: [...where.params],
    };
  }

  return {
    sql: `${ACCESS_LOG_READ_SELECT} ${ACCESS_LOG_READ_FROM} ${where.sql}
          ORDER BY l.created_at DESC, l.id DESC
          LIMIT $${where.params.length + 1} OFFSET $${where.params.length + 2}`,
    params: [...where.params, limit, offset],
  };
}

/** The COUNT half of the same query — same FROM, same joins, same filters. */
export function buildAccessLogCountQuery(
  filters: AccessLogReadFilters,
): { sql: string; params: unknown[] } {
  const where = buildAccessLogWhere(filters);
  return {
    sql: `SELECT COUNT(*)::int AS count ${ACCESS_LOG_READ_FROM} ${where.sql}`,
    params: [...where.params],
  };
}

export const accessLogs = {
  async findMany(
    filters: AccessLogReadFilters,
    pagination: { page: number; limit: number },
  ): Promise<{ rows: AccessLogReadRow[]; total: number }> {
    const count = buildAccessLogCountQuery(filters);
    const page = buildAccessLogReadQuery(filters, pagination);
    const [countRows, rows] = await Promise.all([
      query<{ count: number | string }>(count.sql, count.params),
      query<AccessLogReadRow>(page.sql, page.params),
    ]);

    return { rows, total: Number(countRows[0]?.count ?? 0) };
  },

  async findManyForExport(
    filters: AccessLogReadFilters,
    limit: number,
  ): Promise<AccessLogReadRow[]> {
    const page = buildAccessLogReadQuery(filters, { page: 1, limit });
    return query<AccessLogReadRow>(page.sql, page.params);
  },
};
