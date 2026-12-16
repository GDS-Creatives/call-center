import { query, queryOne } from "@/server/db";
import { agents } from "@/server/repositories";
import type { AgentRow } from "@/server/repositories/agents";

export type OnboardingBookingStatus = "pending" | "confirmed" | "cancelled";
export type OnboardingBookedVia = "internal" | "ghl";

export interface OnboardingBookingRow {
  id: string;
  slot_id: string;
  agent_id: string | null;
  user_id: string | null;
  agency_id: string | null;
  status: OnboardingBookingStatus;
  booked_via: OnboardingBookedVia;
  notes: string | null;
  created_at: string;
  date?: string;
  start_time?: string;
  end_time?: string;
  capacity?: number;
  booked_count?: number;
}

export interface OnboardingBookingActor {
  userId: string;
  membershipId?: string | null;
  agencyId?: string | null;
}

export interface CreateOnboardingBookingInput extends OnboardingBookingActor {
  slotId: string;
  notes?: string | null;
}

export type CreateOnboardingBookingResult =
  | { ok: true; row: OnboardingBookingRow }
  | { ok: false; status: number; message: string; existingBookingId?: string };

export type CancelOnboardingBookingResult =
  | { ok: true; id: string }
  | { ok: false; status: number; message: string };

/**
 * Resolve the agent record through the same two links used by /api/v1/me/setup.
 * A pending-at-signup row can be found by user id before a membership exists.
 */
export async function resolveOnboardingAgent(
  userId: string,
  membershipId?: string | null,
): Promise<AgentRow | null> {
  let agent: AgentRow | null = null;
  if (membershipId) {
    agent = await agents.findByMembershipId(membershipId).catch(() => null);
  }
  if (!agent) {
    agent = await agents.findByUserId(userId).catch(() => null);
  }
  return agent;
}

export async function listOnboardingBookings(
  actor: OnboardingBookingActor,
  options: { isAdmin: boolean; slotId?: string | null },
): Promise<OnboardingBookingRow[]> {
  const params: unknown[] = [];
  let where = "";

  if (options.isAdmin) {
    const conditions: string[] = [];
    if (actor.agencyId) {
      conditions.push("(b.agency_id = $1 OR b.agency_id IS NULL)");
      params.push(actor.agencyId);
    }
    if (options.slotId) {
      const index = params.length + 1;
      conditions.push(`b.slot_id = $${index}`);
      params.push(options.slotId);
    }
    if (conditions.length) where = `WHERE ${conditions.join(" AND ")}`;
    return query<OnboardingBookingRow>(
      `SELECT b.*, to_char(s.date, 'YYYY-MM-DD') AS date,
              s.start_time::text AS start_time, s.end_time::text AS end_time, s.capacity
       FROM app.onboarding_bookings b
       JOIN app.onboarding_slots s ON s.id = b.slot_id
       ${where}
       ORDER BY b.created_at DESC`,
      params,
    );
  }

  const agent = await resolveOnboardingAgent(actor.userId, actor.membershipId);
  if (agent) {
    params.push(actor.userId, agent.id);
    where = "WHERE (b.agent_id = $2 OR b.user_id = $1)";
  } else {
    params.push(actor.userId);
    where = "WHERE b.user_id = $1";
  }
  if (options.slotId) {
    const index = params.length + 1;
    where += ` AND b.slot_id = $${index}`;
    params.push(options.slotId);
  }

  return query<OnboardingBookingRow>(
    `SELECT b.*, to_char(s.date, 'YYYY-MM-DD') AS date,
            s.start_time::text AS start_time, s.end_time::text AS end_time
     FROM app.onboarding_bookings b
     JOIN app.onboarding_slots s ON s.id = b.slot_id
     ${where}
     ORDER BY s.date ASC, s.start_time ASC`,
    params,
  );
}

export async function createOnboardingBooking(
  input: CreateOnboardingBookingInput,
): Promise<CreateOnboardingBookingResult> {
  const slot = await queryOne<{
    id: string;
    is_active: boolean;
    capacity: number;
    agency_id: string | null;
  }>("SELECT id, is_active, capacity, agency_id FROM app.onboarding_slots WHERE id = $1", [
    input.slotId,
  ]);

  if (!slot) {
    return { ok: false, status: 404, message: "Slot not found" };
  }
  if (!slot.is_active) {
    return { ok: false, status: 409, message: "Slot is not active" };
  }

  const agent = await resolveOnboardingAgent(input.userId, input.membershipId);
  const agentId = agent?.id ?? null;

  const sameSlot = await queryOne<{ id: string }>(
    `SELECT id
     FROM app.onboarding_bookings b
     WHERE b.slot_id = $1
       AND b.status != 'cancelled'
       AND (b.user_id = $2 OR ($3::uuid IS NOT NULL AND b.agent_id = $3))`,
    [input.slotId, input.userId, agentId],
  );
  if (sameSlot) {
    return {
      ok: false,
      status: 409,
      message: "You already booked this slot",
      existingBookingId: sameSlot.id,
    };
  }

  const activeBooking = await queryOne<{ id: string }>(
    `SELECT id
     FROM app.onboarding_bookings b
     WHERE b.slot_id != $1
       AND b.status IN ('pending', 'confirmed')
       AND (b.user_id = $2 OR ($3::uuid IS NOT NULL AND b.agent_id = $3))`,
    [input.slotId, input.userId, agentId],
  );
  if (activeBooking) {
    return {
      ok: false,
      status: 409,
      message: "You already have an active onboarding booking. Cancel it before booking another time.",
      existingBookingId: activeBooking.id,
    };
  }

  const booked = await queryOne<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM app.onboarding_bookings
     WHERE slot_id = $1 AND status != 'cancelled'`,
    [input.slotId],
  );
  if (Number(booked?.count ?? 0) >= Number(slot.capacity)) {
    return { ok: false, status: 409, message: "Slot is fully booked" };
  }

  const notes = input.notes?.trim() || null;
  const row = await queryOne<OnboardingBookingRow>(
    `INSERT INTO app.onboarding_bookings
       (slot_id, agent_id, user_id, agency_id, status, booked_via, notes)
     VALUES ($1, $2, $3, $4, 'pending', 'internal', $5)
     RETURNING *`,
    [
      input.slotId,
      agentId,
      input.userId,
      input.agencyId ?? agent?.agency_id ?? null,
      notes,
    ],
  );

  if (!row) {
    return { ok: false, status: 500, message: "Booking could not be created" };
  }
  return { ok: true, row };
}

export async function cancelOwnedOnboardingBooking(
  actor: OnboardingBookingActor,
  bookingId: string,
): Promise<CancelOnboardingBookingResult> {
  const booking = await queryOne<{ id: string; agent_id: string | null; user_id: string | null }>(
    "SELECT id, agent_id, user_id FROM app.onboarding_bookings WHERE id = $1",
    [bookingId],
  );
  if (!booking) {
    return { ok: false, status: 404, message: "Booking not found" };
  }

  const agent = await resolveOnboardingAgent(actor.userId, actor.membershipId);
  const ownsByUser = booking.user_id === actor.userId;
  const ownsByAgent = Boolean(agent && booking.agent_id === agent.id);
  if (!ownsByUser && !ownsByAgent) {
    return { ok: false, status: 403, message: "Not your booking" };
  }

  await queryOne(
    "UPDATE app.onboarding_bookings SET status = 'cancelled' WHERE id = $1 RETURNING id",
    [bookingId],
  );
  return { ok: true, id: bookingId };
}
