import { apiHandler, ok, fail } from "@/server/api-utils";
import { leads, leadTags } from "@/server/repositories";
import { ForbiddenError } from "@/server/errors";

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
  const tags = await leadTags.findByLead(id);
  return ok(tags);
}, { resource: "leads", action: "view" });

export const POST = apiHandler(async (req, context) => {
  const { id } = await context.params;
  const lead = await leads.findById(id, scopeFor(context)).catch(() => null);
  if (!lead) return fail("Lead not found", 404);
  const { tag } = await req.json() as { tag: string };
  await leadTags.addTag(lead.agency_id, id, tag);
  return ok(null, "Tag added");
}, { resource: "leads", action: "update" });

export const DELETE = apiHandler(async (req, context) => {
  const { id } = await context.params;
  const lead = await leads.findById(id, scopeFor(context)).catch(() => null);
  if (!lead) return fail("Lead not found", 404);
  const url = new URL(req.url);
  const tag = url.searchParams.get("tag");
  if (tag) await leadTags.removeTag(id, tag);
  return ok(null, "Tag removed");
}, { resource: "leads", action: "update" });
