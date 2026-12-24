export type MetaBrowserEventName = "Lead" | "CompleteRegistration" | "Purchase";

declare global {
  interface Window {
    fbq?: (
      command: string,
      event: string,
      params?: Record<string, unknown>,
      options?: { eventID?: string },
    ) => void;
  }
}

/**
 * Fire a browser Meta Pixel event. The eventID matches the server-side CAPI
 * event id (`lead:<id>`, `complete_registration:<agentId>`,
 * `purchase:<sessionId>`) so Meta deduplicates the browser and server copies.
 * No-op when the pixel did not load (flag off, signed-in user, ad blocker).
 */
export function trackMetaBrowserEvent(
  eventName: MetaBrowserEventName,
  eventId?: string,
  params?: Record<string, unknown>,
): void {
  if (typeof window === "undefined") return;
  const fbq = window.fbq;
  if (typeof fbq !== "function") return;
  if (eventId) fbq("track", eventName, params ?? {}, { eventID: eventId });
  else fbq("track", eventName, params ?? {});
}
