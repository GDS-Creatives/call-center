import { apiHandler, ok, fail } from "@/server/api-utils";
import { agents } from "@/server/repositories";
import { query, queryOne, transaction } from "@/server/db";
import { validate, createClosedSaleSchema } from "@/server/validate";
import { LEADERBOARD_BASIS } from "@/domain/closed-sale";
import {
  findAgentForClosedSale,
  listClosedSaleFeed,
  listClosedSaleLeaderboard,
  recordClosedSale,
} from "@/server/services/closed-sales";

interface LeadLite {
  id: string;
  agency_id: string;
  assigned_agent_id: string | null;
}

/**
 * F6 — GET /api/v1/closed-sales
 * Leaderboard + platform-wide three-field announcements. No timestamps are
 * returned on either surface (client decision D-40).
 */
export const GET = apiHandler(async (req) => {
  const url = new URL(req.url);
  const limitParam = Number(url.searchParams.get("limit") ?? "10");
  const [leaderboard, feed] = await Promise.all([
    listClosedSaleLeaderboard(),
    listClosedSaleFeed(Number.isFinite(limitParam) ? limitParam : 10),
  ]);
  return ok({ leaderboard, feed, basis: LEADERBOARD_BASIS });
}, { resource: "reports", action: "view" });

/**
 * F6 — POST /api/v1/closed-sales
 * Admin entry (any agent, optional existing lead) or agent-recorded sale
 * (own lead only). Marks a linked lead converted in the same transaction and
 * writes the exactly-once feed notice. Never moves money.
 */
export const POST = apiHandler(async (req, { user, membership }) => {
  const role = user?.role;
  if (role !== "admin" && role !== "agent") return fail("Forbidden", 403);
  const body = validate(createClosedSaleSchema, await req.json());

  let agentId: string;
  let source: "admin_entry" | "lead_status" | "agent_recorded";

  if (role === "admin") {
    if (!body.agent_id) return fail("Agent is required", 422);
    agentId = body.agent_id;
    source = body.lead_id ? "lead_status" : "admin_entry";
  } else {
    if (!membership) return fail("Agent membership required", 403);
    const self = await agents.findByMembershipId(membership.id);
    if (!self) return fail("Agent profile not found", 404);
    if (body.agent_id && body.agent_id !== self.id) {
      return fail("You can only record a sale for your own lead", 403);
    }
    if (!body.lead_id) return fail("Lead is required when recording your own sale", 422);
    agentId = self.id;
    source = "agent_recorded";
  }

  const agent = await findAgentForClosedSale(agentId);
  if (!agent) return fail("Agent not found", 404);
  if (!agent.agency_id) return fail("Agent has no agency yet", 422);

  let lead: LeadLite | null = null;
  if (body.lead_id) {
    lead = await queryOne<LeadLite>(
      "SELECT id, agency_id, assigned_agent_id FROM app.leads WHERE id = $1 AND deleted_at IS NULL",
      [body.lead_id],
    );
    if (!lead) return fail("Lead not found", 404);
    if (role === "agent") {
      if (lead.assigned_agent_id !== agentId) {
        return fail("You can only record a sale for your own lead", 403);
      }
    } else {
      if (lead.agency_id !== agent.agency_id) return fail("Lead belongs to a different agency", 409);
      if (lead.assigned_agent_id && lead.assigned_agent_id !== agentId) {
        return fail("Lead is assigned to a different agent", 409);
      }
    }
    const existing = await queryOne<{ id: string }>(
      "SELECT id FROM app.closed_sales WHERE lead_id = $1 AND deleted_at IS NULL LIMIT 1",
      [lead.id],
    );
    if (existing) return fail("A closed sale is already recorded for this lead", 409);
  }

  const result = await transaction(async (client) => {
    if (lead) {
      await query(
        `UPDATE app.leads
            SET status = 'converted',
                assigned_agent_id = COALESCE(assigned_agent_id, $2),
                updated_at = NOW()
          WHERE id = $1`,
        [lead.id, agentId],
        client,
      );
    }
    return recordClosedSale(
      {
        agencyId: agent.agency_id!,
        agentId,
        agentName: agent.name,
        showcaseOptIn: agent.showcase_opt_in,
        leadId: lead?.id ?? null,
        source,
        policyType: body.policy_type,
        carrier: body.carrier,
        createdBy: membership?.id ?? null,
      },
      client,
    );
  });

  // Only the id and the three-field announcement leave the server.
  return ok(
    { id: result.sale.id, announcement: result.announcement.announcement },
    "Closed sale recorded",
  );
}, { auth: true });
