import { apiHandler, ok, created, fail } from "@/server/api-utils";
import { hasPermission } from "@/server/services/permission-data";
import type { Role } from "@/server/services/permission-data";
import { tutorials } from "@/server/repositories";
import { validate, createTutorialSchema } from "@/server/validate";

const TUTORIAL_READER_ROLES = ["admin", "agent", "publisher"];

export const GET = apiHandler(async (req, context) => {
  // Publishers keep their Tutorials tab: published-only, same as agents.
  // (A single-resource guard can't express admin+agent+publisher, so auth
  // gates here and roles branch explicitly. POST stays agents:manage.)
  if (!TUTORIAL_READER_ROLES.includes(context.user?.role ?? "")) return fail("Forbidden", 403);
  const agencyId = context.agencyId;
  const category = new URL(req.url).searchParams.get("category");
  const canManage = hasPermission((context.user?.role ?? "") as Role, "agents", "manage");
  // Publishers (and any signed-in viewer without an agency) read the
  // platform-global guides only: a null agency matches just the platform
  // agency's published rows in findPublishedWithProgress.
  const rows = canManage && agencyId
    ? await tutorials.findByAgency(agencyId)
    : await tutorials.findPublishedWithProgress(agencyId ?? null, context.user!.id);
  const filtered = category ? rows.filter((r) => r.category === category) : rows;
  return ok(filtered);
}, { auth: true });

export const POST = apiHandler(async (req, context) => {
  const body = validate(createTutorialSchema, await req.json());
  const row = await tutorials.create({
    agency_id: context.agencyId!,
    title: body.title,
    content: body.content,
    category: body.category,
    video_url: body.video_url ?? undefined,
    duration_seconds: body.duration_seconds ?? undefined,
    tags: body.tags,
    thumbnail_url: body.thumbnail_url ?? undefined,
    order_index: body.order_index,
    published: body.published,
    required: body.required,
  });
  return created(row);
}, { resource: "agents", action: "manage", allowHead: true });
