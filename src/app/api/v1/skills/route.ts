import { apiHandler, ok, created, fail } from "@/server/api-utils";
import { skills } from "@/server/repositories";
import { validate, createSkillSchema, slugify } from "@/server/validate";

export const GET = apiHandler(async (req, context) => {
  const url = new URL(req.url);
  const activeOnly = url.searchParams.get("active") === "true";
  // Admins (and heads) manage the full library incl. exclusive skills.
  // Everyone else — agent pickers, campaign fallbacks — sees Default only.
  const privileged = context.user?.role === "admin" || context.isHead === true;
  if (!privileged) {
    return ok(await skills.findDefaultActive());
  }
  const rows = activeOnly ? await skills.findActive() : await skills.findAll();
  return ok(rows);
}, { resource: "skills", action: "view" });

export const POST = apiHandler(async (req) => {
  const body = validate(createSkillSchema, await req.json());
  try {
    const row = await skills.create({
      name: body.name,
      slug: body.slug ?? slugify(body.name),
      active: body.active ?? true,
      sort: body.sort ?? 0,
      ...(body.visibility ? { visibility: body.visibility } : {}),
    });
    return created(row, "Skill created");
  } catch (e) {
    if ((e as { code?: string }).code === "23505") {
      return fail("A product with this name or slug already exists", 409);
    }
    throw e;
  }
}, { resource: "skills", action: "manage" });
