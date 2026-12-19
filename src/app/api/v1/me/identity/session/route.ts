import { apiHandler, ok, fail } from "@/server/api-utils";
import { getAppBaseUrl } from "@/server/app-url";
import { agents } from "@/server/repositories";
import type { AgentRow } from "@/server/repositories/agents";
import { clientIpDetails, createRateLimiter } from "@/server/rate-limit";
import { DiditError } from "@/domain/providers/didit";
import { startIdentityVerificationSession } from "@/server/services/identity-verification";

/**
 * G1 — start an identity verification session for the SIGNED-IN agent.
 *
 * Self-only: the agent is resolved from the session (membership, else the
 * pending-signup login identity). The body and query are never read, so there
 * is no way to name somebody else's agent.
 *
 * With the effective toggle OFF this route answers 404 before any Didit
 * request is made — zero Didit traffic. The API key stays on the server: the
 * response carries only Didit's redirect URL.
 */
const identitySessionLimiter = createRateLimiter({ windowMs: 5 * 60_000, max: 10 });

async function resolveOwnAgent(context: {
  membership?: { id: string } | null;
  user?: { id: string } | null;
}): Promise<AgentRow | null> {
  if (context.membership?.id) {
    const agent = await agents.findByMembershipId(context.membership.id);
    if (agent) return agent;
  }
  if (context.user?.id) {
    return agents.findByUserId(context.user.id).catch(() => null);
  }
  return null;
}

export const POST = apiHandler(async (req, context) => {
  const ip = clientIpDetails(req);
  const limitKey = `identity-session:${context.user?.id ?? "anon"}:${ip.ip}`;
  if (!(await identitySessionLimiter(limitKey))) {
    return fail("Too many requests — try again in a few minutes.", 429);
  }

  const agent = await resolveOwnAgent(context);
  if (!agent) return fail("Agent profile not found", 403);
  if (!context.user?.id) return fail("Authentication required", 401);

  const origin = new URL(req.url).origin;
  const callbackUrl = `${getAppBaseUrl(origin)}/dashboard/identity`;

  try {
    const outcome = await startIdentityVerificationSession({
      agentId: agent.id,
      agencyId: agent.agency_id ?? null,
      userId: context.user.id,
      callbackUrl,
      ip: ip.ip === "unknown" ? null : ip.ip,
    });

    if (outcome.status === "disabled") {
      return fail("Identity verification is not enabled", 404);
    }
    if (outcome.status === "not_configured") {
      return fail("Identity verification is not configured", 503);
    }
    // Only the redirect URL is returned — never the API key, workflow id or
    // Didit session token.
    return ok({ url: outcome.url }, "Identity verification session created");
  } catch (error) {
    if (error instanceof DiditError) {
      console.warn(`[identity-verification] session start failed (${error.code}): ${error.message.slice(0, 160)}`);
      return fail("Identity verification could not be started — try again shortly", 502);
    }
    throw error;
  }
});
