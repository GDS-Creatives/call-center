import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/server/db", () => ({
  query: mocks.query,
  queryOne: mocks.queryOne,
  transaction: mocks.transaction,
}));

import { POST } from "./route";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicDer = publicKey.export({ format: "der", type: "spki" }) as Buffer;
const publicKeyBase64 = publicDer.subarray(-32).toString("base64");

let seenEventIds: Set<string>;
let providerStatus: string | null;

beforeEach(() => {
  vi.clearAllMocks();
  seenEventIds = new Set<string>();
  providerStatus = "queued";
  process.env.TELNYX_PUBLIC_KEY = publicKeyBase64;
  mocks.transaction.mockImplementation(async (fn: (client: { query: typeof mocks.query }) => Promise<unknown>) => {
    return fn({ query: mocks.query });
  });
  mocks.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("INSERT INTO app.telnyx_messaging_events")) {
      const eventId = String(params[0]);
      if (seenEventIds.has(eventId)) return [];
      seenEventIds.add(eventId);
      return [{ event_id: eventId }];
    }
    if (sql.includes("SET attempt = GREATEST")) return [];
    if (sql.includes("UPDATE app.phone_verifications")) {
      const incoming = String(params[1]);
      if (providerStatus === "delivered" || providerStatus === "delivery_failed" || providerStatus === "delivery_unconfirmed") {
        return [];
      }
      if (incoming === "delivered" || incoming === "delivery_failed" || incoming === "delivery_unconfirmed") {
        providerStatus = incoming;
        return [];
      }
      if (providerStatus === null || (providerStatus === "queued" && incoming === "sent")) {
        providerStatus = incoming;
      }
      return [];
    }
    return [];
  });
  mocks.queryOne.mockResolvedValue(null);
});

function signedRequest(body: unknown, timestamp = Math.floor(Date.now() / 1000)): Request {
  const rawBody = typeof body === "string" ? body : JSON.stringify(body);
  const signature = sign(null, Buffer.from(`${timestamp}|${rawBody}`, "utf8"), privateKey);
  return new Request("https://example.test/api/webhooks/telnyx/messaging", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Telnyx-Signature-Ed25519": signature.toString("base64"),
      "Telnyx-Timestamp": String(timestamp),
    },
    body: rawBody,
  });
}

function finalizedEvent(eventId = "event-finalized") {
  return {
    data: {
      id: eventId,
      event_type: "message.finalized",
      payload: {
        id: "provider-message-1",
        to: [{ phone_number: "+15559876543", status: "delivered" }],
        errors: [],
      },
    },
    meta: { attempt: 1 },
  };
}

describe("POST /api/webhooks/telnyx/messaging", () => {
  it("rejects a bad signature without applying the event", async () => {
    const request = signedRequest(finalizedEvent());
    request.headers.set("Telnyx-Signature-Ed25519", Buffer.alloc(64, 1).toString("base64"));

    const response = await POST(request, { params: Promise.resolve({}) });

    expect(response.status).toBe(401);
    expect(seenEventIds.size).toBe(0);
    expect(providerStatus).toBe("queued");
  });

  it("applies a finalized event idempotently and never regresses delivered to sent", async () => {
    const first = await POST(signedRequest(finalizedEvent()), { params: Promise.resolve({}) });
    expect(first.status).toBe(200);
    expect(providerStatus).toBe("delivered");

    const repeat = await POST(signedRequest(finalizedEvent()), { params: Promise.resolve({}) });
    expect(repeat.status).toBe(200);
    expect(providerStatus).toBe("delivered");
    expect(seenEventIds.size).toBe(1);

    const lateSent = await POST(signedRequest({
      data: {
        id: "event-late-sent",
        event_type: "message.sent",
        payload: {
          id: "provider-message-1",
          to: [{ phone_number: "+15559876543", status: "sent" }],
        },
      },
      meta: { attempt: 2 },
    }), { params: Promise.resolve({}) });

    expect(lateSent.status).toBe(200);
    expect(providerStatus).toBe("delivered");
    expect(seenEventIds.size).toBe(2);
  });

  it("acknowledges an unknown event type with 200 and ignores it", async () => {
    const response = await POST(signedRequest({
      data: { id: "event-unknown", event_type: "message.some_future_event" },
      meta: { attempt: 1 },
    }), { params: Promise.resolve({}) });

    expect(response.status).toBe(200);
    expect(seenEventIds.size).toBe(0);
    expect(providerStatus).toBe("queued");
  });
});
