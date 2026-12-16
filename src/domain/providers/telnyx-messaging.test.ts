import { describe, expect, it, vi } from "vitest";
import { APIError } from "telnyx";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  createTelnyxSmsProvider,
  verifyTelnyxWebhook,
  type TelnyxClientOptions,
} from "./telnyx-messaging";

const FULL_ENV = {
  TELNYX_API_KEY: "key_test",
  TELNYX_MESSAGING_FROM: "+15551234567",
  TELNYX_MESSAGING_PROFILE_ID: "profile-1",
  TELNYX_MESSAGING_WEBHOOK_URL: "https://example.test/api/webhooks/telnyx/messaging",
  TELNYX_MESSAGING_WEBHOOK_FAILOVER_URL: "https://example.test/api/webhooks/telnyx/messaging-failover",
};

function fakeClient(send = vi.fn().mockResolvedValue({
  data: { id: "provider-message-1", to: [{ status: "queued" }] },
})) {
  return {
    messages: { send },
    messagingProfiles: {
      list: vi.fn(async function* () {
        yield { id: "profile-1", enabled: true };
      }),
      retrieve: vi.fn().mockResolvedValue({ data: { enabled: true } }),
      listPhoneNumbers: vi.fn(async function* () {
        yield { phone_number: "+15551234567" };
      }),
    },
  };
}

describe("createTelnyxSmsProvider", () => {
  it("constructs a dedicated client with retries disabled and a 10 second timeout", async () => {
    const client = fakeClient();
    let captured: TelnyxClientOptions | undefined;
    const provider = createTelnyxSmsProvider({
      env: FULL_ENV,
      clientFactory: (options) => {
        captured = options;
        return client as never;
      },
    });

    await provider.sendOtp({ to: "+15559876543", body: "Your code is 123456." });

    expect(captured).toMatchObject({ maxRetries: 0, timeout: 10_000 });
  });

  it("uses client.messages.send with the exact Telnyx messaging fields", async () => {
    const client = fakeClient();
    const provider = createTelnyxSmsProvider({
      env: FULL_ENV,
      clientFactory: () => client as never,
    });

    const result = await provider.sendOtp({ to: "+15559876543", body: "Your code is 123456." });

    expect(client.messages.send).toHaveBeenCalledWith({
      from: "+15551234567",
      to: "+15559876543",
      text: "Your code is 123456.",
      type: "SMS",
      webhook_url: FULL_ENV.TELNYX_MESSAGING_WEBHOOK_URL,
      webhook_failover_url: FULL_ENV.TELNYX_MESSAGING_WEBHOOK_FAILOVER_URL,
    });
    expect(result).toEqual({ providerMessageId: "provider-message-1", status: "queued" });
  });

  it("fails closed with a clear configuration error when messaging is not configured", async () => {
    const provider = createTelnyxSmsProvider({
      env: { TELNYX_API_KEY: "key_test" },
      clientFactory: vi.fn(),
    });

    await expect(provider.sendOtp({ to: "+15559876543", body: "123456" }))
      .rejects.toMatchObject({
        code: "TELNYX_NOT_CONFIGURED",
        retryable: false,
        userMessage: expect.stringContaining("not yet configured"),
      });
  });

  it("discovers an enabled sender profile when the optional profile ID is omitted", async () => {
    const client = fakeClient();
    const provider = createTelnyxSmsProvider({
      env: {
        TELNYX_API_KEY: FULL_ENV.TELNYX_API_KEY,
        TELNYX_MESSAGING_FROM: FULL_ENV.TELNYX_MESSAGING_FROM,
        TELNYX_MESSAGING_WEBHOOK_URL: FULL_ENV.TELNYX_MESSAGING_WEBHOOK_URL,
      },
      clientFactory: () => client as never,
    });

    const result = await provider.sendOtp({ to: "+15559876543", body: "Your code is 123456." });

    expect(result.providerMessageId).toBe("provider-message-1");
    expect(client.messagingProfiles.list).toHaveBeenCalled();
  });

  it("fails closed when the sender is not attached to the enabled messaging profile", async () => {
    const client = fakeClient();
    client.messagingProfiles.listPhoneNumbers = vi.fn(async function* () {
      yield { phone_number: "+15550000000" };
    });
    const provider = createTelnyxSmsProvider({
      env: FULL_ENV,
      clientFactory: () => client as never,
    });

    await expect(provider.sendOtp({ to: "+15559876543", body: "123456" }))
      .rejects.toMatchObject({ code: "TELNYX_NOT_CONFIGURED" });
    expect(client.messages.send).not.toHaveBeenCalled();
  });

  it("distinguishes 40300 recipient STOP from sender profile configuration", async () => {
    const stopClient = fakeClient(vi.fn().mockRejectedValue(new APIError(
      403,
      { errors: [{ code: "40300", detail: "Recipient has sent STOP and is opted out" }] },
      "Forbidden",
      new Headers(),
    )));
    const stopProvider = createTelnyxSmsProvider({
      env: FULL_ENV,
      clientFactory: () => stopClient as never,
    });
    await expect(stopProvider.sendOtp({ to: "+15559876543", body: "123456" }))
      .rejects.toMatchObject({ code: "TELNYX_RECIPIENT_OPTED_OUT", retryable: false });

    const profileClient = fakeClient(vi.fn().mockRejectedValue(new APIError(
      403,
      { errors: [{ code: "40300", detail: "The from number +15551234567 is not assigned to a messaging profile." }] },
      "Forbidden",
      new Headers(),
    )));
    const profileProvider = createTelnyxSmsProvider({
      env: FULL_ENV,
      clientFactory: () => profileClient as never,
    });
    await expect(profileProvider.sendOtp({ to: "+15559876543", body: "123456" }))
      .rejects.toMatchObject({ code: "TELNYX_NOT_CONFIGURED", retryable: false });
  });
});

describe("verifyTelnyxWebhook", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicDer = publicKey.export({ format: "der", type: "spki" }) as Buffer;
  const publicKeyBase64 = publicDer.subarray(-32).toString("base64");

  function signedRequest(rawBody: string, timestamp = Math.floor(Date.now() / 1000)) {
    const signature = sign(null, Buffer.from(`${timestamp}|${rawBody}`, "utf8"), privateKey);
    return new Headers({
      "Telnyx-Signature-Ed25519": signature.toString("base64"),
      "Telnyx-Timestamp": String(timestamp),
    });
  }

  it("accepts a valid Ed25519 signature over the exact raw body", () => {
    const rawBody = '{"data":{"id":"event-1"}}';
    expect(verifyTelnyxWebhook(rawBody, signedRequest(rawBody), publicKeyBase64)).toBe(true);
  });

  it("rejects a bad signature", () => {
    const rawBody = '{"data":{"id":"event-1"}}';
    const headers = signedRequest(rawBody);
    headers.set("Telnyx-Signature-Ed25519", Buffer.alloc(64, 1).toString("base64"));
    expect(verifyTelnyxWebhook(rawBody, headers, publicKeyBase64)).toBe(false);
  });

  it("rejects a timestamp older than five minutes", () => {
    const rawBody = '{"data":{"id":"event-1"}}';
    const timestamp = Math.floor(Date.now() / 1000) - 301;
    expect(verifyTelnyxWebhook(rawBody, signedRequest(rawBody, timestamp), publicKeyBase64)).toBe(false);
  });

  it("requires the exact raw body rather than a re-serialized equivalent", () => {
    const rawBody = '{"data": {"id":"event-1"}}';
    const headers = signedRequest(rawBody);
    const reserialized = JSON.stringify(JSON.parse(rawBody));
    expect(verifyTelnyxWebhook(reserialized, headers, publicKeyBase64)).toBe(false);
  });
});
