"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useId, useMemo, useState } from "react";
import GhlBooking from "@/components/ghl-booking";
import { Sheet } from "@/components/ui/sheet";
import { showToast } from "@/lib/use-toast";

interface OnboardingSlot {
  id: string;
  date: string;
  start_time: string;
  end_time: string;
  capacity: number;
  booked_count: number | string;
}

interface OnboardingBooking {
  id: string;
  slot_id: string;
  agent_id: string | null;
  user_id: string | null;
  status: "pending" | "confirmed" | "cancelled";
  notes: string | null;
  date: string;
  start_time: string;
  end_time: string;
}

interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data: T;
}

async function readApi<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!response.ok || !payload?.success) {
    throw new Error(payload?.message || "Unable to load onboarding data");
  }
  return payload.data;
}

function parseLocalDate(value: string): Date {
  // The API returns a calendar date as "YYYY-MM-DD". Slice defensively so a
  // full ISO timestamp can never produce an Invalid Date and crash the page.
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return new Date(NaN);
  }
  return new Date(year, month - 1, day, 12);
}

function formatDate(value: string): string {
  if (!value) return "Date to be confirmed";
  const parsed = parseLocalDate(value);
  if (Number.isNaN(parsed.getTime())) return "Date to be confirmed";
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(parsed);
}

function formatTime(value: string): string {
  return value.slice(0, 5);
}

function durationMinutes(start: string, end: string): number {
  const [startHour, startMinute] = formatTime(start).split(":").map(Number);
  const [endHour, endMinute] = formatTime(end).split(":").map(Number);
  return endHour * 60 + endMinute - (startHour * 60 + startMinute);
}

function formatDuration(start: string, end: string): string {
  const minutes = durationMinutes(start, end);
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

function isFull(slot: OnboardingSlot): boolean {
  return Number(slot.booked_count ?? 0) >= Number(slot.capacity ?? 0);
}

function OnboardingInner() {
  const searchParams = useSearchParams();
  const noteId = useId();
  const [slots, setSlots] = useState<OnboardingSlot[]>([]);
  const [bookings, setBookings] = useState<OnboardingBooking[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<OnboardingSlot | null>(null);
  const [notes, setNotes] = useState("");
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [slotResponse, bookingResponse] = await Promise.all([
        fetch("/api/v1/onboarding/slots?active=true", { cache: "no-store" }),
        fetch("/api/v1/onboarding/bookings", { cache: "no-store" }),
      ]);
      const [nextSlots, nextBookings] = await Promise.all([
        readApi<OnboardingSlot[]>(slotResponse),
        readApi<OnboardingBooking[]>(bookingResponse),
      ]);
      setSlots(nextSlots);
      setBookings(nextBookings);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Unable to load onboarding data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const bookedRedirect = searchParams.get("booked") === "1";
  useEffect(() => {
    if (!bookedRedirect) return;
    showToast(
      "GoHighLevel booking received. Select an internal slot below so the dashboard can confirm it.",
      "info",
    );
    const url = new URL(window.location.href);
    url.searchParams.delete("booked");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }, [bookedRedirect]);

  const activeBooking = useMemo(
    () => bookings.find((booking) => booking.status === "pending" || booking.status === "confirmed") ?? null,
    [bookings],
  );

  const groupedSlots = useMemo(() => {
    const groups = new Map<string, OnboardingSlot[]>();
    for (const slot of slots) {
      const group = groups.get(slot.date) ?? [];
      group.push(slot);
      groups.set(slot.date, group);
    }
    return Array.from(groups.entries());
  }, [slots]);

  function openSlot(slot: OnboardingSlot) {
    setSelectedSlot(slot);
    setNotes("");
    setBookingError(null);
  }

  function closeSheet() {
    if (submitting) return;
    setSelectedSlot(null);
    setBookingError(null);
  }

  async function handleConfirm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedSlot || submitting) return;

    setSubmitting(true);
    setBookingError(null);
    try {
      const response = await fetch("/api/v1/onboarding/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slot_id: selectedSlot.id, notes: notes.trim() || undefined }),
      });
      const payload = (await response.json().catch(() => null)) as ApiEnvelope<OnboardingBooking> | null;
      if (!response.ok || !payload?.success) {
        setBookingError(payload?.message || "Booking could not be created");
        return;
      }

      showToast("Onboarding call booked — we will confirm it shortly", "success");
      setSelectedSlot(null);
      setNotes("");
      await refresh();
    } catch (error) {
      setBookingError(error instanceof Error ? error.message : "Booking could not be created");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelBooking(bookingId: string) {
    if (cancellingId) return;
    setCancellingId(bookingId);
    setBookingError(null);
    try {
      const response = await fetch(`/api/v1/onboarding/bookings/${bookingId}`, { method: "DELETE" });
      const payload = (await response.json().catch(() => null)) as ApiEnvelope<unknown> | null;
      if (!response.ok || !payload?.success) {
        setBookingError(payload?.message || "Booking could not be cancelled");
        return;
      }
      showToast("Onboarding booking cancelled", "success");
      setSelectedSlot(null);
      await refresh();
    } catch (error) {
      setBookingError(error instanceof Error ? error.message : "Booking could not be cancelled");
    } finally {
      setCancellingId(null);
    }
  }

  return (
    <div className="dashboard-page">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i /> ONBOARDING</p>
          <h1>Book your onboarding call</h1>
          <p className="u-font-size-var-text-xs u-color-var-muted u-margin-top-6px u-max-width-640px">
            Choose an available time below. Your booking is saved to your account and appears on your setup checklist.
          </p>
        </div>
        <Link href="/dashboard/calls" className="btn btn-secondary btn-sm">
          View Calls →
        </Link>
      </div>

      {loadError && (
        <div className="onboarding-alert" role="alert">
          <p>{loadError}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refresh()}>
            Try again
          </button>
        </div>
      )}

      {activeBooking ? (
        <section className="card onboarding-booking-card" aria-labelledby="onboarding-booked-heading">
          <div className="onboarding-booking-card__top">
            <div>
              <p className="eyebrow"><i /> BOOKED</p>
              <h2 id="onboarding-booked-heading">Your onboarding call</h2>
            </div>
            <span className={`badge ${activeBooking.status === "confirmed" ? "badge-success" : "badge-warning"}`}>
              {activeBooking.status.toUpperCase()}
            </span>
          </div>
          <dl className="onboarding-booking-details">
            <div>
              <dt>Date</dt>
              <dd>{formatDate(activeBooking.date)}</dd>
            </div>
            <div>
              <dt>Time</dt>
              <dd>
                {formatTime(activeBooking.start_time)}–{formatTime(activeBooking.end_time)} ·{" "}
                {formatDuration(activeBooking.start_time, activeBooking.end_time)}
              </dd>
            </div>
          </dl>
          {activeBooking.notes && (
            <div className="onboarding-booking-note">
              <strong>Your note</strong>
              <p>{activeBooking.notes}</p>
            </div>
          )}
          <div className="onboarding-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={cancellingId === activeBooking.id}
              onClick={() => void handleCancelBooking(activeBooking.id)}
            >
              {cancellingId === activeBooking.id ? "Cancelling…" : "Cancel booking"}
            </button>
          </div>
        </section>
      ) : (
        <section className="onboarding-slots" aria-labelledby="available-slots-heading">
          <div className="onboarding-section-heading">
            <div>
              <p className="eyebrow"><i /> AVAILABLE TIMES</p>
              <h2 id="available-slots-heading">Choose a 30-minute slot</h2>
            </div>
            <p>Times are shown in the dashboard&apos;s local time.</p>
          </div>

          {loading ? (
            <div className="onboarding-slot-loading" aria-label="Loading available times">
              <div className="skeleton skeleton-text" />
              <div className="skeleton skeleton-text" />
              <div className="skeleton skeleton-text" />
            </div>
          ) : groupedSlots.length === 0 ? (
            <div className="onboarding-empty">
              <h3>No onboarding times are available yet</h3>
              <p>Check the scheduling system below or try again after new times are added.</p>
            </div>
          ) : (
            <div className="onboarding-date-groups">
              {groupedSlots.map(([date, dateSlots]) => (
                <div className="onboarding-date-group" key={date}>
                  <h3>{formatDate(date)}</h3>
                  <div className="onboarding-slot-list" role="list">
                    {dateSlots.map((slot) => {
                      const full = isFull(slot);
                      return (
                        <div role="listitem" key={slot.id}>
                          <button
                            type="button"
                            className="onboarding-slot"
                            disabled={full}
                            onClick={() => openSlot(slot)}
                            aria-label={`Book ${formatDate(date)} at ${formatTime(slot.start_time)}`}
                          >
                            <span className="onboarding-slot__time">{formatTime(slot.start_time)}</span>
                            <span className="onboarding-slot__duration">
                              {formatDuration(slot.start_time, slot.end_time)}
                            </span>
                            <span className={`onboarding-slot__availability ${full ? "is-full" : ""}`}>
                              {full ? "Fully booked" : "Available"}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <details className="onboarding-ghl-details">
        <summary>Book in our scheduling system (GoHighLevel)</summary>
        <div className="onboarding-ghl-details__content">
          <GhlBooking
            heading="Onboarding Calendar"
            sub="Live booking calendar — your appointment is created directly in our scheduling system."
          />
        </div>
      </details>

      <Sheet open={Boolean(selectedSlot)} onClose={closeSheet} title="Confirm onboarding call">
        {selectedSlot && (
          <form className="onboarding-booking-form" onSubmit={handleConfirm}>
            <div className="onboarding-selected-slot">
              <span className="onboarding-selected-slot__date">{formatDate(selectedSlot.date)}</span>
              <strong>
                {formatTime(selectedSlot.start_time)}–{formatTime(selectedSlot.end_time)}
              </strong>
              <span>{formatDuration(selectedSlot.start_time, selectedSlot.end_time)}</span>
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor={noteId}>Optional note</label>
              <textarea
                id={noteId}
                className="textarea"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Anything you would like the team to know before the call?"
                maxLength={2000}
                rows={5}
              />
              <p className="form-hint">Your note is saved with this booking for the onboarding team.</p>
            </div>

            {bookingError && (
              <div className="onboarding-alert" role="alert">
                <p>{bookingError}</p>
                {activeBooking ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={cancellingId === activeBooking.id}
                    onClick={() => void handleCancelBooking(activeBooking.id)}
                  >
                    {cancellingId === activeBooking.id ? "Cancelling…" : "Cancel existing booking"}
                  </button>
                ) : (
                  <p>Choose another available time and try again.</p>
                )}
              </div>
            )}

            <div className="onboarding-form-actions">
              <button type="button" className="btn btn-secondary" onClick={closeSheet} disabled={submitting}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? "Booking…" : "Confirm booking"}
              </button>
            </div>
          </form>
        )}
      </Sheet>
    </div>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text" /></div>}>
      <OnboardingInner />
    </Suspense>
  );
}
