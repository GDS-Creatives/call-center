import { apiHandler, noContent, fail } from "@/server/api-utils";
import { removeShowcaseSale } from "@/server/services/closed-sales";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** F7 — remove a showcase sale (stops it appearing publicly and in the feed at once). */
export const DELETE = apiHandler(async (_req, { params, user }) => {
  if (user?.role !== "admin") return fail("Forbidden", 403);
  const { id } = await params;
  if (!UUID_RE.test(id)) return fail("Showcase sale not found", 404);
  await removeShowcaseSale(id);
  return noContent();
}, { auth: true });
