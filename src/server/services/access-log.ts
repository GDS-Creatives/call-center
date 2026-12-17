import crypto from "node:crypto";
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
   * An optional raw device fingerprint. It is hashed before persistence and
   * is never written to the evidence row.
   */
  deviceFingerprint?: string | null;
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

/** Hash a raw device fingerprint before it can reach the evidence table. */
export function hashDeviceFingerprint(raw: string): string {
  return crypto.createHash("sha256").update(raw.trim(), "utf8").digest("hex");
}

/**
 * Derive a coarse browser fingerprint when the call site has no stronger
 * device identifier. Only a hash is returned; the source headers are never
 * used as a fingerprint value.
 */
export function deviceFingerprintFromHeaders(headers: Headers): string | null {
  const source = [
    headers.get("user-agent") ?? "",
    headers.get("accept-language") ?? "",
    headers.get("sec-ch-ua-platform") ?? "",
  ]
    .map((part) => part.trim().toLowerCase())
    .join("\n");

  if (!source.trim()) return null;
  return hashDeviceFingerprint(source);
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
  const rawFingerprint = input.deviceFingerprint?.trim() || "";
  const deviceFingerprint = rawFingerprint
    ? hashDeviceFingerprint(rawFingerprint)
    : deviceFingerprintFromHeaders(input.request.headers);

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
