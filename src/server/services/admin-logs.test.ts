import { beforeEach, describe, expect, it, vi } from "vitest";

const accessFindManyMock = vi.hoisted(() => vi.fn());
const accessExportMock = vi.hoisted(() => vi.fn());
const webhookFindManyMock = vi.hoisted(() => vi.fn());
const webhookExportMock = vi.hoisted(() => vi.fn());
const callsFindManyMock = vi.hoisted(() => vi.fn());
const listFinanceMock = vi.hoisted(() => vi.fn());
const exportFinanceRowsMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/repositories/access-logs", () => ({
  accessLogs: {
    findMany: accessFindManyMock,
    findManyForExport: accessExportMock,
  },
}));

vi.mock("@/server/repositories/webhook-events", () => ({
  webhookEvents: {
    findMany: webhookFindManyMock,
    findManyForExport: webhookExportMock,
  },
}));

vi.mock("@/server/repositories/calls", () => ({
  calls: { findManyFiltered: callsFindManyMock },
}));

vi.mock("@/server/services/admin-finance", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/admin-finance")>();
  return {
    ...actual,
    listFinance: listFinanceMock,
    exportFinanceRows: exportFinanceRowsMock,
  };
});

const {
  ADMIN_LOG_EXPORT_COLUMNS,
  ADMIN_LOG_EXPORT_LIMIT,
  AdminLogQueryError,
  buildCallLogExportRows,
  buildWebhookEventExportRows,
  CALL_LOG_FORBIDDEN_FIELDS,
  exportAdminLogs,
  listAdminLogs,
  parseAdminLogFilters,
  projectCallLogRow,
} = await import("./admin-logs");
const { buildFinanceExportRows } = await import("@/server/services/admin-finance");

const AGENT_ID = "00000000-0000-4000-8000-000000000001";
const AGENCY_ID = "00000000-0000-4000-8000-000000000002";

function filters(query: string) {
  return parseAdminLogFilters(new URLSearchParams(query)).filters;
}

beforeEach(() => {
  vi.clearAllMocks();
  accessFindManyMock.mockResolvedValue({ rows: [], total: 0 });
  accessExportMock.mockResolvedValue([]);
  webhookFindManyMock.mockResolvedValue({ rows: [], total: 0 });
  webhookExportMock.mockResolvedValue([]);
  callsFindManyMock.mockResolvedValue({
    rows: [],
    pagination: { page: 1, limit: 25, total: 0, totalPages: 1 },
  });
  listFinanceMock.mockResolvedValue({
    rows: [],
    pagination: { page: 1, limit: 25, total: 0, totalPages: 1 },
  });
  exportFinanceRowsMock.mockResolvedValue({ rows: [], truncated: false });
});

describe("parseAdminLogFilters", () => {
  it("parses the shared filters and validates a checkout IP", () => {
    const parsed = filters(
      `tab=payments&agent_id=${AGENT_ID}&agency_id=${AGENCY_ID}` +
      "&from=2026-12-01&to=2026-12-18&ip=203.0.113.10&type=completed",
    );

    expect(parsed).toMatchObject({
      tab: "payments",
      page: 1,
      limit: 25,
      agent_id: AGENT_ID,
      agency_id: AGENCY_ID,
      from: "2026-12-01T00:00:00.000Z",
      to: "2026-12-18T23:59:59.999Z",
      ip: "203.0.113.10",
      type: "completed",
    });
  });

  it("rejects a malformed agent id, IP and tab-specific type", () => {
    expect(() => filters("tab=access&agent_id=not-a-uuid")).toThrow(AdminLogQueryError);
    expect(() => filters("tab=access&ip=999.1.1.1")).toThrow(AdminLogQueryError);
    expect(() => filters("tab=webhooks&type=completed")).toThrow(/ok, error, ignored, duplicate/);
  });

  it("does not pretend Calls stores an IP", () => {
    expect(() => filters("tab=calls&ip=203.0.113.10")).toThrow(
      /calls do not store an IP address/,
    );
  });

  it("keeps the Payments mode on the canonical finance values", () => {
    expect(filters("tab=payments&mode=all").mode).toBe("all");
    expect(filters("tab=payments&mode=test").mode).toBe("test");
    expect(filters("tab=payments").mode).toBeUndefined();
    expect(() => filters("tab=payments&mode=whatever")).toThrow(/Invalid mode/);
    expect(() => filters("tab=access&mode=all")).toThrow(
      /mode is not supported for the access tab/,
    );
  });
});

describe("listAdminLogs", () => {
  it("passes the shared filters to both evidence repositories", async () => {
    accessFindManyMock.mockResolvedValue({
      rows: [{ id: "access-1" }],
      total: 1,
    });
    webhookFindManyMock.mockResolvedValue({
      rows: [{ id: "delivery-1" }],
      total: 1,
    });

    await listAdminLogs(
      filters(`tab=access&agent_id=${AGENT_ID}&agency_id=${AGENCY_ID}&ip=203.0.113.10&type=request`),
    );
    await listAdminLogs(
      filters(`tab=webhooks&agent_id=${AGENT_ID}&agency_id=${AGENCY_ID}&ip=203.0.113.10&type=error`),
    );

    expect(accessFindManyMock.mock.calls[0][0]).toMatchObject({
      agent_id: AGENT_ID,
      agency_id: AGENCY_ID,
      ip: "203.0.113.10",
      type: "request",
    });
    expect(webhookFindManyMock.mock.calls[0][0]).toMatchObject({
      agent_id: AGENT_ID,
      agency_id: AGENCY_ID,
      ip: "203.0.113.10",
      type: "error",
    });
  });

  it("delegates Payments to the canonical finance query", async () => {
    listFinanceMock.mockResolvedValue({
      rows: [{ id: "payment-1", ip_address: "203.0.113.10" }],
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    });

    const result = await listAdminLogs(
      filters(`tab=payments&agent_id=${AGENT_ID}&agency_id=${AGENCY_ID}&ip=203.0.113.10&type=completed`),
    );

    expect(listFinanceMock).toHaveBeenCalledTimes(1);
    expect(listFinanceMock.mock.calls[0][0]).toMatchObject({
      view: "payments",
      agent_id: AGENT_ID,
      agency_id: AGENCY_ID,
      ip: "203.0.113.10",
      status: "completed",
      // The CANONICAL finance default. The log centre never silently widens
      // the set: the mode is an explicit, visible filter.
      mode: "live",
    });
    expect(result.rows[0].id).toBe("payment-1");
  });

  it("passes an explicit Payments mode through unchanged", async () => {
    await listAdminLogs(filters("tab=payments&mode=all"));

    expect(listFinanceMock.mock.calls[0][0]).toMatchObject({ mode: "all" });
  });

  it("never exposes the caller identifiers on a Calls row", async () => {
    callsFindManyMock.mockResolvedValue({
      rows: [{
        id: "call-1",
        display_code: "CL-0001",
        state: "ended",
        started_at: "2026-12-18T00:00:00.000Z",
        agent_name: "Test Agent",
        account_name: "Test Agency",
        campaign_name: "Test Campaign",
        connected_seconds: 12,
        provider: "telnyx",
        publisher_name: "Test Publisher",
        // The fields the canonical Calls API strips or gates.
        caller_number_encrypted: "enc:v1:secret",
        caller_number_hash: "hmac:v1:secret",
        caller_number_last4: "4242",
        from_hash: "unkeyed-sha256",
        to_number: "+15551234567",
        caller_state: "CA",
        routing_snapshot: { carrier: "carrier-x" },
        qualification_snapshot: { qualified: true },
      }],
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    });

    const result = await listAdminLogs(filters("tab=calls"));

    const row = result.rows[0];
    for (const field of CALL_LOG_FORBIDDEN_FIELDS) {
      expect(row).not.toHaveProperty(field);
    }
    expect(JSON.stringify(row)).not.toContain("4242");
    expect(JSON.stringify(row)).not.toContain("15551234567");
    // The evidence the tab actually shows is still there.
    expect(row).toMatchObject({
      id: "call-1",
      display_code: "CL-0001",
      state: "ended",
      agent_name: "Test Agent",
    });
  });

  it("delegates Calls to calls.findManyFiltered with platform-admin scope", async () => {
    callsFindManyMock.mockResolvedValue({
      rows: [{ id: "call-1" }],
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    });

    await listAdminLogs(
      filters(`tab=calls&agent_id=${AGENT_ID}&agency_id=${AGENCY_ID}&type=ended`),
    );

    expect(callsFindManyMock).toHaveBeenCalledTimes(1);
    expect(callsFindManyMock.mock.calls[0][0]).toMatchObject({
      scope: { viewer: "admin" },
      sortBy: "started_at",
      order: "desc",
      filters: {
        agent: AGENT_ID,
        account: AGENCY_ID,
        state: ["ended"],
      },
    });
  });
});

describe("exportAdminLogs", () => {
  it("cuts an Access export at 5,000 rows and reports truncation", async () => {
    accessExportMock.mockResolvedValue(
      Array.from({ length: ADMIN_LOG_EXPORT_LIMIT + 1 }, (_, index) => ({
        id: `access-${index}`,
        created_at: "2026-12-18T00:00:00.000Z",
        event: "request",
        agent_id: null,
        agency_id: null,
        method: "GET",
        path: "/dashboard",
        status: 200,
        duration_ms: 4,
        ip: "203.0.113.10",
        ip_source: "x-forwarded-for",
        ip_trusted: true,
        user_agent: null,
        device_fingerprint: null,
        request_id: `request-${index}`,
      })),
    );

    const result = await exportAdminLogs(filters("tab=access"));

    expect(accessExportMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: undefined }),
      ADMIN_LOG_EXPORT_LIMIT + 1,
    );
    expect(result.rows).toHaveLength(ADMIN_LOG_EXPORT_LIMIT);
    expect(result.truncated).toBe(true);
  });

  it("keeps both rows for a duplicate webhook delivery", async () => {
    webhookExportMock.mockResolvedValue([
      {
        id: "delivery-1",
        created_at: "2026-12-18T00:00:00.000Z",
        source: "stripe",
        event_type: "checkout.session.completed",
        provider_event_id: "evt_1",
        status: "ok",
        request_ip: "198.51.100.20",
        ip_source: "x-forwarded-for",
        ip_trusted: true,
        response_code: 200,
        payload_hash: "hash-1",
        related_type: "payment",
        related_id: "cs_1",
        agent_id: AGENT_ID,
        agency_id: AGENCY_ID,
        delivery_count: 2,
      },
      {
        id: "delivery-2",
        created_at: "2026-12-18T00:01:00.000Z",
        source: "stripe",
        event_type: "checkout.session.completed",
        provider_event_id: "evt_1",
        status: "duplicate",
        request_ip: "198.51.100.20",
        ip_source: "x-forwarded-for",
        ip_trusted: true,
        response_code: 200,
        payload_hash: "hash-1",
        related_type: "payment",
        related_id: "cs_1",
        agent_id: AGENT_ID,
        agency_id: AGENCY_ID,
        delivery_count: 2,
      },
    ]);

    const result = await exportAdminLogs(filters("tab=webhooks"));

    expect(result.rows).toHaveLength(2);
    expect(result.rows.map((row) => row.status)).toEqual(["ok", "duplicate"]);
    expect(result.rows.map((row) => row.delivery_count)).toEqual([2, 2]);
  });

  it("delegates the Payments export to the canonical finance export", async () => {
    exportFinanceRowsMock.mockResolvedValue({
      rows: [{
        id: "payment-1",
        ip_address: "203.0.113.10",
        amount_cents: 1000,
        fee_cents: 0,
        currency: "usd",
        livemode: true,
        status: "completed",
      }],
      truncated: false,
    });

    const result = await exportAdminLogs(filters("tab=payments"));

    expect(exportFinanceRowsMock).toHaveBeenCalledTimes(1);
    expect(exportFinanceRowsMock.mock.calls[0][0]).toMatchObject({
      view: "payments",
      mode: "live",
    });
    expect(result.columns).toBe(ADMIN_LOG_EXPORT_COLUMNS.payments);
    expect(result.rows[0].checkout_ip).toBe("203.0.113.10");
    expect(result.truncated).toBe(false);
  });

  it("delegates the Calls export to the canonical filtered query and detects the cap", async () => {
    callsFindManyMock.mockResolvedValue({
      rows: [{ id: "call-1", state: "ended", started_at: "2026-12-18T00:00:00.000Z" }],
      pagination: {
        page: 1,
        limit: ADMIN_LOG_EXPORT_LIMIT,
        total: ADMIN_LOG_EXPORT_LIMIT + 1,
        totalPages: 2,
      },
    });

    const result = await exportAdminLogs(filters("tab=calls"));

    expect(callsFindManyMock.mock.calls[0][0]).toMatchObject({
      scope: { viewer: "admin" },
      literalLimit: ADMIN_LOG_EXPORT_LIMIT,
    });
    expect(result.truncated).toBe(true);
  });

  it("never labels the provider delivery IP as the customer checkout IP", async () => {
    const payment = buildFinanceExportRows("payments", [{
      id: "payment-1",
      ip_address: "203.0.113.10",
      ip_source: "x-forwarded-for",
      ip_trusted: true,
      amount_cents: 1000,
      fee_cents: 0,
      currency: "usd",
      livemode: true,
      status: "completed",
    }])[0];
    const webhook = buildWebhookEventExportRows([{
      id: "delivery-1",
      created_at: "2026-12-18T00:00:00.000Z",
      source: "stripe",
      event_type: "checkout.session.completed",
      provider_event_id: "evt_1",
      status: "ok",
      request_ip: "198.51.100.20",
      ip_source: "x-forwarded-for",
      ip_trusted: true,
      response_code: 200,
      payload_hash: "hash-1",
      related_type: "payment",
      related_id: "cs_1",
      agent_id: null,
      agency_id: null,
      delivery_count: 1,
    }])[0];

    expect(payment.checkout_ip).toBe("203.0.113.10");
    expect(payment).not.toHaveProperty("delivery_ip");
    expect(webhook.delivery_ip).toBe("198.51.100.20");
    expect(webhook).not.toHaveProperty("checkout_ip");
    expect(ADMIN_LOG_EXPORT_COLUMNS.payments).toContainEqual({
      key: "checkout_ip",
      label: "Checkout IP",
    });
    expect(ADMIN_LOG_EXPORT_COLUMNS.webhooks).toContainEqual({
      key: "delivery_ip",
      label: "Delivery IP",
    });
  });

  it("keeps the caller identifiers out of the Calls export too", () => {
    const row = projectCallLogRow({
      id: "call-1",
      state: "ended",
      caller_number_encrypted: "enc:v1:secret",
      caller_number_hash: "hmac:v1:secret",
      caller_number_last4: "4242",
      from_hash: "unkeyed-sha256",
      to_number: "+15551234567",
    });

    expect(row).toEqual({ id: "call-1", state: "ended" });
  });

  it("exports every §6.2 safe Calls field through the shared row builder", () => {
    const projected = projectCallLogRow({
      id: "call-1",
      display_code: "CL-0001",
      state: "ended",
      provider: "telnyx",
      campaign_name: "FE",
      publisher_name: "Pub",
      account_name: "Agency",
      agent_name: "Agent",
      started_at: "2026-12-18T00:00:00.000Z",
      connected_at: "2026-12-18T00:00:10.000Z",
      ended_at: "2026-12-18T00:01:00.000Z",
      connected_seconds: 50,
      buffer_crossed: true,
      buffer_seconds: 30,
      disposition_outcome: "sold",
      annual_premium_cents: 50000,
      caller_number_encrypted: "enc:v1:secret",
      caller_number_last4: "4242",
      to_number: "+15551234567",
      caller_state: "CA",
      routing_snapshot: { carrier: "carrier-x" },
    });
    const [row] = buildCallLogExportRows([projected]);

    expect(row).toMatchObject({
      call_id: "call-1",
      display_code: "CL-0001",
      provider: "telnyx",
      publisher: "Pub",
      buffer_crossed: "true",
      buffer_seconds: 30,
      disposition_outcome: "sold",
      annual_premium_cents: 50000,
    });
    const keys = ADMIN_LOG_EXPORT_COLUMNS.calls.map((column) => column.key);
    expect(Object.keys(row).sort()).toEqual([...keys].sort());
    for (const key of [
      "display_code",
      "provider",
      "publisher",
      "buffer_crossed",
      "buffer_seconds",
      "disposition_outcome",
      "annual_premium_cents",
    ]) {
      expect(ADMIN_LOG_EXPORT_COLUMNS.calls.some((column) => column.key === key)).toBe(true);
    }
    const serialised = JSON.stringify(row);
    for (const forbidden of [
      "caller_number",
      "4242",
      "15551234567",
      "caller_state",
      "routing_snapshot",
    ]) {
      expect(serialised).not.toContain(forbidden);
    }
  });
});
