import { apiHandler, ok } from "@/server/api-utils";
import { query } from "@/server/db";

export const GET = apiHandler(async () => {
  try {
    const rows = await query<{ id: string; name: string; email: string; role: string | null; createdAt: string; phone_number: string | null; phone_verified_at: string | null }>(
      `SELECT id, name, email, role, "createdAt", phone_number, phone_verified_at
         FROM "user" ORDER BY email ASC`,
    );
    return ok(rows.map((r) => ({
      ...r,
      phone_number: r.phone_number ?? null,
      phone_verified_at: r.phone_verified_at ?? null,
    })));
  } catch (e: unknown) {
    // Migration-skew guards: 0071 added contact phone and 0084 added the
    // verified timestamp. Serve the list during a rolling migration rather
    // than failing the whole Users page.
    if ((e as { code?: string })?.code !== "42703") throw e;
    try {
      const rows = await query<{ id: string; name: string; email: string; role: string | null; createdAt: string; phone_number: string | null }>(
        `SELECT id, name, email, role, "createdAt", phone_number
           FROM "user" ORDER BY email ASC`,
      );
      return ok(rows.map((r) => ({
        ...r,
        phone_number: r.phone_number ?? null,
        phone_verified_at: null,
      })));
    } catch (fallbackError: unknown) {
      if ((fallbackError as { code?: string })?.code !== "42703") throw fallbackError;
      const rows = await query<{ id: string; name: string; email: string; role: string | null; createdAt: string }>(
        `SELECT id, name, email, role, "createdAt" FROM "user" ORDER BY email ASC`,
      );
      return ok(rows.map((r) => ({
        ...r,
        phone_number: null,
        phone_verified_at: null,
      })));
    }
  }
}, { resource: "users", action: "view" });
