import { apiHandler, ok, fail } from "@/server/api-utils";
import { agents } from "@/server/repositories";
import { query, queryOne, transaction } from "@/server/db";
import { validate, recordLeadClosedSaleSchema } from "@/server/validate";
import { findAgentForClosedSale, recordClosedSale } from "@/server/services/closed-sales";

interface LeadLite {
  id: string;
  agency_id: string;
  assigned_agent_id: string | null;
}

/**
 * F6 — POST /api/v1/leads/[id]/closed-sale
 * The lead-status entry path: records the Closed Sale and moves the lead to
 * `converted` in one transaction. An agent may only record their OWN lead.
 */
export const POST = apiHandler(async (req, { params, user, membership }) => {
  const { id } = await params;
  const role = user?.role;
  if (role !== "admin" && role !== "agent") return fail("Forbidden", 403);
  const body = validate(recordLeadClosedSaleSchema, await req.json());

  const lead = await queryOne<LeadLite>(
    "SELECT id, agency_id, assigned_agent_id FROM app.leads WHERE id = $1 AND deleted_at IS NULL",
    [id],
  );
  if (!lead) return fail("Lead not found", 404);

  let agentId: string;
  let source: "lead_status" | "agent_recorded";
  if (role === "agent") {
    if (!membership) return fail("Agent membership required", 403);
    const self = await agents.findByMembershipId(membership.id);
    if (!self) return fail("Agent profile not found", 404);
    if (lead.assigned_agent_id !== self.id) {
      return fail("You can only record a sale for your own lead", 403);
    }
    agentId = self.id;
    source = "agent_recorded";
  } else {
    if (!lead.assigned_agent_id) {
      return fail("Assign the lead to an agent before recording a closed sale", 422);
    }
    agentId = lead.assigned_agent_id;
    source = "lead_status";
  }

  const agent = await findAgentForClosedSale(agentId);
  if (!agent) return fail("Agent not found", 404);
  if (!agent.agency_id || agent.agency_id !== lead.agency_id) {
    return fail("Lead belongs to a different agency", 409);
  }

  const existing = await queryOne<{ id: string }>(
    "SELECT id FROM app.closed_sales WHERE lead_id = $1 AND deleted_at IS NULL LIMIT 1",
    [lead.id],
  );
  if (existing) return fail("A closed sale is already recorded for this lead", 409);

  const result = await transaction(async (client) => {
    await query(
      `UPDATE app.leads
          SET status = 'converted',
              updated_at = NOW()
        WHERE id = $1`,
      [lead.id],
      client,
    );
    return recordClosedSale(
      {
        agencyId: agent.agency_id!,
        agentId,
        agentName: agent.name,
        showcaseOptIn: agent.showcase_opt_in,
        leadId: lead.id,
        source,
        policyType: body.policy_type,
        carrier: body.carrier,
        createdBy: membership?.id ?? null,
      },
      client,
    );
  });

  return ok(
    { id: result.sale.id, announcement: result.announcement.announcement },
    "Closed sale recorded",
  );
}, { auth: true });
