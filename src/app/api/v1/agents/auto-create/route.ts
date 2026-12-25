import { apiHandler, ok, created, fail } from "@/server/api-utils";
import { clientIpDetails } from "@/server/rate-limit";
import { trackCompleteRegistration } from "@/server/services/meta-capi";
import { agents } from "@/server/repositories";
import { query } from "@/server/db";
import { assertValidSkills } from "@/server/services/skills.service";
import {
  ensureAgentProfileForUser,
  type AgentOnboardingStore,
} from "@/server/services/agent-onboarding";
import { validate, agentAutoCreateSchema } from "@/server/validate";

/**
 * Server wiring for the shared onboarding write path. The service module is
 * imported by client components too, so it stays free of db/repository
 * imports — the routes own them.
 */
export function agentOnboardingStore(): AgentOnboardingStore {
  return {
    findActiveMembership: async (userId) => {
      // Never graft a fresh signup into a random agency (the old LIMIT 1 did
      // exactly that): only the caller's OWN active membership counts.
      const rows = await query<{ id: string; agency_id: string }>(
        "SELECT id, agency_id FROM app.memberships WHERE user_id = $1 AND status = 'active' LIMIT 1",
        [userId],
      );
      return rows[0] ?? null;
    },
    findByMembershipId: (membershipId) => agents.findByMembershipId(membershipId),
    findByUserId: (userId) => agents.findByUserId(userId),
    create: (data) => agents.create(data),
    update: (id, data) => agents.update(id, data),
    assertValidSkills: (names) => assertValidSkills(names),
  };
}

export const POST = apiHandler(async (req, { user }) => {
  if (!user) return fail("Unauthorized", 401);
  // The body is optional: a bare call only ensures the agent row exists.
  let raw: unknown = {};
  try {
    raw = await req.json();
  } catch {
    raw = {};
  }
  const body = validate(agentAutoCreateSchema, raw);
  const result = await ensureAgentProfileForUser(
    user.id,
    { products: body.products, states: body.states },
    agentOnboardingStore(),
  );
  if (result.created) {
    // G3: the standard signup path applies saved preferences here (after email
    // verification / first login), so CompleteRegistration must fire on this
    // path too — not only on /signup/preferences. Same deterministic event id
    // as the browser pixel (`complete_registration:<agentId>`) for dedupe.
    const ip = clientIpDetails(req);
    void trackCompleteRegistration({
      agentId: result.agent.id,
      email: user.email,
      phone: (user as { phone_number?: string | null }).phone_number ?? null,
      clientIp: ip.ip,
      userAgent: req.headers.get("user-agent"),
      sourceUrl: req.headers.get("referer"),
    }).catch(() => {});
    void import("@/server/services/ghl-sync")
      .then(({ syncAgentToGhl }) => syncAgentToGhl(result.agent.id))
      .catch(() => {});
    return created(
      result.agent,
      result.agent.membership_id
        ? "Agent created"
        : "Pending agent profile created — awaiting approval",
    );
  }
  void import("@/server/services/ghl-sync")
    .then(({ syncAgentToGhl }) => syncAgentToGhl(result.agent.id))
    .catch(() => {});
  return ok(result.agent, "Agent already exists");
}, { resource: "agents", action: "update" });
