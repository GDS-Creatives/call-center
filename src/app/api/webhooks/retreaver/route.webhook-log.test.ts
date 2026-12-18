import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Retreaver delivery evidence (Phase E2).
 *
 * The independent review found that the Retreaver and ping routes had NO
 * route-level regression suite, so the boundaries below were unproved:
 *
 *   1. The PROVIDER-FACING BODY does not move. Retreaver is told
 *      `{ stored: boolean }` — never the resolved agency, campaign, publisher
 *      or agent ids.
 *   2. An UNAUTHENTICATED delivery may never claim a provider event id and
 *      never touches the key table.
 *   3. A delivery the service could NOT process still leaves a row.
 *   4. The resolved TENANT identity (agency, campaign, agent) is recorded on
 *      the evidence row — the evidence table is tenant-scoped, so a row with
 *      no agency id could never be seen by an agency-scoped reader.
 */

interface DeliveryFacts {
  source: string;
  errored: boolean;
  actedOn: boolean;
  verified: boolean;
  providerEventId: string | null;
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

const handleRetreaverWebhookMock = vi.hoisted(() => vi.fn());
const isValidRetreaverTokenMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/services/retreaver", () => ({
  handleRetreaverWebhook: handleRetreaverWebhookMock,
  isValidRetreaverToken: isValidRetreaverTokenMock,
}));

vi.mock("@/server/api-utils", () => ({
  publicApiHandler: (fn: (req: Request) => Promise<unknown>) => fn,
  ok: (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
}));

const { POST } = await import("@/app/api/webhooks/retreaver/route");

/**
 * The route's handler is wrapped by the shared API helper, whose real
 * signature takes a second argument (the request context). The tests call
 * the handler with the request alone.
 */
const post = (request: Request) =>
  (POST as unknown as (req: Request) => Promise<Response>)(request);

function retreaverRequest(
  body: Record<string, unknown> = {},
  query = "",
): Request {
  return new Request(`http://localhost/api/webhooks/retreaver${query}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  recordWebhookDeliveryMock.mockImplementation(async () => ({
    status: "ok",
    deliveryCount: 1,
  }));
  isValidRetreaverTokenMock.mockReturnValue(true);
  handleRetreaverWebhookMock.mockResolvedValue({
    stored: true,
    agencyId: "agency-1",
    campaignId: "campaign-1",
    publisherId: "publisher-1",
    agentId: "agent-1",
  });
});

describe("retreaver webhook — the delivery evidence", () => {
  it("records the resolved TENANT identity and keeps the provider body unchanged", async () => {
    const response = await post(
      retreaverRequest({ uuid: "call-1", status: "completed", afid: "afid-1" }),
    );

    // The provider-facing body is EXACTLY what it was before the evidence
    // writer existed — no ids leak back to Retreaver.
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ stored: true });

    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);
    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(facts.source).toBe("retreaver");
    expect(facts.errored).toBe(false);
    expect(facts.actedOn).toBe(true);
    expect(facts.verified).toBe(true);
    expect(facts.providerEventId).toBe("call-1");
    expect(facts.agencyId).toBe("agency-1");
    expect(facts.agentId).toBe("agent-1");
    expect(facts.relatedType).toBe("campaign");
    expect(facts.relatedId).toBe("campaign-1");
    expect(facts.responseCode).toBe(200);
  });

  it("keeps an UNAUTHENTICATED delivery out of the key table and gives it no event id", async () => {
    isValidRetreaverTokenMock.mockReturnValue(false);
    handleRetreaverWebhookMock.mockRejectedValue(
      new Error("Invalid Retreaver webhook token"),
    );

    await expect(
      post(retreaverRequest({ uuid: "victim@example.com", status: "completed" })),
    ).rejects.toThrow("Invalid Retreaver webhook token");

    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);
    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(facts.errored).toBe(true);
    expect(facts.verified).toBe(false);
    // An untrusted body may never claim an event id, and it may not write
    // the event type it chose either.
    expect(facts.providerEventId).toBeNull();
    expect(facts.eventType).toBe("webhook");
  });

  it("keeps a VERIFIED delivery that the service could not process on the record", async () => {
    handleRetreaverWebhookMock.mockRejectedValue(new Error("database unavailable"));

    await expect(
      post(retreaverRequest({ uuid: "call-1", status: "completed" })),
    ).rejects.toThrow("database unavailable");

    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(facts.errored).toBe(true);
    expect(facts.responseCode).toBe(500);
    // The token WAS accepted, so this delivery may name itself.
    expect(facts.verified).toBe(true);
    expect(facts.providerEventId).toBe("call-1");
  });

  it("never lets the evidence write change what Retreaver is told", async () => {
    recordWebhookDeliveryMock.mockRejectedValue(new Error("database unavailable"));

    const response = await post(
      retreaverRequest({ uuid: "call-1", status: "completed" }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ stored: true });
  });

  it("rejects a CLAIMED event type that is not a safe token", async () => {
    await post(retreaverRequest({ uuid: "call-1", status: "victim@example.com" }));

    const facts = recordWebhookDeliveryMock.mock.calls[0][0];
    // The caller's claim is data, not fact — an unsafe one is replaced by
    // the fixed type.
    expect(facts.eventType).toBe("webhook");
  });
});
