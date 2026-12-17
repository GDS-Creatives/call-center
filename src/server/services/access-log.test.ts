import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const appendAccessLogMock = vi.hoisted(() => vi.fn());
const queryOneMock = vi.hoisted(() => vi.fn());
const getSessionMock = vi.hoisted(() => vi.fn());
const authPostMock = vi.hoisted(() => vi.fn());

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

// The service uses the real clientIpDetails resolver. Only the rate limiter
// constructor is replaced so importing the auth route does not need Redis.
vi.mock("@/server/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/rate-limit")>();
  return {
    ...actual,
    createRateLimiter: () => async () => true,
  };
});

import { apiHandler, clearAuthCache } from "@/server/api-utils";
import { POST as authPost } from "@/app/api/auth/[...all]/route";
import { proxy } from "@/proxy";
import {
  ACCESS_EVENTS,
  accessActorFromContext,
  deviceFingerprintFromHeaders,
  hashDeviceFingerprint,
  isAccessEvent,
  logAccess,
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

beforeEach(() => {
  vi.clearAllMocks();
  clearAuthCache();

  process.env.TRUSTED_PROXY_HEADER = "x-forwarded-for";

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

  it("restricts the event vocabulary to the six controlled values", async () => {
    expect(ACCESS_EVENTS).toEqual([
      "request",
      "login_success",
      "login_failure",
      "logout",
      "session_revoked",
      "password_reset",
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

  it("hashes the device fingerprint and never persists the raw value", async () => {
    const rawFingerprint = "raw-device-fingerprint-123";
    const request = new Request("https://coveragecalls.com/login");

    await logAccess({
      request,
      event: "login_success",
      deviceFingerprint: rawFingerprint,
    });

    const input = appendAccessLogMock.mock.calls[0][0] as Record<string, unknown>;
    expect(input.deviceFingerprint).toBe(hashDeviceFingerprint(rawFingerprint));
    expect(input.deviceFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(input)).not.toContain(rawFingerprint);
  });

  it("derives a stable hashed fingerprint from browser headers", () => {
    const headers = new Headers({
      "user-agent": "Mozilla/5.0",
      "accept-language": "en-US",
      "sec-ch-ua-platform": "Windows",
    });

    expect(deviceFingerprintFromHeaders(headers)).toBe(deviceFingerprintFromHeaders(headers));
    expect(deviceFingerprintFromHeaders(headers)).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("access evidence — call sites", () => {
  it("records a proxy page decision without inventing a downstream status", () => {
    const response = proxy(new NextRequest("https://coveragecalls.com/dashboard/leads"));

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

  it("records a failed login without guessing the actor", async () => {
    authPostMock.mockResolvedValue(
      Response.json({ error: "Invalid email or password" }, { status: 401 }),
    );

    const response = await authPost(
      new Request("https://coveragecalls.com/api/auth/sign-in/email", { method: "POST" }),
    );

    expect(response.status).toBe(401);
    expect(appendAccessLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "login_failure",
        userId: null,
        status: 401,
      }),
    );
  });
});
