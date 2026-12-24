import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  GHL_API_VERSION,
  buildGhlContactPayload,
  ghlConfigured,
  ghlContactTags,
  upsertGhlContact,
} from "./ghl";

const ENV_KEYS = [
  "GHL_API_KEY",
  "GOHIGHLEVEL_API_KEY",
  "GHL_LOCATION_ID",
  "GOHIGHLEVEL_LOCATION_ID",
  "GHL_PRODUCTS_FIELD_ID",
  "GHL_STATES_FIELD_ID",
] as const;
const original: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) original[key] = process.env[key];
  process.env.GHL_API_KEY = "ghl-token";
  process.env.GHL_LOCATION_ID = "loc-123";
  delete process.env.GHL_PRODUCTS_FIELD_ID;
  delete process.env.GHL_STATES_FIELD_ID;
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GHL adapter", () => {
  it("is configured only when key and location are present", () => {
    expect(ghlConfigured()).toBe(true);
    delete process.env.GHL_LOCATION_ID;
    expect(ghlConfigured()).toBe(false);
  });

  it("serialises products and licensed states as tags", () => {
    expect(
      ghlContactTags({
        firstName: "A",
        email: "a@b.com",
        products: ["Final Expense", "Medicare"],
        licensedStates: ["TX", "WA"],
      }),
    ).toEqual(["coverage_calls", "product_final_expense", "product_medicare", "state_tx", "state_wa"]);
  });

  it("builds the upsert payload with optional custom fields", () => {
    process.env.GHL_PRODUCTS_FIELD_ID = "field-products";
    process.env.GHL_STATES_FIELD_ID = "field-states";
    const payload = buildGhlContactPayload(
      {
        firstName: "Jai",
        lastName: "Test",
        email: "jai@example.com",
        phone: "+15551234567",
        products: ["Final Expense"],
        licensedStates: ["TX"],
      },
      "loc-123",
    );
    expect(payload).toMatchObject({
      locationId: "loc-123",
      firstName: "Jai",
      lastName: "Test",
      email: "jai@example.com",
      phone: "+15551234567",
      source: "Coverage Calls",
      customFields: [
        { id: "field-products", value: "Final Expense" },
        { id: "field-states", value: "TX" },
      ],
    });
  });

  it("calls /contacts/upsert with the version header and returns the contact id", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ contact: { id: "contact-1" }, new: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await upsertGhlContact({
      firstName: "Jai",
      email: "jai@example.com",
      products: ["Medicare"],
      licensedStates: ["TX"],
    });
    expect(result).toEqual({ contactId: "contact-1", created: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://services.leadconnectorhq.com/contacts/upsert");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer ghl-token");
    expect(headers.Version).toBe(GHL_API_VERSION);
    expect(JSON.parse(String(init.body)).tags).toContain("product_medicare");
  });

  it("throws a sanitized error without the provider body on failure", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ message: "secret provider detail jai@example.com" }), { status: 422 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      upsertGhlContact({ firstName: "A", email: "a@b.com", products: [], licensedStates: [] }),
    ).rejects.toThrow("GHL request was rejected (HTTP 422)");
  });
});
