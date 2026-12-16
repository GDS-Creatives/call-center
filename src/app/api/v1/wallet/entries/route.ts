import { apiHandler, ok, paginated, fail } from "@/server/api-utils";
import { walletEntries, agents } from "@/server/repositories";
import { validate, createWalletEntrySchema, paginationSchema } from "@/server/validate";
import { clientIpDetails } from "@/server/rate-limit";
import { applyWalletAdjustments, LEDGER_TYPES } from "@/server/services/admin-credits";

export const GET = apiHandler(async (req, context) => {
  const url = new URL(req.url);
  const params = Object.fromEntries(url.searchParams.entries());
  const { page, limit } = validate(paginationSchema, params);

  // Plain agents see ONLY their own ledger rows — an agency-wide filter
  // would leak teammates' top-ups and charges. Heads/admins keep the full
  // agency view (the Ledger page needs it).
  //
  // SINGLE POT (Phase D2): an agent's wallet is ONE pot keyed by `agent_id`
  // alone — their rows can span two agencies (they moved agencies) and the
  // balance is the sum of ALL of them. So a plain agent is filtered by
  // `agent_id` ONLY: adding the agency filter would hide the rows from their
  // other agency, and the list would not add up to the balance shown above
  // it (AG-0022: a $250.00 top-up in one agency, a $16.00 charge in the
  // other — the ledger must show both).
  let agentId: string | undefined;
  if (context.user?.role !== "admin" && !context.isHead) {
    const me = context.membership ? await agents.findByMembershipId(context.membership.id).catch(() => null) : null;
    if (!me) return fail("Agent profile not found", 403);
    agentId = me.id;
  }

  const { rows, pagination } = await walletEntries.findMany({
    pagination: { page, limit },
    filters: agentId
      ? { agent_id: agentId }
      : { ...(context.agencyId ? { agency_id: context.agencyId } : {}) },
  });

  return paginated(rows, pagination);
}, { resource: "wallet", action: "view" });

/**
 * The legacy ledger-write route.
 *
 * It is now the SAME path as Admin › Payments › Credits: the money and the
 * audit trail (with the request's trusted-proxy IP attribution) are written
 * in ONE transaction by `admin-credits.ts`. Before Phase D3 this route wrote
 * the ledger row on its own — a second, unaudited way to move money, which made the D3 gate
 * ("every entry logged with IP attribution") untrue and let a debit overdraw a
 * pot.
 *
 * Two behaviour changes came with that:
 *   * a debit that would overdraw the pot is now REFUSED (400);
 *   * every movement now writes an `app.audit_logs` row.
 */
export const POST = apiHandler(async (req, { agencyId, membership, user }) => {
  const body = validate(createWalletEntrySchema, await req.json());
  // Explicit columns only — the table has no description field, the type
  // must be a ledger_type (the old schema 500d on both), and undefined
  // values must never reach the INSERT (pg rejects undefined binds).
  const targetAgencyId = agencyId ?? body.agency_id;
  const targetAgentId = body.agent_id ?? null;

  if (!LEDGER_TYPES.includes(body.type as (typeof LEDGER_TYPES)[number])) {
    return fail(`Unknown ledger type "${body.type}"`, 422);
  }

  // A manual credit or debit is a WRITE to a wallet pot, so it has to take
  // the same locks every other writer of that pot takes:
  //   * `agency-funds:<agency>` — serialises the agency-money writers;
  //   * the POT lock — the one the ledger triggers use, so the balance this
  //     row lands in can never be read half-updated by a concurrent charge.
  // Without them an admin debit could race a per-call charge: the charge
  // would pass its balance check against the pre-debit balance and the pot
  // would end up overdrawn.
  const ip = clientIpDetails(req);

  const [outcome] = await applyWalletAdjustments(
    [
      {
        kind: targetAgentId ? "agent" : "agency",
        agencyId: targetAgencyId,
        agentId: targetAgentId,
        displayCode: null,
        label: targetAgentId ? `agent ${targetAgentId}` : `agency ${targetAgencyId}`,
        amountCents: body.amount_cents,
        reason: null,
        idempotencyKey: body.idempotency_key,
        providerReference: body.provider_reference ?? "wallet-entries-api",
        type: body.type as (typeof LEDGER_TYPES)[number],
        currency: body.currency,
        callId: body.call_id ?? null,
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
    "admin_credits",
  );

  if (!outcome || outcome.status !== "applied" || !outcome.entry) {
    return fail("This entry was already written — nothing was changed.", 409);
  }

  return ok(outcome.entry);
}, { resource: "wallet", action: "manage" });
