import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const queryOneMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/db", () => ({
  queryOne: (...args: unknown[]) => queryOneMock(...args),
}));

const {
  sendMetaCapiEvent,
  hashMetaEmail,
  hashMetaPhone,
  trackCompleteRegistration,
  trackLeadEvent,
  trackPurchaseForPayment,
} = await import("./meta-capi");

const ENV_KEYS = [
  "META_PIXEL_ENABLED",
  "META_PIXEL_ID",
  "NEXT_PUBLIC_META_PIXEL_ID",
  "META_CAPI_TOKEN",
  "META_GRAPH_API_VERSION",
  "META_TEST_EVENT_CODE",
] as const;
const original: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) original[key] = process.env[key];
  process.env.META_PIXEL_ENABLED = "true";
  process.env.META_PIXEL_ID = "2525335971206879";
  process.env.META_CAPI_TOKEN = "test-capi-token";
  delete process.env.META_GRAPH_API_VERSION;
  delete process.env.META_TEST_EVENT_CODE;
  queryOneMock.mockReset();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("meta-capi hashing", () => {
  it("hashes email lower-cased/trimmed and phone digits only", () => {
    expect(hashMetaEmail("  User@Example.COM ")).toBe(hashMetaEmail("user@example.com"));
    expect(hashMetaPhone("+1 (555) 123-4567")).toBe(hashMetaPhone("15551234567"));
    expect(hashMetaPhone("")).toBe("");
  });
});

describe("sendMetaCapiEvent", () => {
  it("is disabled by default and sends no request", async () => {
    delete process.env.META_PIXEL_ENABLED;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await sendMetaCapiEvent({
      eventName: "Lead",
      eventId: "lead:1",
      email: "a@b.com",
    });
    expect(res).toEqual({ sent: false, skipped: "disabled" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends hashed user data and the shared event id to the Pixel events endpoint", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ events_received: 1 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await sendMetaCapiEvent({
      eventName: "Lead",
      eventId: "lead:abc",
      email: "Lead@Example.com",
      phone: "+1 555 123 4567",
      clientIp: "203.0.113.5",
      userAgent: "vitest",
      sourceUrl: "https://coveragecalls.com/contact",
    });
    expect(res).toEqual({ sent: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/2525335971206879/events?access_token=test-capi-token");
    const body = JSON.parse(String(init.body));
    const event = body.data[0];
    expect(event.event_name).toBe("Lead");
    expect(event.event_id).toBe("lead:abc");
    expect(event.action_source).toBe("website");
    expect(event.user_data.em).toEqual([hashMetaEmail("Lead@Example.com")]);
    expect(event.user_data.ph).toEqual([hashMetaPhone("+1 555 123 4567")]);
    expect(JSON.stringify(body)).not.toContain("Lead@Example.com");
    expect(JSON.stringify(body)).not.toContain("555 123 4567");
  });

  it("never throws on a network failure or bad token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(async () => new Response("nope", { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await sendMetaCapiEvent({
      eventName: "CompleteRegistration",
      eventId: "complete_registration:agent-1",
      email: "a@b.com",
    });
    expect(res).toEqual({ sent: false, error: "http_400" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
  });

  it("uses the deterministic event ids shared with the browser pixel", async () => {
    queryOneMock.mockResolvedValue({ email: "agent@example.com" });
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await trackCompleteRegistration({ agentId: "agent-uuid", email: "agent@example.com" });
    await trackLeadEvent({ leadId: "contact:123", email: "lead@example.com" });
    await trackPurchaseForPayment({
      id: "pay-1",
      agency_id: "agency-1",
      agent_id: "agent-uuid",
      plan_id: null,
      stripe_session_id: "cs_test_1",
      stripe_payment_intent_id: "pi_1",
      amount_cents: 25000,
      fee_cents: 750,
      currency: "usd",
      livemode: true,
      status: "completed",
      created_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
    });
    const ids = fetchMock.mock.calls.map((call) => {
      const init = (call as unknown as [string, RequestInit])[1];
      return JSON.parse(String(init.body)).data[0].event_id;
    });
    expect(ids).toEqual([
      "complete_registration:agent-uuid",
      "lead:contact:123",
      "purchase:cs_test_1",
    ]);
  });
});
