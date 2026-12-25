import { query, queryOne } from "@/server/db";
import type { PoolClient } from "pg";

export interface PaymentRow {
  id: string;
  agency_id: string;
  agent_id: string | null;
  plan_id: string | null;
  stripe_session_id: string;
  stripe_payment_intent_id: string | null;
  amount_cents: number;
  /** Net wallet credit. The Stripe processing fee passed to the user. */
  fee_cents: number;
  currency: string;
  /** Mirrors Stripe session.livemode — false = test-mode money. */
  livemode: boolean;
  status: string;
  /** Customer address captured at checkout creation; NULL when unresolved. */
  ip_address?: string | null;
  /** The trusted-proxy header source used when the checkout IP was captured. */
  ip_source?: string | null;
  /** Whether the checkout IP was resolved through the trusted proxy contract. */
  ip_trusted?: boolean;
  created_at: string;
  completed_at: string | null;
}

export class PaymentRepository {
  async create(data: {
    agency_id: string;
    agent_id?: string;
    plan_id?: string;
    stripe_session_id: string;
    amount_cents: number;
    fee_cents?: number;
    currency?: string;
    livemode?: boolean;
    /** Customer IP captured at checkout; NULL when no trusted address resolved. */
    ip_address?: string | null;
    ip_source?: string | null;
    ip_trusted?: boolean;
  }, client?: PoolClient): Promise<PaymentRow> {
    const row = await queryOne<PaymentRow>(
      `INSERT INTO app.payments (
         agency_id, agent_id, plan_id, stripe_session_id, amount_cents,
         fee_cents, currency, livemode, ip_address, ip_source, ip_trusted
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::inet, $10, $11)
       RETURNING *`,
      [
        data.agency_id,
        data.agent_id ?? null,
        data.plan_id ?? null,
        data.stripe_session_id,
        data.amount_cents,
        data.fee_cents ?? 0,
        data.currency ?? "usd",
        data.livemode ?? true,
        data.ip_address ?? null,
        data.ip_source ?? null,
        data.ip_trusted ?? false,
      ],
      client,
    );
    return row!;
  }

  async findBySessionId(sessionId: string): Promise<PaymentRow | null> {
    return queryOne<PaymentRow>(
      "SELECT * FROM app.payments WHERE stripe_session_id = $1",
      [sessionId],
    );
  }

  async findByPaymentIntentId(paymentIntentId: string): Promise<PaymentRow | null> {
    return queryOne<PaymentRow>(
      "SELECT * FROM app.payments WHERE stripe_payment_intent_id = $1 ORDER BY created_at DESC LIMIT 1",
      [paymentIntentId],
    );
  }

  async markCompleted(id: string, paymentIntentId: string, client?: PoolClient): Promise<PaymentRow> {
    const row = await queryOne<PaymentRow>(
      `UPDATE app.payments
       SET status = 'completed', stripe_payment_intent_id = $2, completed_at = NOW()
       WHERE id = $1 RETURNING *`,
      [id, paymentIntentId],
      client,
    );
    return row!;
  }

  async markFailed(id: string): Promise<PaymentRow> {
    const row = await queryOne<PaymentRow>(
      `UPDATE app.payments SET status = 'failed' WHERE id = $1 RETURNING *`,
      [id],
    );
    return row!;
  }

  async markRefunded(id: string, client?: PoolClient): Promise<PaymentRow> {
    const row = await queryOne<PaymentRow>(
      `UPDATE app.payments SET status = 'refunded' WHERE id = $1 RETURNING *`,
      [id],
      client,
    );
    return row!;
  }

  async findByAgency(agencyId: string, livemode?: boolean): Promise<PaymentRow[]> {
    if (livemode == null) {
      return query<PaymentRow>(
        "SELECT * FROM app.payments WHERE agency_id = $1 ORDER BY created_at DESC",
        [agencyId],
      );
    }
    return query<PaymentRow>(
      "SELECT * FROM app.payments WHERE agency_id = $1 AND livemode = $2 ORDER BY created_at DESC",
      [agencyId, livemode],
    );
  }

  async findByAgent(agentId: string, livemode?: boolean): Promise<PaymentRow[]> {
    if (livemode == null) {
      return query<PaymentRow>(
        "SELECT * FROM app.payments WHERE agent_id = $1 ORDER BY created_at DESC",
        [agentId],
      );
    }
    return query<PaymentRow>(
      "SELECT * FROM app.payments WHERE agent_id = $1 AND livemode = $2 ORDER BY created_at DESC",
      [agentId, livemode],
    );
  }

  async listRecent(limit = 100, livemode?: boolean): Promise<PaymentRow[]> {
    const n = Math.max(1, Math.min(limit, 500));
    if (livemode == null) {
      return query<PaymentRow>(
        "SELECT * FROM app.payments ORDER BY created_at DESC LIMIT $1",
        [n],
      );
    }
    return query<PaymentRow>(
      "SELECT * FROM app.payments WHERE livemode = $1 ORDER BY created_at DESC LIMIT $2",
      [livemode, n],
    );
  }

  /** Stamp the Stripe mode on an existing row (webhook/reconcile confirm it). */
  async setLivemode(sessionId: string, livemode: boolean): Promise<void> {
    await queryOne<PaymentRow>(
      `UPDATE app.payments SET livemode = $2 WHERE stripe_session_id = $1 RETURNING *`,
      [sessionId, livemode],
    );
  }

  /**
   * Live-money totals for the admin Collected card. Always completed +
   * livemode (real cs_live_* charges) — never test mode, never truncated by
   * list limits. Scoped to agency/agent for non-admin callers.
   */
  async summarizeLiveCompleted(scope?: { agencyId?: string; agentId?: string }): Promise<{
    completed_count: number;
    total_net_cents: number;
    total_fees_cents: number;
  }> {
    const conditions = [
      `status = 'completed'`,
      `(CASE WHEN stripe_session_id LIKE 'cs_live_%' THEN true WHEN stripe_session_id LIKE 'cs_test_%' THEN false ELSE livemode END) = true`,
    ];
    const params: unknown[] = [];
    if (scope?.agencyId) {
      params.push(scope.agencyId);
      conditions.push(`agency_id = $${params.length}`);
    }
    if (scope?.agentId) {
      params.push(scope.agentId);
      conditions.push(`agent_id = $${params.length}`);
    }
    const row = await queryOne<{
      completed_count: string;
      total_net_cents: string;
      total_fees_cents: string;
    }>(
      `SELECT COUNT(*) AS completed_count,
              COALESCE(SUM(amount_cents), 0) AS total_net_cents,
              COALESCE(SUM(fee_cents), 0) AS total_fees_cents
         FROM app.payments WHERE ${conditions.join(" AND ")}`,
      params,
    );
    return {
      completed_count: Number(row?.completed_count ?? 0),
      total_net_cents: Number(row?.total_net_cents ?? 0),
      total_fees_cents: Number(row?.total_fees_cents ?? 0),
    };
  }
}

export const payments = new PaymentRepository();
