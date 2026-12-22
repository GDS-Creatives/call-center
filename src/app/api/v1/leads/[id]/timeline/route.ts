import { apiHandler, ok, created, fail } from "@/server/api-utils";
import { leads, leadTimeline } from "@/server/repositories";
import { ForbiddenError } from "@/server/errors";
import { validate } from "@/server/validate";
import { z } from "zod";

const createTimelineSchema = z.object({
  actor_membership_id: z.string().optional(),
  type: z.string().min(1).max(100),
  body: z.record(z.unknown()).default({}),
});

function scopeFor(context: { agencyId?: string | null; user?: { role?: string } }): string | undefined {
  if (context.user?.role === "admin") return undefined;
  const scope = context.agencyId ?? undefined;
  if (!scope) throw new ForbiddenError("Agency scope required");
  return scope;
}

export const GET = apiHandler(async (req, context) => {
  const { id } = await context.params;
  const lead = await leads.findById(id, scopeFor(context)).catch(() => null);
  if (!lead) return fail("Lead not found", 404);
  const events = await leadTimeline.findByLead(id);
  return ok(events);
}, { resource: "leads", action: "view" });

export const POST = apiHandler(async (req, context) => {
  const { id } = await context.params;
  const lead = await leads.findById(id, scopeFor(context)).catch(() => null);
  if (!lead) return fail("Lead not found", 404);
  const body = validate(createTimelineSchema, await req.json());
  const event = await leadTimeline.create({ ...body, lead_id: id, agency_id: lead.agency_id });
  return created(event);
}, { resource: "leads", action: "create" });
