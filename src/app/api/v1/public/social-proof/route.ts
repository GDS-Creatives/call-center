import { publicApiHandler, okCached } from "@/server/api-utils";
import { listPublicSocialProof } from "@/server/services/closed-sales";

export const runtime = "nodejs";

/**
 * F7-c — GET /api/v1/public/social-proof (no auth).
 * Returns active AND opted-in three-field announcements only. The public
 * projection never carries a lead, a disposition, a wallet row, an id or a
 * timestamp.
 */
export const GET = publicApiHandler(async () => {
  const items = await listPublicSocialProof(6);
  return okCached({ items }, 60);
});
