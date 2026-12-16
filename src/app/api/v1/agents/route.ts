import { apiHandler, ok, created, paginated, fail } from "@/server/api-utils";
import { agents, memberships } from "@/server/repositories";
import { validate, createAgentSchema, paginationSchema, searchSchema, sortSchema } from "@/server/validate";
import { assertValidSkills } from "@/server/services/skills.service";
import { sendAgentWelcome } from "@/server/services/action-emails";
import { listFundingStates } from "@/server/services/agent-funding-lock";

export const GET = apiHandler(async (req, context) => {
  const url = new URL(req.url);
  const params = Object.fromEntries(url.searchParams.entries());
  const { page, limit } = validate(paginationSchema, params);
  const { search } = validate(searchSchema, params);
  const { sortBy, order } = validate(sortSchema, params);
  const status = url.searchParams.get("status") ?? undefined;

  // Platform admin sees every agency's agents; everyone else is confined to
  // their own agency (and fails closed without one).
  const isAdmin = context.user?.role === "admin";
  const scopeAgency = isAdmin ? undefined : (context.agencyId ?? undefined);
  if (!isAdmin && !scopeAgency) return fail("Agency scope required", 403);

  const { rows, pagination } = await agents.findMany({
    pagination: { page, limit },
    search,
    sortBy,
    order,
    agencyId: scopeAgency,
    status,
  });

  // D8: the funding state rides along with the roster so an admin can see
  // who is running out without opening every agent. It is ONE extra query
  // over the read-only view, and it is DERIVED from the append-only ledger —
  // never a stored flag. When migration 0092 has not been applied the read
  // fails soft and the roster simply has no funding column data.
  const funding = await listFundingStates(rows.map((r) => r.id));
  const enriched = rows.map((r) => {
    const state = funding.get(r.id);
    if (!state) return r;
    return {
      ...r,
      funding_balance_cents: Number(state.balance_cents ?? 0),
      funding_locked: state.funding_locked === true,
      funding_warning: state.funding_warning === true,
      days_since_funding:
        state.days_since_funding == null ? null : Number(state.days_since_funding),
    };
  });

  return paginated(enriched, pagination);
}, { resource: "agents", action: "view" });

export const POST = apiHandler(async (req, context) => {
  const body = validate(createAgentSchema, await req.json());
  const agencyId = context.agencyId ?? body.agency_id;

  // If user_id provided instead of membership_id, auto-create membership
  let membershipId = body.membership_id;
  if (!membershipId && body.user_id) {
    let membership = await memberships.findByUserAndAgency(body.user_id, agencyId);
    if (!membership) {
      membership = await memberships.create({
        agency_id: agencyId,
        user_id: body.user_id,
        role: "agent",
      });
    }
    membershipId = membership.id;
  }

  if (!membershipId) {
    return ok(null, "user_id or membership_id is required");
  }

  const agent = await agents.create({
    agency_id: agencyId,
    membership_id: membershipId,
    states: body.states,
    zip_prefixes: body.zip_prefixes,
    licenses: body.licenses,
    skills: await assertValidSkills(body.skills, { includeExclusive: true }),
    npn: body.npn,
  });
  // Best-effort welcome email + inbox row (never blocks creation).
  void sendAgentWelcome({ agencyId, membershipId, agentId: agent.id });
  return created(agent);
}, { resource: "agents", action: "create" });
