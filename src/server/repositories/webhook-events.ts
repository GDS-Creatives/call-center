import { query } from "@/server/db";
import type { PoolClient } from "pg";

export interface WebhookEventReadFilters {
  agent_id?: string;
  agency_id?: string;
  from?: string;
  to?: string;
  ip?: string;
  type?: string;
}

export interface WebhookEventReadRow {
  id: string;
  created_at: string | Date;
  source: string;
  event_type: string | null;
  provider_event_id: string | null;
  status: string;
  request_ip: string | null;
  ip_source: string | null;
  ip_trusted: boolean;
  response_code: number | null;
  payload_hash: string | null;
  related_type: string | null;
  related_id: string | null;
  agent_id: string | null;
  agency_id: string | null;
  delivery_count: number;
  agent_code?: string | null;
  agent_name?: string | null;
  agency_name?: string | null;
  agency_code?: string | null;
}

export interface WebhookEventWhere {
  sql: string;
  params: unknown[];
}

export function buildWebhookEventWhere(
  filters: WebhookEventReadFilters,
): WebhookEventWhere {
  const conditions: string[] = [];
  const params: unknown[] = [];
  const bind = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (filters.agent_id) conditions.push(`w.agent_id = ${bind(filters.agent_id)}`);
  if (filters.agency_id) conditions.push(`w.agency_id = ${bind(filters.agency_id)}`);
  if (filters.from) conditions.push(`w.created_at >= ${bind(filters.from)}`);
  if (filters.to) conditions.push(`w.created_at <= ${bind(filters.to)}`);
  if (filters.ip) conditions.push(`w.request_ip = ${bind(filters.ip)}::inet`);
  if (filters.type) conditions.push(`w.status = ${bind(filters.type)}`);

  return {
    sql: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "",
    params,
  };
}

const WEBHOOK_EVENT_READ_FROM = `
  FROM app.webhook_events w
  LEFT JOIN app.webhook_event_keys k
    ON k.source = w.source
   AND k.provider_event_id = w.provider_event_id
  LEFT JOIN app.agents a ON a.id = w.agent_id
  LEFT JOIN app.memberships m ON m.id = a.membership_id
  LEFT JOIN "user" u ON u.id = m.user_id
  LEFT JOIN "user" u2 ON u2.id = a.user_id
  LEFT JOIN app.agencies ag ON ag.id = w.agency_id
`;

const WEBHOOK_EVENT_READ_SELECT = `
  SELECT w.id::text, w.created_at, w.source, w.event_type,
         w.provider_event_id, w.status,
         w.request_ip::text AS request_ip, w.ip_source, w.ip_trusted,
         w.response_code, w.payload_hash, w.related_type, w.related_id,
         w.agent_id::text, w.agency_id::text,
         COALESCE(k.delivery_count, 1)::int AS delivery_count,
         a.display_code AS agent_code,
         COALESCE(u.name, u2.name, '') AS agent_name,
         ag.name AS agency_name, ag.display_code AS agency_code
`;

/**
 * The exact SQL the webhook list sends — exported so the live gate can run
 * the SHIPPING string on the same connection its fixture rows were written on
 * (an uncommitted fixture is invisible to the pooled reader) and prove the
 * canonical total order on the real database. `webhookEvents.findMany` USES
 * these builders; there is no second copy to drift away from them.
 */
export function buildWebhookEventCountQuery(filters: WebhookEventReadFilters): {
  sql: string;
  params: unknown[];
} {
  const where = buildWebhookEventWhere(filters);
  return {
    sql: `SELECT COUNT(*)::int AS count ${WEBHOOK_EVENT_READ_FROM} ${where.sql}`,
    params: [...where.params],
  };
}

export function buildWebhookEventReadQuery(
  filters: WebhookEventReadFilters,
  pagination: { page: number; limit: number },
): { sql: string; params: unknown[] } {
  const where = buildWebhookEventWhere(filters);
  const offset = (pagination.page - 1) * pagination.limit;
  return {
    sql: `${WEBHOOK_EVENT_READ_SELECT} ${WEBHOOK_EVENT_READ_FROM} ${where.sql}
         ORDER BY w.created_at DESC, w.id DESC
         LIMIT $${where.params.length + 1} OFFSET $${where.params.length + 2}`,
    params: [...where.params, pagination.limit, offset],
  };
}

export const webhookEvents = {
  async findMany(
    filters: WebhookEventReadFilters,
    pagination: { page: number; limit: number },
  ): Promise<{ rows: WebhookEventReadRow[]; total: number }> {
    const count = buildWebhookEventCountQuery(filters);
    const page = buildWebhookEventReadQuery(filters, pagination);
    const [countRows, rows] = await Promise.all([
      query<{ count: number | string }>(count.sql, count.params),
      query<WebhookEventReadRow>(page.sql, page.params),
    ]);

    return { rows, total: Number(countRows[0]?.count ?? 0) };
  },

  async findManyForExport(
    filters: WebhookEventReadFilters,
    limit: number,
  ): Promise<WebhookEventReadRow[]> {
    const where = buildWebhookEventWhere(filters);
    return query<WebhookEventReadRow>(
      `${WEBHOOK_EVENT_READ_SELECT} ${WEBHOOK_EVENT_READ_FROM} ${where.sql}
       ORDER BY w.created_at DESC, w.id DESC LIMIT $${where.params.length + 1}`,
      [...where.params, limit],
    );
  },
};

/* ------------------------------------------------------------------------- */
/* Agent 360 — repository-owned webhook error groups (Phase E4 §4.6)         */
/* ------------------------------------------------------------------------- */

export interface WebhookErrorGroupRow {
  source: string;
  error_count: number;
  errors: Array<{ id: string; occurred_at: string }>;
}

/**
 * Error deliveries grouped by provider `source` for ONE agent and window.
 *
 * Reuses the repository's canonical FROM and where-builder, and the error
 * rows are scoped by `w.agent_id` (a row without an agent id never appears in
 * an agent's tab and is never guessed into scope). Only `status = 'error'`
 * rows are requested — `ok`, `ignored` and `duplicate` do not count.
 */
export async function findErrorGroupsForAgent(
  agentId: string,
  window: { from: string; to: string },
  client?: PoolClient,
): Promise<WebhookErrorGroupRow[]> {
  const where = buildWebhookEventWhere({
    agent_id: agentId,
    type: "error",
    from: window.from,
    to: window.to,
  });
  const sql = `
    SELECT w.source,
           COUNT(*)::int AS error_count,
           jsonb_agg(
             jsonb_build_object(
               'id', w.id::text,
               'occurred_at', to_char(w.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
             )
             ORDER BY w.created_at DESC, w.id DESC
           ) AS errors
      ${WEBHOOK_EVENT_READ_FROM}
      ${where.sql}
     GROUP BY w.source
     ORDER BY w.source ASC`;
  return query<WebhookErrorGroupRow>(sql, where.params, client);
}
