/**
 * Idle-poll failure classification for the softphone.
 *
 * The poll (GET /api/v1/calls while idle) used to toast
 * "Session expired — log in again to receive calls" on BOTH 401 and 403.
 * A 403 means the session is VALID but the request is not allowed for this
 * user (e.g. an agent with no agency scope, or a missing agent profile), so
 * every dashboard page showed a false "Session expired" toast.
 *
 * Only a 401 — the API's unauthenticated answer — means the session is gone.
 */
export function shouldReportSessionExpired(status: number): boolean {
  return status === 401;
}
