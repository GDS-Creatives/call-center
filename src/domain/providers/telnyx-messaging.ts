import Telnyx, { APIError } from "telnyx";
import { createPublicKey, verify } from "node:crypto";
import type { SmsProvider, SmsSendResult } from "./sms";
import { SmsSendError } from "./sms";

const TELNYX_MESSAGING_TIMEOUT_MS = 10_000;
const WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS = 300;

type MessagingEnv = Record<string, string | undefined>;

interface TelnyxMessageSendResponse {
  data?: {
    id?: string;
    to?: Array<{ status?: string }>;
  };
}

interface TelnyxMessagingProfileResponse {
  data?: { enabled?: boolean };
}

interface TelnyxPhoneNumber {
  phone_number?: string;
}

interface TelnyxMessagingClient {
  messages: {
    send(params: {
      from: string;
      to: string;
      text: string;
      type: "SMS";
      webhook_url?: string;
      webhook_failover_url?: string;
    }): Promise<TelnyxMessageSendResponse>;
  };
  messagingProfiles: {
    list(): AsyncIterable<{ id?: string; enabled?: boolean }>;
    retrieve(profileId: string): Promise<TelnyxMessagingProfileResponse>;
    listPhoneNumbers(profileId: string): AsyncIterable<TelnyxPhoneNumber>;
  };
}

export interface TelnyxClientOptions {
  apiKey: string;
  maxRetries: 0;
  timeout: number;
}

export interface TelnyxSmsProviderDependencies {
  env?: MessagingEnv;
  clientFactory?: (options: TelnyxClientOptions) => TelnyxMessagingClient;
}

interface TelnyxErrorBody {
  errors?: Array<{
    code?: string;
    title?: string;
    detail?: string;
    meta?: { url?: string };
  }>;
}

function defaultMessagingClientFactory(options: TelnyxClientOptions): TelnyxMessagingClient {
  // Dedicated OTP client: the SDK defaults (2 retries / 60 seconds) can create
  // duplicate or indeterminate SMS sends. This client is never shared with
  // voice, which has different retry and timeout requirements.
  return new Telnyx(options) as unknown as TelnyxMessagingClient;
}

function defaultWebhookUrl(env: MessagingEnv): string | undefined {
  if (env.TELNYX_MESSAGING_WEBHOOK_URL) return env.TELNYX_MESSAGING_WEBHOOK_URL;
  const baseUrl = env.APP_BASE_URL ?? env.BETTER_AUTH_URL;
  if (!baseUrl) return undefined;
  return `${baseUrl.replace(/\/$/, "")}/api/webhooks/telnyx/messaging`;
}

function defaultFailoverWebhookUrl(env: MessagingEnv): string | undefined {
  return env.TELNYX_MESSAGING_WEBHOOK_FAILOVER_URL?.trim() || undefined;
}

function notConfigured(detail: string): SmsSendError {
  return new SmsSendError({
    code: "TELNYX_NOT_CONFIGURED",
    retryable: false,
    userMessage: "SMS phone verification is not yet configured. Please contact support.",
    providerCode: detail,
  });
}

function extractProviderError(error: APIError): {
  code?: string;
  detail?: string;
  status?: number;
  retryAfterSeconds?: number;
} {
  const body = error.error as TelnyxErrorBody | undefined;
  const first = body?.errors?.[0];
  const retryAfter = error.headers?.get("retry-after");
  const retryAfterSeconds = retryAfter ? Number.parseInt(retryAfter, 10) : undefined;
  return {
    code: first?.code,
    detail: first?.detail,
    status: error.status,
    retryAfterSeconds: Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
  };
}

function mapTelnyxError(error: unknown): SmsSendError {
  if (!(error instanceof APIError)) {
    return new SmsSendError({
      code: "TELNYX_PROVIDER_ERROR",
      retryable: true,
      userMessage: "We could not send the verification code. Please try again shortly.",
    });
  }

  const provider = extractProviderError(error);
  const detail = provider.detail?.toLowerCase() ?? "";
  const providerCode = provider.code;

  // 40300 is ambiguous in Telnyx's own documentation. The detail text is the
  // only safe discriminator; neither interpretation is safe to resend.
  if (providerCode === "40300") {
    if (/stop|opt[ -]?out|unsubscrib|recipient.*blocked/.test(detail)) {
      return new SmsSendError({
        code: "TELNYX_RECIPIENT_OPTED_OUT",
        retryable: false,
        userMessage: "This phone number cannot receive verification messages.",
        providerCode,
        httpStatus: provider.status,
      });
    }
    if (/not assigned to a messaging profile|from number.*messaging profile/.test(detail)) {
      return notConfigured("40300");
    }
    return new SmsSendError({
      code: "TELNYX_FORBIDDEN_AMBIGUOUS",
      retryable: false,
      userMessage: "We could not send the verification code to this phone number.",
      providerCode,
      httpStatus: provider.status,
    });
  }

  if (providerCode === "40010") {
    return notConfigured(providerCode);
  }
  if (["40305", "40312", "40314", "40100", "40151", "40155"].includes(providerCode ?? "")) {
    return notConfigured(providerCode ?? "messaging-profile-not-ready");
  }
  if (provider.status === 401) {
    return new SmsSendError({
      code: "TELNYX_AUTHENTICATION_FAILED",
      retryable: false,
      userMessage: "SMS phone verification is not yet configured. Please contact support.",
      providerCode,
      httpStatus: provider.status,
    });
  }
  if (provider.status === 402) {
    return new SmsSendError({
      code: "TELNYX_INSUFFICIENT_BALANCE",
      retryable: false,
      userMessage: "Verification messages are temporarily unavailable. Please contact support.",
      providerCode,
      httpStatus: provider.status,
    });
  }
  if (provider.status === 429) {
    return new SmsSendError({
      code: "TELNYX_RATE_LIMITED",
      retryable: true,
      userMessage: "Verification messages are busy. Please try again shortly.",
      providerCode,
      httpStatus: provider.status,
      retryAfterSeconds: provider.retryAfterSeconds,
    });
  }
  if (provider.status === 500 || provider.status === 503 || provider.status === undefined) {
    return new SmsSendError({
      code: "TELNYX_PROVIDER_UNAVAILABLE",
      retryable: true,
      userMessage: "We could not send the verification code. Please try again shortly.",
      providerCode,
      httpStatus: provider.status,
      retryAfterSeconds: provider.retryAfterSeconds,
    });
  }
  return new SmsSendError({
    code: "TELNYX_REQUEST_REJECTED",
    retryable: false,
    userMessage: "We could not send the verification code to this phone number.",
    providerCode,
    httpStatus: provider.status,
  });
}

async function senderIsAttached(
  client: TelnyxMessagingClient,
  profileId: string,
  from: string,
): Promise<boolean> {
  for await (const number of client.messagingProfiles.listPhoneNumbers(profileId)) {
    if (number.phone_number === from) return true;
  }
  return false;
}

/**
 * Creates a dedicated Telnyx SMS adapter. The factory performs no network
 * calls and does not throw for an unconfigured environment; sendOtp fails
 * closed with a clear configuration error instead.
 */
export function createTelnyxSmsProvider(
  dependencies: TelnyxSmsProviderDependencies = {},
): SmsProvider {
  const env = dependencies.env ?? process.env;
  const clientFactory = dependencies.clientFactory ?? defaultMessagingClientFactory;

  return {
    async sendOtp({ to, body }): Promise<SmsSendResult> {
      const apiKey = env.TELNYX_API_KEY?.trim();
      const from = env.TELNYX_MESSAGING_FROM?.trim();
      const profileId = env.TELNYX_MESSAGING_PROFILE_ID?.trim();

      if (!apiKey || !from) {
        throw notConfigured(!apiKey ? "missing-api-key" : "missing-sender");
      }

      const client = clientFactory({
        apiKey,
        maxRetries: 0,
        timeout: TELNYX_MESSAGING_TIMEOUT_MS,
      });

      try {
        // An ordinary phone-number send does not require messaging_profile_id,
        // but the configured sender must be attached to an enabled profile.
        // The profile ID is optional; when omitted, discover the enabled
        // profile that owns the sender instead of skipping the safety check.
        let senderReady = false;
        if (profileId) {
          const profile = await client.messagingProfiles.retrieve(profileId);
          senderReady = profile.data?.enabled === true
            && await senderIsAttached(client, profileId, from);
        } else {
          for await (const profile of client.messagingProfiles.list()) {
            if (!profile.id || profile.enabled !== true) continue;
            if (await senderIsAttached(client, profile.id, from)) {
              senderReady = true;
              break;
            }
          }
        }
        if (!senderReady) {
          throw notConfigured("sender-not-attached-to-enabled-messaging-profile");
        }

        const webhookUrl = defaultWebhookUrl(env);
        const webhookFailoverUrl = defaultFailoverWebhookUrl(env);
        const response = await client.messages.send({
          from,
          to,
          text: body,
          type: "SMS",
          ...(webhookUrl ? { webhook_url: webhookUrl } : {}),
          ...(webhookFailoverUrl ? { webhook_failover_url: webhookFailoverUrl } : {}),
        });
        const providerMessageId = response.data?.id;
        if (!providerMessageId) {
          throw new SmsSendError({
            code: "TELNYX_INVALID_RESPONSE",
            retryable: true,
            userMessage: "We could not send the verification code. Please try again shortly.",
          });
        }

        // A successful send response means accepted/queued, never delivered.
        return { providerMessageId, status: "queued" };
      } catch (error) {
        if (error instanceof SmsSendError) throw error;
        throw mapTelnyxError(error);
      }
    },
  };
}

/**
 * Verifies Telnyx's Ed25519 signature over the exact raw request body.
 * Signed bytes are `timestamp + "|" + rawBody`; timestamps outside the
 * five-minute window are rejected.
 */
export function verifyTelnyxWebhook(
  rawBody: string,
  headers: Headers,
  publicKeyBase64: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  const signatureBase64 = headers.get("telnyx-signature-ed25519");
  const timestamp = headers.get("telnyx-timestamp");
  if (!signatureBase64 || !timestamp || !/^\d+$/.test(timestamp)) return false;

  const timestampSeconds = Number.parseInt(timestamp, 10);
  if (!Number.isFinite(timestampSeconds)) return false;
  if (Math.abs(nowSeconds - timestampSeconds) > WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS) {
    return false;
  }

  const keyBytes = Buffer.from(publicKeyBase64, "base64");
  if (keyBytes.length !== 32) return false;
  const signature = Buffer.from(signatureBase64, "base64");
  if (signature.length !== 64) return false;

  try {
    // Node expects an Ed25519 SPKI key; this is the standard 32-byte raw key
    // prefix required by createPublicKey.
    const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
    const publicKey = createPublicKey({
      key: Buffer.concat([spkiPrefix, keyBytes]),
      format: "der",
      type: "spki",
    });
    return verify(
      null,
      Buffer.from(`${timestamp}|${rawBody}`, "utf8"),
      publicKey,
      signature,
    );
  } catch {
    return false;
  }
}
