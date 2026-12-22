import { createHash } from "node:crypto";
import { query, queryOne } from "@/server/db";
import type { PoolClient } from "pg";
import {
  buildClosedSaleAnnouncement,
  firstNameOnly,
  formatClosedSaleAnnouncement,
  isCarrier,
  isPolicyType,
  sortLeaderboard,
  type Carrier,
  type ClosedSaleAnnouncement,
  type LeaderboardEntry,
  type PolicyType,
} from "@/domain/closed-sale";

export const CLOSED_SALE_FEED_TOPIC = "closed_sale.closed";

export type ClosedSaleSource = "admin_entry" | "lead_status" | "agent_recorded" | "disposition";

export interface ClosedSaleRow {
  id: string;
  agency_id: string;
  agent_id: string;
  lead_id: string | null;
  call_id: string | null;
  disposition_id: string | null;
  source: ClosedSaleSource;
  policy_type: PolicyType;
  carrier: Carrier;
  /** Recorded fact. Never returned by leaderboard, feed, showcase or public reads. */
  sale_recorded_at?: string;
  created_at?: string;
}

export interface FeedEntry {
  id: string;
  announcement: string;
}

export interface PublicSocialProof {
  announcement: string;
}

export interface ClosedSaleAgent {
  id: string;
  agency_id: string | null;
  name: string;
  showcase_opt_in: boolean;
}

/**
 * Deterministic UUID for the exactly-once outbox notice of a sale.
 * `app.outbox.id` is a uuid, so a plain string prefix is not usable; this
 * derives a valid v5-shaped UUID from the sale id instead. Same sale → same
 * notice id → `ON CONFLICT (id) DO NOTHING` is idempotent.
 */
export function noticeIdForSale(saleId: string): string {
  const h = createHash("sha256").update(`closed-sale:${saleId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const AGENT_NAME_SQL = `COALESCE(NULLIF(TRIM(COALESCE(u.name, u2.name, '')), ''), 'Agent')`;

// The real agent-name query joins both possible owners (membership user and
// the pending-at-signup agents.user_id).
async function loadAgent(agentId: string, client?: PoolClient): Promise<ClosedSaleAgent | null> {
  return queryOne<ClosedSaleAgent>(
    `SELECT a.id,
            a.agency_id,
            ${AGENT_NAME_SQL} AS name,
            COALESCE(a.showcase_opt_in, false) AS showcase_opt_in
       FROM app.agents a
       LEFT JOIN app.memberships m ON m.id = a.membership_id
       LEFT JOIN "user" u ON u.id = m.user_id
       LEFT JOIN "user" u2 ON u2.id = a.user_id
      WHERE a.id = $1 AND a.deleted_at IS NULL`,
    [agentId],
    client,
  );
}

/** Look up the real agent a closed sale will be attributed to. */
export async function findAgentForClosedSale(agentId: string): Promise<ClosedSaleAgent | null> {
  return loadAgent(agentId);
}

function validatedSaleFields(policyType: string, carrier: string): { policyType: PolicyType; carrier: Carrier } {
  if (!isPolicyType(policyType)) throw new Error("Unknown policy type");
  if (!isCarrier(carrier)) throw new Error("Unknown carrier");
  return { policyType, carrier };
}

function payloadFor(firstName: string, policyType: PolicyType, carrier: Carrier) {
  // EXACTLY the three fields leave the building. No phone, no full name, no
  // premium, no notes, no agency, no timestamp.
  const fields = buildClosedSaleAnnouncement(firstName, policyType, carrier);
  return {
    first_name: fields.first_name,
    policy_type: fields.policy_type,
    carrier: fields.carrier,
  };
}

async function writeNoticeOnce(
  saleId: string,
  payload: { first_name: string; policy_type: PolicyType; carrier: Carrier },
  client?: PoolClient,
): Promise<void> {
  await query(
    `INSERT INTO app.outbox (id, agency_id, topic, payload)
     VALUES ($1, NULL, $2, $3)
     ON CONFLICT (id) DO NOTHING`,
    [noticeIdForSale(saleId), CLOSED_SALE_FEED_TOPIC, JSON.stringify(payload)],
    client,
  );
}

async function upsertProjection(
  sourceType: "closed_sale" | "showcase_sale",
  sourceId: string,
  fields: { first_name: string; policy_type: PolicyType; carrier: Carrier },
  optIn: boolean,
  client?: PoolClient,
): Promise<void> {
  await query(
    `INSERT INTO app.showcase_social_proof
       (source_type, source_id, first_name, policy_type, carrier, opt_in, active, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, true, NOW())
     ON CONFLICT (source_type, source_id) DO UPDATE
       SET first_name = EXCLUDED.first_name,
           policy_type = EXCLUDED.policy_type,
           carrier = EXCLUDED.carrier,
           opt_in = EXCLUDED.opt_in,
           active = true,
           updated_at = NOW()`,
    [sourceType, sourceId, fields.first_name, fields.policy_type, fields.carrier, optIn],
    client,
  );
}

async function removeProjection(
  sourceType: "closed_sale" | "showcase_sale",
  sourceId: string,
  client?: PoolClient,
): Promise<void> {
  await query(
    "DELETE FROM app.showcase_social_proof WHERE source_type = $1 AND source_id = $2",
    [sourceType, sourceId],
    client,
  );
}

export interface RecordClosedSaleInput {
  agencyId: string;
  agentId: string;
  agentName?: string;
  showcaseOptIn?: boolean;
  leadId?: string | null;
  callId?: string | null;
  dispositionId?: string | null;
  source: ClosedSaleSource;
  policyType: string;
  carrier: string;
  createdBy?: string | null;
}

/**
 * F6 — records ONE real Closed Sale, writes its exactly-once feed notice
 * (deterministic UUID notice id) and, only when the agent has explicitly
 * opted in, mirrors the three display fields into the public projection.
 * Does not touch money.
 */
export async function recordClosedSale(
  input: RecordClosedSaleInput,
  client?: PoolClient,
): Promise<{ sale: ClosedSaleRow; announcement: ClosedSaleAnnouncement }> {
  const { policyType, carrier } = validatedSaleFields(input.policyType, input.carrier);
  const identity =
    input.agentName !== undefined
      ? { name: input.agentName, showcase_opt_in: input.showcaseOptIn === true }
      : await loadAgent(input.agentId, client);
  const name = identity?.name ?? "Agent";
  const optIn = input.showcaseOptIn ?? identity?.showcase_opt_in === true;

  const sale = await queryOne<ClosedSaleRow>(
    `INSERT INTO app.closed_sales
       (agency_id, agent_id, lead_id, call_id, disposition_id, source, policy_type, carrier, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      input.agencyId,
      input.agentId,
      input.leadId ?? null,
      input.callId ?? null,
      input.dispositionId ?? null,
      input.source,
      policyType,
      carrier,
      input.createdBy ?? null,
    ],
    client,
  );
  if (!sale) throw new Error("Closed sale insert returned no row");

  const payload = payloadFor(name, policyType, carrier);
  await writeNoticeOnce(sale.id, payload, client);
  if (optIn) {
    await upsertProjection("closed_sale", sale.id, payload, true, client);
  }
  const announcement = buildClosedSaleAnnouncement(
    payload.first_name,
    payload.policy_type,
    payload.carrier,
  );
  return { sale, announcement };
}

/** F6 — leaderboard: real closed sales only, count-only, no timestamp. */
export async function listClosedSaleLeaderboard(agencyId?: string | null): Promise<LeaderboardEntry[]> {
  const params: unknown[] = [];
  let agencyClause = "";
  if (agencyId) {
    params.push(agencyId);
    agencyClause = `AND a.agency_id = $${params.length}`;
  }
  const rows = await query<LeaderboardEntry>(
    `SELECT a.id AS agent_id,
            ${AGENT_NAME_SQL} AS name,
            COUNT(cs.id)::int AS closed_count
       FROM app.agents a
       LEFT JOIN app.memberships m ON m.id = a.membership_id
       LEFT JOIN "user" u ON u.id = m.user_id
       LEFT JOIN "user" u2 ON u2.id = a.user_id
       JOIN app.closed_sales cs ON cs.agent_id = a.id AND cs.deleted_at IS NULL
      WHERE a.deleted_at IS NULL
        AND a.approval_status <> 'rejected'
        ${agencyClause}
      GROUP BY a.id, u.name, u2.name
     HAVING COUNT(cs.id) > 0`,
    params,
  );
  return sortLeaderboard(
    rows.map((r) => ({
      agent_id: r.agent_id,
      // Only a first name ever leaves the platform, even on the leaderboard.
      name: firstNameOnly(r.name) || "Agent",
      closed_count: Number(r.closed_count),
    })),
  );
}

/** F6 — platform-wide feed: id + 3-field announcement only (no timestamp). */
export async function listClosedSaleFeed(limit = 10): Promise<FeedEntry[]> {
  const capped = Math.min(Math.max(Math.trunc(limit) || 10, 1), 50);
  const rows = await query<{ id: string; payload: Record<string, unknown> }>(
    `SELECT id, payload FROM app.outbox
      WHERE topic = $1
      ORDER BY occurred_at DESC
      LIMIT $2`,
    [CLOSED_SALE_FEED_TOPIC, capped],
  );
  const entries: FeedEntry[] = [];
  for (const row of rows) {
    const p = row.payload ?? {};
    const first = typeof p.first_name === "string" ? firstNameOnly(p.first_name) : "";
    if (!first || !isPolicyType(p.policy_type) || !isCarrier(p.carrier)) continue;
    entries.push({
      id: row.id,
      announcement: formatClosedSaleAnnouncement({
        first_name: first,
        policy_type: p.policy_type,
        carrier: p.carrier,
      }),
    });
  }
  return entries;
}

/* ── F7 — showcase ─────────────────────────────────────────────────────── */

export interface ShowcaseAgentInput {
  firstName: string;
  lastName?: string | null;
  createdBy?: string | null;
}

export async function createShowcaseAgent(input: ShowcaseAgentInput) {
  const first = firstNameOnly(input.firstName);
  const lastRaw = firstNameOnly(input.lastName ?? "");
  if (!first) throw new Error("First name is required");
  return queryOne<{ id: string; first_name: string; last_name: string | null; active: boolean }>(
    `INSERT INTO app.showcase_agents (first_name, last_name, created_by)
     VALUES ($1, $2, $3)
     RETURNING id, first_name, last_name, active`,
    [first, lastRaw || null, input.createdBy ?? null],
  );
}

export interface CreateShowcaseSaleInput {
  agentId?: string | null;
  showcaseAgentId?: string | null;
  policyType: string;
  carrier: string;
  createdBy?: string | null;
}

/**
 * F7-a — admin-added showcase sale. Structured agent + policy type + carrier
 * only; never counted as a real closed sale (separate table); renders through
 * the shared three-field formatter; public projection only when opted in.
 */
export async function createShowcaseSale(input: CreateShowcaseSaleInput) {
  const { policyType, carrier } = validatedSaleFields(input.policyType, input.carrier);
  const hasReal = Boolean(input.agentId);
  const hasShowcase = Boolean(input.showcaseAgentId);
  if (hasReal === hasShowcase) throw new Error("Pick exactly one agent for the showcase sale");

  let displayName = "";
  let optIn = false;
  let agencyId: string | null = null;

  if (hasReal) {
    const agent = await loadAgent(input.agentId!);
    if (!agent) throw new Error("Agent not found");
    displayName = agent.name;
    optIn = agent.showcase_opt_in === true;
    agencyId = agent.agency_id;
  } else {
    const showcaseAgent = await queryOne<{ first_name: string }>(
      "SELECT first_name FROM app.showcase_agents WHERE id = $1 AND active = true",
      [input.showcaseAgentId],
    );
    if (!showcaseAgent) throw new Error("Showcase agent not found");
    displayName = showcaseAgent.first_name;
    // Admin-created marketing persona — not a real person's data.
    optIn = true;
  }

  const sale = await queryOne<{ id: string; policy_type: PolicyType; carrier: Carrier }>(
    `INSERT INTO app.showcase_sales
       (agency_id, agent_id, showcase_agent_id, policy_type, carrier, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [
      agencyId,
      input.agentId ?? null,
      input.showcaseAgentId ?? null,
      policyType,
      carrier,
      input.createdBy ?? null,
    ],
  );
  if (!sale) throw new Error("Showcase sale insert returned no row");

  const payload = payloadFor(displayName, policyType, carrier);
  await writeNoticeOnce(sale.id, payload);
  if (optIn) {
    await upsertProjection("showcase_sale", sale.id, payload, true);
  }
  const announcement = buildClosedSaleAnnouncement(
    payload.first_name,
    payload.policy_type,
    payload.carrier,
  );
  return { sale, announcement };
}

/**
 * F7-c — explicit opt-in per real agent. Opting out removes every projection
 * row and every feed notice for that agent immediately (public page + agent
 * portal stop showing it); opting in mirrors existing real closed sales +
 * showcase records into the public projection.
 */
export async function setAgentShowcaseOptIn(agentId: string, optIn: boolean): Promise<void> {
  await query(
    `UPDATE app.agents
        SET showcase_opt_in = $2,
            showcase_opt_in_at = CASE WHEN $2 THEN NOW() ELSE NULL END
      WHERE id = $1`,
    [agentId, optIn],
  );

  if (!optIn) {
    await query(
      `DELETE FROM app.showcase_social_proof p
        WHERE (p.source_type = 'closed_sale'
               AND p.source_id IN (SELECT id FROM app.closed_sales WHERE agent_id = $1 AND deleted_at IS NULL))
           OR (p.source_type = 'showcase_sale'
               AND p.source_id IN (SELECT id FROM app.showcase_sales WHERE agent_id = $1 AND active = true))`,
      [agentId],
    );
    const sales = await query<{ id: string }>(
      `SELECT id FROM app.closed_sales WHERE agent_id = $1 AND deleted_at IS NULL
       UNION ALL
       SELECT id FROM app.showcase_sales WHERE agent_id = $1 AND active = true`,
      [agentId],
    );
    for (const s of sales) {
      await query("DELETE FROM app.outbox WHERE id = $1", [noticeIdForSale(s.id)]);
    }
    return;
  }

  const agent = await loadAgent(agentId);
  if (!agent) throw new Error("Agent not found");
  const name = agent.name;
  const sales = await query<{ id: string; policy_type: PolicyType; carrier: Carrier }>(
    "SELECT id, policy_type, carrier FROM app.closed_sales WHERE agent_id = $1 AND deleted_at IS NULL",
    [agentId],
  );
  for (const s of sales) {
    if (!isPolicyType(s.policy_type) || !isCarrier(s.carrier)) continue;
    await upsertProjection("closed_sale", s.id, payloadFor(name, s.policy_type, s.carrier), true);
  }
  const showcase = await query<{ id: string; policy_type: PolicyType; carrier: Carrier }>(
    "SELECT id, policy_type, carrier FROM app.showcase_sales WHERE agent_id = $1 AND active = true",
    [agentId],
  );
  for (const s of showcase) {
    if (!isPolicyType(s.policy_type) || !isCarrier(s.carrier)) continue;
    await upsertProjection("showcase_sale", s.id, payloadFor(name, s.policy_type, s.carrier), true);
  }
}

/** F7 — removing a showcase sale stops it appearing publicly and in the feed at once. */
export async function removeShowcaseSale(saleId: string): Promise<void> {
  await query("UPDATE app.showcase_sales SET active = false WHERE id = $1", [saleId]);
  await removeProjection("showcase_sale", saleId);
  await query("DELETE FROM app.outbox WHERE id = $1", [noticeIdForSale(saleId)]);
}

/** F7-c — public projection read: active AND opted-in only; 3 fields only. */
export async function listPublicSocialProof(limit = 6): Promise<PublicSocialProof[]> {
  const capped = Math.min(Math.max(Math.trunc(limit) || 6, 1), 20);
  const rows = await query<{ first_name: string; policy_type: string; carrier: string }>(
    `SELECT first_name, policy_type, carrier
       FROM app.showcase_social_proof
      WHERE active = true AND opt_in = true
      ORDER BY updated_at DESC
      LIMIT $1`,
    [capped],
  );
  const out: PublicSocialProof[] = [];
  for (const row of rows) {
    if (!isPolicyType(row.policy_type) || !isCarrier(row.carrier)) continue;
    const first = firstNameOnly(row.first_name);
    if (!first) continue;
    out.push({
      announcement: formatClosedSaleAnnouncement({
        first_name: first,
        policy_type: row.policy_type,
        carrier: row.carrier,
      }),
    });
  }
  return out;
}

/** F7 admin overview: real agents (with opt-in flag), showcase agents and showcase sales. */
export async function getShowcaseOverview() {
  const agents = await query<{ id: string; name: string; showcase_opt_in: boolean }>(
    `SELECT a.id,
            ${AGENT_NAME_SQL} AS name,
            COALESCE(a.showcase_opt_in, false) AS showcase_opt_in
       FROM app.agents a
       LEFT JOIN app.memberships m ON m.id = a.membership_id
       LEFT JOIN "user" u ON u.id = m.user_id
       LEFT JOIN "user" u2 ON u2.id = a.user_id
      WHERE a.deleted_at IS NULL
      ORDER BY 2 ASC`,
  );
  const showcaseAgents = await query<{ id: string; first_name: string; last_name: string | null }>(
    `SELECT id, first_name, last_name
       FROM app.showcase_agents
      WHERE active = true
      ORDER BY created_at DESC`,
  );
  const sales = await query<{
    id: string;
    policy_type: string;
    carrier: string;
    display_name: string;
    source: "agent" | "showcase_agent";
  }>(
    `SELECT s.id,
            s.policy_type,
            s.carrier,
            COALESCE(
              NULLIF(TRIM(sa.first_name), ''),
              NULLIF(TRIM(COALESCE(u.name, u2.name, '')), ''),
              'Agent'
            ) AS display_name,
            CASE WHEN s.showcase_agent_id IS NOT NULL THEN 'showcase_agent' ELSE 'agent' END AS source
       FROM app.showcase_sales s
       LEFT JOIN app.showcase_agents sa ON sa.id = s.showcase_agent_id
       LEFT JOIN app.agents a ON a.id = s.agent_id
       LEFT JOIN app.memberships m ON m.id = a.membership_id
       LEFT JOIN "user" u ON u.id = m.user_id
       LEFT JOIN "user" u2 ON u2.id = a.user_id
      WHERE s.active = true
      ORDER BY s.created_at DESC`,
  );
  return {
    agents,
    showcase_agents: showcaseAgents,
    sales: sales.map((s) => ({
      id: s.id,
      display_name: s.display_name,
      source: s.source,
      policy_type: s.policy_type,
      carrier: s.carrier,
      announcement:
        isPolicyType(s.policy_type) && isCarrier(s.carrier)
          ? formatClosedSaleAnnouncement({
              first_name: firstNameOnly(s.display_name),
              policy_type: s.policy_type,
              carrier: s.carrier,
            })
          : "",
    })),
  };
}
