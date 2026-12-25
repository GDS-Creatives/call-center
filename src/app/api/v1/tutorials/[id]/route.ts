import { apiHandler, ok, noContent, fail } from "@/server/api-utils";
import { tutorials } from "@/server/repositories";
import { validate, updateTutorialSchema } from "@/server/validate";

const TUTORIAL_READER_ROLES = ["admin", "agent", "publisher"];

export const GET = apiHandler(async (req, context) => {
  // Publishers keep their Tutorials tab, so they may read platform-global
  // guides even without an agency membership (same role gate as the list).
  if (!TUTORIAL_READER_ROLES.includes(context.user?.role ?? "")) return fail("Forbidden", 403);
  const { id } = await context.params;
  const row = await tutorials.findById(id, context.agencyId ?? undefined);
  return ok(row);
}, { auth: true });

export const PATCH = apiHandler(async (req, context) => {
  const { id } = await context.params;
  const body = validate(updateTutorialSchema, await req.json());
  const row = await tutorials.update(id, body, context.agencyId!);
  return ok(row);
}, { resource: "agents", action: "manage", allowHead: true });

export const DELETE = apiHandler(async (req, context) => {
  const { id } = await context.params;
  await tutorials.softDelete(id, context.agencyId!);
  return noContent();
}, { resource: "agents", action: "manage", allowHead: true });
