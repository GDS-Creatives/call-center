import crypto from "node:crypto";
import { after } from "next/server";
import { clientIpDetails } from "@/server/rate-limit";
import {
  appendAccessLog,
  type AccessLogRow,
} from "@/server/repositories/access-logs";

/**
 * The complete, controlled access-event vocabulary.
 *
 * These are evidence categories, not free-text messages. Keeping the set
 * closed at both the TypeScript and database layers prevents a caller from
 * smuggling arbitrary text into the audit trail.
 */
export const ACCESS_EVENTS = [
  "request",
  "login_success",
  "login_failure",
  "logout",
  "session_revoked",
  "password_reset",
  "signup",
] as const;

export type AccessEvent = (typeof ACCESS_EVENTS)[number];

const accessEventSet = new Set<string>(ACCESS_EVENTS);

export function isAccessEvent(value: unknown): value is AccessEvent {
  return typeof value === "string" && accessEventSet.has(value);
}

export interface AccessActor {
  userId: string | null;
  membershipId: string | null;
  agentId: string | null;
  agencyId: string | null;
  sessionId: string | null;
}

/**
 * The actor fields AuthContext actually exposes.
 *
 * AuthContext has no agent id, so this helper never invents one or performs
 * a lookup. An access row can therefore be attributed to the authenticated
 * user, membership and agency without guessing which agent profile the user
 * operates.
 */
export interface AccessActorContext {
  user?: { id: string } | null;
  membership?: { id: string; agency_id: string } | null;
  session?: { id: string } | null;
  agencyId?: string | null;
}

export function accessActorFromContext(context: AccessActorContext): AccessActor {
  return {
    userId: context.user?.id ?? null,
    membershipId: context.membership?.id ?? null,
    agentId: null,
    agencyId: context.agencyId ?? context.membership?.agency_id ?? null,
    sessionId: context.session?.id ?? null,
  };
}

export interface LogAccessInput {
  /** The original request. The IP is always resolved from this request. */
  request: Request;
  event: AccessEvent;
  actor?: Partial<AccessActor>;
  /** The final response status, when the call site knows it. */
  status?: number | null;
  /** The final response duration in milliseconds, when the call site knows it. */
  durationMs?: number | null;
  /**
   * An optional first-party device id (the raw cookie value). It is HMACed
   * before persistence; the raw value is never written to the evidence row.
   */
  deviceId?: string | null;
}

const STATIC_ASSET_EXTENSION =
  /\.(?:avif|css|eot|gif|ico|jpe?g|js|mjs|map|mp3|mp4|pdf|png|svg|txt|ttf|wav|webm|webp|woff2?|xml)$/i;

/** Static assets are navigation noise, not access evidence. */
export function isStaticAssetPath(pathname: string): boolean {
  return (
    pathname.startsWith("/_next/") ||
    pathname === "/favicon.ico" ||
    pathname.startsWith("/favicon.") ||
    STATIC_ASSET_EXTENSION.test(pathname)
  );
}

/**
 * THE FIRST-PARTY DEVICE IDENTIFIER.
 *
 * The cookie holds 128 bits of cryptographic randomness that WE generate and
 * the browser keeps. It is not derived from the request, so it cannot be
 * guessed, enumerated or reconstructed from what the browser happens to
 * advertise.
 */
export const DEVICE_ID_COOKIE = "cc_device_id";

/** 32 hex characters = 128 bits. Anything else is not one of ours. */
const DEVICE_ID_PATTERN = /^[0-9a-f]{32}$/;

/** A fresh device identifier for a browser we have not seen before. */
export function newDeviceId(): string {
  return crypto.randomBytes(16).toString("hex");
}

/** The device id carried by the request, when it is one of ours. */
export function deviceIdFromRequest(request: Request): string | null {
  const cookie = request.headers.get("cookie");
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (name !== DEVICE_ID_COOKIE) continue;
    const value = decodeURIComponent(part.slice(index + 1).trim()).toLowerCase();
    return DEVICE_ID_PATTERN.test(value) ? value : null;
  }
  return null;
}

/**
 * The HMAC key for the device fingerprint.
 *
 * `DEVICE_FINGERPRINT_SECRET` is a SERVER secret — it never leaves the
 * server, and it is what makes the stored value useless to anyone who
 * obtains a copy of the evidence table.
 */
function deviceFingerprintSecret(): string | null {
  const secret = process.env.DEVICE_FINGERPRINT_SECRET?.trim();
  return secret && secret.length >= 16 ? secret : null;
}

/**
 * Whether the stored device fingerprint can exist at all.
 *
 * Agent 360's shared-device risk signal must be `unavailable` (not "safe")
 * while the server secret is missing — the writer stores NO fingerprint in
 * that case. This is the SAME check the writer uses, exported so the risk
 * read cannot drift from it.
 */
export function deviceFingerprintConfigured(): boolean {
  return deviceFingerprintSecret() !== null;
}

let warnedAboutMissingSecret = false;

/**
 * The stored device fingerprint: an HMAC of the first-party device id.
 *
 * WHY AN HMAC AND NOT A HASH
 * --------------------------
 * A plain hash of a high-entropy id would still be a stable, globally
 * correlatable identifier: anyone holding a copy of the evidence table could
 * group every row that came from the same browser. An HMAC with a server
 * secret makes the stored value meaningless outside this deployment.
 *
 * WHY THE HEADER-DERIVED FINGERPRINT IS GONE
 * -------------------------------------------
 * An earlier version hashed `user-agent` + `accept-language` +
 * `sec-ch-ua-platform`. That is a COHORT identifier, not a device
 * identifier: every Chrome-on-Windows English browser produces the same
 * value, so "the same fingerprint across several agents" would have flagged
 * ordinary unrelated users as sharing a device. It was also unsalted, so the
 * small input space was enumerable by dictionary attack. The header-derived
 * value is therefore NOT stored. The raw user agent is still recorded in its
 * own column, so a human reviewer can see the browser profile without the
 * table carrying a machine-wide pseudo-identifier.
 *
 * WHEN THE SECRET IS MISSING
 * --------------------------
 * No fingerprint is stored at all. A wrong fingerprint is worse than none:
 * it would make E4's shared-device signal fire on unrelated users. The
 * warning is emitted once so the misconfiguration is visible.
 */
export function deviceFingerprintFor(deviceId: string | null): string | null {
  if (!deviceId) return null;
  const secret = deviceFingerprintSecret();
  if (!secret) {
    if (!warnedAboutMissingSecret) {
      warnedAboutMissingSecret = true;
      console.warn(
        "[access-log] DEVICE_FINGERPRINT_SECRET is not configured — no device fingerprint is stored. " +
          "The shared-device signal stays OFF until a server secret is set.",
      );
    }
    return null;
  }
  return crypto.createHmac("sha256", secret).update(deviceId.trim().toLowerCase()).digest("hex");
}

/**
 * The fingerprint for a request: the HMAC of its first-party device id.
 *
 * An explicit `deviceId` wins over the cookie (a caller that already knows
 * the device id does not need to re-read it).
 */
export function deviceFingerprintForRequest(
  request: Request,
  explicitDeviceId?: string | null,
): string | null {
  const deviceId = explicitDeviceId?.trim() || deviceIdFromRequest(request) || null;
  return deviceFingerprintFor(deviceId);
}

function requestPath(request: Request): string {
  return new URL(request.url).pathname;
}

/**
 * Fire-and-forget evidence write with a VISIBLE failure.
 *
 * The write must never delay or fail the request it describes — so it is not
 * awaited and the rejection is caught. But a silently swallowed failure is
 * exactly how logging stops without anyone noticing: a missing monthly
 * partition, a database outage, a schema skew. The warning is the difference
 * between "the log centre is empty" and "the log pipeline is broken".
 *
 * This is the ONLY function the production call sites should use.
 */
export function logAccessInBackground(input: LogAccessInput): void {
  void logAccess(input).catch((error) => {
    console.warn("[access-log] evidence write failed:", String(error).slice(0, 200));
  });
}

/**
 * Schedule the evidence write so it runs AFTER the response is sent.
 *
 * Next.js 16 documents two lifecycle hooks for exactly this: `after()` in
 * Route Handlers and `event.waitUntil()` in the Proxy. A DETACHED PROMISE
 * is not enough — on a serverless runtime the invocation can be frozen the
 * moment the response completes, so the write would be dropped half the
 * time.
 *
 * `after()` throws when it is called outside a request scope (a unit test, a
 * script, a worker). The fallback keeps the evidence attempted rather than
 * turning the logging into a crash — and the failure stays visible.
 */
export function scheduleAccessLog(input: LogAccessInput): void {
  const work = () =>
    logAccess(input).catch((error) => {
      console.warn("[access-log] evidence write failed:", String(error).slice(0, 200));
    });

  try {
    after(work);
  } catch {
    // Outside a Next request scope: fall back to a detached promise.
    void work();
  }
}

/**
 * Write one access-evidence row.
 *
 * This function is intentionally asynchronous, but every production call site
 * must invoke it through `logAccessInBackground()`: evidence must never delay
 * or fail the request it describes.
 */
export async function logAccess(input: LogAccessInput): Promise<AccessLogRow | null> {
  if (!isAccessEvent(input.event)) {
    throw new Error(`Unsupported access event: ${String(input.event)}`);
  }

  const path = requestPath(input.request);
  if (isStaticAssetPath(path)) return null;

  // This is the one IP resolver. It trusts only the configured proxy header;
  // a caller-supplied body, query value or arbitrary header can never become
  // the recorded address.
  const ipDetails = clientIpDetails(input.request);
  const resolvedIp = ipDetails.ip === "unknown" ? null : ipDetails.ip;
  const ipTrusted = ipDetails.trusted && resolvedIp !== null;

  const actor = input.actor ?? {};
  const deviceFingerprint = deviceFingerprintForRequest(input.request, input.deviceId);

  return appendAccessLog({
    userId: actor.userId ?? null,
    membershipId: actor.membershipId ?? null,
    agentId: actor.agentId ?? null,
    agencyId: actor.agencyId ?? null,
    sessionId: actor.sessionId ?? null,
    event: input.event,
    method: input.request.method.toUpperCase(),
    path,
    status: input.status ?? null,
    durationMs: input.durationMs ?? null,
    ip: resolvedIp,
    ipSource: ipDetails.source,
    ipTrusted,
    userAgent: input.request.headers.get("user-agent"),
    deviceFingerprint,
    requestId: input.request.headers.get("x-request-id")?.trim() || crypto.randomUUID(),
  });
}
