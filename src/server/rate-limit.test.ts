import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import {
  createRateLimiter,
  clientIp,
  clientIpDetails,
  _resetRateLimiterState,
} from "@/server/rate-limit";

describe("createRateLimiter", () => {
  beforeAll(() => {
    // Force the in-memory path — no Redis in unit tests.
    delete process.env.REDIS_URL;
  });

  afterEach(() => {
    _resetRateLimiterState();
    delete process.env.TRUSTED_PROXY_HEADER;
    vi.useRealTimers();
  });

  it("allows up to max requests within the window, then blocks", async () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 3 });

    expect(await limiter("ip-1")).toBe(true);
    expect(await limiter("ip-1")).toBe(true);
    expect(await limiter("ip-1")).toBe(true);
    expect(await limiter("ip-1")).toBe(false);
    expect(await limiter("ip-1")).toBe(false);
  });

  it("tracks keys independently", async () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 1 });

    expect(await limiter("ip-1")).toBe(true);
    expect(await limiter("ip-2")).toBe(true);
    expect(await limiter("ip-1")).toBe(false);
    expect(await limiter("ip-2")).toBe(false);
  });

  it("resets after the window elapses", async () => {
    vi.useFakeTimers();
    const limiter = createRateLimiter({ windowMs: 60_000, max: 1 });

    expect(await limiter("ip-1")).toBe(true);
    expect(await limiter("ip-1")).toBe(false);

    vi.advanceTimersByTime(60_001);
    expect(await limiter("ip-1")).toBe(true);
  });
});

describe("clientIp", () => {
  afterEach(() => {
    delete process.env.TRUSTED_PROXY_HEADER;
  });

  it("does not trust a forged x-forwarded-for without a trusted-proxy contract", () => {
    delete process.env.TRUSTED_PROXY_HEADER;
    const req = new Request("http://localhost", {
      headers: { "x-forwarded-for": "203.0.113.5, 10.0.0.1" },
    });

    expect(clientIp(req)).toBe("unknown");
    expect(clientIpDetails(req)).toEqual({
      ip: "unknown",
      source: "x-forwarded-for",
      trusted: false,
    });
  });

  it("accepts the validated first x-forwarded-for entry when the edge contract names it", () => {
    process.env.TRUSTED_PROXY_HEADER = "x-forwarded-for";
    const req = new Request("http://localhost", {
      headers: { "x-forwarded-for": "203.0.113.5, 10.0.0.1" },
    });

    expect(clientIp(req)).toBe("203.0.113.5");
    expect(clientIpDetails(req)).toEqual({
      ip: "203.0.113.5",
      source: "x-forwarded-for",
      trusted: true,
    });
  });

  it("treats an invalid configured proxy value as unknown and untrusted", () => {
    process.env.TRUSTED_PROXY_HEADER = "x-forwarded-for";
    const req = new Request("http://localhost", {
      headers: { "x-forwarded-for": "admin.example.com:443" },
    });

    expect(clientIp(req)).toBe("unknown");
    expect(clientIpDetails(req)).toEqual({
      ip: "unknown",
      source: "x-forwarded-for",
      trusted: false,
    });
  });

  it("falls through an empty x-forwarded-for to the trusted x-real-ip candidate", () => {
    process.env.TRUSTED_PROXY_HEADER = "x-real-ip";
    const req = new Request("http://localhost", {
      headers: { "x-forwarded-for": "   ", "x-real-ip": "198.51.100.7" },
    });

    expect(clientIp(req)).toBe("198.51.100.7");
    expect(clientIpDetails(req)).toEqual({
      ip: "198.51.100.7",
      source: "x-real-ip",
      trusted: true,
    });
  });

  it("returns unknown when no proxy header carries an address", () => {
    const req = new Request("http://localhost");
    expect(clientIp(req)).toBe("unknown");
    expect(clientIpDetails(req)).toEqual({ ip: "unknown", source: "unknown", trusted: false });
  });
});
