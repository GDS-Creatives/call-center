import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FEE_AGENT_WALLET_DEBIT_ENV } from "@/domain/fee-autocharge";

const clientQueryMock = vi.hoisted(() => vi.fn());
const queryMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]): Promise<Record<string, unknown>[]> => []));
const sendMock = vi.hoisted(() => vi.fn(async () => ({ sent: true })));
const ensureMonthlyFeeMock = vi.hoisted(() => vi.fn(async () => ({ id: "fee-new" })));

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: vi.fn(async () => null),
  transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) =>
    fn({ query: clientQueryMock }),
  ),
}));

vi.mock("@/server/repositories/agent-fees", () => ({
  agentFees: { ensureMonthlyFee: ensureMonthlyFeeMock },
}));

vi.mock("@/server/services/invoice-delivery", () => ({
  sendWeeklyInvoice: sendMock,
}));

const { generateWeeklyInvoices, generateMonthlyFees } = await import("./agent-fees");

const FEES = [
  { id: "fee-1", agency_id: "agency-1", amount_cents: 5000 },
  { id: "fee-2", agency_id: "agency-1", amount_cents: 3000 },
];

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env[FEE_AGENT_WALLET_DEBIT_ENV];
});

afterEach(() => {
  delete process.env[FEE_AGENT_WALLET_DEBIT_ENV];
});

describe("generateWeeklyInvoices claim-first (H4)", () => {
  function mockRun(fees = FEES) {
    clientQueryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return { rows: fees };
      if (sql.includes("INSERT INTO app.invoices")) return { rows: [{ id: "inv-1" }] };
      return { rows: [] };
    });
  }

  it("rolls one pending invoice per agency and emails it", async () => {
    mockRun();
    const out = await generateWeeklyInvoices(new Date("2026-09-28T00:00:00Z"));
    expect(out).toMatchObject({ invoices: 1, feesIncluded: 2, emailsSent: 1 });
    expect(sendMock).toHaveBeenCalledWith("inv-1");
    const updateCall = clientQueryMock.mock.calls.find(([sql]) =>
      (sql as string).includes("UPDATE app.agent_fees"),
    );
    expect(updateCall).toBeTruthy();
  });

  it("claims with SKIP LOCKED so a concurrent run takes nothing", async () => {
    mockRun([]);
    const out = await generateWeeklyInvoices(new Date("2026-09-28T00:00:00Z"));
    expect(out).toMatchObject({ invoices: 0, feesIncluded: 0, emailsSent: 0 });
    const selectCall = clientQueryMock.mock.calls.find(([sql]) =>
      (sql as string).includes("FROM app.agent_fees"),
    );
    expect(selectCall?.[0] as string).toContain("FOR UPDATE SKIP LOCKED");
  });
});

describe("weekly invoice / agent-wallet mutual exclusion", () => {
  function mockRun(fees = FEES) {
    clientQueryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return { rows: fees };
      if (sql.includes("INSERT INTO app.invoices")) return { rows: [{ id: "inv-1" }] };
      return { rows: [] };
    });
  }

  it("keeps the legacy weekly-invoice path unchanged while agent-wallet mode is OFF", async () => {
    mockRun();
    const out = await generateWeeklyInvoices(new Date("2026-09-28T00:00:00Z"));

    expect(out).toMatchObject({ invoices: 1, feesIncluded: 2 });
    expect(clientQueryMock.mock.calls.some(([sql]) =>
      (sql as string).includes("FOR UPDATE SKIP LOCKED"),
    )).toBe(true);
  });

  it("claims no new agent fee for an agency invoice while agent-wallet mode is ON", async () => {
    process.env[FEE_AGENT_WALLET_DEBIT_ENV] = "true";
    mockRun();

    const out = await generateWeeklyInvoices(new Date("2026-09-28T00:00:00Z"));

    expect(out).toEqual({ invoices: 0, feesIncluded: 0, emailsSent: 0 });
    expect(clientQueryMock).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("does not delete or mutate an existing invoice in agent-wallet mode", async () => {
    process.env[FEE_AGENT_WALLET_DEBIT_ENV] = "true";
    mockRun();

    await generateWeeklyInvoices(new Date("2026-09-28T00:00:00Z"));

    expect(clientQueryMock.mock.calls.some(([sql]) =>
      /app\.invoices/i.test(sql as string),
    )).toBe(false);
  });
});

describe("generateMonthlyFees candidate gate (per-call only)", () => {
  it("excludes NULL-agency and soft-deleted agents (their INSERT would 500)", async () => {
    queryMock.mockResolvedValueOnce([
      { id: "a-0", agency_id: "agency-1", plan_price_cents: null, plan_billing_type: null },
    ]);
    const out = await generateMonthlyFees(new Date("2026-10-01T00:00:00Z"));
    expect(out).toEqual({ generated: 0, skipped: 1 });
    const [sql] = queryMock.mock.calls[0] as [string];
    expect(sql).toContain("a.agency_id IS NOT NULL");
    expect(sql).toContain("a.deleted_at IS NULL");
    expect(ensureMonthlyFeeMock).not.toHaveBeenCalled();
  });

  it("generates a Dialer Fee only for active POSTPAID plan agents", async () => {
    queryMock.mockResolvedValueOnce([
      { id: "a-1", agency_id: "agency-1", plan_price_cents: 5000, plan_billing_type: "postpaid" },
    ]);
    const out = await generateMonthlyFees(new Date("2026-10-01T00:00:00Z"));
    expect(out).toEqual({ generated: 1, skipped: 0 });
    expect(ensureMonthlyFeeMock).toHaveBeenCalledWith(
      expect.objectContaining({ agent_id: "a-1", kind: "dialer", amount_cents: 5000 }),
    );
  });

  it("never generates a monthly Software Access fee for pay-as-you-go agents (per-call only)", async () => {
    queryMock.mockResolvedValueOnce([
      { id: "a-2", agency_id: "agency-1", plan_price_cents: null, plan_billing_type: null },
      { id: "a-3", agency_id: "agency-1", plan_price_cents: null, plan_billing_type: null },
    ]);
    const out = await generateMonthlyFees(new Date("2026-10-01T00:00:00Z"));
    expect(out).toEqual({ generated: 0, skipped: 2 });
    expect(ensureMonthlyFeeMock).not.toHaveBeenCalled();
  });

  it("does not bill a PREPAID plan holder again (already paid at checkout)", async () => {
    queryMock.mockResolvedValueOnce([
      { id: "a-4", agency_id: "agency-1", plan_price_cents: 5000, plan_billing_type: "prepaid" },
    ]);
    const out = await generateMonthlyFees(new Date("2026-10-01T00:00:00Z"));
    expect(out).toEqual({ generated: 0, skipped: 1 });
    expect(ensureMonthlyFeeMock).not.toHaveBeenCalled();
  });

  it("skips zero-amount postpaid plans without inserting", async () => {
    queryMock.mockResolvedValueOnce([
      { id: "a-5", agency_id: "agency-1", plan_price_cents: 0, plan_billing_type: "postpaid" },
    ]);
    const out = await generateMonthlyFees(new Date("2026-10-01T00:00:00Z"));
    expect(out).toEqual({ generated: 0, skipped: 1 });
    expect(ensureMonthlyFeeMock).not.toHaveBeenCalled();
  });
});
