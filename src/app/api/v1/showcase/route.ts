import { apiHandler, ok, fail } from "@/server/api-utils";
import { getShowcaseOverview } from "@/server/services/closed-sales";

/** F7 — admin showcase overview (agents, showcase agents, showcase sales). */
export const GET = apiHandler(async (_req, { user }) => {
  if (user?.role !== "admin") return fail("Forbidden", 403);
  return ok(await getShowcaseOverview());
}, { auth: true });
