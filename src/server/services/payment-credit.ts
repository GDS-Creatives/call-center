import { payments, type PaymentRow } from "@/server/repositories/payments";
import { walletEntries, agentSubscriptions } from "@/server/repositories";
import { transaction } from "@/server/db";

/**
 * Where a Stripe top-up lands.
 *
 * "agent"  -> the agent's own wallet (agent_id set).
 * "agency" -> the agency pot (agent_id NULL). Legacy `agency_wallet_topup`
 *             sessions (the retired pool) resolve here too: the pool no
 *             longer exists (migration 0079), so their money lands in the
 *             agency ledger, exactly where the pool backfill put the rest.
 */
export type TopupKind = "agent" | "agency";

export interface StripeTopupSession {
  id: string;
  payment_intent?: string | null;
  metadata?: Record<string, string> | null;
  amount_total?: number | null;
  livemode?: boolean | null;
}

function parseCents(v: string | undefined): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * Find the payments row for a Stripe session, creating it from session
 * metadata when checkout died between session creation and row insert.
 *
 * This is the Sept-22 $1 hole: Stripe recorded the payment but the app had
 * no row, so the webhook 404d and the wallet was never credited. An orphan
 * session carrying full top-up metadata now heals itself instead of dying.
 * Returns null only when the metadata cannot describe a top-up (then the
 * caller 404s as before).
 */
export async function findOrCreateTopupPayment(
  session: StripeTopupSession,
): Promise<{ payment: PaymentRow; kind: TopupKind } | null> {
  const existing = await payments.findBySessionId(session.id);
  if (existing) {
    // Confirm the mode from Stripe truth (rows created before livemode
    // tracking, or mode switches mid-flight, get corrected here).
    if (session.livemode != null && session.livemode !== existing.livemode) {
      await payments.setLivemode(session.id, session.livemode).catch(() => {});
      existing.livemode = session.livemode;
    }
    const kind: TopupKind =
      session.metadata?.type === "agent_wallet_topup" || existing.agent_id != null
        ? "agent"
        : "agency";
    return { payment: existing, kind };
  }
  const meta = session.metadata ?? {};
  const agencyId = meta.agency_id;
  const creditCents = parseCents(meta.credit_cents);
  if (!agencyId || creditCents == null) return null;
  const feeCents = parseCents(meta.fee_cents) ?? 0;
  if (meta.type === "agent_wallet_topup") {
    if (!meta.agent_id) return null;
    try {
      const payment = await payments.create({
        agency_id: agencyId,
        agent_id: meta.agent_id,
        stripe_session_id: session.id,
        amount_cents: creditCents,
        fee_cents: feeCents,
        livemode: session.livemode ?? true,
      });
      return { payment, kind: "agent" };
    } catch (e: any) {
      // Concurrent webhook/reconcile both healing the same orphan: the loser
      // re-reads the winner's row instead of 500ing into a retry storm.
      if (e?.code !== "23505") throw e;
      const winner = await payments.findBySessionId(session.id);
      return winner ? { payment: winner, kind: "agent" } : null;
    }
  }
  if (meta.type === "agency_wallet_topup" || meta.type == null || meta.type === "") {
    try {
      const payment = await payments.create({
        agency_id: agencyId,
        stripe_session_id: session.id,
        amount_cents: creditCents,
        fee_cents: feeCents,
        livemode: session.livemode ?? true,
      });
      return { payment, kind: "agency" };
    } catch (e: any) {
      if (e?.code !== "23505") throw e;
      const winner = await payments.findBySessionId(session.id);
      if (!winner) return null;
      const kind: TopupKind = winner.agent_id != null ? "agent" : "agency";
      return { payment: winner, kind };
    }
  }
  return null;
}

/**
 * Credit a pending top-up payment exactly once. Everything lands in ONE
 * database transaction (ledger + status flip), so a crash can never strand a
 * half-credited payment: redelivery either retries cleanly (rolled back) or
 * sees `completed` and skips. The UNIQUE ledger key is the second line of
 * defense for concurrent doubles. Returns true only when this call performed
 * the credit (receipts key off this — no double mail).
 *
 * Single-pot rule (Phase D2): a top-up credits exactly ONE ledger row — the
 * agent's wallet or the agency pot. Writing both would make one Stripe
 * payment spendable twice.
 */
export async function creditTopupPayment(
  payment: PaymentRow,
  kind: TopupKind,
  paymentIntentId: string,
  sessionId: string = payment.stripe_session_id,
): Promise<{ credited: boolean }> {
  if (payment.status === "completed") return { credited: false };
  const key = `stripe_${sessionId}`;
  let duplicate = false;
  await transaction(async (client) => {
    // Re-check under a row lock: the pre-txn object above is stale under
    // concurrency (webhook + reconcile hitting together both saw pending).
    // This lock is the double-credit defense — never remove it.
    const fresh = await client.query(`SELECT status FROM app.payments WHERE id = $1 FOR UPDATE`, [payment.id]);
    if ((fresh.rows[0] as { status?: string } | undefined)?.status === "completed") {
      duplicate = true;
      return;
    }
    try {
      if (kind === "agent") {
        await walletEntries.create({
          agency_id: payment.agency_id,
          agent_id: payment.agent_id ?? undefined,
          type: "top_up",
          amount_cents: payment.amount_cents,
          currency: payment.currency,
          idempotency_key: key,
          provider_reference: paymentIntentId,
        }, client);
      } else {
        await walletEntries.create({
          agency_id: payment.agency_id,
          type: "top_up",
          amount_cents: payment.amount_cents,
          currency: payment.currency,
          idempotency_key: key,
          provider_reference: paymentIntentId,
        }, client);
      }
    } catch (e: any) {
      if (e?.code !== "23505") throw e;
      // Duplicate key: a concurrent delivery already credited. Converge the
      // status below but report honestly — no second receipt goes out.
      duplicate = true;
    }
    await payments.markCompleted(payment.id, paymentIntentId, client);
  });
  if (duplicate) return { credited: false };
  // NOTE (client decision): no automatic Retreaver pause/unpause runs after
  // pool top-ups anymore. Campaigns stay exactly as a human left them.
  // Receipt to the agent + copy to the head. Best-effort, never blocks.
  const { sendWalletTopup } = await import("@/server/services/action-emails");
  void sendWalletTopup({
    agencyId: payment.agency_id,
    agentId: kind === "agent" ? payment.agent_id : null,
    amountCents: payment.amount_cents,
    feeCents: payment.fee_cents,
  }).catch(() => {});
  // G3 Purchase: server CAPI event id `purchase:<stripe_session_id>` matches
  // the browser event fired on the wallet payment-success return.
  void import("@/server/services/meta-capi")
    .then(({ trackPurchaseForPayment }) => trackPurchaseForPayment(payment))
    .catch(() => {});
  return { credited: true };
}

export interface RefundReversal {
  /** Stripe refund/dispute id for idempotency (refund_<pi>_<id>). */
  reversalId: string;
  /** Cents to claw back (partial refunds supported). */
  amountCents: number;
  reason: string;
}

/**
 * Reverse a credited top-up after a Stripe refund / dispute withdrawal.
 * Mirrors creditTopupPayment per kind (agent ledger, agency ledger,
 * subscription cancel) inside ONE transaction with the same agency-funds lock
 * + locked status re-check, so redelivered refund events converge instead of
 * double-reversing. Partial refunds reverse only the refunded slice and leave
 * the payment completed; full refunds flip it to `refunded`. A shortfall
 * (already spent) still reverses — the negative balance is the honest debt
 * signal — and is logged loudly for the admin.
 */
export async function reversePaymentCredit(
  payment: PaymentRow,
  reversal: RefundReversal,
): Promise<{ reversed: boolean; shortfall_cents: number }> {
  const key = `refund_${payment.stripe_payment_intent_id ?? payment.stripe_session_id}_${reversal.reversalId}`;
  let shortfall = 0;
  const res = await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`agency-funds:${payment.agency_id}`]);
    const fresh = await client.query(`SELECT status FROM app.payments WHERE id = $1 FOR UPDATE`, [payment.id]);
    if ((fresh.rows[0] as { status?: string } | undefined)?.status === "refunded") {
      return { reversed: false };
    }
    // Idempotency anchor: redelivered refund/dispute events carry the same
    // reversal id and converge here instead of reversing twice.
    const marker = await client.query(
      `INSERT INTO app.payment_reversals (payment_id, reversal_key, amount_cents, reason)
        VALUES ($1, $2, $3, $4) ON CONFLICT (reversal_key) DO NOTHING RETURNING id`,
      [payment.id, key, Math.max(0, reversal.amountCents), reversal.reason],
    );
    if (marker.rows.length === 0) return { reversed: false };
    const amount = Math.max(0, Math.min(reversal.amountCents, payment.amount_cents));
    if (amount <= 0) return { reversed: false };

    if (payment.plan_id) {
      // Subscription money is revenue, not wallet funds: cancel the active
      // sub for this plan so no further calls ride on refunded money.
      if (payment.agent_id) {
        const subs = await agentSubscriptions.findByAgent(payment.agent_id);
        const active = subs.find((s) => s.plan_id === payment.plan_id && s.status === "active");
        if (active) {
          await agentSubscriptions.update(active.id, { status: "cancelled" });
        }
      }
    } else if (payment.agent_id) {
      await walletEntries.create({
        agency_id: payment.agency_id,
        agent_id: payment.agent_id,
        type: "refund",
        amount_cents: -amount,
        currency: payment.currency,
        provider_reference: reversal.reversalId,
        idempotency_key: key,
      }, client);
    } else {
      // Agency-level: reverse the agency ledger. Legacy pool top-ups have no
      // `stripe_*` ledger row (the pool left no ledger trail) — their money
      // now sits in the agency pot (migration 0079), so the refund is taken
      // back from there. A shortfall is the honest debt signal.
      await walletEntries.create({
        agency_id: payment.agency_id,
        type: "refund",
        amount_cents: -amount,
        currency: payment.currency,
        provider_reference: reversal.reversalId,
        idempotency_key: key,
      }, client);
    }

    if (reversal.amountCents >= payment.amount_cents) {
      await payments.markRefunded(payment.id, client);
    }
    return { reversed: true };
  });
  if (!res.reversed) return { reversed: false, shortfall_cents: 0 };

  // Debt signal: reversal pushed some balance negative — admin must see it.
  try {
    const [agencyBal, agentBal] = await Promise.all([
      walletEntries.sumByAgency(payment.agency_id),
      payment.agent_id ? walletEntries.sumByAgent(payment.agent_id) : Promise.resolve(0),
    ]);
    if (agencyBal < 0 || agentBal < 0) {
      shortfall = Math.min(agencyBal, agentBal);
      console.warn(JSON.stringify({
        event: "refund_shortfall",
        paymentId: payment.id.slice(0, 8),
        agencyBal,
        agentBal,
        reversalId: reversal.reversalId,
      }));
    }
  } catch { /* audit best-effort */ }
  return { reversed: true, shortfall_cents: shortfall };
}
