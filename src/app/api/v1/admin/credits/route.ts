import { apiHandler, ok, fail } from "@/server/api-utils";
import { validate, adminAdjustmentSchema, paginationSchema } from "@/server/validate";
import { clientIp, clientIpDetails, createRateLimiter } from "@/server/rate-limit";
import {
  applySingleAdjustment,
  listRecentAdjustments,
} from "@/server/services/admin-credits";

/**
 * Admin › Payments › Credits — Phase D3.
 *
 * GET  -> the recent-adjustments trail (who, from which IP, how much, why).
 * POST -> apply ONE credit or debit.
 *
 * Platform admins only (`wallet:manage`). Every movement is written to the
 * append-only ledger AND to the audit trail — with the admin's IP — in the
 * same transaction.
 */

/**
 * The route's own throttle. Generous on purpose: one bulk CSV import is ONE
 * request, and an admin correcting a batch of rows may legitimately make a
 * handful of calls in a minute. The limiter is a backstop against a runaway
 * client, not a quota.
 */
const creditsLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });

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
  if (!(await creditsLimiter(`credits-read:${clientIp(req)}`))) {
    return fail("Too many requests — try again in a minute.", 429);
  }

  const url = new URL(req.url);
  const params = Object.fromEntries(url.searchParams.entries());
  const { page, limit } = validate(paginationSchema, params);
  const agency = readUuidFilter(url, "agency_id");
  if (!agency.ok) return fail(agency.message, 400);
  const agent = readUuidFilter(url, "agent_id");
  if (!agent.ok) return fail(agent.message, 400);

  const { rows, total } = await listRecentAdjustments({
    page,
    limit,
    agencyId: agency.value,
    agentId: agent.value,
  });

  return ok(rows, "Adjustments loaded", {
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
}, { resource: "wallet", action: "manage" });

export const POST = apiHandler(async (req, { user }) => {
  if (!(await creditsLimiter(`credits-write:${clientIp(req)}`))) {
    return fail("Too many requests — try again in a minute.", 429);
  }

  const body = validate(adminAdjustmentSchema, await req.json());
  const signed = body.direction === "debit" ? -body.amount_cents : body.amount_cents;

  // The IP is resolved HERE, under the deployment's trusted-proxy contract,
  // and the verdict travels with the actor: the service records what the
  // edge decided, it never guesses.
  const ip = clientIpDetails(req);

  const result = await applySingleAdjustment(
    {
      kind: body.kind,
      target: body.target,
      amountCents: signed,
      reason: body.reason?.trim() || null,
      idempotencyKey: body.idempotency_key,
    },
    {
      userId: user?.id ?? null,
      name: user?.name ?? null,
      ip: ip.ip,
      ipSource: ip.source,
      ipTrusted: ip.trusted,
      userAgent: req.headers.get("user-agent"),
    },
  );

  return ok(result, `${body.direction === "debit" ? "Debited" : "Credited"} ${result.label}`);
}, { resource: "wallet", action: "manage" });
