import { apiHandler, ok, fail } from "@/server/api-utils";
import { queryOne } from "@/server/db";
import { cancelOwnedOnboardingBooking } from "@/server/services/onboarding-bookings";

function isAdmin(user: any) {
  return user && user.role === "admin";
}

export const PATCH = apiHandler(async (req, context: any) => {
  const { id } = await context.params;
  const { user } = context;
  if (!isAdmin(user)) return fail("Admin only", 403);
  const body = await req.json().catch(() => ({}));
  const status = String(body.status ?? "").trim();
  if (!["pending", "confirmed", "cancelled"].includes(status)) {
    return fail("status must be pending|confirmed|cancelled", 400);
  }
  const row = await queryOne<any>(
    `UPDATE app.onboarding_bookings SET status = $1 WHERE id = $2 RETURNING *`,
    [status, id],
  );
  if (!row) return fail("Booking not found", 404);
  return ok(row, `Booking ${status}`);
}, { resource: "settings", action: "manage" });

export const DELETE = apiHandler(async (_req, context: any) => {
  const { id } = await context.params;
  const { user, membership, agencyId } = context;
  if (isAdmin(user)) {
    await queryOne(`DELETE FROM app.onboarding_bookings WHERE id = $1`, [id]);
    return ok({ id }, "Booking deleted");
  }

  const result = await cancelOwnedOnboardingBooking(
    {
      userId: user.id,
      membershipId: membership?.id ?? null,
      agencyId: agencyId ?? null,
    },
    id,
  );
  if (!result.ok) return fail(result.message, result.status);
  return ok({ id: result.id }, "Booking cancelled");
}, { resource: "settings", action: "view" });
