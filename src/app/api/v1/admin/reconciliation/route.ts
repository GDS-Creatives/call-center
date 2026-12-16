import { apiHandler, ok, fail } from "@/server/api-utils";
import { validate, paginationSchema } from "@/server/validate";
import { clientIp, createRateLimiter } from "@/server/rate-limit";
import { listReconciliation, reconcilePots } from "@/server/services/ledger-reconciliation";

/**
 * GET /api/v1/admin/reconciliation — Phase D7 (the ledger reconciliation view).
 *
 * One screen that answers "does the money add up?", for every call:
 *
 *   * `calls` — per call: the invoice, what the agency was charged, what the
 *     agent was charged, the disposition payout, and the verdict
 *     (`reconciled` / `not_charged` / `short` / `unknown` / `mismatch`) with
 *     the reason. Each call also carries the `regime` — which set of money
 *     rules settled it (the history spans three eras) — so a call is never
 *     judged by the wrong rules.
 *   * `pots` — per wallet: the ledger sum next to the balance the screen
 *     shows. They must be equal; when they are not, the row says so.
 *
 * Platform admins only (`wallet:manage`) — this view spans every agency.
 */

/**
 * The view's own throttle. Generous on purpose: the screen pages through
 * the history and refreshes; the limiter is a backstop against a runaway
 * client, not a quota on page loads.
 */
const reconciliationLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });

/** A uuid, in the canonical 8-4-4-4-12 form. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Read a uuid filter.
 *
 * The filters are compared against a uuid column, so a value that is not a
 * uuid is a CLIENT mistake — it must be a 400 with the offending parameter
 * named, not a database error (a 500) from the cast.
 */
function readUuidFilter(
  url: URL,
  name: "agency_id" | "agent_id",
): { ok: true; value: string | undefined } | { ok: false; message: string } {
  const raw = url.searchParams.get(name);
  if (raw === null || raw.trim() === "") return { ok: true, value: undefined };
  const value = raw.trim();
  if (!UUID_PATTERN.test(value)) {
    return {
      ok: false,
      message: `The \`${name}\` filter must be a uuid — "${value}" is not one.`,
    };
  }
  return { ok: true, value };
}

export const GET = apiHandler(async (req) => {
  if (!(await reconciliationLimiter(`reconciliation:${clientIp(req)}`))) {
    return fail("Too many requests — try again in a minute.", 429);
  }

  const url = new URL(req.url);
  const params = Object.fromEntries(url.searchParams.entries());
  const { page, limit } = validate(paginationSchema, params);
  const agency = readUuidFilter(url, "agency_id");
  if (!agency.ok) return fail(agency.message, 400);
  const agent = readUuidFilter(url, "agent_id");
  if (!agent.ok) return fail(agent.message, 400);

  const [calls, pots] = await Promise.all([
    listReconciliation({ page, limit, agencyId: agency.value, agentId: agent.value }),
    reconcilePots(),
  ]);

  return ok(
    {
      calls: calls.rows,
      pots,
      summary: calls.summary,
    },
    "Reconciliation loaded",
    {
      pagination: {
        page,
        limit,
        total: calls.total,
        totalPages: Math.ceil(calls.total / limit),
      },
    },
  );
}, { resource: "wallet", action: "manage" });
