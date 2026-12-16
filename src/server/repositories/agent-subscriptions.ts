import { BaseRepository } from "./base";
import { query } from "@/server/db";
import type { PoolClient } from "pg";

export interface AgentSubscriptionRow {
  id: string;
  agent_id: string;
  plan_id: string;
  status: string;
  start_date: string;
  end_date: string | null;
  auto_renew: boolean;
  calls_used: number;
  created_at: string;
  updated_at: string;
}

export class AgentSubscriptionRepository extends BaseRepository<AgentSubscriptionRow> {
  protected schema = "app";
  protected table = "agent_subscriptions";

  async findByAgent(agentId: string): Promise<AgentSubscriptionRow[]> {
    return query<AgentSubscriptionRow>(
      "SELECT * FROM app.agent_subscriptions WHERE agent_id = $1 ORDER BY created_at DESC",
      [agentId],
    );
  }

  async findActiveByAgent(agentId: string, client?: PoolClient): Promise<AgentSubscriptionRow | null> {
    const rows = await query<AgentSubscriptionRow>(
      `SELECT * FROM app.agent_subscriptions
       WHERE agent_id = $1 AND status = 'active'
         AND (end_date IS NULL OR end_date > now())
         AND calls_used < (SELECT call_allowance FROM app.agent_plans WHERE id = plan_id)
       ORDER BY created_at DESC LIMIT 1`,
      [agentId],
      client,
    );
    return rows[0] ?? null;
  }

  /**
   * The active subscription, read FOR UPDATE — the row is LOCKED until the
   * caller's transaction ends.
   *
   * The money path uses this instead of `findActiveByAgent` because the
   * allowance it reads is CONSUMED a few statements later: two concurrent
   * crossings that read the plan before either of them took the agent's pot
   * lock both saw "the plan covers this call" and both were free, even when
   * only ONE allowance was left. With `FOR UPDATE` the second crossing
   * blocks on the row and, when the first one commits, PostgreSQL re-checks
   * the row against the WHERE clause — `calls_used` is now at the cap, so
   * the plan no longer covers the call and the wallet decides.
   */
  async findActiveByAgentForUpdate(agentId: string, client?: PoolClient): Promise<AgentSubscriptionRow | null> {
    const rows = await query<AgentSubscriptionRow>(
      `SELECT s.* FROM app.agent_subscriptions s
       WHERE s.agent_id = $1 AND s.status = 'active'
         AND (s.end_date IS NULL OR s.end_date > now())
         AND s.calls_used < (SELECT call_allowance FROM app.agent_plans WHERE id = s.plan_id)
       ORDER BY s.created_at DESC LIMIT 1
       FOR UPDATE OF s`,
      [agentId],
      client,
    );
    return rows[0] ?? null;
  }

  /**
   * Retire `active` rows the finder no longer counts (past end_date or
   * allowance exhausted). Without this, the 0029 partial unique index keeps
   * rejecting re-subscribes that findActiveByAgent says are free — a
   * permanent 500/409 lockout. Returns the retired ids.
   */
  async expireStaleByAgent(agentId: string, client?: PoolClient): Promise<string[]> {
    const rows = await query<{ id: string }>(
      `UPDATE app.agent_subscriptions s SET status = 'expired', updated_at = now()
        WHERE s.agent_id = $1 AND s.status = 'active'
          AND ((s.end_date IS NOT NULL AND s.end_date <= now())
            OR s.calls_used >= (SELECT call_allowance FROM app.agent_plans WHERE id = s.plan_id))
        RETURNING s.id`,
      [agentId],
      client,
    );
    return rows.map((r) => r.id);
  }

  /**
   * Increments calls_used by one for the given call. Idempotent at the SQL
   * level via app.subscription_call_charges (UNIQUE on subscription_id+call_id).
   * If a row already exists for this (subscription, call) pair, the calls_used
   * counter is NOT incremented again. Safe to call twice for the same call.
   *
   * The bump is CONDITIONAL on the remaining capacity: `calls_used` can
   * never be pushed past `call_allowance`. Returns whether the allowance was
   * ACTUALLY consumed — the caller (the buffer charge) may only write a
   * `free` verdict when it was, and falls back to the wallet decision when
   * it was not.
   *
   * callId is required and must reference a real call.
   *
   * The `client` is threaded into BOTH writes: the usage record and the
   * counter bump must be in the CALLER's transaction, otherwise an
   * allowance could be consumed even when that transaction rolls back.
   */
  async incrementCallsUsed(id: string, callId: string, client?: PoolClient): Promise<boolean> {
    // 1) Attempt to record the per-call usage. ON CONFLICT DO NOTHING means
    //    a duplicate (subscription_id, call_id) is a silent no-op.
    const inserted = await query<{ id: string }>(
      `INSERT INTO app.subscription_call_charges (subscription_id, call_id)
       VALUES ($1, $2)
       ON CONFLICT (subscription_id, call_id) DO NOTHING
       RETURNING id`,
      [id, callId],
      client,
    );
    if (inserted.length === 0) return false; // already counted for this call

    // 2) Only if the row was actually inserted do we bump the counter, so
    //    concurrent finalize+redeliver cannot double-decrement calls_used.
    //    The bump is conditional on the REMAINING capacity: an allowance is
    //    never consumed beyond the plan's cap.
    const bumped = await query<{ id: string }>(
      `UPDATE app.agent_subscriptions s
          SET calls_used = s.calls_used + 1, updated_at = now()
        WHERE s.id = $1
          AND s.calls_used < (SELECT call_allowance FROM app.agent_plans WHERE id = s.plan_id)
        RETURNING s.id`,
      [id],
      client,
    );
    if (bumped.length === 0) {
      // The plan ran out of allowance between the read and this write. The
      // usage marker is removed again so the counter and the marker agree:
      // this call was NOT covered by the plan.
      await query(
        `DELETE FROM app.subscription_call_charges WHERE subscription_id = $1 AND call_id = $2`,
        [id, callId],
        client,
      );
      return false;
    }
    return true;
  }

  /**
   * Releases an allowance that was consumed for a call whose verdict was
   * claimed by another writer.
   *
   * The counter and the per-call marker are put back exactly as they were,
   * so the allowance counter and the persisted verdict can never disagree.
   */
  async releaseCallsUsed(id: string, callId: string, client?: PoolClient): Promise<void> {
    await query(
      `DELETE FROM app.subscription_call_charges WHERE subscription_id = $1 AND call_id = $2`,
      [id, callId],
      client,
    );
    await query(
      `UPDATE app.agent_subscriptions
          SET calls_used = GREATEST(calls_used - 1, 0), updated_at = now()
        WHERE id = $1`,
      [id],
      client,
    );
  }
}

export const agentSubscriptions = new AgentSubscriptionRepository();
