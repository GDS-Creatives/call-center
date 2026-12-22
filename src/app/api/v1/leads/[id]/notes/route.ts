import { apiHandler, ok, created, fail } from "@/server/api-utils";
import { leads, leadNotes } from "@/server/repositories";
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
  const notes = await leadNotes.findMany({
    filters: { lead_id: id, agency_id: lead.agency_id },
    sortBy: "created_at",
    order: "desc",
  });
  return ok(notes.rows);
}, { resource: "leads", action: "view" });

export const POST = apiHandler(async (req, context) => {
  const { id } = await context.params;
  const lead = await leads.findById(id, scopeFor(context)).catch(() => null);
  if (!lead) return fail("Lead not found", 404);
  const { content } = await req.json() as { content: string };
  const note = await leadNotes.create({
    agency_id: lead.agency_id,
    lead_id: id,
    content,
    author_membership_id: context.membership?.id ?? null,
  });
  return created(note);
}, { resource: "leads", action: "update" });
