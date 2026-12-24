import { publicApiHandler, ok, resolveAuth } from "@/server/api-utils";

export const dynamic = "force-dynamic";

/**
 * Tiny 200-always auth indicator for the public Meta Pixel loader. A signed-out
 * visitor gets 401 from /api/v1/me, which shows up as a red console error on
 * every public page; this endpoint returns { signed_in } with 200 instead.
 */
export const GET = publicApiHandler(async (req) => {
  const ctx = await resolveAuth(req.headers).catch(() => null);
  return ok({ signed_in: Boolean(ctx) });
});
