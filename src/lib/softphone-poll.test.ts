import { describe, expect, it } from "vitest";
import { shouldReportSessionExpired } from "./softphone-poll";

/**
 * Regression pins for the visual-QA finding: the softphone's idle poll
 * toasted "Session expired" on a 403 while the session was valid.
 */
describe("softphone idle-poll failure classification", () => {
  it("reports session expiry only on a 401 (the API's unauthenticated answer)", () => {
    expect(shouldReportSessionExpired(401)).toBe(true);
  });

  it("never reports session expiry on a 403 — the session is valid, the request was not allowed", () => {
    expect(shouldReportSessionExpired(403)).toBe(false);
  });

  it("stays quiet for other statuses", () => {
    expect(shouldReportSessionExpired(400)).toBe(false);
    expect(shouldReportSessionExpired(404)).toBe(false);
    expect(shouldReportSessionExpired(429)).toBe(false);
    expect(shouldReportSessionExpired(500)).toBe(false);
    expect(shouldReportSessionExpired(503)).toBe(false);
    expect(shouldReportSessionExpired(200)).toBe(false);
  });
});
