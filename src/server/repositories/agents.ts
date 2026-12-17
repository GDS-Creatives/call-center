import { BaseRepository, FindManyParams } from "./base";
import { queryOne, query } from "@/server/db";
import { presenceFreshSql } from "@/lib/presence";
import type { PoolClient } from "pg";

/**
 * THE canonical effective owner of an agent row.
 *
 * An agent can be created two ways: with a **membership** (the normal path —
 * the membership owns the login) or with `agents.user_id` alone (a
 * pending-at-sign-up row that has no membership yet). `agents.user_id` is
 * therefore **not** the authoritative owner: on the live database, 2 of the
 * 20 active agents have `agents.user_id = NULL` and a membership owner
 * instead. An ownership check that reads `agents.user_id` alone therefore
 * HIDES those agents from their own roster row and addresses their notices
 * to an id no user matches.
 *
 * The membership wins; the agent's own column is the fallback for the
 * pending-at-sign-up rows that have no membership yet. This is the same
 * precedence the repository already uses for `user_name` / `user_email`
 * (`COALESCE(u.name, u2.name)`) and the same one the mail code uses
 * (`agentIdentity()` joins memberships).
 *
 * This expression is THE definition: it is exported and used **verbatim** by
 * every query that needs to know who owns an agent, so the roster's
 * self-authorization and the funding sweep's notice addressee cannot drift
 * apart. It expects the aliases `m` (memberships) and `a` (agents).
 */
export const AGENT_EFFECTIVE_OWNER_SQL = "COALESCE(m.user_id, a.user_id)";

export interface AgentRow {
  id: string;
  agency_id: string | null;
  membership_id: string | null;
  /** Login identity. Set for pending-at-signup rows that have no membership yet. */
  user_id: string | null;
  approval_status: string;
  availability: string;
  priority: number;
  states: string[];
  zip_prefixes: string[];
  licenses: string[];
  skills: string[];
  endpoint_types: string[];
  last_assigned_at: string | null;
  forwarding_number: string | null;
  npn: string | null;
  display_code: string | null;
  /** Last dashboard heartbeat. Only a fresh stamp counts as online. */
  presence_seen_at: string | null;
  /**
   * Row creation time. The D8 funding clock starts here for an agent who was
   * never funded (the ledger has no funding row for them yet).
   */
  created_at?: string | null;
  /** Derived: agent has an active call (ringing/connecting/connected). Only set by findAvailable. */
  is_busy?: boolean;
}

export interface AgentWithUser extends AgentRow {
  user_name: string;
  user_email: string;
  /**
   * The canonical owner id (`AGENT_EFFECTIVE_OWNER_SQL`): the membership's
   * user when there is one, else the agent's own `user_id`. **Ownership
   * checks must use this**, never `user_id` alone — on the live database
   * `agents.user_id` is NULL for membership-owned agents.
   */
  effective_user_id: string | null;
}

export class AgentRepository extends BaseRepository<AgentRow> {
  protected schema = "app";
  protected table = "agents";

  async findById(id: string, agencyId?: string, client?: PoolClient): Promise<AgentRow> {
    return super.findById(id, agencyId, client);
  }

  async findByIdWithUser(id: string, agencyId?: string): Promise<AgentWithUser | null> {
    const where = agencyId ? `a.id = $1 AND a.agency_id = $2` : `a.id = $1`;
    const params = agencyId ? [id, agencyId] : [id];
    const row = await queryOne<AgentWithUser>(
      `SELECT a.*, ${AGENT_EFFECTIVE_OWNER_SQL} as effective_user_id, COALESCE(u.name, u2.name, '') as user_name, COALESCE(u.email, u2.email, '') as user_email
       FROM app.agents a
       LEFT JOIN app.memberships m ON m.id = a.membership_id
       LEFT JOIN "user" u ON u.id = m.user_id
       LEFT JOIN "user" u2 ON u2.id = a.user_id
       WHERE ${where}`,
      params,
    );
    return row ?? null;
  }

  async findByMembershipId(membershipId: string, client?: PoolClient): Promise<AgentRow | null> {
    return queryOne<AgentRow>(
      "SELECT * FROM app.agents WHERE membership_id = $1",
      [membershipId],
      client,
    );
  }

  /** Pending-at-signup rows are keyed by login identity (no membership yet). */
  async findByUserId(userId: string, client?: PoolClient): Promise<AgentRow | null> {
    return queryOne<AgentRow>(
      "SELECT * FROM app.agents WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1",
      [userId],
      client,
    );
  }

  async findAvailable(agencyId?: string | string[], client?: PoolClient): Promise<AgentRow[]> {
    // Busy is derived from live calls, not a mutable flag: an agent with any
    // ringing/connecting/connected call is busy, even if the manual availability
    // toggle still says "available". Self-healing when calls end.
    // Soft-deleted and suspended agents never route.
    // Presence must be fresh: a closed tab that left availability=available
    // must not keep attracting calls nobody can answer.
    // Agency scope: a specific agency (or agencies) when the campaign is
    // assigned/exclusive — otherwise undefined = open platform-wide routing.
    const ids = agencyId == null ? [] : Array.isArray(agencyId) ? agencyId.filter(Boolean) : [agencyId];
    const queryParams: unknown[] = [];
    let agencyClause = "";
    if (ids.length > 0) {
      queryParams.push(ids);
      agencyClause = `AND a.agency_id = ANY($${queryParams.length}::uuid[])`;
    }
    return query<AgentRow>(
      `SELECT a.*, EXISTS (
         SELECT 1 FROM app.calls c
         WHERE c.agent_id = a.id
           AND c.state IN ('ringing','connecting','connected')
       ) AS is_busy
        FROM app.agents a
        WHERE a.agency_id IS NOT NULL
          ${agencyClause}
          AND a.approval_status = 'approved'
          AND a.availability = 'available'
          AND ${presenceFreshSql("a")}
          AND a.deleted_at IS NULL
        ORDER BY a.priority ASC, a.last_assigned_at ASC NULLS FIRST`,
      queryParams,
      client,
    );
  }

  async findMany(params: FindManyParams & { agencyId?: string; status?: string } = {}) {
    const { pagination, sortBy = "priority", order = "asc", search, filters, agencyId, status } = params;
    const page = pagination?.page ?? 1;
    const limit = pagination?.limit ?? 25;
    const offset = (page - 1) * limit;

    const conditions: string[] = [`a.deleted_at IS NULL`];
    const queryParams: unknown[] = [];
    let paramIndex = 1;

    if (agencyId) {
      conditions.push(`a.agency_id = $${paramIndex++}`);
      queryParams.push(agencyId);
    }
    if (status) {
      conditions.push(`a.approval_status = $${paramIndex++}`);
      queryParams.push(status);
    }
    if (filters) {
      for (const [key, value] of Object.entries(filters)) {
        if (value !== undefined && value !== null) {
          conditions.push(`a.${key} = $${paramIndex++}`);
          queryParams.push(value);
        }
      }
    }
    if (search) {
      conditions.push(`(COALESCE(u.name, u2.name, '') ILIKE $${paramIndex} OR COALESCE(u.email, u2.email, '') ILIKE $${paramIndex})`);
      queryParams.push(`%${search}%`);
      paramIndex++;
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const orderClause = `ORDER BY ${sortBy} ${order}`;

    // LEFT JOINs: pending-at-signup rows have no membership yet but must
    // still list (Admin -> Agents -> Pending) with the login identity.
    const joinClause = `FROM app.agents a
      LEFT JOIN app.memberships m ON m.id = a.membership_id
      LEFT JOIN "user" u ON u.id = m.user_id
      LEFT JOIN "user" u2 ON u2.id = a.user_id`;
    const selectClause = `a.*, ${AGENT_EFFECTIVE_OWNER_SQL} as effective_user_id, COALESCE(u.name, u2.name, '') as user_name, COALESCE(u.email, u2.email, '') as user_email`;

    const countResult = await queryOne<{ count: string }>(
      `SELECT COUNT(*) as count ${joinClause} ${where}`,
      queryParams,
    );
    const total = parseInt(countResult?.count ?? "0", 10);

    const rows = await query<AgentWithUser>(
      `SELECT ${selectClause}
       ${joinClause}
       ${where} ${orderClause} LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...queryParams, limit, offset],
    );

    return {
      rows,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async create(data: {
    agency_id?: string | null;
    membership_id?: string | null;
    user_id?: string | null;
    states?: string[];
    zip_prefixes?: string[];
    licenses?: string[];
    skills?: string[];
    endpoint_types?: string[];
    npn?: string;
    display_code?: string;
  }, client?: PoolClient): Promise<AgentRow> {
    // Use DB default sequence for display_code if not explicitly provided
    if ((data as Record<string, unknown>).display_code) {
      return super.create(data as Record<string, unknown>, client);
    }
    const keys = Object.keys(data);
    const values = Object.values(data);
    const columns = [...keys, "display_code"].join(", ");
    const placeholders = values.map((_, i) => `$${i + 1}`).join(", ");
    const row = await queryOne<AgentRow>(
      `INSERT INTO ${this.fullTable()} (${columns}) VALUES (${placeholders}, 'AG-' || LPAD(nextval('app.agent_code_seq')::text, 4, '0')) RETURNING *`,
      values,
      client,
    );
    return row!;
  }

  /**
   * Adopt-or-create: when a membership-less pending row (keyed by user_id)
   * exists, adopt it into the agency/membership instead of stranding a
   * duplicate. Returns { agent, adopted }.
   */
  async adoptOrCreate(data: {
    agency_id: string;
    membership_id: string;
    user_id: string;
    endpoint_types?: string[];
  }, client?: PoolClient): Promise<{ agent: AgentRow; adopted: boolean }> {
    const byMembership = await this.findByMembershipId(data.membership_id, client);
    if (byMembership) return { agent: byMembership, adopted: false };
    const pending = await this.findByUserId(data.user_id, client);
    if (pending) {
      const adopted = await this.update(
        pending.id,
        { agency_id: data.agency_id, membership_id: data.membership_id },
        undefined,
        client,
      );
      return { agent: adopted, adopted: true };
    }
    const agent = await this.create({
      agency_id: data.agency_id,
      membership_id: data.membership_id,
      user_id: data.user_id,
      endpoint_types: data.endpoint_types ?? ["webrtc"],
    }, client);
    return { agent, adopted: false };
  }

  async updateAvailability(id: string, availability: string, agencyId: string): Promise<AgentRow> {
    return this.update(id, { availability }, agencyId);
  }

  /**
   * Refresh presence for a live dashboard tab (single query, membership
   * scoped). An offline row is never revived by a stale tab: only an agent
   * that is currently `available` may beat.
   */
  async touchPresence(membershipId: string): Promise<boolean> {
    const row = await queryOne<{ id: string }>(
      `UPDATE app.agents
          SET presence_seen_at = now()
        WHERE membership_id = $1
          AND availability = 'available'
        RETURNING id`,
      [membershipId],
    );
    return Boolean(row);
  }

  async updateApproval(id: string, approval_status: string, agencyId: string): Promise<AgentRow> {
    return this.update(id, { approval_status }, agencyId);
  }

  /**
   * Suspend/reject forces availability offline in the same write: a
   * suspended agent who left Go Online on stops receiving routes on the
   * very next ping, with no client action needed (UI shows Offline on
   * refresh). Approval itself never touches availability.
   */
  async update(
    id: string,
    data: Partial<AgentRow>,
    agencyId?: string,
    client?: PoolClient,
  ): Promise<AgentRow> {
    const patch: Record<string, unknown> = { ...data };
    if (patch.approval_status === "suspended" || patch.approval_status === "rejected") {
      patch.availability = "offline";
    }
    // Presence stamps belong to the server: going online starts the
    // heartbeat window now, going offline clears it. A plain approval edit
    // must never touch either.
    if (patch.availability === "available") {
      patch.presence_seen_at = new Date();
    } else if (patch.availability === "offline") {
      patch.presence_seen_at = null;
    }
    return super.update(id, patch, agencyId, client);
  }
}

export const agents = new AgentRepository();
