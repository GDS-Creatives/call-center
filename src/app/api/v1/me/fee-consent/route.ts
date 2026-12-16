import { apiHandler, ok, fail } from "@/server/api-utils";
import { agents } from "@/server/repositories";
import type { AgentRow } from "@/server/repositories/agents";
import { clientIpDetails, createRateLimiter } from "@/server/rate-limit";
import {
  deviceFingerprint,
  feeConsentPolicyState,
  recordFeeConsent,
  resolveCurrentFeeConsent,
} from "@/server/services/fee-consent";
import { validate, feeConsentSchema } from "@/server/validate";

/**
 * D6 slice 1 — the agent's own fee auto-charge consent.
 *
 * GET  -> the current policy (version, text, URL) + this agent's consent.
 * POST -> append a grant or a revoke for THIS agent.
 *
 * Consent is per AGENT: the agent row is always resolved from the session
 * (membership, else the pending-signup login identity) and a body that
 * names another agent is rejected by the strict schema. There is no way to
 * read or write somebody else's consent through this route.
 */
const feeConsentLimiter = createRateLimiter({ windowMs: 5 * 60_000, max: 10 });

async function resolveOwnAgent(context: {
  membership?: { id: string } | null;
  user?: { id: string } | null;
}): Promise<AgentRow | null> {
  if (context.membership?.id) {
    const agent = await agents.findByMembershipId(context.membership.id);
    if (agent) return agent;
  }
  if (context.user?.id) {
    // Pending-at-signup rows have no membership yet — resolve by login identity.
    return agents.findByUserId(context.user.id).catch(() => null);
  }
  return null;
}

export const GET = apiHandler(async (req, context) => {
  const ip = clientIpDetails(req);
  const limitKey = `fee-consent:${context.user?.id ?? "anon"}:${ip.ip}`;
  if (!(await feeConsentLimiter(limitKey))) {
    return fail("Too many requests — try again in a few minutes.", 429);
  }

  const agent = await resolveOwnAgent(context);
  if (!agent) return fail("Agent profile not found", 403);

  const policy = await feeConsentPolicyState();
  const consent = await resolveCurrentFeeConsent(agent.id, { policy });

  return ok({
    policy,
    consent: {
      consented: consent.consented,
      may_charge: consent.mayCharge,
      reason: consent.reason,
      policy_version: consent.policyVersion,
      recorded_at: consent.event?.created_at ?? null,
    },
  });
}, { resource: "wallet", action: "recharge" });

export const POST = apiHandler(async (req, context) => {
  const ip = clientIpDetails(req);
  const limitKey = `fee-consent:${context.user?.id ?? "anon"}:${ip.ip}`;
  if (!(await feeConsentLimiter(limitKey))) {
    return fail("Too many requests — try again in a few minutes.", 429);
  }

  const body = validate(feeConsentSchema, await req.json());

  const agent = await resolveOwnAgent(context);
  if (!agent) return fail("Agent profile not found", 403);
  // A consent event always belongs to an agency (the column is NOT NULL): an
  // agent with no agency has no fees to auto-charge, so there is nothing to
  // consent to yet.
  if (!agent.agency_id) {
    return fail("Your agent profile has no agency yet — auto-charge consent is unavailable", 409);
  }

  // The event is written by the service, which refuses while the privacy
  // policy is not published and approved — a "coming soon" policy is not
  // consent evidence.
  const event = await recordFeeConsent({
    agentId: agent.id,
    agencyId: agent.agency_id,
    userId: context.user?.id ?? null,
    consented: body.consented,
    evidence: {
      ip: ip.ip,
      ipSource: ip.source,
      ipTrusted: ip.trusted,
      userAgent: req.headers.get("user-agent"),
      deviceFingerprint: deviceFingerprint(req.headers),
    },
  });

  return ok({
    consented: event.consented,
    policy_version: event.policy_version,
    recorded_at: event.created_at,
  });
}, { resource: "wallet", action: "recharge" });
