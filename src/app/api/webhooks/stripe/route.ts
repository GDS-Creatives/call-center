import { NextResponse } from "next/server";
import { getStripe, getWebhookSecret } from "@/server/stripe";
import { payments } from "@/server/repositories/payments";
import { agentSubscriptions } from "@/server/repositories";
import { creditTopupPayment, findOrCreateTopupPayment, reversePaymentCredit } from "@/server/services/payment-credit";
import { recordWebhookDelivery } from "@/server/services/webhook-log";

export const runtime = "nodejs";

/**
 * WHAT THE DELIVERY LOOKED LIKE — collected while the webhook runs, so the
 * evidence row can be written afterwards without changing any business
 * branch.
 *
 * The writer never decides anything: it records what happened. The one rule
 * it enforces is that an UNVERIFIED delivery may never claim an event id.
 */
interface StripeDeliveryFacts {
  errored: boolean;
  actedOn: boolean;
  verified: boolean;
  eventType: string | null;
  providerEventId: string | null;
  relatedType: string | null;
  relatedId: string | null;
  agentId: string | null;
  agencyId: string | null;
  payload: unknown;
}

/** Parse a body for the allowlisted fragment only. Never throws. */
function parseForRedaction(rawBody: string): unknown {
  try {
    return JSON.parse(rawBody);
  } catch {
    return null;
  }
}

/**
 * THE DELIVERY EVIDENCE.
 *
 * The row is written AFTER the money branch has run, and the provider's
 * response is returned only after the write has settled. That ordering is
 * the acceptance test: a bad signature must leave a row with
 * `status = 'error'` BEFORE the 401 goes back to Stripe — and it must never
 * change what Stripe is told. A failed evidence write is warned about, not
 * thrown: the provider's answer is what stops a retry storm, and the money
 * branch has already run.
 */
export async function POST(request: Request) {
  const facts: StripeDeliveryFacts = {
    errored: false,
    actedOn: false,
    verified: false,
    eventType: null,
    providerEventId: null,
    relatedType: null,
    relatedId: null,
    agentId: null,
    agencyId: null,
    payload: null,
  };

  // THE SIGNATURE IS CHECKED FIRST — exactly as the original route did.
  // The original returned the 401 WITHOUT reading the body, so an
  // unauthenticated caller could not make us buffer an arbitrary body, and
  // a missing signature could never depend on whether the body was
  // readable. Moving the read before this check would have changed both.
  const sig = request.headers.get("stripe-signature");
  if (!sig) {
    facts.errored = true;
    const response = NextResponse.json({ error: "Missing stripe-signature" }, { status: 401 });
    await recordWebhookDelivery({
      request,
      source: "stripe",
      errored: true,
      actedOn: false,
      verified: false,
      eventType: null,
      providerEventId: null,
      responseCode: response.status,
      rawBody: null,
      payload: null,
      headers: request.headers,
    }).catch(() => undefined);
    return response;
  }

  // The body is read ONCE. The raw bytes are the hash's input and the
  // signature's input — re-serialising a parsed body would break the
  // signature check, so the same string is used for both.
  //
  // A BODY-READ FAILURE IS NOT A NEW BEHAVIOUR. Before the evidence writer
  // existed, the body was read INSIDE the same try as the signature check,
  // so a body that could not be read produced the "Invalid signature" 401.
  // That is exactly what happens here: the failure is caught, the 401 is
  // returned unchanged, and an error row records the attempt (with no raw
  // body, because there was none).
  let rawBody: string | null = null;
  let bodyReadFailed = false;
  try {
    rawBody = await request.text();
  } catch {
    bodyReadFailed = true;
  }

  if (bodyReadFailed) {
    facts.errored = true;
    const response = NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    await recordWebhookDelivery({
      request,
      source: "stripe",
      errored: true,
      actedOn: false,
      verified: false,
      eventType: null,
      providerEventId: null,
      responseCode: response.status,
      rawBody: null,
      payload: null,
      headers: request.headers,
    }).catch(() => undefined);
    return response;
  }

  let response: NextResponse;
  try {
    response = await runStripeWebhook(sig, rawBody as string, facts);
  } catch (error) {
    // The money branch threw. The provider must still be told the truth,
    // and the attempt must still leave a row — an exception that skipped
    // the writer would be a delivery with NO evidence at all, which is
    // exactly the hole this feature exists to close.
    facts.errored = true;
    await recordWebhookDelivery({
      request,
      source: "stripe",
      errored: true,
      actedOn: facts.actedOn,
      verified: facts.verified,
      eventType: facts.eventType,
      providerEventId: facts.providerEventId,
      responseCode: 500,
      rawBody,
      payload: facts.payload,
      headers: request.headers,
      relatedType: facts.relatedType,
      relatedId: facts.relatedId,
      agentId: facts.agentId,
      agencyId: facts.agencyId,
    }).catch(() => undefined);
    throw error;
  }

  await recordWebhookDelivery({
    request,
    source: "stripe",
    // THE RESPONSE STATUS IS THE TRUTH. A delivery that answers the provider
    // with a non-2xx FAILED — Stripe retries it, and a row marked `ok` for a
    // 404 or a 500 would contradict what the provider was told. Deriving
    // this from the status means no branch can forget to set it: the three
    // "Payment not found" 404s, the failed reversal and the bad-signature
    // 401s are all covered by one rule.
    errored: facts.errored || response.status >= 400,
    actedOn: facts.actedOn,
    verified: facts.verified,
    eventType: facts.eventType,
    providerEventId: facts.providerEventId,
    responseCode: response.status,
    rawBody,
    payload: facts.payload,
    headers: request.headers,
    relatedType: facts.relatedType,
    relatedId: facts.relatedId,
    agentId: facts.agentId,
    agencyId: facts.agencyId,
  }).catch(() => undefined);

  return response;
}

async function runStripeWebhook(
  sig: string,
  rawBody: string,
  facts: StripeDeliveryFacts,
): Promise<NextResponse> {
  // The signature is READ and CHECKED by the CALLER (the route above),
  // which returns the "Missing stripe-signature" 401 before ever reaching
  // this function. There is deliberately no second check here: two checks
  // would be two places for the behaviour to drift, and this branch was
  // unreachable.

  let webhookSecret: string;
  let event;
  try {
    webhookSecret = await getWebhookSecret();
    event = (await getStripe()).webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch {
    // A bad signature is an ERROR delivery, and it is recorded as one.
    // The body is unverified, so it may not claim an event id — but the
    // allowlisted fragment and the payload hash still show exactly what was
    // sent, which is the fraud evidence.
    facts.errored = true;
    facts.payload = parseForRedaction(rawBody);
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  facts.verified = true;
  facts.eventType = event?.type ?? null;
  facts.providerEventId = event?.id ?? null;
  facts.payload = event;

  if (event.type === "checkout.session.completed") {
    facts.actedOn = true;
    const session = event.data.object as {
      id: string;
      payment_intent: string | null;
      metadata: Record<string, string>;
      amount_total: number | null;
      livemode: boolean | null;
    };

    facts.relatedType = "stripe_session";
    facts.relatedId = session.id;
    facts.agentId = session.metadata?.agent_id ?? null;
    facts.agencyId = session.metadata?.agency_id ?? null;

    if (session.metadata?.type === "agent_wallet_topup") {
      const found = await findOrCreateTopupPayment({
        id: session.id,
        payment_intent: session.payment_intent,
        metadata: session.metadata,
        amount_total: session.amount_total,
        livemode: session.livemode,
      });
      if (!found) return NextResponse.json({ error: "Payment not found" }, { status: 404 });

      const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : "";
      // Phase 4 (point 3): credit the NET amount (payment.amount_cents).
      // session.amount_total is the gross (credit + 3% fee) — crediting it
      // would mint the fee into the wallet. Legacy rows (fee_cents=0) have
      // amount_cents == amount_total, so behavior there is unchanged.
      await creditTopupPayment(found.payment, "agent", paymentIntentId, session.id);
    } else if (session.metadata?.type === "agency_wallet_topup") {
      // Legacy agency top-up session (the retired pool). The pool no longer
      // exists (migration 0079) — the money lands in the agency ledger, the
      // same pot the pool backfill moved the rest of the pool money into.
      const found = await findOrCreateTopupPayment({
        id: session.id,
        payment_intent: session.payment_intent,
        metadata: session.metadata,
        amount_total: session.amount_total,
        livemode: session.livemode,
      });
      if (!found) return NextResponse.json({ error: "Payment not found" }, { status: 404 });

      const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : "";
      // Phase 4 (point 3): credit the NET amount (payment.amount_cents).
      // session.amount_total is the gross (credit + 3% fee) — crediting it
      // would mint the fee into the wallet. Legacy rows (fee_cents=0) have
      // amount_cents == amount_total, so behavior there is unchanged.
      await creditTopupPayment(found.payment, "agency", paymentIntentId, session.id);
    } else if (session.metadata?.type === "subscription") {
      const agentId = session.metadata.agent_id;
      const planId = session.metadata.plan_id;
      const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : "";
      // Malformed sessions must never 500 the webhook into a retry storm.
      if (!agentId || !planId) {
        console.warn(`[stripe-webhook] subscription session ${session.id} missing agent_id/plan_id — acknowledged without action`);
        return NextResponse.json({ received: true });
      }

      // Orphan heal (same hole top-ups had): a checkout that died after
      // session creation leaves no payments row — rebuild it from metadata
      // instead of activating invisibly. Also stamps livemode from truth.
      let payment = await payments.findBySessionId(session.id);
      if (!payment) {
        const meta = session.metadata;
        const credit = Number(meta.credit_cents);
        try {
          payment = await payments.create({
            agency_id: meta.agency_id,
            agent_id: agentId,
            plan_id: planId,
            stripe_session_id: session.id,
            amount_cents: Number.isInteger(credit) && credit >= 0 ? credit : (session.amount_total ?? 0),
            fee_cents: Number(meta.fee_cents) || 0,
            livemode: session.livemode ?? true,
          });
        } catch (e: unknown) {
          if ((e as { code?: string })?.code !== "23505") throw e;
          payment = await payments.findBySessionId(session.id);
          if (!payment) return NextResponse.json({ error: "Payment not found" }, { status: 404 });
        }
      } else if (session.livemode != null && session.livemode !== payment.livemode) {
        await payments.setLivemode(session.id, session.livemode).catch(() => {});
      }
      if (payment.status !== "completed") {
        await payments.markCompleted(payment.id, paymentIntentId);
      }

      const existing = await agentSubscriptions.findActiveByAgent(agentId);
      let createdNew = false;
      if (!existing) {
        try {
          await agentSubscriptions.create({
            agent_id: agentId,
            plan_id: planId,
            auto_renew: false,
          });
          createdNew = true;
        } catch (error: any) {
          // Race: duplicate webhook delivery created the active subscription
          // first. The unique partial index (migration 0029) makes the second
          // insert a conflict — treat as success WITHOUT re-mailing.
          const isUniqueViolation = error?.code === "23505";
          if (!isUniqueViolation) throw error;
        }
        // First activation only (never on redelivery/races): receipt to the
        // agent + copy to the head. Fully isolated — mail can never fail
        // the webhook.
        if (createdNew) {
          try {
            const [{ sendSubscriptionActive }, { agentPlans }, repos] = await Promise.all([
              import("@/server/services/action-emails"),
              import("@/server/repositories/agent-plans"),
              import("@/server/repositories"),
            ]);
            const plan = await agentPlans.findById(planId).catch(() => null);
            const agentRow = await repos.agents.findById(agentId).catch(() => null);
            void sendSubscriptionActive({
              agencyId: (agentRow as { agency_id?: string } | null)?.agency_id ?? "",
              agentId,
              planName: (plan as { name?: string } | null)?.name,
            }).catch(() => {});
          } catch {
            /* mail is best-effort */
          }
        }
      }
    } else {
      const found = await findOrCreateTopupPayment({
        id: session.id,
        payment_intent: session.payment_intent,
        metadata: session.metadata,
        amount_total: session.amount_total,
        livemode: session.livemode,
      });
      if (!found) return NextResponse.json({ error: "Payment not found" }, { status: 404 });

      const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : "";
      // Phase 4 (point 3): credit the NET amount (payment.amount_cents).
      // session.amount_total is the gross (credit + 3% fee) — crediting it
      // would mint the fee into the wallet. Legacy rows (fee_cents=0) have
      // amount_cents == amount_total, so behavior there is unchanged.
      await creditTopupPayment(found.payment, found.kind, paymentIntentId, session.id);
    }
  }

  if (event.type === "charge.refunded" || event.type === "charge.dispute.funds_withdrawn") {
    facts.actedOn = true;
    // Money-back out: reverse the wallet credit (or cancel the sub) so
    // a refund-after-spend cannot double-spend. Unknown/ancient charges ack
    // cleanly (no retry storm); partial refunds reverse only their slice.
    const obj = event.data.object as {
      id: string;
      payment_intent?: string | null;
      charge?: string | null;
      amount?: number | null;
      amount_refunded?: number | null;
    };

    facts.relatedType = "stripe_charge";
    facts.relatedId = obj.id;
    try {
      const stripe = await getStripe();
      let paymentIntentId = typeof obj.payment_intent === "string" ? obj.payment_intent : null;
      let reversalId = obj.id;
      let amountCents: number | null = null;
      if (event.type === "charge.refunded") {
        const refundId = (obj as { refunds?: { data?: { id: string; amount: number }[] } }).refunds?.data?.[0];
        if (refundId) {
          reversalId = refundId.id;
          amountCents = refundId.amount;
        } else {
          amountCents = obj.amount_refunded ?? null;
        }
        if (!paymentIntentId && obj.id) {
          const charge = await stripe.charges.retrieve(obj.id).catch(() => null) as { payment_intent?: unknown } | null;
          if (charge && typeof charge.payment_intent === "string") paymentIntentId = charge.payment_intent;
        }
      } else {
        // dispute withdrawal: the dispute id is the dedup key.
        amountCents = obj.amount ?? null;
        if (!paymentIntentId && typeof obj.charge === "string") {
          const charge = await stripe.charges.retrieve(obj.charge).catch(() => null) as { payment_intent?: unknown } | null;
          if (charge && typeof charge.payment_intent === "string") paymentIntentId = charge.payment_intent;
        }
      }
      if (!paymentIntentId) {
        console.warn(`[stripe-webhook] ${event.type} without payment_intent — acknowledged without action`);
        return NextResponse.json({ received: true });
      }
      const payment = await payments.findByPaymentIntentId(paymentIntentId);
      if (!payment) {
        console.warn(`[stripe-webhook] ${event.type} for unknown payment_intent ${paymentIntentId.slice(0, 12)} — acknowledged without action`);
        return NextResponse.json({ received: true });
      }
      facts.agentId = payment.agent_id ?? null;
      facts.agencyId = payment.agency_id ?? null;
      const amount = amountCents ?? payment.amount_cents;
      const out = await reversePaymentCredit(payment, {
        reversalId,
        amountCents: amount,
        reason: event.type,
      });
      return NextResponse.json({ received: true, reversed: out.reversed, shortfall_cents: out.shortfall_cents });
    } catch (e) {
      console.error(`[stripe-webhook] ${event.type} reversal failed: ${String(e).slice(0, 200)}`);
      // The route answers 500, so the delivery FAILED. The evidence must
      // say so — a row marked 'ok' for a failed reversal would be a lie.
      facts.errored = true;
      return NextResponse.json({ error: "Reversal failed" }, { status: 500 });
    }
  }

  if (event.type === "charge.dispute.created") {
    // Funds not pulled yet — admin visibility only. The actual clawback is
    // handled at charge.dispute.funds_withdrawn above.
    facts.actedOn = true;
    facts.relatedType = "stripe_dispute";
    facts.relatedId = String((event.data.object as { id?: unknown })?.id ?? "") || null;
    console.warn(`[stripe-webhook] dispute opened: ${String((event.data.object as { id?: unknown })?.id ?? "unknown")} — watch for funds_withdrawn`);
    return NextResponse.json({ received: true });
  }

  return NextResponse.json({ received: true });
}
