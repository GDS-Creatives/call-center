import { apiHandler, publicApiHandler, ok, created, fail } from "@/server/api-utils";
import { skills } from "@/server/repositories";
import { agentOnboardingStore } from "@/app/api/v1/agents/auto-create/route";
import { ensureAgentProfileForUser } from "@/server/services/agent-onboarding";
import { validate, signupPreferencesSchema } from "@/server/validate";

/**
 * Public catalogue for the signup wizard.
 *
 * The canonical source is GET /api/v1/skills, but that route requires a
 * session and step 2 of the wizard runs BEFORE the account is verified — so
 * the signed-out funnel reads the very same rows from here. Same envelope
 * ({ success, message, data }), same default-active products.
 */
export const GET = publicApiHandler(async () => {
  return ok(await skills.findDefaultActive(), "Products");
});

/**
 * Apply the signup selection (product names + licensed state codes) to the
 * caller's agent row. Uses the same write path as the agent auto-create
 * route, so applying the selection twice never duplicates anything.
 */
export const POST = apiHandler(async (req, { user }) => {
  if (!user) return fail("Unauthorized", 401);
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("Invalid request body", 400);
  }
  const body = validate(signupPreferencesSchema, raw);
  const result = await ensureAgentProfileForUser(
    user.id,
    { products: body.products, states: body.states },
    agentOnboardingStore(),
  );
  return result.created
    ? created(result.agent, "Agent profile created")
    : ok(result.agent, "Agent profile updated");
}, { resource: "agents", action: "update" });
