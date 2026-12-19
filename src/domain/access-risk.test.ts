import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AGENT_360_RISK_LOOKBACK_DAYS,
  AUTH_BURST_MIN_FAILURES,
  AUTH_BURST_WINDOW_MINUTES,
  EARTH_RADIUS_KM,
  IMPOSSIBLE_TRAVEL_MIN_DISTANCE_KM,
  IMPOSSIBLE_TRAVEL_MIN_SPEED_KMH,
  NEW_IP_OCCURRENCE_LABEL,
  REPEATED_WEBHOOK_FAILURE_MIN_ERRORS,
  REPEATED_WEBHOOK_FAILURE_WINDOW_HOURS,
  RISK_SIGNAL_NAMES,
  SHARED_DEVICE_MIN_DISTINCT_AGENTS,
  evaluateAccessRisk,
  evaluateAuthenticationBurst,
  evaluateImpossibleTravel,
  evaluateNewIp,
  evaluateRepeatedWebhookFailure,
  evaluateSharedDevice,
  haversineDistanceKm,
  unavailableRiskSignals,
  type AccessRiskInput,
  type AccessLoginObservation,
  type AuthFailureObservation,
  type LocatedObservation,
  type RiskSignalResult,
  type WebhookDeliveryObservation,
} from "./access-risk";

const AS_OF = "2026-12-19T12:00:00.000Z";
const AS_OF_MS = Date.parse(AS_OF);
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function success(id: string, ip: string | null, atMs: number): AccessLoginObservation {
  return { id, occurred_at: iso(atMs), ip };
}

function failure(id: string, ip: string | null, atMs: number): AuthFailureObservation {
  return { id, occurred_at: iso(atMs), ip };
}

function delivery(id: string, source: string, status: string, atMs: number): WebhookDeliveryObservation {
  return { id, source, occurred_at: iso(atMs), status };
}

function bySignal(results: RiskSignalResult[]) {
  return Object.fromEntries(results.map((result) => [result.signal, result])) as Record<
    RiskSignalResult["signal"],
    RiskSignalResult
  >;
}

describe("the exact E4 constants", () => {
  it("pins every threshold from the binding contract (§4.2)", () => {
    expect(AGENT_360_RISK_LOOKBACK_DAYS).toBe(30);
    expect(IMPOSSIBLE_TRAVEL_MIN_DISTANCE_KM).toBe(100);
    expect(IMPOSSIBLE_TRAVEL_MIN_SPEED_KMH).toBe(900);
    expect(SHARED_DEVICE_MIN_DISTINCT_AGENTS).toBe(3);
    expect(AUTH_BURST_MIN_FAILURES).toBe(3);
    expect(AUTH_BURST_WINDOW_MINUTES).toBe(15);
    expect(REPEATED_WEBHOOK_FAILURE_MIN_ERRORS).toBe(3);
    expect(REPEATED_WEBHOOK_FAILURE_WINDOW_HOURS).toBe(24);
    expect(EARTH_RADIUS_KM).toBe(6371);
    expect(RISK_SIGNAL_NAMES).toEqual([
      "new_ip",
      "impossible_travel",
      "shared_device",
      "authentication_burst",
      "repeated_webhook_failure",
    ]);
  });
});

describe("the module is pure (source scan + determinism)", () => {
  it("imports no database, environment, React or Next.js module and calls no clock", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src", "domain", "access-risk.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\s*\(/);
    expect(source).not.toContain("process.env");
    expect(source).not.toContain("Date.now");
    expect(source).not.toMatch(/new Date\(\s*\)/);
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toContain("@/server");
    expect(source).not.toContain("react");
    expect(source).not.toContain("next/");
  });

  it("returns identical output for identical input and never mutates its input", () => {
    const input: AccessRiskInput = {
      as_of: AS_OF,
      target_agent_id: "agent-target",
      new_ip: {
        prior_ip_baseline: ["203.0.113.1"],
        login_successes: [
          success("login-2", "203.0.113.2", AS_OF_MS - 2 * HOUR),
          success("login-1", "203.0.113.1", AS_OF_MS - 3 * HOUR),
        ],
      },
      located_observations: [],
      shared_device: {
        fingerprint_secret_configured: true,
        groups: [
          {
            fingerprint: "fp-a",
            agent_ids: ["agent-target", "agent-b", "agent-c"],
            last_seen_at: iso(AS_OF_MS - HOUR),
          },
        ],
      },
      authentication_burst: {
        login_successes: [success("login-3", "203.0.113.9", AS_OF_MS - HOUR)],
        login_failures: [
          failure("fail-1", "203.0.113.9", AS_OF_MS - HOUR - 5 * MINUTE),
          failure("fail-2", "203.0.113.9", AS_OF_MS - HOUR - 6 * MINUTE),
          failure("fail-3", "203.0.113.9", AS_OF_MS - HOUR - 7 * MINUTE),
        ],
      },
      repeated_webhook_failure: {
        deliveries: [
          delivery("wh-1", "stripe", "error", AS_OF_MS - HOUR),
          delivery("wh-2", "stripe", "error", AS_OF_MS - 2 * HOUR),
          delivery("wh-3", "stripe", "error", AS_OF_MS - 3 * HOUR),
        ],
      },
    };

    const snapshot = JSON.stringify(input);
    const first = evaluateAccessRisk(input);
    const second = evaluateAccessRisk(input);

    expect(first).toEqual(second);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(first.map((result) => result.signal)).toEqual(RISK_SIGNAL_NAMES);
    expect(bySignal(first).new_ip.state).toBe("triggered");
    expect(bySignal(first).shared_device.state).toBe("triggered");
    expect(bySignal(first).authentication_burst.state).toBe("triggered");
    expect(bySignal(first).repeated_webhook_failure.state).toBe("triggered");
    expect(bySignal(first).impossible_travel.state).toBe("unavailable");
  });

  it("fails closed with five unavailable signals for a failed risk read", () => {
    const results = unavailableRiskSignals("risk_read_error");
    expect(results).toHaveLength(5);
    for (const result of results) {
      expect(result.state).toBe("unavailable");
      expect(result.count).toBeNull();
      expect(result.reason).toBe("risk_read_error");
      expect(result.evidence).toEqual([]);
    }
    expect(results.map((result) => result.signal)).toEqual(RISK_SIGNAL_NAMES);
  });
});

describe("Rule A — new IP", () => {
  it("is unavailable with no_trusted_ip when no successful login has a known IP", () => {
    const result = evaluateNewIp({
      as_of: AS_OF,
      prior_ip_baseline: [],
      login_successes: [
        success("login-null", null, AS_OF_MS - HOUR),
        success("login-unknown", "unknown", AS_OF_MS - 2 * HOUR),
      ],
    });
    expect(result.state).toBe("unavailable");
    expect(result.count).toBeNull();
    expect(result.reason).toBe("no_trusted_ip");
    expect(result.evidence).toEqual([]);
  });

  it("treats the first observed successful-login IP as a first-observed occurrence", () => {
    const result = evaluateNewIp({
      as_of: AS_OF,
      prior_ip_baseline: [],
      login_successes: [success("login-first", "198.51.100.7", AS_OF_MS - HOUR)],
    });
    expect(result.state).toBe("triggered");
    expect(result.count).toBe(1);
    expect(result.evidence).toEqual([
      {
        id: "login-first",
        occurred_at: iso(AS_OF_MS - HOUR),
        label: NEW_IP_OCCURRENCE_LABEL,
      },
    ]);
    // The copy must say "first seen in retained access evidence".
    expect(NEW_IP_OCCURRENCE_LABEL.toLowerCase()).toContain(
      "first seen in retained access evidence",
    );
    expect(result.thresholds).toMatchObject({ lookback_days: 30 });
  });

  it("does not trigger for an IP already in the retained prior baseline", () => {
    const result = evaluateNewIp({
      as_of: AS_OF,
      prior_ip_baseline: ["198.51.100.7"],
      login_successes: [success("login-known", "198.51.100.7", AS_OF_MS - HOUR)],
    });
    expect(result.state).toBe("not_triggered");
    expect(result.count).toBe(0);
    expect(result.evidence).toEqual([]);
  });

  it("treats an earlier in-lookback success as baseline for a later success", () => {
    const result = evaluateNewIp({
      as_of: AS_OF,
      prior_ip_baseline: ["198.51.100.7"],
      login_successes: [
        // Supplied out of order on purpose: the evaluator sorts by time.
        success("login-b", "198.51.100.8", AS_OF_MS - HOUR),
        success("login-a", "198.51.100.7", AS_OF_MS - 2 * HOUR),
      ],
    });
    expect(result.state).toBe("triggered");
    expect(result.count).toBe(1);
    expect(result.evidence[0].id).toBe("login-b");
  });

  it("counts the same new IP seen twice inside the 30-day window once", () => {
    const result = evaluateNewIp({
      as_of: AS_OF,
      prior_ip_baseline: [],
      login_successes: [
        success("login-a", "198.51.100.20", AS_OF_MS - 2 * HOUR),
        success("login-b", "198.51.100.20", AS_OF_MS - HOUR),
      ],
    });
    expect(result.state).toBe("triggered");
    expect(result.count).toBe(1);
    expect(result.evidence).toEqual([
      {
        id: "login-a",
        occurred_at: iso(AS_OF_MS - 2 * HOUR),
        label: NEW_IP_OCCURRENCE_LABEL,
      },
    ]);
  });

  it("compares IPv6 addresses case-insensitively so hex case cannot manufacture a new IP", () => {
    const fromBaseline = evaluateNewIp({
      as_of: AS_OF,
      prior_ip_baseline: ["2001:DB8::1"],
      login_successes: [success("login-v6", "2001:db8::1", AS_OF_MS - HOUR)],
    });
    expect(fromBaseline.state).toBe("not_triggered");
    expect(fromBaseline.count).toBe(0);

    const repeatedInWindow = evaluateNewIp({
      as_of: AS_OF,
      prior_ip_baseline: [],
      login_successes: [
        success("login-v6-a", "2001:DB8::2", AS_OF_MS - 2 * HOUR),
        success("login-v6-b", "2001:db8::2", AS_OF_MS - HOUR),
      ],
    });
    expect(repeatedInWindow.state).toBe("triggered");
    expect(repeatedInWindow.count).toBe(1);
  });

  it("limits occurrences to the 30-day lookback while the baseline is all retained evidence", () => {
    const result = evaluateNewIp({
      as_of: AS_OF,
      prior_ip_baseline: [],
      login_successes: [
        // First seen 40 days ago: establishes the baseline, not an occurrence.
        success("login-old", "198.51.100.9", AS_OF_MS - 40 * DAY),
        // Same IP again inside the window: already seen, not new.
        success("login-recent", "198.51.100.9", AS_OF_MS - DAY),
      ],
    });
    expect(result.state).toBe("not_triggered");
    expect(result.count).toBe(0);
  });

  it("does not evaluate an observation after as_of", () => {
    const result = evaluateNewIp({
      as_of: AS_OF,
      prior_ip_baseline: [],
      login_successes: [success("login-future", "198.51.100.10", AS_OF_MS + HOUR)],
    });
    expect(result.state).toBe("not_triggered");
    expect(result.count).toBe(0);
  });

  it("returns unavailable for an invalid as_of", () => {
    const result = evaluateNewIp({
      as_of: "not-a-date",
      prior_ip_baseline: [],
      login_successes: [success("login-first", "198.51.100.7", AS_OF_MS - HOUR)],
    });
    expect(result.state).toBe("unavailable");
    expect(result.reason).toBe("invalid_as_of");
    expect(result.count).toBeNull();
  });
});

describe("Rule B — impossible travel", () => {
  const located = (
    id: string,
    atMs: number,
    latitude: number | null,
    longitude: number | null,
  ): LocatedObservation => ({ id, occurred_at: iso(atMs), latitude, longitude });

  it("is always unavailable when no located observation exists (current E4 reality)", () => {
    const result = evaluateImpossibleTravel({ as_of: AS_OF, observations: [] });
    expect(result.state).toBe("unavailable");
    expect(result.reason).toBe("location_evidence_not_configured");
    expect(result.count).toBeNull();
    expect(result.evidence).toEqual([]);
  });

  it("reports location_evidence_missing when any observation lacks a location", () => {
    const result = evaluateImpossibleTravel({
      as_of: AS_OF,
      observations: [
        located("obs-1", AS_OF_MS - 2 * HOUR, 40.7128, -74.006),
        located("obs-2", AS_OF_MS - HOUR, null, null),
      ],
    });
    expect(result.state).toBe("unavailable");
    expect(result.reason).toBe("location_evidence_missing");
    expect(result.count).toBeNull();
  });

  it("treats invalid coordinates as missing location evidence, not a trigger", () => {
    const result = evaluateImpossibleTravel({
      as_of: AS_OF,
      observations: [
        located("obs-1", AS_OF_MS - 2 * HOUR, 95, 0),
        located("obs-2", AS_OF_MS - HOUR, 0, 0),
      ],
    });
    expect(result.state).toBe("unavailable");
    expect(result.reason).toBe("location_evidence_missing");
  });

  it("uses the Haversine distance with Earth radius 6371 km", () => {
    const oneDegree = haversineDistanceKm(
      { latitude: 0, longitude: 0 },
      { latitude: 1, longitude: 0 },
    );
    expect(oneDegree).toBeCloseTo(111.19, 1);
  });

  it("does not trigger below the 100 km distance threshold even at high speed", () => {
    // 0.89 degrees latitude ≈ 98.96 km, covered in one minute.
    const result = evaluateImpossibleTravel({
      as_of: AS_OF,
      observations: [
        located("obs-1", AS_OF_MS - 2 * MINUTE, 0, 0),
        located("obs-2", AS_OF_MS - MINUTE, 0.89, 0),
      ],
    });
    expect(result.state).toBe("not_triggered");
    expect(result.count).toBe(0);
  });

  it("triggers at or above 100 km and 900 km/h", () => {
    // 1 degree latitude ≈ 111.19 km in 7.2 minutes ≈ 926.6 km/h.
    const result = evaluateImpossibleTravel({
      as_of: AS_OF,
      observations: [
        located("obs-2", AS_OF_MS - MINUTE, 1, 0),
        // Out of order on purpose: evaluation is in timestamp order.
        located("obs-1", AS_OF_MS - MINUTE - 432_000, 0, 0),
      ],
    });
    expect(result.state).toBe("triggered");
    expect(result.count).toBe(1);
    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0].id).toBe("obs-2");
    expect(result.thresholds).toEqual({ min_distance_km: 100, min_speed_kmh: 900 });
  });

  it("does not trigger when the implied speed is below 900 km/h", () => {
    // 1 degree latitude ≈ 111.19 km in 7.5 minutes ≈ 889.6 km/h.
    const result = evaluateImpossibleTravel({
      as_of: AS_OF,
      observations: [
        located("obs-1", AS_OF_MS - 450_000 - MINUTE, 0, 0),
        located("obs-2", AS_OF_MS - MINUTE, 1, 0),
      ],
    });
    expect(result.state).toBe("not_triggered");
    expect(result.count).toBe(0);
  });

  it("treats a non-positive elapsed time as an invalid pair, not a trigger", () => {
    const sameInstant = AS_OF_MS - HOUR;
    const result = evaluateImpossibleTravel({
      as_of: AS_OF,
      observations: [
        located("obs-1", sameInstant, 0, 0),
        located("obs-2", sameInstant, 10, 10),
      ],
    });
    expect(result.state).toBe("not_triggered");
    expect(result.count).toBe(0);
  });
});

describe("Rule C — shared device", () => {
  it("is unavailable when the fingerprint secret is not configured", () => {
    const result = evaluateSharedDevice({
      as_of: AS_OF,
      target_agent_id: "agent-target",
      fingerprint_secret_configured: false,
      groups: [
        {
          fingerprint: "fp-1",
          agent_ids: ["agent-target", "agent-b", "agent-c"],
          last_seen_at: iso(AS_OF_MS - HOUR),
        },
      ],
    });
    expect(result.state).toBe("unavailable");
    expect(result.reason).toBe("device_fingerprint_not_configured");
    expect(result.count).toBeNull();
    expect(result.evidence).toEqual([]);
  });

  it("does not trigger for a two-agent group and is not inflated by duplicate ids", () => {
    const result = evaluateSharedDevice({
      as_of: AS_OF,
      target_agent_id: "agent-target",
      fingerprint_secret_configured: true,
      groups: [
        {
          fingerprint: "fp-1",
          agent_ids: ["agent-target", "agent-b", "agent-b"],
          last_seen_at: iso(AS_OF_MS - HOUR),
        },
      ],
    });
    expect(result.state).toBe("not_triggered");
    expect(result.count).toBe(0);
    expect(result.reason).toBe("no_matching_device_group");
  });

  it("triggers at three distinct resolved agents as a review signal, never proof", () => {
    const result = evaluateSharedDevice({
      as_of: AS_OF,
      target_agent_id: "agent-target",
      fingerprint_secret_configured: true,
      groups: [
        {
          fingerprint: "fp-1",
          agent_ids: ["agent-target", "agent-b", "agent-c"],
          last_seen_at: iso(AS_OF_MS - HOUR),
        },
      ],
    });
    expect(result.state).toBe("triggered");
    expect(result.count).toBe(3);
    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0].id).toBe("fp-1");
    expect(result.evidence[0].label).toContain("review signal, not proof of sharing");
    expect(result.thresholds).toEqual({ lookback_days: 30, min_distinct_agents: 3 });
  });

  it("ignores a fingerprint group that does not include the target agent", () => {
    const result = evaluateSharedDevice({
      as_of: AS_OF,
      target_agent_id: "agent-target",
      fingerprint_secret_configured: true,
      groups: [
        {
          fingerprint: "fp-other",
          agent_ids: ["agent-x", "agent-y", "agent-z"],
          last_seen_at: iso(AS_OF_MS - HOUR),
        },
      ],
    });
    expect(result.state).toBe("not_triggered");
  });
});

describe("Rule D — authentication burst", () => {
  const SUCCESS_AT = AS_OF_MS - HOUR;

  it("is unavailable with no_trusted_ip when the success has no known IP", () => {
    const result = evaluateAuthenticationBurst({
      as_of: AS_OF,
      login_successes: [success("login-1", "unknown", SUCCESS_AT)],
      login_failures: [
        failure("fail-1", "203.0.113.5", SUCCESS_AT - MINUTE),
        failure("fail-2", "203.0.113.5", SUCCESS_AT - 2 * MINUTE),
        failure("fail-3", "203.0.113.5", SUCCESS_AT - 3 * MINUTE),
      ],
    });
    expect(result.state).toBe("unavailable");
    expect(result.count).toBeNull();
    expect(result.reason).toBe("no_trusted_ip");
  });

  it("does not trigger for two same-IP failures", () => {
    const result = evaluateAuthenticationBurst({
      as_of: AS_OF,
      login_successes: [success("login-1", "203.0.113.5", SUCCESS_AT)],
      login_failures: [
        failure("fail-1", "203.0.113.5", SUCCESS_AT - MINUTE),
        failure("fail-2", "203.0.113.5", SUCCESS_AT - 2 * MINUTE),
      ],
    });
    expect(result.state).toBe("not_triggered");
    expect(result.count).toBe(2);
    expect(result.reason).toBe("no_authentication_burst");
  });

  it("triggers for three same-IP failures in the 15 minutes before the success", () => {
    const result = evaluateAuthenticationBurst({
      as_of: AS_OF,
      login_successes: [success("login-1", "203.0.113.5", SUCCESS_AT)],
      login_failures: [
        failure("fail-1", "203.0.113.5", SUCCESS_AT - MINUTE),
        failure("fail-2", "203.0.113.5", SUCCESS_AT - 5 * MINUTE),
        failure("fail-3", "203.0.113.5", SUCCESS_AT - 10 * MINUTE),
      ],
    });
    expect(result.state).toBe("triggered");
    expect(result.count).toBe(3);
    expect(result.evidence.some((entry) => entry.id === "login-1")).toBe(true);
    expect(result.evidence.some((entry) => entry.label.includes("same-IP correlation"))).toBe(true);
    expect(result.thresholds).toEqual({ min_failures: 3, window_minutes: 15 });
  });

  it("treats exactly 15 minutes before the success as inside the window and 1 ms earlier as outside", () => {
    const boundary = evaluateAuthenticationBurst({
      as_of: AS_OF,
      login_successes: [success("login-1", "203.0.113.5", SUCCESS_AT)],
      login_failures: [
        failure("fail-1", "203.0.113.5", SUCCESS_AT - MINUTE),
        failure("fail-2", "203.0.113.5", SUCCESS_AT - 5 * MINUTE),
        failure("fail-3", "203.0.113.5", SUCCESS_AT - 15 * MINUTE),
      ],
    });
    expect(boundary.state).toBe("triggered");
    expect(boundary.count).toBe(3);

    const outside = evaluateAuthenticationBurst({
      as_of: AS_OF,
      login_successes: [success("login-1", "203.0.113.5", SUCCESS_AT)],
      login_failures: [
        failure("fail-1", "203.0.113.5", SUCCESS_AT - MINUTE),
        failure("fail-2", "203.0.113.5", SUCCESS_AT - 5 * MINUTE),
        failure("fail-3", "203.0.113.5", SUCCESS_AT - 15 * MINUTE - 1),
      ],
    });
    expect(outside.state).toBe("not_triggered");
    expect(outside.count).toBe(2);
  });

  it("requires the SAME IP and strictly before the success", () => {
    const otherIp = evaluateAuthenticationBurst({
      as_of: AS_OF,
      login_successes: [success("login-1", "203.0.113.5", SUCCESS_AT)],
      login_failures: [
        failure("fail-1", "203.0.113.6", SUCCESS_AT - MINUTE),
        failure("fail-2", "203.0.113.6", SUCCESS_AT - 2 * MINUTE),
        failure("fail-3", "203.0.113.6", SUCCESS_AT - 3 * MINUTE),
      ],
    });
    expect(otherIp.state).toBe("not_triggered");
    expect(otherIp.count).toBe(0);

    const sameInstant = evaluateAuthenticationBurst({
      as_of: AS_OF,
      login_successes: [success("login-1", "203.0.113.5", SUCCESS_AT)],
      login_failures: [
        failure("fail-1", "203.0.113.5", SUCCESS_AT),
        failure("fail-2", "203.0.113.5", SUCCESS_AT - 2 * MINUTE),
        failure("fail-3", "203.0.113.5", SUCCESS_AT - 3 * MINUTE),
      ],
    });
    expect(sameInstant.state).toBe("not_triggered");
    expect(sameInstant.count).toBe(2);
  });

  it("matches same-IP failures case-insensitively (IPv6 hex case)", () => {
    const result = evaluateAuthenticationBurst({
      as_of: AS_OF,
      login_successes: [success("login-v6", "2001:DB8::5", SUCCESS_AT)],
      login_failures: [
        failure("fail-1", "2001:db8::5", SUCCESS_AT - MINUTE),
        failure("fail-2", "2001:DB8::5", SUCCESS_AT - 2 * MINUTE),
        failure("fail-3", "2001:db8::5", SUCCESS_AT - 3 * MINUTE),
      ],
    });
    expect(result.state).toBe("triggered");
    expect(result.count).toBe(3);
  });
});

describe("Rule E — repeated webhook failure", () => {
  it("is not_triggered with the honest 24-hour copy reason when no error row exists", () => {
    const result = evaluateRepeatedWebhookFailure({
      as_of: AS_OF,
      deliveries: [
        delivery("wh-1", "stripe", "ok", AS_OF_MS - HOUR),
        delivery("wh-2", "stripe", "ignored", AS_OF_MS - 2 * HOUR),
        delivery("wh-3", "stripe", "duplicate", AS_OF_MS - 3 * HOUR),
      ],
    });
    expect(result.state).toBe("not_triggered");
    expect(result.count).toBe(0);
    expect(result.reason).toBe("no_agent_attributed_failed_deliveries_24h");
    expect(result.evidence).toEqual([]);
  });

  it("does not trigger for two errors from one source", () => {
    const result = evaluateRepeatedWebhookFailure({
      as_of: AS_OF,
      deliveries: [
        delivery("wh-1", "stripe", "error", AS_OF_MS - HOUR),
        delivery("wh-2", "stripe", "error", AS_OF_MS - 2 * HOUR),
      ],
    });
    expect(result.state).toBe("not_triggered");
    expect(result.count).toBe(2);
  });

  it("triggers for three errors from the same source inside 24 hours", () => {
    const result = evaluateRepeatedWebhookFailure({
      as_of: AS_OF,
      deliveries: [
        delivery("wh-1", "stripe", "error", AS_OF_MS - HOUR),
        delivery("wh-2", "stripe", "error", AS_OF_MS - 2 * HOUR),
        delivery("wh-3", "stripe", "error", AS_OF_MS - 3 * HOUR),
        // Duplicate status does not count (error precedence keeps real errors).
        delivery("wh-4", "stripe", "duplicate", AS_OF_MS - 4 * HOUR),
      ],
    });
    expect(result.state).toBe("triggered");
    expect(result.count).toBe(3);
    expect(result.evidence).toHaveLength(3);
    expect(result.evidence.every((entry) => entry.label === "Failed stripe delivery")).toBe(true);
    expect(result.thresholds).toEqual({ min_errors: 3, window_hours: 24 });
  });

  it("does not add different sources together", () => {
    const result = evaluateRepeatedWebhookFailure({
      as_of: AS_OF,
      deliveries: [
        delivery("wh-1", "stripe", "error", AS_OF_MS - HOUR),
        delivery("wh-2", "retreaver", "error", AS_OF_MS - 2 * HOUR),
        delivery("wh-3", "didit", "error", AS_OF_MS - 3 * HOUR),
      ],
    });
    expect(result.state).toBe("not_triggered");
    expect(result.count).toBe(1);
  });

  it("treats an error exactly 24 hours old as outside the rolling window", () => {
    const inside = evaluateRepeatedWebhookFailure({
      as_of: AS_OF,
      deliveries: [
        delivery("wh-1", "stripe", "error", AS_OF_MS - HOUR),
        delivery("wh-2", "stripe", "error", AS_OF_MS - 12 * HOUR),
        delivery("wh-3", "stripe", "error", AS_OF_MS - 24 * HOUR + 1),
      ],
    });
    expect(inside.state).toBe("triggered");
    expect(inside.count).toBe(3);

    const outside = evaluateRepeatedWebhookFailure({
      as_of: AS_OF,
      deliveries: [
        delivery("wh-1", "stripe", "error", AS_OF_MS - HOUR),
        delivery("wh-2", "stripe", "error", AS_OF_MS - 12 * HOUR),
        delivery("wh-3", "stripe", "error", AS_OF_MS - 24 * HOUR),
      ],
    });
    expect(outside.state).toBe("not_triggered");
    expect(outside.count).toBe(2);
  });
});
