import { apiHandler, ok, fail } from "@/server/api-utils";
import { agents } from "@/server/repositories";
import { queryOne } from "@/server/db";
import { validate, showcaseOptInSchema } from "@/server/validate";
import { setAgentShowcaseOptIn } from "@/server/services/closed-sales";

/** F7-c — the signed-in agent's own showcase opt-in state. */
export const GET = apiHandler(async (_req, { user, membership }) => {
  if (user?.role !== "agent") return ok({ opt_in: false, applicable: false });
  if (!membership) return fail("Agent membership required", 403);
  const agent = await agents.findByMembershipId(membership.id);
  if (!agent) return fail("Agent profile not found", 404);
  const row = await queryOne<{ opt_in: boolean }>(
    "SELECT COALESCE(showcase_opt_in, false) AS opt_in FROM app.agents WHERE id = $1",
    [agent.id],
  );
  return ok({ opt_in: row?.opt_in === true, applicable: true });
}, { resource: "reports", action: "view" });

/**
 * F7-c — an agent may ONLY change their own opt-in. There is no subject id
 * in the body (`.strict()` rejects one); opting out removes their name from
 * the public page and the agent portal immediately.
 */
export const POST = apiHandler(async (req, { user, membership }) => {
  if (user?.role !== "agent") {
    return fail("Only agents can change their own showcase opt-in", 403);
  }
  if (!membership) return fail("Agent membership required", 403);
  const body = validate(showcaseOptInSchema, await req.json());
  const agent = await agents.findByMembershipId(membership.id);
  if (!agent) return fail("Agent profile not found", 404);
  await setAgentShowcaseOptIn(agent.id, body.opt_in);
  return ok(
    { opt_in: body.opt_in },
    body.opt_in ? "Showcase opt-in enabled" : "Removed from showcase",
  );
}, { auth: true });
