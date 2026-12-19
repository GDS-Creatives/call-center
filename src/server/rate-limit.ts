import { createClient, type RedisClientType } from "redis";
import { isIP } from "node:net";

/**
 * Fixed-window rate limiter with a Redis backend for multi-instance
 * deployments (roadmap 2.11). Falls back to the in-memory limiter whenever
 * REDIS_URL is not set or Redis is unreachable — behavior degrades to
 * per-process throttling instead of failing requests.
 */

const memoryBuckets = new Map<string, { count: number; resetAt: number }>();

function memoryLimit(key: string, windowMs: number, max: number): boolean {
  const now = Date.now();
  if (memoryBuckets.size > 10_000) {
    for (const [k, b] of memoryBuckets) {
      if (b.resetAt <= now) memoryBuckets.delete(k);
    }
  }
  const bucket = memoryBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    memoryBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= max) return false;
  bucket.count += 1;
  return true;
}

let redis: RedisClientType | null = null;
let redisFailed = false;

async function getRedis(): Promise<RedisClientType | null> {
  const url = process.env.REDIS_URL;
  if (!url || redisFailed) return null;
  if (redis) return redis;
  try {
    redis = createClient({ url });
    redis.on("error", () => {
      // Connection issues degrade to the in-memory limiter.
      redisFailed = true;
    });
    await redis.connect();
    return redis;
  } catch {
    redisFailed = true;
    redis = null;
    return null;
  }
}

export interface RateLimiter {
  (key: string): Promise<boolean>;
}

export function createRateLimiter(options: { windowMs: number; max: number }): RateLimiter {
  let namespace = Math.random().toString(36).slice(2, 8);

  return async (key: string): Promise<boolean> => {
    try {
      const client = await getRedis();
      if (client?.isReady) {
        const windowSec = Math.ceil(options.windowMs / 1000);
        const redisKey = `rl:${namespace}:${key}:${Math.floor(Date.now() / (windowSec * 1000))}`;
        const count = await client.incr(redisKey);
        if (count === 1) await client.expire(redisKey, windowSec);
        return count <= options.max;
      }
    } catch {
      redisFailed = true; // degrade to memory for subsequent calls
    }
    return memoryLimit(key, options.windowMs, options.max);
  };
}

export type ClientIpSource = "x-forwarded-for" | "x-real-ip" | "unknown";

export interface ClientIpDetails {
  /** A validated IPv4/IPv6 address, or `unknown`. */
  ip: string;
  /** The first non-empty candidate header, even when its value was ignored. */
  source: ClientIpSource;
  /** True only when the configured trusted-proxy contract validated an address. */
  trusted: boolean;
}

type ClientIpCandidate = {
  source: Exclude<ClientIpSource, "unknown">;
  value: string | null;
};

function firstNonEmptyHeaderValue(request: Request, header: string): string | null {
  const raw = request.headers.get(header);
  if (raw === null) return null;
  const value = header === "x-forwarded-for" ? raw.split(",")[0] : raw;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function clientIpCandidates(request: Request): ClientIpCandidate[] {
  return [
    {
      source: "x-forwarded-for",
      value: firstNonEmptyHeaderValue(request, "x-forwarded-for"),
    },
    {
      source: "x-real-ip",
      value: firstNonEmptyHeaderValue(request, "x-real-ip"),
    },
  ];
}

/**
 * Resolve the request IP under an explicit trusted-proxy contract.
 *
 * `TRUSTED_PROXY_HEADER` names the ONE request header whose value the
 * deployment's edge overwrites (for example `x-forwarded-for`). Until that
 * contract is configured, proxy headers are ignored: a directly-connected
 * client could otherwise forge the address that the audit trail records.
 *
 * The returned address is therefore only as trustworthy as the configured
 * proxy. It is validated with `node:net`'s `isIP`, so a hostname, a port,
 * whitespace junk, or any other non-IP value is never recorded as an IP.
 * The source is still returned when the value was ignored, so the audit
 * trail can distinguish "no proxy header" from "an untrusted header was
 * present".
 *
 * THE CONFIGURED HEADER WINS. The candidate whose source IS the configured
 * header is preferred over any other candidate that happens to be present.
 * Otherwise a request carrying BOTH `x-forwarded-for` (unconfigured) and
 * `x-real-ip` (configured) would resolve to the unconfigured one and the
 * evidence would be lost — never forged, just missing. When the configured
 * header is absent the fallback is unchanged: the first non-empty candidate
 * is reported as an UNTRUSTED source, so the trail can show that an
 * unconfigured header was present.
 */
export function clientIpDetails(request: Request): ClientIpDetails {
  const candidates = clientIpCandidates(request);
  const trustedHeader = process.env.TRUSTED_PROXY_HEADER?.trim().toLowerCase() ?? "";

  const configured = trustedHeader
    ? candidates.find((entry) => entry.source === trustedHeader && entry.value !== null)
    : undefined;
  const candidate = configured ?? candidates.find((entry) => entry.value !== null);

  if (!candidate) return { ip: "unknown", source: "unknown", trusted: false };
  if (trustedHeader !== candidate.source) {
    return { ip: "unknown", source: candidate.source, trusted: false };
  }

  const value = candidate.value!;
  if (isIP(value) === 0) {
    // The configured header was selected, but it did not contain an address.
    // Trust describes a VALIDATED address, never a header attempt, so an
    // invalid value can never be persisted as trusted evidence with a NULL
    // address. The source still records which header was attempted.
    return { ip: "unknown", source: candidate.source, trusted: false };
  }
  return { ip: value, source: candidate.source, trusted: true };
}

/**
 * The validated request IP, or `unknown` when the trusted-proxy contract is
 * absent or the header does not contain a valid IP.
 */
export function clientIp(request: Request): string {
  return clientIpDetails(request).ip;
}

/** WHICH header supplied (or attempted to supply) the request IP. */
export function clientIpSource(request: Request): ClientIpSource {
  return clientIpDetails(request).source;
}

/**
 * Clears module-level limiter state (Redis client + memory buckets).
 * For tests only.
 */
export function _resetRateLimiterState(): void {
  const r = redis as unknown as { disconnect?: () => Promise<void> } | null;
  if (r?.disconnect) void r.disconnect().catch(() => {});
  redis = null;
  redisFailed = false;
  memoryBuckets.clear();
}
