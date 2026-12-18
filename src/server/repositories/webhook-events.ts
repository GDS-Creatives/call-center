import { query } from "@/server/db";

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

export const webhookEvents = {
  async findMany(
    filters: WebhookEventReadFilters,
    pagination: { page: number; limit: number },
  ): Promise<{ rows: WebhookEventReadRow[]; total: number }> {
    const where = buildWebhookEventWhere(filters);
    const offset = (pagination.page - 1) * pagination.limit;
    const [countRows, rows] = await Promise.all([
      query<{ count: number | string }>(
        `SELECT COUNT(*)::int AS count ${WEBHOOK_EVENT_READ_FROM} ${where.sql}`,
        [...where.params],
      ),
      query<WebhookEventReadRow>(
        `${WEBHOOK_EVENT_READ_SELECT} ${WEBHOOK_EVENT_READ_FROM} ${where.sql}
         ORDER BY w.created_at DESC, w.id DESC
         LIMIT $${where.params.length + 1} OFFSET $${where.params.length + 2}`,
        [...where.params, pagination.limit, offset],
      ),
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
