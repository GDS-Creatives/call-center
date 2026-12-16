import { apiHandler, ok, fail } from "@/server/api-utils";
import { validate, adminCreditImportSchema } from "@/server/validate";
import { clientIp, clientIpDetails, createRateLimiter } from "@/server/rate-limit";
import { importCreditCsv } from "@/server/services/admin-credits";

/**
 * Admin › Payments › Credits — Phase D3 bulk import.
 *
 * POST a CSV of adjustments; the whole file is applied in ONE transaction
 * (all-or-nothing) and every applied line is stamped with the admin's IP.
 *
 * The CSV format:
 *
 *   kind,target,amount,direction,reason
 *   agent,AG-0002,250.00,credit,Goodwill credit
 *   agency,AC-0001,100,,Move funds to the agency
 *
 * `kind`, `direction` and `reason` are optional; `target` and `amount` are
 * not. The `kind` column is required for any target that is not an
 * `AG-`/`AC-` display code — a slug, a name, a uuid or an email does not
 * say which wallet it means.
 */

/**
 * The import's own throttle. Generous on purpose: one file is ONE request,
 * even when the file holds 500 lines. The limiter is a backstop against a
 * runaway client, not a quota on files.
 */
const importLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });

export const POST = apiHandler(async (req, { user }) => {
  if (!(await importLimiter(`credits-import:${clientIp(req)}`))) {
    return fail("Too many imports — try again in a minute.", 429);
  }

  const body = validate(adminCreditImportSchema, await req.json());

  // The IP is resolved HERE, under the deployment's trusted-proxy contract,
  // and the verdict travels with the actor: the service records what the
  // edge decided, it never guesses.
  const ip = clientIpDetails(req);

  const result = await importCreditCsv({
    csv: body.csv,
    confirmRepeat: body.confirm_repeat,
    actor: {
      userId: user?.id ?? null,
      name: user?.name ?? null,
      ip: ip.ip,
      ipSource: ip.source,
      ipTrusted: ip.trusted,
      userAgent: req.headers.get("user-agent"),
    },
  });

  // A file with a bad line changes NOTHING — the errors come back so the
  // admin can fix the file.
  if (result.errors.length > 0) {
    return fail(
      `Nothing was applied — ${result.errors.length} line${result.errors.length === 1 ? "" : "s"} need fixing.`,
      422,
      result.errors.map((e) => `Line ${e.line}: ${e.message}`),
    );
  }

  return ok(
    result,
    `Applied ${result.applied} adjustment${result.applied === 1 ? "" : "s"}` +
      (result.skipped ? ` · ${result.skipped} skipped` : ""),
  );
}, { resource: "wallet", action: "manage" });
