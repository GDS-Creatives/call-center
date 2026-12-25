import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.hoisted(() => vi.fn());
const queryOneMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/db", () => ({
  query: (...args: unknown[]) => queryMock(...args),
  queryOne: (...args: unknown[]) => queryOneMock(...args),
}));

const { syncAgentToGhl, retryFailedGhlSyncs, ghlSyncEnabled } = await import("./ghl-sync");

const ENV_KEYS = ["GHL_SYNC_ENABLED", "GHL_API_KEY", "GHL_LOCATION_ID", "GHL_PRODUCTS_FIELD_ID", "GHL_STATES_FIELD_ID"] as const;
const original: Record<string, string | undefined> = {};
const agentRow = {
  id: "agent-1",
  first_name: "Jai Test",
  last_name: null,
  email: "jai@example.com",
  phone: "+15551234567",
  skills: ["Final Expense", "Medicare"],
  states: ["WA", "TX"],
};

beforeEach(() => {
  for (const key of ENV_KEYS) original[key] = process.env[key];
  process.env.GHL_SYNC_ENABLED = "true";
  process.env.GHL_API_KEY = "ghl-token";
  process.env.GHL_LOCATION_ID = "loc-1";
  delete process.env.GHL_PRODUCTS_FIELD_ID;
  delete process.env.GHL_STATES_FIELD_ID;
  queryMock.mockReset();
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

describe("ghl-sync service", () => {
  it("is a no-op when the flag is missing or invalid", async () => {
    delete process.env.GHL_SYNC_ENABLED;
    expect(ghlSyncEnabled()).toBe(false);
    const outcome = await syncAgentToGhl("agent-1");
    expect(outcome).toEqual({ status: "skipped", reason: "disabled" });
    expect(queryOneMock).not.toHaveBeenCalled();
  });

  it("upserts the agent contact and writes an ok integration log", async () => {
    queryOneMock
      .mockResolvedValueOnce(agentRow)
      .mockResolvedValueOnce({ id: "log-1" });
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ contact: { id: "contact-1" }, new: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await syncAgentToGhl("agent-1");
    expect(outcome).toEqual({ status: "ok", contactId: "contact-1", logId: "log-1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://services.leadconnectorhq.com/contacts/upsert");
    const payload = JSON.parse(String(init.body));
    expect(payload).toMatchObject({
      locationId: "loc-1",
      firstName: "Jai",
      lastName: "Test",
      email: "jai@example.com",
      phone: "+15551234567",
    });
    expect(payload.tags).toContain("product_final_expense");
    expect(payload.tags).toContain("state_tx");

    const logCall = queryOneMock.mock.calls[1] as unknown as [string, unknown[]];
    expect(String(logCall[0])).toContain("INSERT INTO app.integration_sync_log");
    expect(logCall[1]).toContain("ok");
  });

  it("logs a sanitized error and never throws when GHL rejects the request", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    queryOneMock
      .mockResolvedValueOnce(agentRow)
      .mockResolvedValueOnce({ id: "log-err" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ message: "jai@example.com secret detail" }), { status: 422 }),
      ),
    );

    const outcome = await syncAgentToGhl("agent-1");
    expect(outcome).toMatchObject({ status: "error", reason: "GHL request was rejected (HTTP 422)", logId: "log-err" });
    expect(JSON.stringify(outcome)).not.toContain("jai@example.com");
    expect(warn).toHaveBeenCalled();
  });

  it("skips (and logs) an agent with no email", async () => {
    queryOneMock
      .mockResolvedValueOnce({ ...agentRow, email: null })
      .mockResolvedValueOnce({ id: "log-skip" });
    const outcome = await syncAgentToGhl("agent-1");
    expect(outcome).toEqual({ status: "skipped", reason: "no_email", logId: "log-skip" });
  });

  it("retries only agents whose latest sync failed", async () => {
    queryMock.mockResolvedValueOnce([{ entity_id: "agent-1" }]);
    queryOneMock
      .mockResolvedValueOnce(agentRow)
      .mockResolvedValueOnce({ id: "log-retry" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ contact: { id: "contact-1" } }), { status: 200 })),
    );
    const result = await retryFailedGhlSyncs();
    expect(result).toEqual({ retried: 1, ok: 1, failed: 0 });
    expect(String((queryMock.mock.calls[0] as unknown[])[0])).toContain("status = 'error'");
  });
});
