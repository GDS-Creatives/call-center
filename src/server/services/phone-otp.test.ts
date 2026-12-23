import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  transaction: vi.fn(),
  sendOtp: vi.fn(),
  limiter: vi.fn(),
}));

vi.mock("@/server/db", () => ({
  query: mocks.query,
  queryOne: mocks.queryOne,
  transaction: mocks.transaction,
}));

vi.mock("@/server/rate-limit", () => ({
  createRateLimiter: () => mocks.limiter,
}));

vi.mock("@/domain/providers/telnyx-messaging", () => ({
  createTelnyxSmsProvider: () => ({ sendOtp: mocks.sendOtp }),
}));

import {
  constantTimeHashMatches,
  issuePhoneOtp,
  normalizeUsPhoneE164,
  verifyPhoneOtp,
} from "./phone-otp";
import { SmsSendError } from "@/domain/providers/sms";

interface StoredVerification {
  id: string;
  user_id: string;
  phone_e164: string;
  code_hash: string;
  attempts: number;
  max_attempts: number;
  expires_at: string;
  consumed_at: string | null;
  verified_at: string | null;
  created_at: string;
  last_sent_at: string;
  provider_message_id: string | null;
  provider_status: string | null;
}

let stored: StoredVerification[];
let insertedHash: string | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  stored = [];
  insertedHash = undefined;
  process.env.PHONE_OTP_HASH_SECRET = "test-only-otp-hmac-secret";
  mocks.limiter.mockResolvedValue(true);
  mocks.sendOtp.mockResolvedValue({ providerMessageId: "provider-1", status: "queued" });
  mocks.transaction.mockImplementation(async (fn: (client: { query: typeof mocks.query }) => Promise<unknown>) => {
    return fn({ query: mocks.query });
  });

  mocks.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("pg_advisory_xact_lock")) return [];
    if (sql.includes("count(*)::int AS send_count") && sql.includes("min(last_sent_at)")) {
      const relevant = stored.filter((row) =>
        row.user_id === params[0]
        && row.phone_e164 === params[1]
        && new Date(row.last_sent_at).getTime() > Date.now() - 60 * 60 * 1000,
      );
      return [{
        send_count: relevant.length,
        oldest_sent_at: relevant[0]?.last_sent_at ?? null,
      }];
    }
    if (sql.includes("count(*)::int AS send_count")) {
      const relevant = stored.filter((row) =>
        row.user_id === params[0]
        && row.phone_e164 === params[1]
        && new Date(row.last_sent_at).getTime() > Date.now() - 60 * 60 * 1000,
      );
      return [{ send_count: relevant.length }];
    }
    if (sql.includes("INSERT INTO app.phone_verifications")) {
      insertedHash = String(params[2]);
      const row: StoredVerification = {
        id: `verification-${stored.length + 1}`,
        user_id: String(params[0]),
        phone_e164: String(params[1]),
        code_hash: String(params[2]),
        attempts: 0,
        max_attempts: Number(params[4]),
        expires_at: new Date(String(params[5])).toISOString(),
        consumed_at: null,
        verified_at: null,
        created_at: new Date().toISOString(),
        last_sent_at: new Date().toISOString(),
        provider_message_id: null,
        provider_status: null,
      };
      stored.push(row);
      return [row];
    }
    if (sql.includes("SET provider_message_id")) {
      const row = stored.find((candidate) => candidate.id === params[0]);
      if (row) {
        row.provider_message_id = String(params[1]);
        row.provider_status = String(params[2]);
      }
      return [];
    }
    if (sql.includes("SET provider_status = 'send_failed'")) {
      const row = stored.find((candidate) => candidate.id === params[0]);
      if (row) row.provider_status = "send_failed";
      return [];
    }
    if (sql.includes("SET attempts = attempts + 1")) {
      const row = stored.find((candidate) => candidate.id === params[0]);
      if (row) row.attempts += 1;
      return [];
    }
    if (sql.includes("SET verified_at = now()")) {
      const row = stored.find((candidate) => candidate.id === params[0]);
      if (row) {
        row.verified_at = new Date().toISOString();
        row.consumed_at = new Date().toISOString();
      }
      return [];
    }
    if (sql.includes('UPDATE "user"')) return [];
    return [];
  });

  mocks.queryOne.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM "user"')) {
      return { phone_number: null, phone_verified_at: null };
    }
    if (sql.includes("FROM app.phone_verifications")) {
      const candidates = stored
        .filter((row) =>
          row.user_id === params[0]
          && row.verified_at === null
          && row.consumed_at === null,
        )
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      const row = candidates[0];
      if (!row) return null;
      return sql.includes("FOR UPDATE")
        ? { ...row, db_now: new Date().toISOString() }
        : { ...row };
    }
    return null;
  });
});

function codeFromProviderCall(): string {
  const body = String(mocks.sendOtp.mock.calls[0]?.[0]?.body ?? "");
  const match = body.match(/\b(\d{6})\b/);
  if (!match) throw new Error(`No six-digit code in provider body: ${body}`);
  return match[1];
}

describe("phone OTP policy", () => {
  it("generates a six-digit code and stores only its keyed hash", async () => {
    await issuePhoneOtp("user-1", "5551234567");

    const code = codeFromProviderCall();
    expect(code).toMatch(/^\d{6}$/);
    expect(insertedHash).toMatch(/^[a-f0-9]{64}$/);
    expect(insertedHash).not.toContain(code);
    expect(stored[0].code_hash).not.toBe(code);
  });

  it("expires a code after ten minutes", async () => {
    await issuePhoneOtp("user-1", "5551234567");
    const code = codeFromProviderCall();
    stored[0].expires_at = new Date(Date.now() - 1_000).toISOString();

    await expect(verifyPhoneOtp("user-1", code)).resolves.toMatchObject({
      verified: false,
      attemptsRemaining: 0,
    });
    expect(stored[0].attempts).toBe(0);
  });

  it("allows exactly five attempts and kills the code on the sixth attempt", async () => {
    await issuePhoneOtp("user-1", "5551234567");
    const code = codeFromProviderCall();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const result = await verifyPhoneOtp("user-1", "000000");
      expect(result.verified).toBe(false);
      expect(result.attemptsRemaining).toBe(4 - attempt);
    }
    expect(stored[0].attempts).toBe(5);

    const finalResult = await verifyPhoneOtp("user-1", code);
    expect(finalResult).toMatchObject({ verified: false, attemptsRemaining: 0 });
    expect(stored[0].attempts).toBe(5);
    expect(stored[0].verified_at).toBeNull();
  });

  it("enforces the three-per-hour limit in the database", async () => {
    const now = new Date().toISOString();
    for (let index = 0; index < 3; index += 1) {
      stored.push({
        id: `seed-${index}`,
        user_id: "user-1",
        phone_e164: "+15551234567",
        code_hash: "seed",
        attempts: 0,
        max_attempts: 5,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        consumed_at: null,
        verified_at: null,
        created_at: now,
        last_sent_at: now,
        provider_message_id: null,
        provider_status: null,
      });
    }

    await expect(issuePhoneOtp("user-1", "5551234567")).rejects.toMatchObject({
      code: "PHONE_OTP_RATE_LIMITED",
      status: 429,
    });
    expect(stored).toHaveLength(3);
    expect(mocks.sendOtp).not.toHaveBeenCalled();
  });

  it("keeps the issued record when the provider fails and never mints another code", async () => {
    mocks.sendOtp.mockRejectedValueOnce(new SmsSendError({
      code: "TELNYX_PROVIDER_UNAVAILABLE",
      retryable: true,
      userMessage: "Try again shortly.",
    }));

    await expect(issuePhoneOtp("user-1", "5551234567")).rejects.toBeInstanceOf(SmsSendError);
    expect(stored).toHaveLength(1);
    expect(stored[0].attempts).toBe(0);
    expect(stored[0].provider_status).toBe("send_failed");
    expect(mocks.sendOtp).toHaveBeenCalledTimes(1);
    expect(insertedHash).toBe(stored[0].code_hash);
  });

  it("uses a timing-safe hash comparison", () => {
    const secret = "test-only-otp-hmac-secret";
    const hash = "b7f83c2d18b5d7ad45f83bc2ef9e3e448c9e8bcb05f26a26f2b8f02cbba01c1";
    expect(constantTimeHashMatches.toString()).toContain("timingSafeEqual");
    expect(constantTimeHashMatches("123456", hash, secret)).toBe(false);
  });
});

describe("US and Canada phone normalization", () => {
  it.each([
    ["(555) 123-4567", "+15551234567"],
    ["555.123.4567", "+15551234567"],
    ["+1 555 123 4567", "+15551234567"],
    ["+15551234567", "+15551234567"],
    ["1-555-123-4567", "+15551234567"],
  ])("normalizes %s", (input, expected) => {
    expect(normalizeUsPhoneE164(input)).toBe(expected);
  });

  it("rejects invalid lengths and ambiguous international numbers", () => {
    expect(() => normalizeUsPhoneE164("555-123-456")).toThrow();
    expect(() => normalizeUsPhoneE164("555-123-45678")).toThrow();
    expect(() => normalizeUsPhoneE164("+44 20 7123 4567")).toThrow(/US and Canada/);
    expect(() => normalizeUsPhoneE164("011 44 20 7123 4567")).toThrow(/US and Canada/);
  });
});
