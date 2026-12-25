import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import type { NextFetchEvent } from "next/server";

const appendAccessLogMock = vi.hoisted(() => vi.fn());
const queryOneMock = vi.hoisted(() => vi.fn());
const getSessionMock = vi.hoisted(() => vi.fn());
const authPostMock = vi.hoisted(() => vi.fn());
const afterMock = vi.hoisted(() =>
  vi.fn((callback: () => unknown) => {
    void callback();
  }),
);
const limiterMock = vi.hoisted(() => vi.fn(async () => true));

vi.mock("@/server/repositories/access-logs", () => ({
  appendAccessLog: appendAccessLogMock,
}));

vi.mock("@/server/db", () => ({
  query: vi.fn(),
  queryOne: queryOneMock,
  transaction: vi.fn(),
}));

vi.mock("@/server/auth", () => ({
  auth: {
    handler: {},
    api: { getSession: getSessionMock },
  },
  authConfigurationPresent: true,
}));

vi.mock("better-auth/next-js", () => ({
  toNextJsHandler: () => ({
    GET: vi.fn(),
    POST: authPostMock,
  }),
}));

// `after()` is the Next.js 16 lifecycle hook for work that runs after the
// response. It is mocked so the tests can assert it is USED (and can make
// it throw, to exercise the out-of-scope fallback).
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: afterMock };
});

// The service uses the real clientIpDetails resolver. Only the rate limiter
// constructor is replaced so importing the auth route does not need Redis.
vi.mock("@/server/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/rate-limit")>();
  return {
    ...actual,
    createRateLimiter: () => limiterMock,
  };
});

import { apiHandler, clearAuthCache } from "@/server/api-utils";
import { AppError } from "@/server/errors";
import { POST as authPost } from "@/app/api/auth/[...all]/route";
import { proxy } from "@/proxy";
import {
  ACCESS_EVENTS,
  accessActorFromContext,
  deviceFingerprintFor,
  deviceFingerprintForRequest,
  deviceIdFromRequest,
  isAccessEvent,
  logAccess,
  newDeviceId,
  scheduleAccessLog,
  type LogAccessInput,
} from "./access-log";

function accessRow(input: Record<string, unknown>) {
  return {
    id: "access-1",
    created_at: "2026-12-17T10:00:00.000Z",
    user_id: input.userId ?? null,
    membership_id: input.membershipId ?? null,
    agent_id: input.agentId ?? null,
    agency_id: input.agencyId ?? null,
    session_id: input.sessionId ?? null,
    event: input.event,
    method: input.method ?? null,
    path: input.path ?? null,
    status: input.status ?? null,
    duration_ms: input.durationMs ?? null,
    ip: input.ip ?? "unknown",
    ip_source: input.ipSource ?? null,
    ip_trusted: input.ipTrusted ?? false,
    user_agent: input.userAgent ?? null,
    device_fingerprint: input.deviceFingerprint ?? null,
    request_id: input.requestId ?? null,
  };
}

async function within<T>(promise: Promise<T>, milliseconds = 250): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`The request blocked for more than ${milliseconds}ms`)),
          milliseconds,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * A NextFetchEvent-shaped object with a recorded waitUntil.
 *
 * Only `waitUntil` matters to the proxy: the other members of the real event
 * are Next.js internals that the proxy never touches.
 */
function fetchEvent(): NextFetchEvent & { waitUntil: ReturnType<typeof vi.fn> } {
  const waitUntil = vi.fn();
  return { waitUntil } as unknown as NextFetchEvent & { waitUntil: ReturnType<typeof vi.fn> };
}

beforeEach(() => {
  vi.clearAllMocks();
  clearAuthCache();

  process.env.TRUSTED_PROXY_HEADER = "x-forwarded-for";
  process.env.DEVICE_FINGERPRINT_SECRET = "test-device-secret-0123456789";
  afterMock.mockImplementation((callback: () => unknown) => {
    void callback();
  });
  limiterMock.mockResolvedValue(true);

  appendAccessLogMock.mockImplementation(async (input: Record<string, unknown>) => accessRow(input));

  getSessionMock.mockResolvedValue({
    user: { id: "user-1", email: "admin@example.com", name: "Admin" },
    session: { id: "session-1" },
  });

  queryOneMock.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM app.memberships")) {
      return { id: "membership-1", agency_id: "agency-1", role: "admin" };
    }
    if (sql.includes('FROM "user"')) return { role: "admin" };
    if (sql.includes("FROM app.agencies")) return null;
    return null;
  });

  authPostMock.mockResolvedValue(
    Response.json({ user: { id: "user-42" } }, { status: 200 }),
  );
});

describe("access evidence — IP provenance", () => {
  it("records the address resolved by clientIpDetails and ignores a caller-supplied address", async () => {
    const request = new Request("https://coveragecalls.com/api/v1/example", {
      headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" },
    });

    await logAccess({
      request,
      event: "request",
      // A forged field is deliberately supplied at runtime. The writer's
      // input contract does not contain an IP field, and the value must be
      // ignored even when JavaScript bypasses that contract.
      ip: "198.51.100.77",
    } as unknown as LogAccessInput);

    expect(appendAccessLogMock).toHaveBeenCalledTimes(1);
    expect(appendAccessLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        ip: "203.0.113.9",
        ipSource: "x-forwarded-for",
        ipTrusted: true,
      }),
    );
    expect(JSON.stringify(appendAccessLogMock.mock.calls[0][0])).not.toContain("198.51.100.77");
  });

  it("records an untrusted address as unknown with ip_trusted false", async () => {
    delete process.env.TRUSTED_PROXY_HEADER;
    const request = new Request("https://coveragecalls.com/login", {
      headers: { "x-forwarded-for": "198.51.100.77" },
    });

    const row = await logAccess({ request, event: "login_failure" });

    expect(appendAccessLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        ip: null,
        ipSource: "x-forwarded-for",
        ipTrusted: false,
      }),
    );
    // The inet column is NULL in Postgres; application readers see the
    // explicit value "unknown" rather than mistaking NULL for a real address.
    expect(row?.ip).toBe("unknown");
  });

  it("records a missing address as unknown", async () => {
    const request = new Request("https://coveragecalls.com/login");

    await logAccess({ request, event: "login_failure" });

    expect(appendAccessLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        ip: null,
        ipSource: "unknown",
        ipTrusted: false,
      }),
    );
  });

  it("prefers the CONFIGURED trusted header even when another header comes first", async () => {
    // The configured header is the one the edge overwrites. If it is present
    // and valid, the evidence must use it — choosing the other header first
    // would lose the address (never forge it, just lose it).
    process.env.TRUSTED_PROXY_HEADER = "x-real-ip";
    const request = new Request("https://coveragecalls.com/login", {
      headers: {
        "x-forwarded-for": "203.0.113.9",
        "x-real-ip": "198.51.100.20",
      },
    });

    const details = (await import("@/server/rate-limit")).clientIpDetails(request);

    expect(details.ip).toBe("198.51.100.20");
    expect(details.source).toBe("x-real-ip");
    expect(details.trusted).toBe(true);
  });

  it("still refuses an address from an UNCONFIGURED header", async () => {
    process.env.TRUSTED_PROXY_HEADER = "x-real-ip";
    const request = new Request("https://coveragecalls.com/login", {
      headers: { "x-forwarded-for": "203.0.113.9" },
    });

    const details = (await import("@/server/rate-limit")).clientIpDetails(request);

    expect(details.ip).toBe("unknown");
    expect(details.trusted).toBe(false);
  });
});

describe("access evidence — actor attribution", () => {
  it("uses only the actor fields AuthContext exposes", () => {
    const actor = accessActorFromContext({
      user: { id: "user-1" },
      membership: { id: "membership-1", agency_id: "agency-1" },
      session: { id: "session-1" },
      agencyId: "agency-1",
    });

    expect(actor).toEqual({
      userId: "user-1",
      membershipId: "membership-1",
      // AuthContext has no agent id, so the writer must not invent one.
      agentId: null,
      agencyId: "agency-1",
      sessionId: "session-1",
    });
  });

  it("attributes the API row from the resolved auth context", async () => {
    const handler = apiHandler(
      async () => NextResponse.json({ ok: true }, { status: 201 }),
      { auth: true },
    );

    await handler(
      new Request("https://coveragecalls.com/api/v1/example", { method: "POST" }),
      { params: Promise.resolve({}) },
    );

    expect(appendAccessLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "request",
        userId: "user-1",
        membershipId: "membership-1",
        agencyId: "agency-1",
        sessionId: "session-1",
      }),
    );
  });
});

describe("access evidence — API final status and duration", () => {
  it("records the final response status and elapsed duration", async () => {
    const handler = apiHandler(
      async () => NextResponse.json({ ok: true }, { status: 201 }),
      { auth: false },
    );

    const response = await handler(
      new Request("https://coveragecalls.com/api/v1/example", { method: "POST" }),
      { params: Promise.resolve({}) },
    );

    expect(response.status).toBe(201);
    expect(appendAccessLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "request",
        method: "POST",
        path: "/api/v1/example",
        status: 201,
        durationMs: expect.any(Number),
      }),
    );
    expect(appendAccessLogMock.mock.calls[0][0].durationMs).toBeGreaterThanOrEqual(0);
  });

  it("records the final 500 status when the handler throws", async () => {
    const handler = apiHandler(
      async () => {
        throw new Error("boom");
      },
      { auth: false },
    );

    const response = await handler(
      new Request("https://coveragecalls.com/api/v1/example"),
      { params: Promise.resolve({}) },
    );

    expect(response.status).toBe(500);
    expect(appendAccessLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ event: "request", status: 500 }),
    );
  });

  it("preserves an AppError's status AND its errors array in the response body", async () => {
    // The apiHandler restructuring moved the catch branch, so the AppError
    // contract needs proof: the body must still carry the field-level errors.
    const handler = apiHandler(
      async () => {
        throw new AppError("Validation failed", 422, ["email is required", "phone is invalid"]);
      },
      { auth: false },
    );

    const response = await handler(
      new Request("https://coveragecalls.com/api/v1/example"),
      { params: Promise.resolve({}) },
    );
    const body = (await response.json()) as {
      success?: boolean;
      message?: string;
      errors?: string[];
    };

    expect(response.status).toBe(422);
    expect(body.success).toBe(false);
    expect(body.message).toBe("Validation failed");
    expect(body.errors).toEqual(["email is required", "phone is invalid"]);
    expect(appendAccessLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ event: "request", status: 422 }),
    );
  });
});

describe("access evidence — the writer never blocks the request", () => {
  it("returns the response even when the log write never resolves", async () => {
    appendAccessLogMock.mockImplementation(() => new Promise(() => {}));
    const handler = apiHandler(
      async () => NextResponse.json({ ok: true }, { status: 200 }),
      { auth: false },
    );

    const response = await within(
      handler(
        new Request("https://coveragecalls.com/api/v1/example"),
        { params: Promise.resolve({}) },
      ),
    );

    expect(response.status).toBe(200);
    expect(appendAccessLogMock).toHaveBeenCalledTimes(1);
  });

  it("returns the response even when the log write fails", async () => {
    appendAccessLogMock.mockRejectedValue(new Error("database unavailable"));
    const handler = apiHandler(
      async () => NextResponse.json({ ok: true }, { status: 200 }),
      { auth: false },
    );

    const response = await within(
      handler(
        new Request("https://coveragecalls.com/api/v1/example"),
        { params: Promise.resolve({}) },
      ),
    );

    expect(response.status).toBe(200);
  });

  it("WARNS when the evidence write fails, so a broken log pipeline is visible", async () => {
    // A silently swallowed failure is how logging stops without anyone
    // noticing (a missing monthly partition, a database outage, schema skew).
    // The request must still succeed — but the failure must not vanish.
    appendAccessLogMock.mockRejectedValue(new Error("database unavailable"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const handler = apiHandler(
        async () => NextResponse.json({ ok: true }, { status: 200 }),
        { auth: false },
      );

      const response = await within(
        handler(
          new Request("https://coveragecalls.com/api/v1/example"),
          { params: Promise.resolve({}) },
        ),
      );

      expect(response.status).toBe(200);
      // The warning is emitted asynchronously, so let the rejected promise
      // settle before asserting.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(warn).toHaveBeenCalled();
      expect(String(warn.mock.calls[0]?.[0])).toContain("access-log");
    } finally {
      warn.mockRestore();
    }
  });

  it("schedules the write through after(), the Next.js 16 lifecycle hook", async () => {
    // A detached promise is not enough: on a serverless runtime the
    // invocation can be frozen when the response completes, so the evidence
    // would be dropped.
    const handler = apiHandler(
      async () => NextResponse.json({ ok: true }, { status: 200 }),
      { auth: false },
    );

    await handler(
      new Request("https://coveragecalls.com/api/v1/example"),
      { params: Promise.resolve({}) },
    );

    expect(afterMock).toHaveBeenCalledTimes(1);
    expect(afterMock.mock.calls[0][0]).toBeTypeOf("function");
  });

  it("still attempts the write when after() is unavailable (outside a request scope)", async () => {
    afterMock.mockImplementationOnce(() => {
      throw new Error("after() was called outside a request scope");
    });
    const handler = apiHandler(
      async () => NextResponse.json({ ok: true }, { status: 200 }),
      { auth: false },
    );

    const response = await within(
      handler(
        new Request("https://coveragecalls.com/api/v1/example"),
        { params: Promise.resolve({}) },
      ),
    );

    expect(response.status).toBe(200);
    expect(appendAccessLogMock).toHaveBeenCalledTimes(1);
  });
});

describe("access evidence — static assets and controlled metadata", () => {
  it("skips static assets", async () => {
    const result = await logAccess({
      request: new Request("https://coveragecalls.com/assets/app.js"),
      event: "request",
    });

    expect(result).toBeNull();
    expect(appendAccessLogMock).not.toHaveBeenCalled();
  });

  it("restricts the event vocabulary to the seven controlled values", async () => {
    expect(ACCESS_EVENTS).toEqual([
      "request",
      "login_success",
      "login_failure",
      "logout",
      "session_revoked",
      "password_reset",
      "signup",
    ]);
    expect(isAccessEvent("request")).toBe(true);
    expect(isAccessEvent("caller_supplied_event")).toBe(false);

    await expect(
      logAccess({
        request: new Request("https://coveragecalls.com/api/v1/example"),
        event: "caller_supplied_event",
      } as unknown as LogAccessInput),
    ).rejects.toThrow(/Unsupported access event/);
    expect(appendAccessLogMock).not.toHaveBeenCalled();
  });
});

describe("access evidence — the device fingerprint is a DEVICE, not a cohort", () => {
  it("stores an HMAC of the first-party device id and never the raw id", async () => {
    const deviceId = newDeviceId();
    const request = new Request("https://coveragecalls.com/login", {
      headers: { cookie: `cc_device_id=${deviceId}` },
    });

    await logAccess({ request, event: "login_success" });

    const input = appendAccessLogMock.mock.calls[0][0] as Record<string, unknown>;
    expect(input.deviceFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(input.deviceFingerprint).not.toBe(deviceId);
    expect(JSON.stringify(input)).not.toContain(deviceId);
  });

  it("gives the SAME device the same fingerprint and DIFFERENT devices different ones", () => {
    const a = newDeviceId();
    const b = newDeviceId();

    expect(deviceFingerprintFor(a)).toBe(deviceFingerprintFor(a));
    expect(deviceFingerprintFor(a)).not.toBe(deviceFingerprintFor(b));
  });

  it("does NOT collide two unrelated browsers that advertise the same headers", () => {
    // THE COHORT PROBLEM. A fingerprint derived from user-agent +
    // accept-language + platform is identical for every Chrome-on-Windows
    // English browser, so "the same fingerprint across several agents" would
    // flag ordinary unrelated users as sharing a device. With a first-party
    // id there is no such collision — two browsers with identical headers
    // and NO device cookie simply have no fingerprint at all.
    const headers = {
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120",
      "accept-language": "en-US,en;q=0.9",
      "sec-ch-ua-platform": "Windows",
    };

    const one = deviceFingerprintForRequest(
      new Request("https://coveragecalls.com/login", { headers }),
    );
    const two = deviceFingerprintForRequest(
      new Request("https://coveragecalls.com/login", { headers }),
    );

    expect(one).toBeNull();
    expect(two).toBeNull();
  });

  it("stores NO fingerprint when the server secret is not configured", () => {
    // Fail CLOSED: a wrong fingerprint is worse than none, because it would
    // make E4's shared-device signal fire on unrelated users.
    delete process.env.DEVICE_FINGERPRINT_SECRET;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      expect(deviceFingerprintFor(newDeviceId())).toBeNull();
      expect(warn).toHaveBeenCalled();
      expect(String(warn.mock.calls[0]?.[0])).toContain("DEVICE_FINGERPRINT_SECRET");
    } finally {
      warn.mockRestore();
    }
  });

  it("ignores a device cookie that is not one of ours", () => {
    const request = new Request("https://coveragecalls.com/login", {
      headers: { cookie: "cc_device_id=not-a-valid-device-id" },
    });

    expect(deviceIdFromRequest(request)).toBeNull();
    expect(deviceFingerprintForRequest(request)).toBeNull();
  });

  it("reads the device id from the cookie alongside other cookies", () => {
    const deviceId = newDeviceId();
    const request = new Request("https://coveragecalls.com/login", {
      headers: { cookie: `other=1; cc_device_id=${deviceId}; another=2` },
    });

    expect(deviceIdFromRequest(request)).toBe(deviceId);
  });

  it("accepts an explicit device id over the cookie", () => {
    const explicit = newDeviceId();
    const request = new Request("https://coveragecalls.com/login", {
      headers: { cookie: `cc_device_id=${newDeviceId()}` },
    });

    expect(deviceFingerprintForRequest(request, explicit)).toBe(deviceFingerprintFor(explicit));
  });
});

describe("access evidence — call sites", () => {
  it("records a proxy page decision without inventing a downstream status", () => {
    const event = fetchEvent();
    const response = proxy(new NextRequest("https://coveragecalls.com/dashboard/leads"), event);

    expect(response.status).toBe(302);
    expect(appendAccessLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "request",
        method: "GET",
        path: "/dashboard/leads",
        status: null,
        durationMs: null,
      }),
    );
  });

  it("hands the proxy's evidence write to waitUntil, not a detached promise", () => {
    // Next.js 16 documents event.waitUntil() for Proxy background work: it
    // extends the invocation's lifetime until the promise settles.
    const event = fetchEvent();
    proxy(new NextRequest("https://coveragecalls.com/dashboard/leads"), event);

    expect(event.waitUntil).toHaveBeenCalledTimes(1);
    expect(event.waitUntil.mock.calls[0][0]).toBeInstanceOf(Promise);
  });

  it("gives the browser a first-party device id cookie", () => {
    const response = proxy(new NextRequest("https://coveragecalls.com/dashboard"), fetchEvent());

    const cookie = response.cookies.get("cc_device_id");
    expect(cookie).toBeDefined();
    expect(cookie?.value).toMatch(/^[0-9a-f]{32}$/);
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("lax");
  });

  it("does NOT overwrite an existing device id cookie", () => {
    const deviceId = newDeviceId();
    const request = new NextRequest("https://coveragecalls.com/dashboard", {
      headers: { cookie: `cc_device_id=${deviceId}` },
    });

    const response = proxy(request, fetchEvent());

    expect(response.cookies.get("cc_device_id")).toBeUndefined();
  });

  it("records a successful login with its server-resolved evidence", async () => {
    authPostMock.mockResolvedValue(
      Response.json({ user: { id: "user-42" } }, { status: 200 }),
    );

    const response = await authPost(
      new Request("https://coveragecalls.com/api/auth/sign-in/email", { method: "POST" }),
    );

    expect(response.status).toBe(200);
    expect(appendAccessLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "login_success",
        userId: "user-42",
        status: 200,
        path: "/api/auth/sign-in/email",
      }),
    );
  });

  it("leaves the login response body READABLE (the evidence write must not consume it)", async () => {
    // Better Auth returns the user in the body. If the writer read the body
    // instead of cloning it, the client would receive an empty response.
    authPostMock.mockResolvedValue(
      Response.json({ user: { id: "user-42" } }, { status: 200 }),
    );

    const response = await authPost(
      new Request("https://coveragecalls.com/api/auth/sign-in/email", { method: "POST" }),
    );
    const body = (await response.json()) as { user?: { id?: string } };

    expect(body.user?.id).toBe("user-42");
  });

  it("records a failed login without guessing the actor from the submitted email", async () => {
    authPostMock.mockResolvedValue(
      Response.json({ error: "Invalid email or password" }, { status: 401 }),
    );

    const response = await authPost(
      new Request("https://coveragecalls.com/api/auth/sign-in/email", {
        method: "POST",
        body: JSON.stringify({ email: "someone@example.com", password: "wrong" }),
        headers: { "content-type": "application/json" },
      }),
    );

    expect(response.status).toBe(401);
    const input = appendAccessLogMock.mock.calls[0][0] as Record<string, unknown>;
    // The email was submitted — but a FAILED sign-in identifies nobody, so
    // the actor must stay null. Guessing from the submitted email would
    // attribute the attempt to a real user who may not exist.
    expect(input.userId).toBeNull();
    expect(input.event).toBe("login_failure");
    expect(input.status).toBe(401);
    expect(JSON.stringify(input)).not.toContain("someone@example.com");
  });

  it("records the rate-limit rejection as a login failure", async () => {
    limiterMock.mockResolvedValue(false);
    authPostMock.mockResolvedValue(
      Response.json({ error: "Invalid email or password" }, { status: 401 }),
    );

    const response = await authPost(
      new Request("https://coveragecalls.com/api/auth/sign-in/email", { method: "POST" }),
    );

    expect(response.status).toBe(429);
    expect(appendAccessLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "login_failure",
        status: 429,
      }),
    );
  });

  it("schedules a background write directly, with the same visible failure", async () => {
    appendAccessLogMock.mockRejectedValue(new Error("database unavailable"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      scheduleAccessLog({
        request: new Request("https://coveragecalls.com/api/v1/example"),
        event: "request",
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(afterMock).toHaveBeenCalled();
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});
