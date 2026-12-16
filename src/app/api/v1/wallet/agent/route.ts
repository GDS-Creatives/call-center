import { apiHandler, ok, fail } from "@/server/api-utils";
import { walletEntries, agents } from "@/server/repositories";
import { validate, agentWalletTopUpSchema } from "@/server/validate";
import { clientIpDetails } from "@/server/rate-limit";
import { applyWalletAdjustments } from "@/server/services/admin-credits";

export const GET = apiHandler(async (req, { membership }) => {
  if (!membership) return ok({ balance_cents: 0 });
  const agent = await agents.findByMembershipId(membership.id);
  if (!agent) return ok({ balance_cents: 0 });
  // Single pot (Phase D2): the agent's balance IS the sum of their own
  // ledger rows. The old dual-wallet split (personal + pool allocation) is
  // gone — the pool was folded into these ledgers (migration 0079).
  const balance = await walletEntries.sumByAgent(agent.id);
  const runningBalance = await walletEntries.runningBalanceByAgent(agent.id).catch(() => balance);
  return ok({
    balance_cents: balance,
    agent_id: agent.id,
    running_balance_cents: runningBalance,
  });
}, { resource: "wallet", action: "view" });

/**
 * Legacy manual wallet top-up.
 *
 * The wallet UI uses Stripe checkout, but this API contract remains live for
 * API-only callers. It now delegates to the audited D3 service: the money,
 * its pot locks, the overdraft guard and the audit row are all handled in the
 * SAME transaction. The agent's own `agency_id` is used for ledger
 * bookkeeping (never a made-up `default` agency); the balance pot itself is
 * keyed by `agent_id` alone.
 */
export const POST = apiHandler(async (req, { membership, user }) => {
  if (!membership) return fail("Agent membership required", 403);
  const body = validate(agentWalletTopUpSchema, await req.json());
  const agent = await agents.findByMembershipId(membership.id);
  if (!agent) return fail("Agent profile not found", 404);
  if (!agent.agency_id) return fail("Agent has no agency — wallet top-up is unavailable", 409);

  const ip = clientIpDetails(req);
  const [outcome] = await applyWalletAdjustments(
    [
      {
        kind: "agent",
        agencyId: agent.agency_id,
        agentId: agent.id,
        displayCode: agent.display_code,
        label: agent.display_code ? `Agent ${agent.display_code}` : `Agent ${agent.id}`,
        amountCents: body.amount_cents,
        reason: body.notes?.trim() || "Manual wallet top-up",
        // crypto.randomUUID() avoids the 1ms Date.now() collision risk on
        // double-click (two requests landing in the same millisecond would
        // otherwise race on the UNIQUE idempotency_key).
        idempotencyKey: `agent_topup_${agent.id}_${crypto.randomUUID()}`,
        providerReference: "wallet-agent-api",
        type: "top_up",
        currency: "USD",
        callId: null,
      },
    ],
    {
      userId: user?.id ?? null,
      name: user?.name ?? null,
      ip: ip.ip,
      ipSource: ip.source,
      ipTrusted: ip.trusted,
      userAgent: req.headers.get("user-agent"),
    },
    "wallet_agent_topup",
  );

  if (!outcome || outcome.status !== "applied" || !outcome.entry) {
    return fail("This top-up was already applied — nothing was changed.", 409);
  }
  return ok(outcome.entry, "Wallet topped up");
}, { resource: "wallet", action: "manage" });
