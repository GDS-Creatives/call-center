import { query, queryOne, transaction } from "@/server/db";
import type { PoolClient } from "pg";

export interface AgentFeeRow {
  id: string;
  agent_id: string;
  agency_id: string;
  kind: "dialer" | "software";
  amount_cents: number;
  status: "pending" | "charged" | "waived" | "failed";
  due_date: string;
  invoice_id: string | null;
  charged_at: string | null;
  created_at: string;
}

export class AgentFeeRepository {
  async create(
    data: { agent_id: string; agency_id: string; kind: string; amount_cents: number; due_date: string; invoice_id?: string },
    client?: PoolClient,
  ): Promise<AgentFeeRow> {
    const row = await queryOne<AgentFeeRow>(
      `INSERT INTO app.agent_fees (agent_id, agency_id, kind, amount_cents, due_date, invoice_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (agent_id, kind, due_date) DO NOTHING
       RETURNING *`,
      [data.agent_id, data.agency_id, data.kind, data.amount_cents, data.due_date, data.invoice_id ?? null],
      client,
    );
    return row!;
  }

  /** Read one fee without taking a row lock. */
  async findById(id: string, client?: PoolClient): Promise<AgentFeeRow | null> {
    return queryOne<AgentFeeRow>(
      "SELECT * FROM app.agent_fees WHERE id = $1",
      [id],
      client,
    );
  }

  /** Lock one fee row and re-read it inside the caller's transaction. */
  async lockById(id: string, client?: PoolClient): Promise<AgentFeeRow | null> {
    return queryOne<AgentFeeRow>(
      "SELECT * FROM app.agent_fees WHERE id = $1 FOR UPDATE",
      [id],
      client,
    );
  }

  /** Read the agent facts that decide whether a fee may be debited. */
  async findAgentForCharge(
    agentId: string,
    client?: PoolClient,
  ): Promise<{ id: string; agency_id: string | null; deleted_at: string | null } | null> {
    return queryOne<{ id: string; agency_id: string | null; deleted_at: string | null }>(
      `SELECT id::text AS id,
              agency_id::text AS agency_id,
              deleted_at::text AS deleted_at
         FROM app.agents
        WHERE id = $1`,
      [agentId],
      client,
    );
  }

  /**
   * Update the fee projection to `charged` without touching its invoice.
   *
   * The predicate keeps the projection conditional on `pending`; the caller
   * has already locked the row.
   */
  async markCharged(id: string, client?: PoolClient): Promise<AgentFeeRow | null> {
    return queryOne<AgentFeeRow>(
      `UPDATE app.agent_fees
          SET status = 'charged', charged_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'pending'
        RETURNING *`,
      [id],
      client,
    );
  }

  /**
   * Read one keyset page of due, uncharged fees.
   *
   * The due-date comparison uses the DATABASE's UTC date. The existing
   * deterministic wallet key is excluded in the same query, so the sweep
   * never enqueues a fee whose money already moved.
   */
  async findDueForAutocharge(
    afterId: string | null,
    limit: number,
    client?: PoolClient,
  ): Promise<Array<{ id: string; agent_id: string; amount_cents: number | string }>> {
    return query<{ id: string; agent_id: string; amount_cents: number | string }>(
      `SELECT f.id::text AS id,
              f.agent_id::text AS agent_id,
              f.amount_cents::text AS amount_cents
         FROM app.agent_fees f
        WHERE f.status = 'pending'
          AND f.due_date <= (now() AT TIME ZONE 'UTC')::date
          AND ($1::uuid IS NULL OR f.id > $1::uuid)
          AND NOT EXISTS (
                SELECT 1
                  FROM app.wallet_entries we
                 WHERE we.idempotency_key = 'agent_fee_' || f.id::text
              )
        ORDER BY f.id ASC
        LIMIT $2`,
      [afterId, limit],
      client,
    );
  }

  async findPendingByAgency(agencyId: string): Promise<AgentFeeRow[]> {
    return query<AgentFeeRow>(
      "SELECT * FROM app.agent_fees WHERE agency_id = $1 AND status = 'pending' ORDER BY due_date ASC, created_at ASC",
      [agencyId],
    );
  }

  async findByIdForAgency(id: string, agencyId: string): Promise<AgentFeeRow | null> {
    return queryOne<AgentFeeRow>(
      "SELECT * FROM app.agent_fees WHERE id = $1 AND agency_id = $2",
      [id, agencyId],
    );
  }

  /**
   * Waive a pending fee. Deliberately typed to `"waived"` ONLY: marking a fee
   * `charged` without a ledger row is the old status-only defect and may only
   * happen through the canonical writer's `markCharged()`, after an exact
   * ledger debit exists in the same transaction.
   */
  async setStatus(id: string, status: "waived", client?: PoolClient): Promise<AgentFeeRow | null> {
    return queryOne<AgentFeeRow>(
      `UPDATE app.agent_fees
       SET status = $2, updated_at = now()
       WHERE id = $1 AND status = 'pending'
       RETURNING *`,
      [id, status],
      client,
    );
  }

  /** Idempotent per (agent, kind, due month): returns null when already generated. */
  async ensureMonthlyFee(
    data: { agent_id: string; agency_id: string; kind: string; amount_cents: number; due_date: string },
    client?: PoolClient,
  ): Promise<AgentFeeRow | null> {
    return this.create(data, client);
  }
}

export const agentFees = new AgentFeeRepository();
