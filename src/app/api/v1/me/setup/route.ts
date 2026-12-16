import { apiHandler, ok } from "@/server/api-utils";
import { agents } from "@/server/repositories";
import type { AgentRow } from "@/server/repositories/agents";
import { getSetupStatus } from "@/server/services/setup-status";

export const GET = apiHandler(async (_req, context) => {
  let agent: AgentRow | null = null;
  if (context.membership?.id) {
    agent = await agents.findByMembershipId(context.membership.id);
  }
  if (!agent && context.user?.id) {
    // Pending-at-signup rows have no membership yet — resolve by login identity.
    const pending = await agents.findByUserId(context.user.id).catch(() => null);
    agent = pending;
  }

  return ok(await getSetupStatus(agent));
});
