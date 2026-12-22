import { apiHandler, created, fail } from "@/server/api-utils";
import { validate, createShowcaseSaleSchema } from "@/server/validate";
import { createShowcaseSale } from "@/server/services/closed-sales";

/**
 * F7-a — admin-added showcase sale. Structured agent + policy type + carrier;
 * flagged showcase (separate table), never counted as a real Closed Sale.
 */
export const POST = apiHandler(async (req, { user, membership }) => {
  if (user?.role !== "admin") return fail("Forbidden", 403);
  const body = validate(createShowcaseSaleSchema, await req.json());
  try {
    const result = await createShowcaseSale({
      agentId: body.agent_id ?? null,
      showcaseAgentId: body.showcase_agent_id ?? null,
      policyType: body.policy_type,
      carrier: body.carrier,
      createdBy: membership?.id ?? null,
    });
    return created(
      { id: result.sale.id, announcement: result.announcement.announcement },
      "Showcase sale added",
    );
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not add showcase sale", 400);
  }
}, { auth: true });
