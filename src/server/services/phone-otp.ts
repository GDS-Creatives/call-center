import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { query, queryOne, transaction } from "@/server/db";
import { createRateLimiter } from "@/server/rate-limit";
import type { SmsProvider } from "@/domain/providers/sms";
import { SmsSendError } from "@/domain/providers/sms";
import { createTelnyxSmsProvider } from "@/domain/providers/telnyx-messaging";

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_SENDS_PER_HOUR = 3;
const SEND_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_MAX_ATTEMPTS = 5;
const GENERIC_INVALID_CODE_MESSAGE = "That code is not correct";

const sendLimiter = createRateLimiter({ windowMs: SEND_WINDOW_MS, max: MAX_SENDS_PER_HOUR });
const smsProvider: SmsProvider = createTelnyxSmsProvider();

export class PhoneOtpError extends Error {
  readonly code: string;
  readonly status: number;
  readonly userMessage: string;
  readonly retryAfterSeconds?: number;
  readonly attemptsRemaining?: number;

  constructor(options: {
    code: string;
    status: number;
    userMessage: string;
    retryAfterSeconds?: number;
    attemptsRemaining?: number;
  }) {
    super(options.userMessage);
    this.name = "PhoneOtpError";
    this.code = options.code;
    this.status = options.status;
    this.userMessage = options.userMessage;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.attemptsRemaining = options.attemptsRemaining;
  }
}

export interface IssuePhoneOtpResult {
  expiresAt: string;
  sendsRemaining: number;
  retryAfterSeconds: number;
}

export interface VerifyPhoneOtpResult {
  verified: boolean;
  attemptsRemaining: number;
  message?: string;
}

export interface PhoneVerificationStatus {
  verified: boolean;
  phoneE164: string | null;
  verifiedAt: string | null;
  sendsRemaining: number;
  attemptsRemaining: number;
}

export interface TelnyxMessagingEventUpdate {
  eventId: string;
  eventType: string;
  providerMessageId: string;
  status: string;
  attempt: 1 | 2;
  errorCode?: string;
  destination?: string;
}

interface VerificationRow {
  id: string;
  user_id: string;
  phone_e164: string;
  code_hash: string;
  attempts: number;
  max_attempts: number;
  expires_at: string | Date;
  consumed_at: string | Date | null;
  verified_at: string | Date | null;
  db_now?: string | Date;
}

interface CountRow {
  send_count: number | string;
  oldest_sent_at?: string | Date | null;
}

function resolveHashSecret(): string {
  // PHONE_OTP_HASH_SECRET may be dedicated to OTP rotation. BETTER_AUTH_SECRET
  // is a safe server-side fallback because it is already required in runtime.
  const secret = process.env.PHONE_OTP_HASH_SECRET ?? process.env.BETTER_AUTH_SECRET;
  if (!secret) {
    throw new PhoneOtpError({
      code: "PHONE_OTP_NOT_CONFIGURED",
      status: 503,
      userMessage: "SMS phone verification is not yet configured. Please contact support.",
    });
  }
  return secret;
}

function generateOtpCode(): string {
  // crypto.randomInt excludes the upper bound and returns a uniform integer.
  return randomInt(100_000, 1_000_000).toString().padStart(6, "0");
}

export function hashPhoneOtpCode(code: string, secret = resolveHashSecret()): string {
  return createHmac("sha256", secret).update(code, "utf8").digest("hex");
}

/** Compare a candidate code using a constant-time HMAC comparison. */
export function constantTimeHashMatches(
  candidateCode: string,
  expectedHash: string,
  secret = resolveHashSecret(),
): boolean {
  const actual = Buffer.from(hashPhoneOtpCode(candidateCode, secret), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  if (actual.length !== expected.length || actual.length === 0) return false;
  return timingSafeEqual(actual, expected);
}

/**
 * Normalize a US/Canada phone number to E.164. International destinations are
 * rejected rather than silently coerced because the current campaign and
 * provider readiness are US/Canada only.
 */
export function normalizeUsPhoneE164(input: string): string {
  const value = input.trim();
  if (!value) {
    throw new PhoneOtpError({
      code: "INVALID_PHONE",
      status: 400,
      userMessage: "Enter a valid US or Canada mobile number.",
    });
  }
  // `+1` followed directly by the national digits (e.g. the canonical E.164
  // form `+15551234567`) is a valid US/Canada number; only other country
  // codes are rejected here.
  if (/^\+/.test(value) && !value.startsWith("+1")) {
    throw new PhoneOtpError({
      code: "PHONE_INTERNATIONAL_UNSUPPORTED",
      status: 400,
      userMessage: "Only US and Canada mobile numbers are supported.",
    });
  }
  if (/^(?:011|0011)/.test(value)) {
    throw new PhoneOtpError({
      code: "PHONE_INTERNATIONAL_UNSUPPORTED",
      status: 400,
      userMessage: "Only US and Canada mobile numbers are supported.",
    });
  }
  if (/[A-Za-z]/.test(value)) {
    throw new PhoneOtpError({
      code: "INVALID_PHONE",
      status: 400,
      userMessage: "Enter a valid US or Canada mobile number.",
    });
  }

  const plusOne = value.startsWith("+1");
  const digits = value.replace(/\D/g, "");
  let national: string;
  if (plusOne) {
    national = digits.slice(1);
  } else if (digits.length === 11 && digits.startsWith("1")) {
    national = digits.slice(1);
  } else {
    national = digits;
  }

  // NANP area codes cannot start with 0 or 1. The exchange range is left to
  // the carrier because the product explicitly accepts formatted examples
  // such as 555-123-4567 during pre-launch testing.
  if (!/^[2-9]\d{9}$/.test(national)) {
    throw new PhoneOtpError({
      code: "INVALID_PHONE",
      status: 400,
      userMessage: "Enter a valid US or Canada mobile number.",
    });
  }
  return `+1${national}`;
}

function redactPhone(phone: string | undefined): string | undefined {
  if (!phone) return undefined;
  const suffix = phone.slice(-4);
  return `+1******${suffix}`;
}

function toIsoString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function secondsUntilOldestSend(
  oldestSentAt: string | Date | null | undefined,
  nowMs: number,
): number {
  if (!oldestSentAt) return 0;
  const oldestMs = new Date(oldestSentAt).getTime();
  if (!Number.isFinite(oldestMs)) return 0;
  return Math.max(0, Math.ceil((oldestMs + SEND_WINDOW_MS - nowMs) / 1000));
}

/**
 * Issue one SMS OTP. The code is generated exactly once for the inserted
 * record. A provider failure does not delete or replace that record, so a
 * timeout cannot cause the application to mint a second code silently.
 */
export async function issuePhoneOtp(
  userId: string,
  phoneInput: string,
  purpose = "signup",
): Promise<IssuePhoneOtpResult> {
  const phoneE164 = normalizeUsPhoneE164(phoneInput);
  const limiterKey = `phone-otp:${userId}:${phoneE164}`;
  const limiterAllowed = await sendLimiter(limiterKey);
  if (!limiterAllowed) {
    throw new PhoneOtpError({
      code: "PHONE_OTP_RATE_LIMITED",
      status: 429,
      userMessage: "Too many verification codes requested. Please try again later.",
      retryAfterSeconds: Math.ceil(SEND_WINDOW_MS / 1000),
    });
  }

  const code = generateOtpCode();
  const codeHash = hashPhoneOtpCode(code);
  const nowMs = Date.now();
  const expiresAt = new Date(nowMs + OTP_TTL_MS);

  const inserted = await transaction(async (client) => {
    // Serialize concurrent sends for the same user/phone so the rolling-hour
    // count and insert cannot race past the database limit.
    await query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [limiterKey], client);
    const counts = await query<CountRow>(
      `SELECT count(*)::int AS send_count,
              min(last_sent_at) AS oldest_sent_at
         FROM app.phone_verifications
        WHERE user_id = $1
          AND phone_e164 = $2
          AND last_sent_at > now() - interval '1 hour'`,
      [userId, phoneE164],
      client,
    );
    const count = Number(counts[0]?.send_count ?? 0);
    if (count >= MAX_SENDS_PER_HOUR) {
      throw new PhoneOtpError({
        code: "PHONE_OTP_RATE_LIMITED",
        status: 429,
        userMessage: "Too many verification codes requested. Please try again later.",
        retryAfterSeconds: secondsUntilOldestSend(counts[0]?.oldest_sent_at, nowMs),
      });
    }

    const rows = await query<VerificationRow>(
      `INSERT INTO app.phone_verifications
         (user_id, phone_e164, code_hash, purpose, attempts, max_attempts,
          expires_at, send_count, last_sent_at)
       VALUES ($1, $2, $3, $4, 0, $5, $6, 1, now())
       RETURNING id, user_id, phone_e164, code_hash, attempts, max_attempts,
                 expires_at, consumed_at, verified_at`,
      [userId, phoneE164, codeHash, purpose, DEFAULT_MAX_ATTEMPTS, expiresAt],
      client,
    );
    const row = rows[0];
    if (!row) {
      throw new PhoneOtpError({
        code: "PHONE_OTP_PERSIST_FAILED",
        status: 500,
        userMessage: "We could not create the verification code. Please try again.",
      });
    }
    return { row, count, oldestSentAt: counts[0]?.oldest_sent_at };
  });

  try {
    // The raw code exists only in this local variable and the provider body.
    // It is never returned to a caller and never written to a log.
    const result = await smsProvider.sendOtp({
      to: phoneE164,
      body: `Your Coverage Calls verification code is ${code}. It expires in 10 minutes.`,
    });
    await query(
      `UPDATE app.phone_verifications
          SET provider_message_id = $2, provider_status = $3
        WHERE id = $1`,
      [inserted.row.id, result.providerMessageId, result.status],
    );
    console.info("[phone-otp] SMS accepted", {
      providerMessageId: result.providerMessageId,
      status: result.status,
      destination: redactPhone(phoneE164),
    });

    const totalSends = inserted.count + 1;
    return {
      expiresAt: toIsoString(inserted.row.expires_at),
      sendsRemaining: Math.max(0, MAX_SENDS_PER_HOUR - totalSends),
      retryAfterSeconds: totalSends >= MAX_SENDS_PER_HOUR
        ? secondsUntilOldestSend(inserted.oldestSentAt, nowMs)
        : 0,
    };
  } catch (error) {
    // Keep the issued row so this send consumes the rolling-hour allowance.
    // Do not generate another code here: an indeterminate provider timeout
    // must never result in two valid codes for one user action.
    await query(
      `UPDATE app.phone_verifications SET provider_status = 'send_failed' WHERE id = $1`,
      [inserted.row.id],
    ).catch(() => undefined);
    if (error instanceof SmsSendError) {
      console.error("[phone-otp] SMS send failed", {
        providerMessageId: null,
        status: "send_failed",
        errorCode: error.providerCode ?? error.code,
        destination: redactPhone(phoneE164),
      });
    }
    throw error;
  }
}

/** Verify the newest unconsumed OTP issued to a user. */
export async function verifyPhoneOtp(
  userId: string,
  code: string,
): Promise<VerifyPhoneOtpResult> {
  const secret = resolveHashSecret();
  return transaction(async (client) => {
    const row = await queryOne<VerificationRow>(
      `SELECT id, user_id, phone_e164, code_hash, attempts, max_attempts,
              expires_at, consumed_at, verified_at, now() AS db_now
         FROM app.phone_verifications
        WHERE user_id = $1
          AND verified_at IS NULL
          AND consumed_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
      [userId],
      client,
    );

    if (!row) {
      return { verified: false, attemptsRemaining: 0, message: GENERIC_INVALID_CODE_MESSAGE };
    }

    const now = row.db_now ? new Date(row.db_now) : new Date();
    const expired = new Date(row.expires_at).getTime() <= now.getTime();
    if (expired) {
      return { verified: false, attemptsRemaining: 0, message: GENERIC_INVALID_CODE_MESSAGE };
    }
    if (row.attempts >= row.max_attempts) {
      return { verified: false, attemptsRemaining: 0, message: GENERIC_INVALID_CODE_MESSAGE };
    }

    if (!constantTimeHashMatches(code, row.code_hash, secret)) {
      await query(
        `UPDATE app.phone_verifications
            SET attempts = attempts + 1
          WHERE id = $1`,
        [row.id],
        client,
      );
      return {
        verified: false,
        attemptsRemaining: Math.max(0, row.max_attempts - row.attempts - 1),
        message: GENERIC_INVALID_CODE_MESSAGE,
      };
    }

    await query(
      `UPDATE app.phone_verifications
          SET verified_at = now(), consumed_at = now()
        WHERE id = $1`,
      [row.id],
      client,
    );
    await query(
      `UPDATE "user"
          SET phone_number = $2, phone_verified_at = now()
        WHERE id = $1`,
      [userId, row.phone_e164],
      client,
    );
    return { verified: true, attemptsRemaining: 0 };
  });
}

/** Current verification state for the screen and dashboard gate. */
export async function phoneVerificationStatus(
  userId: string,
): Promise<PhoneVerificationStatus> {
  const user = await queryOne<{
    phone_number: string | null;
    phone_verified_at: string | Date | null;
  }>(
    `SELECT phone_number, phone_verified_at FROM "user" WHERE id = $1`,
    [userId],
  );
  const latest = await queryOne<VerificationRow>(
    `SELECT id, user_id, phone_e164, code_hash, attempts, max_attempts,
            expires_at, consumed_at, verified_at
       FROM app.phone_verifications
      WHERE user_id = $1
        AND verified_at IS NULL
        AND consumed_at IS NULL
      ORDER BY created_at DESC
      LIMIT 1`,
    [userId],
  );
  const phoneE164 = user?.phone_number ?? latest?.phone_e164 ?? null;
  let sendsRemaining = MAX_SENDS_PER_HOUR;
  if (phoneE164) {
    const counts = await query<CountRow>(
      `SELECT count(*)::int AS send_count
         FROM app.phone_verifications
        WHERE user_id = $1
          AND phone_e164 = $2
          AND last_sent_at > now() - interval '1 hour'`,
      [userId, phoneE164],
    );
    sendsRemaining = Math.max(0, MAX_SENDS_PER_HOUR - Number(counts[0]?.send_count ?? 0));
  }

  let attemptsRemaining = 0;
  if (latest && new Date(latest.expires_at).getTime() > Date.now()) {
    attemptsRemaining = Math.max(0, latest.max_attempts - latest.attempts);
  }
  return {
    verified: Boolean(user?.phone_verified_at),
    phoneE164,
    verifiedAt: user?.phone_verified_at ? toIsoString(user.phone_verified_at) : null,
    sendsRemaining,
    attemptsRemaining,
  };
}

/**
 * Apply a verified Telnyx delivery event idempotently. Event IDs are durable;
 * a repeated event cannot apply state twice, and terminal delivery states
 * cannot regress to sent.
 */
export async function applyTelnyxMessagingEvent(
  event: TelnyxMessagingEventUpdate,
): Promise<{ applied: boolean }> {
  const result = await transaction(async (client) => {
    const inserted = await query<{ event_id: string }>(
      `INSERT INTO app.telnyx_messaging_events
         (event_id, provider_message_id, event_type, attempt, provider_status, error_code)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [
        event.eventId,
        event.providerMessageId,
        event.eventType,
        event.attempt,
        event.status,
        event.errorCode ?? null,
      ],
      client,
    );

    if (inserted.length === 0) {
      // A failover may report attempt 2 for the same event ID. Record the
      // highest attempt without applying provider state a second time.
      await query(
        `UPDATE app.telnyx_messaging_events
            SET attempt = GREATEST(attempt, $2)
          WHERE event_id = $1 AND attempt < $2`,
        [event.eventId, event.attempt],
        client,
      );
      return { applied: false };
    }

    await query(
      `UPDATE app.phone_verifications
          SET provider_status = CASE
                WHEN provider_status IN ('delivered', 'delivery_failed', 'delivery_unconfirmed')
                  THEN provider_status
                WHEN $2 IN ('delivered', 'delivery_failed', 'delivery_unconfirmed')
                  THEN $2
                WHEN provider_status IS NULL THEN $2
                WHEN provider_status = 'queued' AND $2 = 'sent' THEN $2
                ELSE provider_status
              END
        WHERE provider_message_id = $1`,
      [event.providerMessageId, event.status],
      client,
    );
    return { applied: true };
  });

  console.info("[phone-otp] Telnyx delivery event", {
    providerMessageId: event.providerMessageId,
    status: event.status,
    errorCode: event.errorCode ?? null,
    destination: redactPhone(event.destination),
  });
  return result;
}
