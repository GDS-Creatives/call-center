import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/db", () => ({
  query: vi.fn(),
  queryOne: vi.fn(),
}));

vi.mock("@/server/repositories", () => ({
  agents: {
    findByMembershipId: vi.fn(),
    findByUserId: vi.fn(),
  },
}));

import { query, queryOne } from "@/server/db";
import { agents } from "@/server/repositories";
import { createOnboardingBooking } from "./onboarding-bookings";

const slot = {
  id: "slot-1",
  is_active: true,
  capacity: 5,
  agency_id: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(agents.findByMembershipId).mockResolvedValue(null);
  vi.mocked(agents.findByUserId).mockResolvedValue(null);
  vi.mocked(query).mockResolvedValue([]);
  vi.mocked(queryOne).mockResolvedValue(null);
});

describe("createOnboardingBooking", () => {
  it("rejects a duplicate non-cancelled booking on the same slot", async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce(slot)
      .mockResolvedValueOnce({ id: "booking-existing" });

    const result = await createOnboardingBooking({
      userId: "user-1",
      membershipId: "membership-1",
      slotId: "slot-1",
    });

    expect(result).toMatchObject({
      ok: false,
      status: 409,
      message: "You already booked this slot",
      existingBookingId: "booking-existing",
    });
  });

  it("rejects a slot that is already at capacity", async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce(slot)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ count: "5" });

    const result = await createOnboardingBooking({
      userId: "user-1",
      membershipId: "membership-1",
      slotId: "slot-1",
    });

    expect(result).toMatchObject({
      ok: false,
      status: 409,
      message: "Slot is fully booked",
    });
  });

  it("rejects a second active booking for the same user", async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce(slot)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "booking-other-slot" });

    const result = await createOnboardingBooking({
      userId: "user-1",
      membershipId: "membership-1",
      slotId: "slot-1",
    });

    expect(result).toMatchObject({
      ok: false,
      status: 409,
      existingBookingId: "booking-other-slot",
    });
    expect(result.ok ? "" : result.message).toContain("Cancel it");
  });

  it("creates a user-linked booking when no agent row exists", async () => {
    const created = {
      id: "booking-new",
      slot_id: "slot-1",
      agent_id: null,
      user_id: "user-1",
      agency_id: null,
      status: "pending" as const,
      booked_via: "internal" as const,
      notes: null,
      created_at: "2026-12-10T12:00:00.000Z",
    };
    vi.mocked(queryOne)
      .mockResolvedValueOnce(slot)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ count: "0" })
      .mockResolvedValueOnce(created);

    const result = await createOnboardingBooking({
      userId: "user-1",
      membershipId: "membership-1",
      slotId: "slot-1",
      notes: "  Please call after lunch.  ",
    });

    expect(result).toEqual({ ok: true, row: created });
    expect(agents.findByMembershipId).toHaveBeenCalledWith("membership-1");
    expect(agents.findByUserId).toHaveBeenCalledWith("user-1");

    const insertCall = vi.mocked(queryOne).mock.calls.at(-1);
    expect(insertCall?.[0]).toContain("user_id");
    expect(insertCall?.[1]).toEqual([
      "slot-1",
      null,
      "user-1",
      null,
      "Please call after lunch.",
    ]);
  });
});
