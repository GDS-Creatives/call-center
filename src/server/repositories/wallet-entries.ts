import crypto from "node:crypto";
import { BaseRepository } from "./base";
import { query, queryOne } from "@/server/db";
import type { PoolClient } from "pg";

export interface WalletEntryRow {
  id: string;
  agency_id: string;
  agent_id: string | null;
  type: string;
  amount_cents: number;
  currency: string;
  call_id: string | null;
  provider_reference: string | null;
  idempotency_key: string;
  created_at: string;
  /** Cumulative balance of the pot this row belongs to (migration 0078). */
  running_balance: number;
}

/**
 * SQL expression for an agent's EFFECTIVE balance.
 *
 * Single pot (Phase D2): the agent's balance IS the sum of their own ledger
 * rows. The old dual-wallet model added an agency-pool allocation on top of
 * this — the pool is retired (migration 0079), so the expression is one
 * indexed subquery.
 *
 * `agentAlias` is the agents-table alias in the outer query (e.g. "a").
 */
export function effectiveBalanceSql(agentAlias = "a"): string {
  return `(
    SELECT COALESCE(SUM(we.amount_cents), 0)
      FROM app.wallet_entries we
     WHERE we.agent_id = ${agentAlias}.id
  )`;
}

export class WalletEntryRepository extends BaseRepository<WalletEntryRow> {
  protected schema = "app";
  protected table = "wallet_entries";

  /**
   * The ledger is ordered exactly the way `running_balance` is defined:
   * `(created_at, id)`. Rows written in the same transaction share a
   * `created_at`, so without the `id` tie-break the displayed rows could be
   * in a different order than the running balance they carry — and the
   * "balance after" column would appear not to add up.
   */
  protected defaultSortTieBreak = ", id DESC";

  async findByAgency(agencyId: string): Promise<WalletEntryRow[]> {
    // Same tie-break as `findByAgent` and as the running-balance definition:
    // rows written in one transaction share a `created_at`, so the ledger has
    // to be ordered by `(created_at, id)` or the displayed rows would not
    // match the balance they carry.
    return query<WalletEntryRow>(
      "SELECT * FROM app.wallet_entries WHERE agency_id = $1 AND agent_id IS NULL ORDER BY created_at DESC, id DESC",
      [agencyId],
    );
  }

  async findByAgent(agentId: string): Promise<WalletEntryRow[]> {
    return query<WalletEntryRow>(
      "SELECT * FROM app.wallet_entries WHERE agent_id = $1 ORDER BY created_at DESC, id DESC",
      [agentId],
    );
  }

  async findById(id: string): Promise<WalletEntryRow> {
    return super.findById(id);
  }

  async create(data: {
    agency_id: string;
    agent_id?: string;
    type: string;
    amount_cents: number;
    currency?: string;
    call_id?: string;
    provider_reference?: string;
    idempotency_key: string;
  }, client?: PoolClient): Promise<WalletEntryRow> {
    return super.create(data, client);
  }

  /**
   * Find the ledger row for one deterministic idempotency key.
   *
   * The unique key is the fee writer's money-proof anchor. This read is made
   * under the fee-row lock, so a duplicate request cannot race a debit.
   */
  async findByIdempotencyKey(
    idempotencyKey: string,
    client?: PoolClient,
  ): Promise<WalletEntryRow | null> {
    return queryOne<WalletEntryRow>(
      "SELECT * FROM app.wallet_entries WHERE idempotency_key = $1",
      [idempotencyKey],
      client,
    );
  }

  /**
   * Append one monthly-fee debit.
   *
   * `running_balance` is intentionally absent: the database maintains it.
   * The deterministic idempotency key remains the final race guard.
   */
  async insertFeeCharge(
    data: {
      agencyId: string;
      agentId: string;
      amountCents: number;
      providerReference: string;
      idempotencyKey: string;
    },
    client?: PoolClient,
  ): Promise<WalletEntryRow | null> {
    return queryOne<WalletEntryRow>(
      `INSERT INTO app.wallet_entries
         (id, agency_id, agent_id, type, amount_cents, currency, call_id, provider_reference, idempotency_key)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'charge', $4::bigint, 'USD', NULL, $5, $6)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING *`,
      [
        crypto.randomUUID(),
        data.agencyId,
        data.agentId,
        data.amountCents,
        data.providerReference,
        data.idempotencyKey,
      ],
      client,
    );
  }

  async sumByAgency(agencyId: string, client?: PoolClient): Promise<number> {
    const rows = await query<{ total: string }>(
      "SELECT COALESCE(SUM(amount_cents), 0) as total FROM app.wallet_entries WHERE agency_id = $1 AND agent_id IS NULL",
      [agencyId],
      client,
    );
    return parseInt(rows[0]?.total ?? "0", 10);
  }

  async sumByAgent(agentId: string, client?: PoolClient): Promise<number> {
    const rows = await query<{ total: string }>(
      "SELECT COALESCE(SUM(amount_cents), 0) as total FROM app.wallet_entries WHERE agent_id = $1",
      [agentId],
      client,
    );
    return parseInt(rows[0]?.total ?? "0", 10);
  }

  /**
   * Take the pot's advisory lock (migration 0086).
   *
   * The INSERT triggers lock the pot themselves so the running balance can
   * never be stitched from a stale snapshot. Any code that READS a balance
   * and then WRITES a charge from it must take the SAME lock first — other-
   * wise two concurrent charges could both read the same balance and both
   * spend it, driving the pot negative.
   *
   * The key lives in exactly one place (`app.wallet_pot_lock`), so the app
   * and the triggers can never drift apart.
   */
  async lockPot(agencyId: string, agentId: string | null, client?: PoolClient): Promise<void> {
    await query(
      "SELECT app.wallet_pot_lock($1, $2)",
      [agencyId, agentId],
      client,
    );
  }

  /**
   * The agent's single balance (Phase D2 — the pool allocation is gone).
   * Kept as its own method so the funding gate reads as "the agent's money"
   * rather than a sum of two pots.
   */
  async sumEffectiveByAgent(agentId: string, client?: PoolClient): Promise<number> {
    return this.sumByAgent(agentId, client);
  }

  /**
   * The agent's own pot balance — the "skip if balance > 0" leg of the D8
   * funding lock.
   *
   * ONE pot per agent: the sum of the agent's OWN ledger rows, with NO agency
   * filter (an agent's rows can span two agencies and are still one balance).
   * The agency pot (`agent_id IS NULL`) never funds an agent. It is the same
   * number as `sumEffectiveByAgent` — this name says WHICH pot the lock rule
   * reads, so the call site cannot be misread.
   */
  async fundingBalanceByAgent(agentId: string, client?: PoolClient): Promise<number> {
    return this.sumEffectiveByAgent(agentId, client);
  }

  /**
   * The agent's last FUNDING row — the D8 funding clock.
   *
   * The definition lives in ONE place: the database function
   * `app.agent_last_funding_at()` (migration 0092). The app never re-implements
   * the funding filter, so the SQL and the TypeScript cannot drift. Debits,
   * charges, refunds, payouts and releases never move the clock — only money
   * arriving does.
   */
  async lastFundingAt(agentId: string, client?: PoolClient): Promise<string | null> {
    const row = await queryOne<{ last_funding_at: string | null }>(
      "SELECT app.agent_last_funding_at($1) AS last_funding_at",
      [agentId],
      client,
    );
    return row?.last_funding_at ?? null;
  }

  /**
   * Latest running balance of the agent's pot (migration 0078). Equals
   * sumByAgent — kept as a separate read so the UI can show the ledger's own
   * number and the reconciliation view can compare the two.
   */
  async runningBalanceByAgent(agentId: string, client?: PoolClient): Promise<number> {
    const row = await queryOne<{ running_balance: string }>(
      `SELECT running_balance::text AS running_balance
         FROM app.wallet_entries
        WHERE agent_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [agentId],
      client,
    );
    return parseInt(row?.running_balance ?? "0", 10);
  }
}

export const walletEntries = new WalletEntryRepository();
