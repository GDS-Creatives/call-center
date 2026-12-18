import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Retreaver PING delivery evidence (Phase E2).
 *
 * A ping is the publisher asking "may I forward this call?" — and the
 * unauthorised pings are exactly the fraud signal the log centre is for. So
 * every ping leaves a row, and the boundaries below are proved here:
 *
 *   1. An UNAUTHORISED ping is an ERROR delivery and never claims a
 *      provider event id.
 *   2. A REJECTED ping is NOT an error — the protocol answers 200 with a
 *      rejection and the publisher acts on the body — but it still carries
 *      its campaign's AGENCY id, because the evidence row is tenant-scoped
 *      and a rejection without its agency id would be invisible.
 *   3. A FAILED evaluation still leaves a row, and the original error is
 *      rethrown so the provider's answer does not change.
 *   4. A body that is not a JSON OBJECT is answered 401, not a 500.
 */

interface DeliveryFacts {
  source: string;
  errored: boolean;
  actedOn: boolean;
  verified: boolean;
  eventType: string | null;
  responseCode: number;
  relatedType: string | null;
  relatedId: string | null;
  agentId: string | null;
  agencyId: string | null;
}

const recordWebhookDeliveryMock = vi.hoisted(() =>
  vi.fn(async (_input: DeliveryFacts) => ({ status: "ok", deliveryCount: 1 })),
);

vi.mock("@/server/services/webhook-log", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/webhook-log")>();
  return { ...actual, recordWebhookDelivery: recordWebhookDeliveryMock };
});

const evaluatePingMock = vi.hoisted(() => vi.fn());
const isValidRetreaverTokenMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/services/ping-evaluator", () => ({
  evaluatePing: evaluatePingMock,
}));

vi.mock("@/server/services/retreaver", () => ({
  isValidRetreaverToken: isValidRetreaverTokenMock,
}));

const { POST } = await import("@/app/api/webhooks/retreaver/ping/route");

function pingRequest(
  query = "",
  body?: string,
): Request {
  return new Request(`http://localhost/api/webhooks/retreaver/ping${query}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body ?? "",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  recordWebhookDeliveryMock.mockImplementation(async () => ({
    status: "ok",
    deliveryCount: 1,
  }));
  // The shared token check behaves like the real one: only the secret is
  // accepted, and a missing token is never accepted.
  isValidRetreaverTokenMock.mockImplementation((token: string | null) => token === "secret");
  evaluatePingMock.mockResolvedValue({
    decision: "accept",
    state: "CA",
    campaignId: "campaign-1",
    agencyId: "agency-1",
    agentId: "agent-1",
  });
});

describe("retreaver ping — the delivery evidence", () => {
  it("records an ACCEPTED ping with its tenant identity", async () => {
    const response = await POST(
      pingRequest(
        "?token=secret&did=%2B15551234567&caller=%2B15559876543",
        JSON.stringify({ caller: "+15559876543" }),
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      status: "accepted",
      campaign_id: "campaign-1",
      agent_id: "agent-1",
    });

    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);
    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(facts.source).toBe("retreaver");
    expect(facts.errored).toBe(false);
    expect(facts.actedOn).toBe(true);
    expect(facts.verified).toBe(true);
    expect(facts.eventType).toBe("ping");
    expect(facts.agencyId).toBe("agency-1");
    expect(facts.agentId).toBe("agent-1");
    expect(facts.relatedId).toBe("campaign-1");
  });

  it("records an UNAUTHORISED ping as an ERROR delivery", async () => {
    const response = await POST(pingRequest("?token=wrong&did=%2B15551234567"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      status: "rejected",
      reason: "unauthorized",
    });

    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(facts.errored).toBe(true);
    expect(facts.actedOn).toBe(false);
    expect(facts.verified).toBe(false);
    expect(facts.responseCode).toBe(401);
    // The evaluation must never run for an unauthorised ping.
    expect(evaluatePingMock).not.toHaveBeenCalled();
  });

  it("records a REJECTED ping as NOT an error, but keeps its agency id", async () => {
    evaluatePingMock.mockResolvedValue({
      decision: "reject",
      reason: "campaign_paused",
      state: null,
      campaignId: "campaign-1",
      agencyId: "agency-1",
    });

    const response = await POST(pingRequest("?token=secret&did=%2B15551234567"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      status: "rejected",
      reason: "campaign_paused",
    });

    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    // A rejection is a normal answer to the publisher, not a failure.
    expect(facts.errored).toBe(false);
    expect(facts.actedOn).toBe(true);
    // But the evidence row is tenant-scoped, so it must carry the agency.
    expect(facts.agencyId).toBe("agency-1");
    expect(facts.agentId).toBeNull();
    expect(facts.relatedId).toBe("campaign-1");
  });

  it("records a row when the EVALUATION fails, and rethrows", async () => {
    evaluatePingMock.mockRejectedValue(new Error("database unavailable"));

    await expect(POST(pingRequest("?token=secret&did=%2B15551234567"))).rejects.toThrow(
      "database unavailable",
    );

    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(facts.errored).toBe(true);
    expect(facts.verified).toBe(true);
    expect(facts.responseCode).toBe(500);
  });

  it("answers a NON-OBJECT body with the controlled 401, not a 500", async () => {
    // Before the evidence writer existed, `body = await request.json()`
    // assigned `null` to `body` and the next line threw, so a `null` body
    // produced an unhandled 500. The parser now treats a non-object body
    // as an empty body, so the publisher is told it is unauthorized.
    const response = await POST(pingRequest("", "null"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      status: "rejected",
      reason: "unauthorized",
    });
  });

  it("never lets the evidence write change what the publisher is told", async () => {
    recordWebhookDeliveryMock.mockRejectedValue(new Error("database unavailable"));

    const response = await POST(pingRequest("?token=secret&did=%2B15551234567"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ status: "accepted" });
  });
});
