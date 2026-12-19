import { apiHandler, ok, fail } from "@/server/api-utils";
import { agents } from "@/server/repositories";
import type { AgentRow } from "@/server/repositories/agents";
import { readIdentityVerificationForAgent } from "@/server/services/identity-verification";

/**
 * G1 — the signed-in agent's own identity-verification status.
 *
 * Returns the canonical reader's three allowlisted fields only
 * (`state`, `reason`, `decided_at`) — never a document, payload, IP,
 * session id or workflow id. Self-only: the agent is resolved from the
 * session.
 */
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

export const GET = apiHandler(async (_req, context) => {
  const agent = await resolveOwnAgent(context);
  if (!agent) return fail("Agent profile not found", 403);
  return ok(await readIdentityVerificationForAgent(agent.id));
});
