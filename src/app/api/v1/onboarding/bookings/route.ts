import { apiHandler, ok, fail, created } from "@/server/api-utils";
import {
  createOnboardingBooking,
  listOnboardingBookings,
} from "@/server/services/onboarding-bookings";

function isAdmin(user: any) {
  return user && user.role === "admin";
}

// GET /api/v1/onboarding/bookings — admin sees all, agent sees own
export const GET = apiHandler(async (req, context: any) => {
  const { agencyId, user, membership } = context;
  const url = new URL(req.url);
  const slotId = url.searchParams.get("slot_id");
  const rows = await listOnboardingBookings(
    {
      userId: user.id,
      membershipId: membership?.id ?? null,
      agencyId: agencyId ?? null,
    },
    { isAdmin: isAdmin(user), slotId },
  );
  return ok(rows);
}, { resource: "settings", action: "view" });

// POST /api/v1/onboarding/bookings { slot_id, notes? }
export const POST = apiHandler(async (req, context: any) => {
  const { agencyId, user, membership } = context;
  const body = await req.json().catch(() => ({}));
  const slotId = String(body.slot_id ?? body.slotId ?? "").trim();
  if (!slotId) return fail("slot_id required", 400);

  const notes = body.notes == null ? null : String(body.notes).slice(0, 2000);
  const result = await createOnboardingBooking({
    userId: user.id,
    membershipId: membership?.id ?? null,
    agencyId: agencyId ?? null,
    slotId,
    notes,
  });

  if (!result.ok) return fail(result.message, result.status);
  return created(result.row, "Booking created — admin will confirm");
}, { resource: "settings", action: "view" });
