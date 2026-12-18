import { apiHandler, ok, fail } from "@/server/api-utils";
import { getStripe } from "@/server/stripe";
import { getAppBaseUrl } from "@/server/app-url";
import { agentPlans, agents } from "@/server/repositories";
import { payments } from "@/server/repositories/payments";
import { clientIpDetails } from "@/server/rate-limit";
import { z } from "zod";

const checkoutSchema = z.object({
  plan_id: z.string().uuid(),
});

export const runtime = "nodejs";

export const POST = apiHandler(async (req, { membership, agencyId }) => {
  // Paid checkout genuinely needs an agency: payment rows, Stripe metadata
  // and webhook crediting are all agency-keyed. Free plans subscribe
  // directly without one.
  if (!membership || !agencyId) {
    return fail("Join or create an agency before subscribing to a paid plan — free plans work right away", 403);
  }

  const body = checkoutSchema.parse(await req.json());

  const plan = await agentPlans.findById(body.plan_id).catch(() => null);
  if (!plan) return fail("Plan not found", 404);
  // Plans are a shared platform catalog — gate on active, not same-agency.
  if (!plan.active) return fail("Plan is no longer available", 400);
  if (!Number.isInteger(plan.price_cents) || plan.price_cents < 100) {
    return fail("Free plans subscribe directly — paid plans need a positive price", 422);
  }

  const agent = await agents.findByMembershipId(membership.id);
  if (!agent) return fail("Agent profile not found", 404);

  // Env-first base URL: req origin is wrong behind proxies/tunnels.
  const base = getAppBaseUrl(new URL(req.url).origin);
  // {CHECKOUT_SESSION_ID} lets the success page reconcile (verify + create
  // the subscription) even when the webhook was delayed or lost.
  const successUrl = `${base}/dashboard/agents/subscription?subscribe=success&session_id={CHECKOUT_SESSION_ID}`;
  const cancelUrl = `${base}/dashboard/agents/subscription?subscribe=cancelled`;

  const session = await (await getStripe()).checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    line_items: [{
      price_data: {
        currency: "usd",
        product_data: { name: plan.name },
        unit_amount: plan.price_cents,
      },
      quantity: 1,
    }],
    client_reference_id: agencyId,
    metadata: {
      type: "subscription",
      agent_id: agent.id,
      plan_id: plan.id,
      agency_id: agencyId,
      credit_cents: String(plan.price_cents),
      fee_cents: "0",
    },
    success_url: successUrl,
    cancel_url: cancelUrl,
  });

  try {
    const checkoutIp = clientIpDetails(req);
    await payments.create({
      agency_id: agencyId,
      agent_id: agent.id,
      plan_id: plan.id,
      stripe_session_id: session.id,
      amount_cents: plan.price_cents,
      // Unknown Stripe mode fails closed to test (never leaks into live
      // revenue); the webhook/reconcile stamps the truth when known.
      livemode: session.livemode ?? false,
      // This is the CUSTOMER's checkout address, not a webhook delivery IP.
      ip_address: checkoutIp.ip === "unknown" ? null : checkoutIp.ip,
      ip_source: checkoutIp.source,
      ip_trusted: checkoutIp.trusted,
    });
  } catch (e) {
    // Never leave a payable session without an app row — expire it; the
    // webhook/reconcile self-heals any race regardless.
    try {
      await (await getStripe()).checkout.sessions.expire(session.id);
    } catch {
      /* best-effort */
    }
    throw e;
  }

  return ok({ url: session.url, sessionId: session.id });
}, { resource: "wallet", action: "recharge" });
