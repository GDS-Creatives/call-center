import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The webhook evidence writer (Phase E2).
 *
 * These tests prove the two halves that matter:
 *
 *   1. THE REDACTION — nothing sensitive can reach the evidence row. The
 *      allowlist is strictly positive AND every value must match the shape
 *      its key is allowed to carry. A key name alone is not enough: the
 *      independent review found that `{"metadata":{"id":"victim@example.com"}}`
 *      was stored, and that a card number could sit under `amount`.
 *   2. THE WRITER'S CONTRACT — one row per delivery, the repeat counter in
 *      exactly one place, and the status precedence
 *      (error > duplicate > ignored > ok) decided by ONE pure function.
 */

const poolConnectMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/webhook-db", () => ({
  webhookEvidencePool: () => ({ connect: poolConnectMock }),
}));

import {
  asUuid,
  redactWebhookHeaders,
  redactWebhookPayload,
  recordWebhookDelivery,
  resolveWebhookStatus,
  safeEventType,
  safeProviderEventId,
  safeRelatedId,
  webhookPayloadHash,
  MAX_REDACTED_CHARS,
  WEBHOOK_SOURCES,
  WEBHOOK_STATUSES,
} from "./webhook-log";

function makeClient(rows: Record<string, unknown>[] = []) {
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    if (sql.includes("app.webhook_event_keys")) {
      return { rows: [{ delivery_count: rows[0]?.delivery_count ?? 1 }] };
    }
    return { rows: [] };
  });
  return {
    query,
    release: vi.fn(),
  };
}

/** The values the delivery INSERT was called with. */
function deliveryInsertValues(client: ReturnType<typeof makeClient>): unknown[] {
  const insert = client.query.mock.calls.find(
    (call) => typeof call[0] === "string" && call[0].includes("INSERT INTO app.webhook_events"),
  );
  return (insert?.[1] ?? []) as unknown[];
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TRUSTED_PROXY_HEADER = "x-forwarded-for";
  process.env.DEVICE_FINGERPRINT_SECRET = "test-secret-0123456789";
});

describe("webhook evidence — the status precedence is ONE pure function", () => {
  it("keeps the closed vocabulary", () => {
    expect(WEBHOOK_STATUSES).toEqual(["ok", "error", "ignored", "duplicate"]);
    expect(WEBHOOK_SOURCES).toEqual(["stripe", "retreaver", "telnyx", "didit"]);
  });

  it("ranks error > duplicate > ignored > ok", () => {
    // An error beats everything, even a repeat.
    expect(resolveWebhookStatus({ errored: true, deliveryCount: 7, actedOn: true })).toBe("error");
    expect(resolveWebhookStatus({ errored: true, deliveryCount: 1, actedOn: false })).toBe("error");
    // A repeat beats "we did nothing with it".
    expect(resolveWebhookStatus({ errored: false, deliveryCount: 2, actedOn: true })).toBe("duplicate");
    expect(resolveWebhookStatus({ errored: false, deliveryCount: 2, actedOn: false })).toBe("duplicate");
    // A valid delivery of an event type we have no branch for.
    expect(resolveWebhookStatus({ errored: false, deliveryCount: 1, actedOn: false })).toBe("ignored");
    // The happy path.
    expect(resolveWebhookStatus({ errored: false, deliveryCount: 1, actedOn: true })).toBe("ok");
  });

  it("treats a delivery with no key row as never a duplicate", () => {
    // A provider event with no id (a Retreaver ping) has no counter, so it
    // can never be called a repeat.
    expect(resolveWebhookStatus({ errored: false, deliveryCount: 0, actedOn: true })).toBe("ok");
  });
});

describe("webhook evidence — the redaction is an allowlist of KEYS AND SHAPES", () => {
  it("keeps the object ids, the event type and the money", () => {
    const { redacted } = redactWebhookPayload({
      id: "evt_123",
      object: "event",
      type: "checkout.session.completed",
      amount_total: 5000,
      currency: "usd",
      livemode: true,
      data: {
        object: {
          id: "cs_123",
          payment_intent: "pi_123",
          client_reference_id: "re_123",
          metadata: { agent_id: "3f6d7e8a-9b0c-4d1e-8f2a-3b4c5d6e7f80", type: "agent_wallet_topup" },
        },
      },
    });

    expect(redacted).toMatchObject({
      id: "evt_123",
      object: "event",
      type: "checkout.session.completed",
      amount_total: 5000,
      currency: "usd",
      livemode: true,
    });
    expect((redacted?.data as Record<string, unknown>).object).toMatchObject({
      id: "cs_123",
      payment_intent: "pi_123",
      client_reference_id: "re_123",
    });
    expect(
      (redacted?.data as Record<string, unknown>).object &&
        ((redacted?.data as Record<string, unknown>).object as Record<string, unknown>).metadata,
    ).toMatchObject({ agent_id: "3f6d7e8a-9b0c-4d1e-8f2a-3b4c5d6e7f80" });
  });

  it("DROPS personal data, card data, secrets and phone numbers", () => {
    const { redacted } = redactWebhookPayload({
      id: "evt_123",
      email: "someone@example.com",
      customer_email: "someone@example.com",
      phone: "+15551234567",
      caller: "+15551234567",
      caller_phone_number: "+15551234567",
      name: "Jane Doe",
      address: { line1: "1 Main Street" },
      card: { number: "4242424242424242", cvc: "123" },
      client_secret: "sk_live_secret",
      password: "hunter2",
      token: "tok_secret",
      signature: "sig_secret",
      url: "https://example.com/reset?tok=abc",
      amount: 100,
    });

    const stored = JSON.stringify(redacted);
    expect(stored).not.toContain("someone@example.com");
    expect(stored).not.toContain("15551234567");
    expect(stored).not.toContain("Jane Doe");
    expect(stored).not.toContain("Main Street");
    expect(stored).not.toContain("4242424242424242");
    expect(stored).not.toContain("sk_live_secret");
    expect(stored).not.toContain("hunter2");
    expect(stored).not.toContain("tok_secret");
    expect(stored).not.toContain("sig_secret");
    expect(stored).not.toContain("reset?tok=abc");
    // The safe fields survive.
    expect(redacted).toMatchObject({ id: "evt_123", amount: 100 });
  });

  // -------------------------------------------------------------------------
  // THE ADVERSARIAL CASES — the ones the independent review found.
  // -------------------------------------------------------------------------

  it("rejects an EMAIL hidden under an ALLOWED key (metadata.id)", () => {
    const { redacted } = redactWebhookPayload({
      metadata: { id: "victim@example.com" },
    });
    const stored = JSON.stringify(redacted);
    expect(stored).not.toContain("victim@example.com");
    // The container survives, the forbidden value does not.
    expect((redacted?.metadata as Record<string, unknown> | undefined)?.id).toBeUndefined();
  });

  it("rejects an EMAIL hidden under EVERY allowed free-form key", () => {
    const email = "victim@example.com";
    const { redacted } = redactWebhookPayload({
      id: email,
      object: email,
      type: email,
      status: email,
      reason: email,
      metadata: { type: email, status: email, reason: email, object: email },
    });
    expect(JSON.stringify(redacted)).not.toContain("victim@example.com");
  });

  it("rejects a JSON DOCUMENT hidden under an allowed key", () => {
    const { redacted } = redactWebhookPayload({
      id: JSON.stringify({ email: "victim@example.com" }),
      status: JSON.stringify({ card: "4242424242424242" }),
    });
    const stored = JSON.stringify(redacted);
    expect(stored).not.toContain("victim@example.com");
    expect(stored).not.toContain("4242424242424242");
  });

  it("rejects a CARD NUMBER hidden under the money keys", () => {
    const { redacted } = redactWebhookPayload({
      amount: 4242424242424242,
      amount_total: 4242424242424242,
      amount_cents: 4242424242424242,
      fee_cents: 4242424242424242,
    });
    expect(JSON.stringify(redacted)).not.toContain("4242424242424242");
    // A real amount survives.
    const kept = redactWebhookPayload({ amount: 5000 });
    expect(kept.redacted).toMatchObject({ amount: 5000 });
  });

  it("rejects a PHONE NUMBER hidden under an allowed key", () => {
    const { redacted } = redactWebhookPayload({
      afid: "15551234567",
      cid: "15551234567",
      sid: "15551234567",
      status: "15551234567",
    });
    expect(JSON.stringify(redacted)).not.toContain("15551234567");
  });

  it("rejects a NON-UUID under our own id keys", () => {
    const { redacted } = redactWebhookPayload({
      agent_id: "victim@example.com",
      agency_id: "not-a-uuid",
      campaign_id: "15551234567",
      metadata: { agent_id: "victim@example.com" },
    });
    const stored = JSON.stringify(redacted);
    expect(stored).not.toContain("victim@example.com");
    expect(stored).not.toContain("not-a-uuid");
    expect(stored).not.toContain("15551234567");
  });

  it("rejects a value that is not a provider object id", () => {
    const { redacted } = redactWebhookPayload({
      id: "4242424242424242",
      payment_intent: "victim@example.com",
      session: "15551234567",
    });
    const stored = JSON.stringify(redacted);
    expect(stored).not.toContain("4242424242424242");
    expect(stored).not.toContain("victim@example.com");
    expect(stored).not.toContain("15551234567");
  });

  it("DROPS primitive ARRAY ELEMENTS — an element has no key, so it gets the strictest rule", () => {
    // An array element bypasses every keyed rule, so the first version of
    // this file let it through untouched. These are the exact vectors the
    // independent review demonstrated.
    const { redacted } = redactWebhookPayload({
      data: ["victim@example.com", 4242424242424242, "JaneDoe", "Jane Doe", "evt_ok_1"],
      metadata: { items: ["victim@example.com", 4242424242424242, "JaneDoe"] },
    });
    const stored = JSON.stringify(redacted);
    expect(stored).not.toContain("victim@example.com");
    expect(stored).not.toContain("4242424242424242");
    expect(stored).not.toContain("JaneDoe");
    expect(stored).not.toContain("Jane Doe");
    // A real identifier inside an array survives.
    expect(JSON.stringify((redacted?.data as unknown[] | undefined))).toContain("evt_ok_1");
  });

  it("DROPS a provider id that carries a long digit run", () => {
    // The prefix is not a guarantee: anybody controls the body, so a
    // well-shaped provider id can still be a card number.
    const { redacted } = redactWebhookPayload({
      id: "evt_1234567",
      payment_intent: "pi_4242424242424242",
      session: "cs_15551234567",
    });
    const stored = JSON.stringify(redacted);
    expect(stored).not.toContain("1234567");
    expect(stored).not.toContain("4242424242424242");
    expect(stored).not.toContain("15551234567");
  });

  it("keeps the provider ids of every instrumented Stripe event type", () => {
    // The first version of the prefix list was missing disputes, discounts,
    // line items, payouts, transfers and customer-balance transactions, so
    // those legitimate ids simply vanished from the evidence.
    const { redacted } = redactWebhookPayload({
      data: {
        object: { id: "dp_1" },
        refunds: { id: "re_2" },
        discounts: { id: "di_3" },
        items: { id: "li_4" },
        lines: { id: "li_5" },
      },
      metadata: { id: "po_6" },
      items: { id: "tr_7" },
      lines: { id: "cbtxn_8" },
      charge: "ch_9",
      payment_intent: "pi_10",
      session: "cs_11",
      invoice: "in_12",
      subscription: "sub_13",
      refund: "re_14",
    });
    const stored = JSON.stringify(redacted);
    for (const id of [
      "dp_1",
      "re_2",
      "di_3",
      "li_4",
      "li_5",
      "po_6",
      "tr_7",
      "cbtxn_8",
      "ch_9",
      "pi_10",
      "cs_11",
      "in_12",
      "sub_13",
      "re_14",
    ]) {
      expect(stored).toContain(id);
    }
  });

  it("caps the STORED fragment at the hard limit, even with many allowed keys", () => {
    // Every key here IS allowed, so the fragment is genuinely large — this
    // is the case a key-only budget gets wrong. The array under `data` is
    // full of allowed children with maximum-length values.
    const wide = {
      data: Array.from({ length: 100 }, (_unused, i) => ({
        id: `evt_${String(i).padStart(4, "0")}${"x".repeat(60)}`,
        type: "y".repeat(120),
        reason: "z".repeat(120),
        amount_total: 5000,
      })),
      metadata: {
        type: "m".repeat(120),
        status: "n".repeat(120),
        agent_id: "3f6d7e8a-9b0c-4d1e-8f2a-3b4c5d6e7f80",
      },
    };

    const { redacted, truncated } = redactWebhookPayload(wide);
    const stored = JSON.stringify(redacted);
    expect(stored.length).toBeLessThanOrEqual(MAX_REDACTED_CHARS);
    expect(truncated).toBe(true);
  });

  it("keeps only the allowlisted headers — never the signature or the token", () => {
    const headers = new Headers({
      "content-type": "application/json",
      "user-agent": "Stripe/1.0",
      "stripe-signature": "t=123,v1=supersecret",
      authorization: "Bearer supersecret",
      cookie: "session=supersecret",
      "x-api-key": "supersecret",
    });

    const redacted = redactWebhookHeaders(headers);

    expect(redacted).toEqual({ "content-type": "application/json", "user-agent": "Stripe/1.0" });
    expect(JSON.stringify(redacted)).not.toContain("supersecret");
  });

  it("rejects header values that smuggle data through an allowed header name", () => {
    const headers = new Headers({
      "user-agent": "victim@example.com",
      "x-request-id": "4242424242424242",
      "content-type": "victim@example.com",
    });

    const redacted = redactWebhookHeaders(headers);
    const stored = JSON.stringify(redacted);
    expect(stored).not.toContain("victim@example.com");
    expect(stored).not.toContain("4242424242424242");
  });

  it("hashes the raw body, and the hash is not the body", () => {
    const hash = webhookPayloadHash('{"id":"evt_1"}');
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toContain("evt_1");
    // The same bytes always hash the same way; different bytes never do.
    expect(webhookPayloadHash('{"id":"evt_1"}')).toBe(hash);
    expect(webhookPayloadHash('{"id":"evt_2"}')).not.toBe(hash);
    expect(webhookPayloadHash(null)).toBeNull();
  });

  it("only accepts a uuid for the identity columns", () => {
    expect(asUuid("3f6d7e8a-9b0c-4d1e-8f2a-3b4c5d6e7f80")).toBe(
      "3f6d7e8a-9b0c-4d1e-8f2a-3b4c5d6e7f80",
    );
    expect(asUuid("not-a-uuid")).toBeNull();
    expect(asUuid("cs_test_123")).toBeNull();
    expect(asUuid(null)).toBeNull();
  });

  it("validates an event type on its own terms", () => {
    expect(safeEventType("checkout.session.completed")).toBe("checkout.session.completed");
    expect(safeEventType("victim@example.com")).toBeNull();
    expect(safeEventType("15551234567")).toBeNull();
    expect(safeEventType("")).toBeNull();
    expect(safeEventType(null)).toBeNull();
  });

  it("validates the PROVIDER EVENT ID per source — it is the key of the repeat counter", () => {
    // Stripe: only a real event id may claim the counter.
    expect(safeProviderEventId("stripe", "evt_1AbC")).toBe("evt_1AbC");
    expect(safeProviderEventId("stripe", "cs_test_123")).toBeNull();
    expect(safeProviderEventId("stripe", "victim@example.com")).toBeNull();
    expect(safeProviderEventId("stripe", "evt_1234567")).toBeNull();

    // Retreaver: the call uuid is an opaque token, and it still has to pass
    // the personal-data screen — an arbitrary string may never pose as one.
    expect(safeProviderEventId("retreaver", "0a1b2c3d-4e5f-6a7b-8c9d-0e1f2a3b4c5d")).toBe(
      "0a1b2c3d-4e5f-6a7b-8c9d-0e1f2a3b4c5d",
    );
    expect(safeProviderEventId("retreaver", "call_abc123")).toBe("call_abc123");
    expect(safeProviderEventId("retreaver", "victim@example.com")).toBeNull();
    expect(safeProviderEventId("retreaver", "15551234567")).toBeNull();
    expect(safeProviderEventId("retreaver", "not a token")).toBeNull();

    // The other sources are not instrumented yet, but the rule exists now.
    expect(safeProviderEventId("telnyx", "msg_abc123")).toBe("msg_abc123");
    expect(safeProviderEventId("didit", "victim@example.com")).toBeNull();
    expect(safeProviderEventId("stripe", null)).toBeNull();

    // M1 — Didit's documented event_id is a UUID, and a digit-heavy UUID
    // carries a 7+ digit run that the personal-data screen would reject. A
    // canonical RFC-4122 UUID is safe by shape and is accepted BEFORE that
    // screen (for every source except stripe, which stays `evt_…` only).
    const digitHeavyUuid = "11111111-2222-3333-4444-555555555555";
    expect(safeProviderEventId("didit", digitHeavyUuid)).toBe(digitHeavyUuid);
    expect(safeProviderEventId("didit", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")).toBe(
      "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    );
    expect(safeProviderEventId("retreaver", digitHeavyUuid)).toBe(digitHeavyUuid);
    expect(safeProviderEventId("stripe", digitHeavyUuid)).toBeNull();
    // A digit run that is NOT a UUID is still rejected.
    expect(safeProviderEventId("didit", "11111111222233334444555555555555")).toBeNull();
    expect(safeProviderEventId("didit", "15551234567")).toBeNull();
  });

  it("validates the RELATED ID on its own terms", () => {
    expect(safeRelatedId("cs_test_123")).toBe("cs_test_123");
    expect(safeRelatedId("3f6d7e8a-9b0c-4d1e-8f2a-3b4c5d6e7f80")).toBe(
      "3f6d7e8a-9b0c-4d1e-8f2a-3b4c5d6e7f80",
    );
    expect(safeRelatedId("victim@example.com")).toBeNull();
    expect(safeRelatedId("pi_4242424242424242")).toBeNull();
    expect(safeRelatedId("")).toBeNull();
  });
});

describe("webhook evidence — the writer", () => {
  it("writes ONE delivery row and never stores the raw payload", async () => {
    const client = makeClient();
    poolConnectMock.mockResolvedValue(client);

    const result = await recordWebhookDelivery({
      request: new Request("https://coveragecalls.com/api/webhooks/stripe", {
        headers: { "x-forwarded-for": "203.0.113.9" },
      }),
      source: "stripe",
      errored: false,
      actedOn: true,
      verified: true,
      eventType: "checkout.session.completed",
      providerEventId: "evt_1",
      responseCode: 200,
      rawBody: '{"id":"evt_1","email":"someone@example.com"}',
      payload: { id: "evt_1", email: "someone@example.com" },
    });

    expect(result.status).toBe("ok");
    expect(result.deliveryCount).toBe(1);

    const inserts = client.query.mock.calls.filter(
      (call) => typeof call[0] === "string" && call[0].includes("INSERT INTO app.webhook_events"),
    );
    expect(inserts).toHaveLength(1);

    const values = inserts[0][1] as unknown[];
    const stored = JSON.stringify(values);
    expect(stored).not.toContain("someone@example.com");
    // The hash of the raw body IS stored — that is the point of it.
    expect(values[10]).toMatch(/^[a-f0-9]{64}$/);
    expect(client.query).toHaveBeenCalledWith("COMMIT");
  });

  it("counts the repeat in the KEY table and PERSISTS the repeat as 'duplicate'", async () => {
    const client = makeClient([{ delivery_count: 2 }]);
    poolConnectMock.mockResolvedValue(client);

    const result = await recordWebhookDelivery({
      request: new Request("https://coveragecalls.com/api/webhooks/stripe"),
      source: "stripe",
      errored: false,
      actedOn: true,
      verified: true,
      providerEventId: "evt_1",
      responseCode: 200,
      rawBody: "{}",
      payload: {},
    });

    expect(result.deliveryCount).toBe(2);
    expect(result.status).toBe("duplicate");

    // The STATUS that was PERSISTED must be 'duplicate' — not just the
    // status the writer returned. A writer that returns 'duplicate' but
    // stores 'ok' would pass a return-value-only test.
    const values = deliveryInsertValues(client);
    expect(values[3]).toBe("duplicate");
  });

  it("accepts a digit-heavy Didit UUID event id and counts its repeat as 'duplicate'", async () => {
    // M1 regression: `11111111-…` has a 7+ digit run, so the personal-data
    // screen used to drop it to null — the delivery never touched the key
    // table and every repeat was recorded `ok` instead of `duplicate`.
    const eventId = "11111111-2222-3333-4444-555555555555";
    let count = 0;
    const client = makeClient();
    client.query.mockImplementation(async (sql: string) => {
      if (sql.includes("app.webhook_event_keys")) {
        count += 1;
        return { rows: [{ delivery_count: count }] };
      }
      return { rows: [] };
    });
    poolConnectMock.mockResolvedValue(client);

    const deliver = () =>
      recordWebhookDelivery({
        request: new Request("https://coveragecalls.com/api/webhooks/didit"),
        source: "didit",
        errored: false,
        actedOn: true,
        verified: true,
        eventType: "status.updated",
        providerEventId: eventId,
        responseCode: 200,
        rawBody: "{}",
        payload: {},
      });

    const first = await deliver();
    const second = await deliver();

    expect(first).toMatchObject({ status: "ok", deliveryCount: 1 });
    expect(second).toMatchObject({ status: "duplicate", deliveryCount: 2 });

    const keyInsert = client.query.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("app.webhook_event_keys"),
    );
    expect(keyInsert?.[1]).toEqual(["didit", eventId]);

    const deliveryInserts = client.query.mock.calls.filter(
      (call) => typeof call[0] === "string" && call[0].includes("INSERT INTO app.webhook_events"),
    );
    expect(deliveryInserts).toHaveLength(2);
    const secondValues = deliveryInserts[1][1] as unknown[];
    expect(secondValues[2]).toBe(eventId); // provider_event_id
    expect(secondValues[3]).toBe("duplicate"); // persisted status
  });

  it("keeps an UNVERIFIED delivery out of the key table and gives it no event id", async () => {
    const client = makeClient();
    poolConnectMock.mockResolvedValue(client);

    const result = await recordWebhookDelivery({
      request: new Request("https://coveragecalls.com/api/webhooks/stripe"),
      source: "stripe",
      errored: true,
      actedOn: false,
      verified: false,
      // The body claims a real event id. It must not be honoured.
      providerEventId: "evt_real",
      responseCode: 401,
      rawBody: "{}",
      payload: {},
    });

    expect(result.status).toBe("error");

    const keyInsert = client.query.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("app.webhook_event_keys"),
    );
    expect(keyInsert).toBeUndefined();

    const values = deliveryInsertValues(client);
    expect(values[2]).toBeNull(); // provider_event_id
  });

  it("keeps an UNSAFE event id out of the key table even on a VERIFIED delivery", async () => {
    // The event id is its own column AND the key of the repeat counter, so
    // a VERIFIED delivery is not a free pass: an id that does not match its
    // source's shape (or that smuggles personal data) is dropped, and the
    // key table is left alone.
    const client = makeClient();
    poolConnectMock.mockResolvedValue(client);

    await recordWebhookDelivery({
      request: new Request("https://coveragecalls.com/api/webhooks/retreaver"),
      source: "retreaver",
      errored: false,
      actedOn: true,
      verified: true,
      providerEventId: "victim@example.com",
      responseCode: 200,
      rawBody: "{}",
      payload: {},
    });

    const keyTouch = client.query.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("app.webhook_event_keys"),
    );
    expect(keyTouch).toBeUndefined();

    const values = deliveryInsertValues(client);
    expect(values[2]).toBeNull(); // provider_event_id
    expect(JSON.stringify(values)).not.toContain("victim@example.com");
  });

  it("never throws to the caller when the WRITE fails", async () => {
    const client = makeClient();
    // The insert fails, after the transaction has already begun — so the
    // transaction must be rolled back.
    client.query.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO app.webhook_events")) {
        throw new Error("database unavailable");
      }
      if (sql.includes("app.webhook_event_keys")) {
        return { rows: [{ delivery_count: 1 }] };
      }
      return { rows: [] };
    });
    poolConnectMock.mockResolvedValue(client);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const result = await recordWebhookDelivery({
        request: new Request("https://coveragecalls.com/api/webhooks/stripe"),
        source: "stripe",
        errored: false,
        actedOn: true,
        verified: true,
        providerEventId: "evt_1",
        responseCode: 200,
        rawBody: "{}",
        payload: {},
      });

      expect(result.status).toBe("ok");
      expect(warn).toHaveBeenCalled();
      expect(client.query).toHaveBeenCalledWith("ROLLBACK");
      // The connection goes back to the pool either way.
      expect(client.release).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("never throws to the caller when the TRANSACTION cannot even begin", async () => {
    const client = makeClient();
    client.query.mockImplementation(async (sql: string) => {
      if (sql === "BEGIN") throw new Error("cannot begin");
      return { rows: [] };
    });
    poolConnectMock.mockResolvedValue(client);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const result = await recordWebhookDelivery({
        request: new Request("https://coveragecalls.com/api/webhooks/stripe"),
        source: "stripe",
        errored: false,
        actedOn: true,
        verified: true,
        providerEventId: "evt_1",
        responseCode: 200,
        rawBody: "{}",
        payload: {},
      });

      expect(result.status).toBe("ok");
      expect(warn).toHaveBeenCalled();
      expect(client.release).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("never throws to the caller when the POOL cannot be reached", async () => {
    poolConnectMock.mockRejectedValue(new Error("connection refused"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const result = await recordWebhookDelivery({
        request: new Request("https://coveragecalls.com/api/webhooks/stripe"),
        source: "stripe",
        errored: false,
        actedOn: true,
        verified: true,
        providerEventId: "evt_1",
        responseCode: 200,
        rawBody: "{}",
        payload: {},
      });

      // The evidence is lost; the product is not.
      expect(result.status).toBe("ok");
      expect(result.deliveryCount).toBe(0);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("records the resolved address, never a caller-supplied one", async () => {
    const client = makeClient();
    poolConnectMock.mockResolvedValue(client);

    await recordWebhookDelivery({
      request: new Request("https://coveragecalls.com/api/webhooks/stripe", {
        headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" },
      }),
      source: "stripe",
      errored: false,
      actedOn: true,
      verified: true,
      providerEventId: "evt_1",
      responseCode: 200,
      rawBody: "{}",
      payload: {},
    });

    const values = deliveryInsertValues(client);
    expect(values[4]).toBe("203.0.113.9");
    expect(values[5]).toBe("x-forwarded-for");
    expect(values[6]).toBe(true);
  });

  it("uses a SAVEPOINT inside a CALLER'S transaction and never releases its client", async () => {
    const client = makeClient();
    const caller = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("app.webhook_event_keys")) {
          return { rows: [{ delivery_count: 1 }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    await recordWebhookDelivery(
      {
        request: new Request("https://coveragecalls.com/api/webhooks/stripe"),
        source: "stripe",
        errored: false,
        actedOn: true,
        verified: true,
        providerEventId: "evt_1",
        responseCode: 200,
        rawBody: "{}",
        payload: {},
      },
      { client: caller as never },
    );

    const sqls = caller.query.mock.calls.map((c) => String(c[0]));
    expect(sqls).toContain("SAVEPOINT webhook_log_write");
    expect(sqls).toContain("RELEASE SAVEPOINT webhook_log_write");
    // The caller's transaction is the caller's — we must not commit it.
    expect(sqls).not.toContain("COMMIT");
    expect(caller.release).not.toHaveBeenCalled();
    expect(client.release).not.toHaveBeenCalled();
  });
});
