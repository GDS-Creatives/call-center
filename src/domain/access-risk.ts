/**
 * Phase E4 — the PURE, READ-TIME access risk model for Agent 360.
 *
 * Binding contract: docs/plans/PLAN_E4_AGENT_360_2026-12-18.md §4.
 *
 * NON-NEGOTIABLE PROPERTIES
 * -------------------------
 *  - imports no database, repository, environment, React or Next.js module;
 *  - performs no I/O;
 *  - reads no ambient clock (the evaluation instant is an explicit
 *    argument: `as_of`);
 *  - returns plain typed data, deterministic for identical input;
 *  - mutates neither its input nor any module state;
 *  - distinguishes "triggered", "not_triggered" and "unavailable".
 *
 * A signal is a REVIEW LEAD, NEVER A VERDICT. There is no risk score here,
 * and nothing in this module is ever persisted: every caller derives the
 * result at read time from the evidence it already holds.
 *
 * NO INVENTED GEOLOCATION: a changed IP is not "impossible travel". When no
 * located observation exists the impossible-travel signal is `unavailable`
 * (never "safe", never triggered by an IP change).
 */

/** Default period for new-IP occurrences, shared-device groups and the Overview strip. */
export const AGENT_360_RISK_LOOKBACK_DAYS = 30;

/** Minimum great-circle distance between consecutive located observations. */
export const IMPOSSIBLE_TRAVEL_MIN_DISTANCE_KM = 100;

/** Minimum implied speed between consecutive located observations (review heuristic). */
export const IMPOSSIBLE_TRAVEL_MIN_SPEED_KMH = 900;

/** "Several agents" for a shared device fingerprint = three distinct resolved agents. */
export const SHARED_DEVICE_MIN_DISTINCT_AGENTS = 3;

/** Failed login rows required before a known-IP success can trigger the burst signal. */
export const AUTH_BURST_MIN_FAILURES = 3;

/** Rolling window (minutes) in which the failures and the success must fit. */
export const AUTH_BURST_WINDOW_MINUTES = 15;

/** Error deliveries required for one agent/provider pair. */
export const REPEATED_WEBHOOK_FAILURE_MIN_ERRORS = 3;

/** Rolling window (hours) for repeated provider failures. */
export const REPEATED_WEBHOOK_FAILURE_WINDOW_HOURS = 24;

/** Earth radius used by the Haversine great-circle distance. */
export const EARTH_RADIUS_KM = 6371;

/**
 * The exact wording the UI must use for a new-IP occurrence: "first seen in
 * retained access evidence" — NOT "never used before" (E5's future retention
 * purge will shorten the retained baseline).
 */
export const NEW_IP_OCCURRENCE_LABEL = "First seen in retained access evidence";

export type RiskSignalName =
  | "new_ip"
  | "impossible_travel"
  | "shared_device"
  | "authentication_burst"
  | "repeated_webhook_failure";

export const RISK_SIGNAL_NAMES: readonly RiskSignalName[] = [
  "new_ip",
  "impossible_travel",
  "shared_device",
  "authentication_burst",
  "repeated_webhook_failure",
];

export type RiskSignalState = "triggered" | "not_triggered" | "unavailable";

export interface RiskSignalEvidence {
  id: string;
  occurred_at: string;
  label: string;
}

export interface RiskSignalResult {
  signal: RiskSignalName;
  state: RiskSignalState;
  /** `null` when the evidence cannot be evaluated (an unavailable signal). */
  count: number | null;
  reason: string;
  thresholds: Readonly<Record<string, number>>;
  evidence: ReadonlyArray<RiskSignalEvidence>;
}

function thresholdsOf(values: Record<string, number>): Readonly<Record<string, number>> {
  return Object.freeze({ ...values });
}

const THRESHOLDS_BY_SIGNAL: Readonly<Record<RiskSignalName, Readonly<Record<string, number>>>> = {
  new_ip: thresholdsOf({ lookback_days: AGENT_360_RISK_LOOKBACK_DAYS }),
  impossible_travel: thresholdsOf({
    min_distance_km: IMPOSSIBLE_TRAVEL_MIN_DISTANCE_KM,
    min_speed_kmh: IMPOSSIBLE_TRAVEL_MIN_SPEED_KMH,
  }),
  shared_device: thresholdsOf({
    lookback_days: AGENT_360_RISK_LOOKBACK_DAYS,
    min_distinct_agents: SHARED_DEVICE_MIN_DISTINCT_AGENTS,
  }),
  authentication_burst: thresholdsOf({
    min_failures: AUTH_BURST_MIN_FAILURES,
    window_minutes: AUTH_BURST_WINDOW_MINUTES,
  }),
  repeated_webhook_failure: thresholdsOf({
    min_errors: REPEATED_WEBHOOK_FAILURE_MIN_ERRORS,
    window_hours: REPEATED_WEBHOOK_FAILURE_WINDOW_HOURS,
  }),
};

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

function toMillis(value: string): number | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Normalise an address for comparison. IPv6 hex digits are case-insensitive,
 * so `2001:DB8::1` and `2001:db8::1` are the SAME address; an un-normalised
 * comparison would manufacture a false "new IP" (or miss a same-IP failure).
 */
function normalizeIp(ip: string): string {
  return ip.trim().toLowerCase();
}

function isKnownIp(ip: string | null | undefined): ip is string {
  if (typeof ip !== "string") return false;
  const normalised = normalizeIp(ip);
  return normalised.length > 0 && normalised !== "unknown";
}

function unavailable(
  signal: RiskSignalName,
  reason: string,
): RiskSignalResult {
  return {
    signal,
    state: "unavailable",
    count: null,
    reason,
    thresholds: THRESHOLDS_BY_SIGNAL[signal],
    evidence: [],
  };
}

function compareTimeThenId(
  a: { occurred_at: string; id: string },
  b: { occurred_at: string; id: string },
): number {
  const aMs = toMillis(a.occurred_at);
  const bMs = toMillis(b.occurred_at);
  const aTime = aMs === null ? Number.POSITIVE_INFINITY : aMs;
  const bTime = bMs === null ? Number.POSITIVE_INFINITY : bMs;
  if (aTime !== bTime) return aTime - bTime;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/* ------------------------------------------------------------------------- */
/* Rule A — New IP                                                           */
/* ------------------------------------------------------------------------- */

export interface AccessLoginObservation {
  id: string;
  occurred_at: string;
  /** The stored IP, `null` / `"unknown"` when no trusted address was recorded. */
  ip: string | null;
}

export interface NewIpRiskInput {
  /** The evaluation instant (the database transaction time). */
  as_of: string;
  /**
   * Distinct IPs used by successful logins BEFORE the lookback window — the
   * baseline is all RETAINED evidence, not limited to the 30-day lookback.
   */
  prior_ip_baseline: ReadonlyArray<string>;
  /** Successful-login rows for the agent (lookback). */
  login_successes: ReadonlyArray<AccessLoginObservation>;
}

/**
 * Rule A — a successful login whose IP is absent from the baseline of earlier
 * successful logins is a new-IP occurrence. The first observed successful-login
 * IP is therefore also a first-observed IP.
 */
export function evaluateNewIp(input: NewIpRiskInput): RiskSignalResult {
  const signal: RiskSignalName = "new_ip";
  const asOfMs = toMillis(input.as_of);
  if (asOfMs === null) return unavailable(signal, "invalid_as_of");

  const knownSuccesses = input.login_successes
    .filter((row) => isKnownIp(row.ip))
    .map((row) => ({
      id: row.id,
      occurred_at: row.occurred_at,
      ip: normalizeIp(row.ip as string),
      at: toMillis(row.occurred_at),
    }));

  // "If there is no successful login with a known IP, the state is
  // unavailable, not not_triggered."
  if (knownSuccesses.length === 0) return unavailable(signal, "no_trusted_ip");

  const sorted = [...knownSuccesses].sort(compareTimeThenId);
  const seen = new Set<string>();
  for (const ip of input.prior_ip_baseline) {
    if (isKnownIp(ip)) seen.add(normalizeIp(ip));
  }

  const windowStart = asOfMs - AGENT_360_RISK_LOOKBACK_DAYS * MS_PER_DAY;
  const occurrences: Array<{ id: string; occurred_at: string }> = [];

  for (const row of sorted) {
    // An observation after the evaluation instant is not part of this
    // snapshot and must not widen the baseline.
    if (row.at === null || row.at > asOfMs) continue;
    if (!seen.has(row.ip)) {
      // "Occurrences shown in Overview are limited to the 30-day lookback;
      // the baseline itself is all retained evidence."
      if (row.at >= windowStart) {
        occurrences.push({ id: row.id, occurred_at: row.occurred_at });
      }
      seen.add(row.ip);
    }
  }

  if (occurrences.length > 0) {
    return {
      signal,
      state: "triggered",
      count: occurrences.length,
      reason: "new_ip_first_seen_in_retained_access_evidence",
      thresholds: THRESHOLDS_BY_SIGNAL[signal],
      evidence: occurrences.map((row) => ({
        id: row.id,
        occurred_at: row.occurred_at,
        label: NEW_IP_OCCURRENCE_LABEL,
      })),
    };
  }

  return {
    signal,
    state: "not_triggered",
    count: 0,
    reason: "no_new_ip_in_lookback",
    thresholds: THRESHOLDS_BY_SIGNAL[signal],
    evidence: [],
  };
}

/* ------------------------------------------------------------------------- */
/* Rule B — Impossible travel                                                */
/* ------------------------------------------------------------------------- */

export interface LocatedObservation {
  id: string;
  occurred_at: string;
  latitude: number | null;
  longitude: number | null;
}

export interface ImpossibleTravelRiskInput {
  as_of: string;
  /** Located observations. Current E4 reality supplies none. */
  observations: ReadonlyArray<LocatedObservation>;
}

/** Great-circle distance in km between two coordinates (Earth radius 6371). */
export function haversineDistanceKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function hasValidCoordinates(observation: LocatedObservation): boolean {
  const { latitude, longitude } = observation;
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

/**
 * Rule B — consecutive located observations are evaluated in timestamp order
 * with the Haversine distance. Triggers only when the distance is at least
 * 100 km AND the implied speed is at least 900 km/h. Missing location
 * evidence is an explicit `unavailable` state, never a silent "safe".
 */
export function evaluateImpossibleTravel(
  input: ImpossibleTravelRiskInput,
): RiskSignalResult {
  const signal: RiskSignalName = "impossible_travel";
  const asOfMs = toMillis(input.as_of);
  if (asOfMs === null) return unavailable(signal, "invalid_as_of");

  // Current E4 has no geolocation field, provider or adapter: the reader
  // supplies no located observations, so this is the honest shipped state.
  if (input.observations.length === 0) {
    return unavailable(signal, "location_evidence_not_configured");
  }

  if (!input.observations.every(hasValidCoordinates)) {
    return unavailable(signal, "location_evidence_missing");
  }

  const sorted = [...input.observations]
    .filter((row) => {
      const at = toMillis(row.occurred_at);
      return at !== null && at <= asOfMs;
    })
    .sort(compareTimeThenId);

  const evidence: RiskSignalEvidence[] = [];
  let triggeringPairs = 0;

  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    const previousAt = toMillis(previous.occurred_at) as number;
    const currentAt = toMillis(current.occurred_at) as number;
    const elapsedMs = currentAt - previousAt;
    // Non-positive elapsed time makes this pair invalid, not a trigger.
    if (elapsedMs <= 0) continue;

    const distanceKm = haversineDistanceKm(
      { latitude: previous.latitude as number, longitude: previous.longitude as number },
      { latitude: current.latitude as number, longitude: current.longitude as number },
    );
    const speedKmh = distanceKm / (elapsedMs / MS_PER_HOUR);
    if (
      distanceKm < IMPOSSIBLE_TRAVEL_MIN_DISTANCE_KM ||
      speedKmh < IMPOSSIBLE_TRAVEL_MIN_SPEED_KMH
    ) {
      continue;
    }

    triggeringPairs += 1;
    const minutes = Math.round((elapsedMs / MS_PER_MINUTE) * 10) / 10;
    evidence.push({
      id: current.id,
      occurred_at: current.occurred_at,
      label: `${previous.id} -> ${current.id}: ${Math.round(distanceKm)} km in ${minutes} min`,
    });
  }

  if (triggeringPairs > 0) {
    return {
      signal,
      state: "triggered",
      count: triggeringPairs,
      reason: "impossible_travel_threshold_reached",
      thresholds: THRESHOLDS_BY_SIGNAL[signal],
      evidence,
    };
  }

  return {
    signal,
    state: "not_triggered",
    count: 0,
    reason: "no_impossible_travel_pair",
    thresholds: THRESHOLDS_BY_SIGNAL[signal],
    evidence: [],
  };
}

/* ------------------------------------------------------------------------- */
/* Rule C — Shared device                                                    */
/* ------------------------------------------------------------------------- */

export interface SharedDeviceGroup {
  /** The stored HMAC device fingerprint. */
  fingerprint: string;
  /** Distinct RESOLVED agents using this fingerprint in the lookback. */
  agent_ids: ReadonlyArray<string>;
  /** Latest observation of this fingerprint in the lookback (evidence time). */
  last_seen_at?: string | null;
}

export interface SharedDeviceRiskInput {
  as_of: string;
  target_agent_id: string;
  /** True only when the server's DEVICE_FINGERPRINT_SECRET is configured. */
  fingerprint_secret_configured: boolean;
  groups: ReadonlyArray<SharedDeviceGroup>;
}

/**
 * Rule C — a fingerprint group contains the target agent plus distinct
 * resolved agents using the same non-null fingerprint in the 30-day lookback.
 * Three or more distinct agents triggers the REVIEW signal; two is not
 * inflated. Missing fingerprint configuration is `unavailable`, never "safe".
 */
export function evaluateSharedDevice(input: SharedDeviceRiskInput): RiskSignalResult {
  const signal: RiskSignalName = "shared_device";
  const asOfMs = toMillis(input.as_of);
  if (asOfMs === null) return unavailable(signal, "invalid_as_of");

  if (!input.fingerprint_secret_configured) {
    return unavailable(signal, "device_fingerprint_not_configured");
  }

  const triggering: Array<{
    fingerprint: string;
    distinctAgents: number;
    occurredAt: string;
  }> = [];

  for (const group of input.groups) {
    if (typeof group.fingerprint !== "string" || group.fingerprint.length === 0) continue;
    const distinct = new Set<string>();
    for (const agentId of group.agent_ids) {
      if (typeof agentId === "string" && agentId.length > 0) distinct.add(agentId);
    }
    if (!distinct.has(input.target_agent_id)) continue;
    if (distinct.size < SHARED_DEVICE_MIN_DISTINCT_AGENTS) continue;
    const seenAt = group.last_seen_at ? toMillis(group.last_seen_at) : null;
    triggering.push({
      fingerprint: group.fingerprint,
      distinctAgents: distinct.size,
      occurredAt:
        group.last_seen_at && seenAt !== null ? group.last_seen_at : input.as_of,
    });
  }

  if (triggering.length > 0) {
    triggering.sort((a, b) => (a.fingerprint < b.fingerprint ? -1 : a.fingerprint > b.fingerprint ? 1 : 0));
    return {
      signal,
      state: "triggered",
      count: Math.max(...triggering.map((group) => group.distinctAgents)),
      reason: "shared_device_threshold_reached",
      thresholds: THRESHOLDS_BY_SIGNAL[signal],
      evidence: triggering.map((group) => ({
        id: group.fingerprint,
        occurred_at: group.occurredAt,
        label: `${group.distinctAgents} distinct resolved agents share this fingerprint — review signal, not proof of sharing`,
      })),
    };
  }

  return {
    signal,
    state: "not_triggered",
    count: 0,
    reason: "no_matching_device_group",
    thresholds: THRESHOLDS_BY_SIGNAL[signal],
    evidence: [],
  };
}

/* ------------------------------------------------------------------------- */
/* Rule D — Authentication burst                                             */
/* ------------------------------------------------------------------------- */

export interface AuthFailureObservation {
  id: string;
  occurred_at: string;
  ip: string | null;
}

export interface AuthenticationBurstRiskInput {
  as_of: string;
  login_successes: ReadonlyArray<AccessLoginObservation>;
  /** Same-IP failure rows. Failed logins are NOT identity-attributed. */
  login_failures: ReadonlyArray<AuthFailureObservation>;
}

/**
 * Rule D — a successful login with a known IP is evaluated against the
 * `login_failure` rows from the SAME IP in the 15 minutes strictly before it.
 * Three or more failures trigger. Failed-login rows are not identity-attributed
 * (the auth writer does not guess an actor from a submitted email), so the
 * correlation is by known IP and is labelled as such.
 */
export function evaluateAuthenticationBurst(
  input: AuthenticationBurstRiskInput,
): RiskSignalResult {
  const signal: RiskSignalName = "authentication_burst";
  const asOfMs = toMillis(input.as_of);
  if (asOfMs === null) return unavailable(signal, "invalid_as_of");

  const knownSuccesses = input.login_successes
    .filter((row) => isKnownIp(row.ip))
    .map((row) => ({
      id: row.id,
      occurred_at: row.occurred_at,
      ip: normalizeIp(row.ip as string),
      at: toMillis(row.occurred_at),
    }));
  if (knownSuccesses.length === 0) return unavailable(signal, "no_trusted_ip");

  const failures = input.login_failures
    .filter((row) => isKnownIp(row.ip))
    .map((row) => ({
      id: row.id,
      occurred_at: row.occurred_at,
      ip: normalizeIp(row.ip as string),
      at: toMillis(row.occurred_at),
    }))
    .filter((row) => row.at !== null && (row.at as number) <= asOfMs);

  const sortedSuccesses = [...knownSuccesses].sort(compareTimeThenId);
  const windowMs = AUTH_BURST_WINDOW_MINUTES * MS_PER_MINUTE;

  let maxFailures = 0;
  const evidence: RiskSignalEvidence[] = [];
  const seenFailureIds = new Set<string>();
  let triggered = false;

  for (const success of sortedSuccesses) {
    if (success.at === null || success.at > asOfMs) continue;
    const successAt = success.at;
    const lowerBound = successAt - windowMs;
    const matched = failures
      .filter((failure) => {
        if (failure.ip !== success.ip) return false;
        const at = failure.at as number;
        // "in the 15 minutes strictly before that success": a failure at
        // exactly 15 minutes before is inside the window; a failure at the
        // same timestamp is not "strictly before".
        return at >= lowerBound && at < successAt;
      })
      .sort(compareTimeThenId);

    if (matched.length > maxFailures) maxFailures = matched.length;
    if (matched.length < AUTH_BURST_MIN_FAILURES) continue;

    triggered = true;
    evidence.push({
      id: success.id,
      occurred_at: success.occurred_at,
      label: `${matched.length} failed logins from the same IP in the ${AUTH_BURST_WINDOW_MINUTES} minutes before this success — same-IP correlation`,
    });
    for (const failure of matched) {
      if (seenFailureIds.has(failure.id)) continue;
      seenFailureIds.add(failure.id);
      evidence.push({
        id: failure.id,
        occurred_at: failure.occurred_at,
        label: "Failed login from the same IP",
      });
    }
  }

  if (triggered) {
    return {
      signal,
      state: "triggered",
      count: maxFailures,
      reason: "authentication_burst_threshold_reached",
      thresholds: THRESHOLDS_BY_SIGNAL[signal],
      evidence,
    };
  }

  return {
    signal,
    state: "not_triggered",
    count: maxFailures,
    reason: "no_authentication_burst",
    thresholds: THRESHOLDS_BY_SIGNAL[signal],
    evidence: [],
  };
}

/* ------------------------------------------------------------------------- */
/* Rule E — Repeated webhook failure                                         */
/* ------------------------------------------------------------------------- */

export interface WebhookDeliveryObservation {
  id: string;
  source: string;
  occurred_at: string;
  /** `ok` | `error` | `ignored` | `duplicate` (status precedence: error wins). */
  status: string;
}

export interface RepeatedWebhookFailureRiskInput {
  as_of: string;
  /** Agent-attributed webhook deliveries. Only `status = 'error'` counts. */
  deliveries: ReadonlyArray<WebhookDeliveryObservation>;
}

/**
 * Rule E — three or more `error` deliveries for the same agent and provider
 * `source` inside 24 hours trigger the signal. `ok`, `ignored` and `duplicate`
 * rows do not count. No agent-attributed error rows is `not_triggered` (never
 * "the account is healthy").
 */
export function evaluateRepeatedWebhookFailure(
  input: RepeatedWebhookFailureRiskInput,
): RiskSignalResult {
  const signal: RiskSignalName = "repeated_webhook_failure";
  const asOfMs = toMillis(input.as_of);
  if (asOfMs === null) return unavailable(signal, "invalid_as_of");

  const windowMs = REPEATED_WEBHOOK_FAILURE_WINDOW_HOURS * MS_PER_HOUR;
  const windowStart = asOfMs - windowMs;

  const bySource = new Map<
    string,
    Array<{ id: string; occurred_at: string; at: number }>
  >();

  for (const delivery of input.deliveries) {
    if (delivery.status !== "error") continue;
    if (typeof delivery.source !== "string" || delivery.source.length === 0) continue;
    const at = toMillis(delivery.occurred_at);
    if (at === null) continue;
    // "inside 24 hours" — the rolling window is (as_of - 24h, as_of].
    if (at <= windowStart || at > asOfMs) continue;
    const list = bySource.get(delivery.source) ?? [];
    list.push({ id: delivery.id, occurred_at: delivery.occurred_at, at });
    bySource.set(delivery.source, list);
  }

  let maxErrors = 0;
  const triggeringSources: string[] = [];
  for (const [source, errors] of bySource) {
    if (errors.length > maxErrors) maxErrors = errors.length;
    if (errors.length >= REPEATED_WEBHOOK_FAILURE_MIN_ERRORS) triggeringSources.push(source);
  }

  if (triggeringSources.length > 0) {
    triggeringSources.sort();
    const evidence: RiskSignalEvidence[] = [];
    for (const source of triggeringSources) {
      const errors = [...(bySource.get(source) ?? [])].sort(compareTimeThenId);
      for (const error of errors) {
        evidence.push({
          id: error.id,
          occurred_at: error.occurred_at,
          label: `Failed ${source} delivery`,
        });
      }
    }
    return {
      signal,
      state: "triggered",
      count: maxErrors,
      reason: "repeated_webhook_failure_threshold_reached",
      thresholds: THRESHOLDS_BY_SIGNAL[signal],
      evidence,
    };
  }

  return {
    signal,
    state: "not_triggered",
    count: maxErrors,
    reason: "no_agent_attributed_failed_deliveries_24h",
    thresholds: THRESHOLDS_BY_SIGNAL[signal],
    evidence: [],
  };
}

/* ------------------------------------------------------------------------- */
/* The combined snapshot evaluation                                          */
/* ------------------------------------------------------------------------- */

export interface AccessRiskInput {
  as_of: string;
  target_agent_id: string;
  new_ip: {
    prior_ip_baseline: ReadonlyArray<string>;
    login_successes: ReadonlyArray<AccessLoginObservation>;
  };
  /** No geolocation exists in E4 today: the reader supplies none. */
  located_observations: ReadonlyArray<LocatedObservation>;
  shared_device: {
    fingerprint_secret_configured: boolean;
    groups: ReadonlyArray<SharedDeviceGroup>;
  };
  authentication_burst: {
    login_successes: ReadonlyArray<AccessLoginObservation>;
    login_failures: ReadonlyArray<AuthFailureObservation>;
  };
  repeated_webhook_failure: {
    deliveries: ReadonlyArray<WebhookDeliveryObservation>;
  };
}

/** Evaluate all five pure rules against ONE evidence snapshot and ONE `as_of`. */
export function evaluateAccessRisk(input: AccessRiskInput): RiskSignalResult[] {
  return [
    evaluateNewIp({
      as_of: input.as_of,
      prior_ip_baseline: input.new_ip.prior_ip_baseline,
      login_successes: input.new_ip.login_successes,
    }),
    evaluateImpossibleTravel({
      as_of: input.as_of,
      observations: input.located_observations,
    }),
    evaluateSharedDevice({
      as_of: input.as_of,
      target_agent_id: input.target_agent_id,
      fingerprint_secret_configured: input.shared_device.fingerprint_secret_configured,
      groups: input.shared_device.groups,
    }),
    evaluateAuthenticationBurst({
      as_of: input.as_of,
      login_successes: input.authentication_burst.login_successes,
      login_failures: input.authentication_burst.login_failures,
    }),
    evaluateRepeatedWebhookFailure({
      as_of: input.as_of,
      deliveries: input.repeated_webhook_failure.deliveries,
    }),
  ];
}

/**
 * Fail-closed result set for a risk read that itself failed: every signal is
 * `unavailable` with the given reason. Nothing is marked "safe".
 */
export function unavailableRiskSignals(reason: string): RiskSignalResult[] {
  return RISK_SIGNAL_NAMES.map((signal) => unavailable(signal, reason));
}
