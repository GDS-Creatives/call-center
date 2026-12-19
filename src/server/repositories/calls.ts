import { BaseRepository, FindManyParams, PaginationResult } from "./base";
import { query, queryOne } from "@/server/db";
import { decryptSecret } from "@/server/crypto";
import { QUALIFIED_OUTCOMES } from "@/server/constants";
import {
  buildCallFilterSql,
  callerSearchFieldsFromPlain,
  safeCallOrderBy,
  type CallAccessScope,
  type CallFilters,
} from "@/server/services/calls-filters";
import {
  BUFFER_CROSSED_SQL,
  CONNECTED_ELAPSED_SECONDS_SQL,
} from "@/server/services/buffer-boundary";
import type { PoolClient } from "pg";

export interface CallRow {
  id: string;
  agency_id: string;
  campaign_id: string;
  agent_id: string | null;
  provider: string;
  provider_call_id: string;
  provider_agent_call_id: string | null;
  state: string;
  from_hash: string | null;
  /** Server-encrypted raw caller number (escrow for post-buffer reveal). */
  caller_number_encrypted: string | null;
  /** HMAC-SHA256 of caller digits only; exact-match search key. */
  caller_number_hash: string | null;
  /** Final four caller digits; partial-search key. */
  caller_number_last4: string | null;
  to_number: string | null;
  caller_state: string | null;
  ring_started_at: string | null;
  retreaver_call_id: string | null;
  started_at: string | null;
  connected_at: string | null;
  ended_at: string | null;
  routing_snapshot: Record<string, unknown>;
  qualification_snapshot: Record<string, unknown>;
  lead_id?: string | null;
  deleted_at?: string | null;
  /** Human-readable serial (CL-NNNN, DB default). UUID stays the PK. */
  display_code: string | null;
  /**
   * The C7 reveal verdict (migration 0090):
   * `legacy | pending | charged | blocked | free | not_crossed`.
   *
   * The reveal gate reads it and the buffer-charge transaction writes it —
   * one fact, two readers, so they cannot disagree. `undefined` only when
   * the row was read before migration 0090 was applied; the gate then falls
   * back to the legacy time-only rule.
   */
  caller_reveal_state?: string | null;
  /** When the buffer-crossing charge was applied (Phase C7). */
  buffer_charged_at?: string | null;
  /** The amount charged at the buffer crossing (Phase C7). */
  buffer_charge_cents?: number | null;
}

export interface CallListRow extends CallRow {
  campaign_name: string | null;
  agent_name: string | null;
  account_name: string | null;
  publisher_id: string | null;
  publisher_name: string | null;
  disposition_outcome: string | null;
  annual_premium_cents: number | null;
  converted: boolean;
  buffer_crossed: boolean;
  buffer_seconds: number;
  connected_seconds: number;
}

export interface FindManyFilteredParams {
  pagination?: { page: number; limit: number };
  filters?: CallFilters;
  scope?: CallAccessScope;
  sortBy?: string;
  order?: "asc" | "desc";
  /** Trusted internal export cap. User-facing page limits remain bound values. */
  literalLimit?: number;
}

const QUALIFIED_OUTCOMES_SQL = QUALIFIED_OUTCOMES.map((outcome) => `'${outcome}'`).join(", ");

const CALLS_FILTERED_SELECT = `
  SELECT
    c.*,
    camp.name AS campaign_name,
    COALESCE(u.name, u2.name, a.display_code) AS agent_name,
    agency.name AS account_name,
    COALESCE(rc.publisher_id, camp.publisher_id) AS publisher_id,
    pub.name AS publisher_name,
    disposition.outcome AS disposition_outcome,
    disposition.annual_premium_cents,
    COALESCE(${CONNECTED_ELAPSED_SECONDS_SQL}, 0)::int AS connected_seconds,
    camp.buffer_seconds::int AS buffer_seconds,
    ${BUFFER_CROSSED_SQL} AS buffer_crossed,
    (
      EXISTS (
        SELECT 1 FROM app.dispositions qualified_d
        WHERE qualified_d.call_id = c.id
          AND qualified_d.outcome IN (${QUALIFIED_OUTCOMES_SQL})
      )
      OR EXISTS (
        SELECT 1 FROM app.leads converted_l
        WHERE (converted_l.call_id = c.id OR converted_l.id = c.lead_id)
          AND converted_l.deleted_at IS NULL
      )
    ) AS converted
  FROM app.calls c
  LEFT JOIN app.campaigns camp ON camp.id = c.campaign_id
  LEFT JOIN app.agents a ON a.id = c.agent_id
  LEFT JOIN app.agencies agency ON agency.id = c.agency_id
  LEFT JOIN app.retreaver_calls rc ON rc.id = c.retreaver_call_id
  LEFT JOIN app.publishers pub ON pub.id = COALESCE(rc.publisher_id, camp.publisher_id)
  LEFT JOIN app.dispositions disposition ON disposition.call_id = c.id
  LEFT JOIN app.memberships membership ON membership.id = a.membership_id
  LEFT JOIN "user" u ON u.id = membership.user_id
  LEFT JOIN "user" u2 ON u2.id = a.user_id
`;

/**
 * The exact SQL the Calls Hub list/export sends.
 *
 * It is exported so the live gate can assert the SHIPPING string — not a
 * re-implementation of it and not a helper's output — carries the `id`
 * tiebreaker that makes the order total. A mocked vitest suite can only prove
 * a helper was called; only this string (the one the repository really sends)
 * can prove the ORDER BY is right.
 *
 * The repository USES this builder — there is no second copy of the SQL to
 * drift away from it.
 */
export function buildCallsListSql(params: FindManyFilteredParams = {}): {
  sql: string;
  values: unknown[];
} {
  const page = params.pagination?.page ?? 1;
  const limit = params.pagination?.limit ?? 25;
  const offset = (page - 1) * limit;
  const scope = params.scope ?? { viewer: "admin" as const };
  const filters = params.filters ?? {};
  const { clauses, values } = buildCallFilterSql(filters, scope);
  const where = clauses.join(" AND ");
  // The sort column is unqualified inside the `limited` CTE (it selects the
  // joined relation's columns) and prefixed with `limited.` in the outer
  // query (where `c` is no longer in scope).
  const orderBy = safeCallOrderBy(params.sortBy, params.order);
  const outerOrderBy = safeCallOrderBy(params.sortBy, params.order, "limited");

  let limitClause: string;
  const queryValues = [...values];
  if (params.literalLimit !== undefined) {
    const literalLimit = Math.max(1, Math.min(5000, Math.trunc(params.literalLimit)));
    limitClause = `LIMIT ${literalLimit}`;
  } else {
    queryValues.push(limit, offset);
    limitClause = `LIMIT $${queryValues.length - 1} OFFSET $${queryValues.length}`;
  }

  const sql = `WITH filtered AS (
         ${CALLS_FILTERED_SELECT}
         WHERE ${where}
       ),
       limited AS (
         SELECT * FROM filtered
         ORDER BY ${orderBy}
         ${limitClause}
       )
       SELECT limited.*, totals.total_count
         FROM (SELECT COUNT(*)::int AS total_count FROM filtered) totals
         LEFT JOIN limited ON TRUE
        ORDER BY ${outerOrderBy}`;

  return { sql, values: queryValues };
}

export class CallRepository extends BaseRepository<CallRow> {
  protected schema = "app";
  protected table = "calls";
  protected skipDeleted = true;

  async findById(id: string, agencyId?: string, client?: PoolClient): Promise<CallRow> {
    return super.findById(id, agencyId, client);
  }

  async findByProviderCallId(provider: string, providerCallId: string, client?: PoolClient): Promise<CallRow | null> {
    return queryOne<CallRow>(
      "SELECT * FROM app.calls WHERE provider = $1 AND provider_call_id = $2",
      [provider, providerCallId],
      client,
    );
  }

  async findByProviderAgentCallId(provider: string, providerAgentCallId: string, client?: PoolClient): Promise<CallRow | null> {
    return queryOne<CallRow>(
      "SELECT * FROM app.calls WHERE provider = $1 AND provider_agent_call_id = $2",
      [provider, providerAgentCallId],
      client,
    );
  }

  /**
   * Backfill caller search columns from the existing encrypted escrow.
   *
   * The escrow is AES-256-GCM encrypted by Node, so this cannot be performed
   * by PostgreSQL SQL. The operation is idempotent: each row is derived with
   * the same decryptSecret + HMAC helpers and updated by id. Corrupt rows are
   * left masked rather than guessed.
   *
   * NOT called from the request path. This scans app.calls and must never run
   * on a list/export request — use `npm run backfill:caller-search` once
   * after applying migration 0080.
   */
  async backfillCallerSearchColumns(batchSize = 500): Promise<number> {
    let updated = 0;
    const safeBatchSize = Math.max(1, Math.min(2000, Math.trunc(batchSize)));

    for (let round = 0; round < 200; round += 1) {
      let rows: Array<{ id: string; caller_number_encrypted: string }>;
      try {
        rows = await query<{ id: string; caller_number_encrypted: string }>(
          `SELECT id, caller_number_encrypted
             FROM app.calls
            WHERE caller_number_encrypted IS NOT NULL
              AND (caller_number_hash IS NULL OR caller_number_last4 IS NULL)
            ORDER BY id
            LIMIT $1`,
          [safeBatchSize],
        );
      } catch (error) {
        // 0080 has not been applied yet. The list/export query will surface
        // the missing column; do not turn this best-effort backfill into a
        // second, less useful migration error.
        if ((error as { code?: string })?.code === "42703") return updated;
        throw error;
      }

      if (rows.length === 0) break;

      // Derive in Node, then write the whole batch in ONE statement. A
      // per-row UPDATE would cost one network round trip per call row.
      const derived: Array<{ id: string; hash: string; last4: string }> = [];
      for (const row of rows) {
        try {
          const plain = decryptSecret(row.caller_number_encrypted);
          const fields = callerSearchFieldsFromPlain(plain);
          derived.push({ id: row.id, hash: fields.hash, last4: fields.last4 });
        } catch {
          // A corrupt/old-key escrow stays unmasked and is retried on a later
          // run. Never persist a guessed hash or last-four value.
        }
      }

      if (derived.length === 0) {
        // Nothing in this batch could be decrypted — stop rather than spin on
        // the same undecryptable rows forever.
        break;
      }

      const changed = await query<{ id: string }>(
        `UPDATE app.calls c
            SET caller_number_hash = x.hash,
                caller_number_last4 = x.last4
           FROM jsonb_to_recordset($1::jsonb) AS x(id text, hash text, last4 text)
          WHERE c.id::text = x.id
            AND (c.caller_number_hash IS DISTINCT FROM x.hash
                 OR c.caller_number_last4 IS DISTINCT FROM x.last4)
        RETURNING c.id`,
        [JSON.stringify(derived)],
      );
      updated += changed.length;

      // Every row in the batch was derivable and the statement matched them
      // all — no need to keep scanning the same window.
      if (changed.length < derived.length) break;
      if (rows.length < safeBatchSize) break;
    }

    return updated;
  }

  /**
   * One parameterised statement for the Calls Hub list/export. The CTE keeps
   * the total count and the page in the same database round trip. Sorting is
   * restricted to the allowlist in calls-filters.ts.
   */
  async findManyFiltered(params: FindManyFilteredParams = {}): Promise<{ rows: CallListRow[]; pagination: PaginationResult }> {
    const page = params.pagination?.page ?? 1;
    const limit = params.pagination?.limit ?? 25;
    const { sql, values: queryValues } = buildCallsListSql(params);

    const rows = await query<CallListRow & { total_count: number }>(sql, queryValues);

    const total = Number(rows[0]?.total_count ?? 0);
    return {
      rows: rows.filter((row) => row.id != null),
      pagination: {
        page,
        limit: params.literalLimit !== undefined ? params.literalLimit : limit,
        total,
        totalPages: Math.ceil(total / (params.literalLimit !== undefined ? params.literalLimit : limit)),
      },
    };
  }

  async findMany(params: FindManyParams & {
    agencyId?: string;
    state?: string | string[];
    scope?: CallAccessScope;
    callFilters?: CallFilters;
  } = {}) {
    const { sortBy, order, pagination, search, filters: legacyFilters } = params;
    let stateFilter: string | string[] | undefined = params.state;
    if (typeof stateFilter === "string" && stateFilter.includes(",")) {
      stateFilter = stateFilter.split(",").map((state) => state.trim()).filter(Boolean);
      if (stateFilter.length === 1) stateFilter = stateFilter[0];
    }
    if (Array.isArray(stateFilter) && stateFilter.length === 1) stateFilter = stateFilter[0];

    const legacyAgentId = typeof legacyFilters?.agent_id === "string" ? legacyFilters.agent_id : undefined;
    const legacyProviderAgentCallId = typeof legacyFilters?.provider_agent_call_id === "string"
      ? legacyFilters.provider_agent_call_id
      : undefined;

    const callFilters: CallFilters = params.callFilters ?? {
      ...(typeof stateFilter === "string" ? { state: [stateFilter] } : stateFilter ? { state: stateFilter } : {}),
      ...(legacyAgentId ? { agentId: legacyAgentId } : {}),
      ...(legacyProviderAgentCallId ? { providerAgentCallId: legacyProviderAgentCallId } : {}),
      ...(search ? { search } : {}),
    };

    const scope: CallAccessScope = params.scope ?? {
      viewer: "admin",
      ...(params.agencyId ? { agencyId: params.agencyId } : {}),
    };

    // Existing calls.findMany callers keep the same method, but the Calls Hub
    // now always uses the dedicated joined/filterable query underneath.
    //
    // NOTE: the caller-search backfill is deliberately NOT run here. It scans
    // app.calls and must stay off the request path — run it once with
    // `npm run backfill:caller-search` after applying migration 0080.
    return this.findManyFiltered({
      pagination,
      filters: callFilters,
      scope,
      sortBy: sortBy ?? "started_at",
      order,
    });
  }

  async create(data: {
    agency_id: string;
    campaign_id: string;
    provider: string;
    provider_call_id: string;
  }, client?: PoolClient): Promise<CallRow> {
    return super.create(data, client);
  }

  async updateState(id: string, state: string, agencyId: string, extra?: Record<string, unknown>, client?: PoolClient): Promise<CallRow> {
    const patch: Record<string, unknown> = { state, ...extra };
    const encrypted = typeof patch.caller_number_encrypted === "string" ? patch.caller_number_encrypted : null;
    if (encrypted && (!patch.caller_number_hash || !patch.caller_number_last4)) {
      try {
        const fields = callerSearchFieldsFromPlain(decryptSecret(encrypted));
        patch.caller_number_hash = fields.hash;
        patch.caller_number_last4 = fields.last4;
      } catch {
        // Escrow capture remains authoritative; a corrupt payload stays masked.
      }
    }
    try {
      return await super.update(id, patch, agencyId, client);
    } catch (error) {
      // 0080 may not be applied during a rolling deploy. The escrow write is
      // still valid; retry without the new search columns and let the
      // idempotent backfill derive them after the migration lands.
      if ((error as { code?: string })?.code === "42703" && patch.caller_number_hash) {
        delete patch.caller_number_hash;
        delete patch.caller_number_last4;
        return super.update(id, patch, agencyId, client);
      }
      throw error;
    }
  }

  /**
   * Atomic state claim: `UPDATE ... SET <cols> WHERE id = $1 AND state = $2 AND agency_id = ... RETURNING *`.
   * Returns the row when the call was still in `fromState` (the claim won),
   * or null when another actor already moved it (duplicate job, overlapping
   * failover, webhook race). This is the idempotency primitive for dialing
   * and failover: only the claim winner may dial/cancel.
   */
  async claimState(
    id: string,
    fromState: string,
    toState: string,
    agencyId: string,
    extra?: Record<string, unknown>,
    client?: PoolClient,
  ): Promise<CallRow | null> {
    const setCols: string[] = ["state = $3"];
    const params: unknown[] = [id, fromState, toState];
    for (const [key, value] of Object.entries(extra ?? {})) {
      params.push(value);
      setCols.push(`${key} = $${params.length}`);
    }
    params.push(agencyId);
    return queryOne<CallRow>(
      `UPDATE app.calls SET ${setCols.join(", ")}
       WHERE id = $1 AND state = $2 AND agency_id = $${params.length}
       RETURNING *`,
      params,
      client,
    );
  }
}

export const calls = new CallRepository();
