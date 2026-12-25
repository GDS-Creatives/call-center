import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: vi.fn(),
  transaction: vi.fn(),
}));

const {
  EXPORT_COLUMNS,
  FINANCE_EXPORT_LIMIT,
  FINANCE_ORDER_BY,
  FinanceQueryError,
  buildFeesWhere,
  buildFinanceExportRows,
  buildFinanceReadQuery,
  buildInvoicesWhere,
  buildLedgerWhere,
  buildPaymentsWhere,
  exportFinanceRows,
  listFinance,
  normaliseMoneyColumns,
  parseFinanceFilters,
} = await import("./admin-finance");

const AGENCY_ID = "00000000-0000-4000-8000-000000000001";
const AGENT_ID = "00000000-0000-4000-8000-000000000002";
const CALL_ID = "00000000-0000-4000-8000-000000000003";

function filters(query: string) {
  return parseFinanceFilters(new URLSearchParams(query)).filters;
}

function expectBadQuery(run: () => unknown, message?: string): void {
  try {
    run();
    throw new Error("Expected the finance query to be rejected");
  } catch (error) {
    expect(error).toBeInstanceOf(FinanceQueryError);
    expect((error as { status: number }).status).toBe(400);
    if (message) expect((error as Error).message).toContain(message);
  }
}

describe("parseFinanceFilters", () => {
  it("requires a view and names every valid view", () => {
    expectBadQuery(() => filters(""), "ledger, invoices, fees, payments");
    expectBadQuery(() => filters("view=unknown"), "ledger, invoices, fees, payments");
  });

  it("validates pagination", () => {
    expectBadQuery(() => filters("view=ledger&page=0"), "page");
    expectBadQuery(() => filters("view=ledger&limit=0"), "limit");
    expectBadQuery(() => filters("view=ledger&limit=201"), "limit");
    expect(filters("view=ledger&page=3&limit=200")).toMatchObject({ page: 3, limit: 200 });
  });

  it.each([
    ["direction", "view=ledger&direction=sideways", "in, out"],
    ["mode", "view=payments&mode=mixed", "live, test, all"],
    ["kind", "view=fees&kind=other", "dialer, software"],
    ["type", "view=ledger&type=other", "top_up"],
  ])("rejects an invalid %s and lists the allowed values", (_name, query, allowed) => {
    expectBadQuery(() => filters(query), allowed);
  });

  it("rejects invalid shared identifiers, dates, and date order", () => {
    expectBadQuery(() => filters("view=ledger&agency_id=not-a-uuid"), "agency_id");
    expectBadQuery(() => filters("view=ledger&agent_id=not-a-uuid"), "agent_id");
    expectBadQuery(() => filters("view=ledger&call_id=not-a-uuid"), "call_id");
    expectBadQuery(() => filters("view=ledger&from=not-a-date"), "from");
    expectBadQuery(() => filters("view=ledger&from=2026-12-15&to=2026-12-14"), "from must not be after to");
    expectBadQuery(() => filters(`view=ledger&q=${"x".repeat(201)}`), "q");
  });

  it("rejects an invalid filter that applies to the selected view", () => {
    expectBadQuery(() => filters("view=invoices&status=has spaces"), "status");
    expectBadQuery(() => filters("view=fees&status=unknown"), "pending, charged, waived, failed");
    expectBadQuery(() => filters("view=payments&status=has spaces"), "status");
  });

  it("names the allowed statuses for invoices and payments instead of returning nothing", () => {
    expectBadQuery(
      () => filters("view=invoices&status=complete"),
      "pending, paid, open, overdue, failed, disputed, void, cancelled",
    );
    expectBadQuery(
      () => filters("view=payments&status=complete"),
      "pending, completed, failed, refunded",
    );
    expect(filters("view=invoices&status=paid").status).toBe("paid");
    expect(filters("view=payments&status=refunded").status).toBe("refunded");
  });

  it("ignores a filter that does not apply to the selected view", () => {
    expect(() => filters("view=invoices&direction=sideways&kind=other&mode=mixed&type=other")).not.toThrow();
    expect(() => filters("view=ledger&status=has spaces&kind=other&mode=mixed")).not.toThrow();
    expect(() => filters("view=fees&direction=sideways&mode=mixed&type=other")).not.toThrow();
    expect(() => filters("view=payments&direction=sideways&kind=other&type=other")).not.toThrow();
  });

  it("refuses a call_id for a view that has no call column", () => {
    // `app.payments` has no `call_id` column, so binding one was a latent
    // 500 and ignoring it silently told the admin their filter applied.
    expectBadQuery(() => filters("view=payments&call_id=not-a-uuid"), "call_id is not supported");
    expectBadQuery(
      () => filters(`view=payments&call_id=${CALL_ID}`),
      "call_id is not supported for the payments view",
    );
    expectBadQuery(() => filters("view=fees&call_id=not-a-uuid"), "call_id is not supported");
    expect(filters(`view=ledger&call_id=${CALL_ID}`).call_id).toBe(CALL_ID);
    expect(filters(`view=invoices&call_id=${CALL_ID}`).call_id).toBe(CALL_ID);
  });

  it("defaults payments to live money only", () => {
    expect(filters("view=payments").mode).toBe("live");
    expect(filters("view=payments&mode=test").mode).toBe("test");
    expect(filters("view=payments&mode=all").mode).toBe("all");
  });

  it("accepts only a real IP for the checkout-IP filter", () => {
    expect(filters("view=payments&ip=203.0.113.10").ip).toBe("203.0.113.10");
    expectBadQuery(() => filters("view=payments&ip=999.1.1.1"), "valid IPv4 or IPv6");
    expectBadQuery(() => filters("view=ledger&ip=203.0.113.10"), "ip is not supported");
  });
});

describe("finance WHERE builders", () => {
  it("selects only the agency pot when the ledger filters by agency", () => {
    const where = buildLedgerWhere(filters(`view=ledger&agency_id=${AGENCY_ID}`));
    expect(where.sql).toContain("we.agency_id = $1 AND we.agent_id IS NULL");
    expect(where.params).toEqual([AGENCY_ID]);
  });

  it("keys the ledger by agent alone and carries no agency condition", () => {
    const where = buildLedgerWhere(
      filters(`view=ledger&agent_id=${AGENT_ID}&agency_id=${AGENCY_ID}`),
    );
    expect(where.sql).toContain(`we.agent_id = $1`);
    expect(where.sql).not.toContain("we.agency_id");
    expect(where.params).toEqual([AGENT_ID]);
  });

  it("orders the ledger by created_at and id", () => {
    expect(FINANCE_ORDER_BY.ledger).toBe("we.created_at DESC, we.id DESC");
  });

  it("maps ledger directions to the signed amount", () => {
    expect(buildLedgerWhere(filters("view=ledger&direction=in")).sql).toContain("we.amount_cents > 0");
    expect(buildLedgerWhere(filters("view=ledger&direction=out")).sql).toContain("we.amount_cents < 0");
  });

  it("filters live and test payment modes from the Stripe session id, not a stale boolean", () => {
    const live = buildPaymentsWhere(filters("view=payments&mode=live"));
    const test = buildPaymentsWhere(filters("view=payments&mode=test"));
    const all = buildPaymentsWhere(filters("view=payments&mode=all"));

    expect(live.sql).toContain("cs_test_%");
    expect(live.sql).toContain("cs_live_%");
    expect(live.sql).toContain("= true");
    expect(live.params).toEqual([]);
    expect(test.sql).toContain("= false");
    expect(test.params).toEqual([]);
    expect(all.sql).not.toContain("livemode");
    expect(all.params).toEqual([]);
  });

  it("binds the checkout IP as a PostgreSQL inet value", () => {
    const where = buildPaymentsWhere(filters("view=payments&mode=all&ip=203.0.113.10"));
    expect(where.sql).toContain("p.ip_address = $1::inet");
    expect(where.params).toEqual(["203.0.113.10"]);
  });

  it("keeps every user value out of the SQL string", () => {
    const where = buildInvoicesWhere(
      filters(`view=invoices&agency_id=${AGENCY_ID}&agent_id=${AGENT_ID}&q=needle`),
    );
    expect(where.sql).not.toContain(AGENCY_ID);
    expect(where.sql).not.toContain(AGENT_ID);
    expect(where.sql).not.toContain("needle");
    expect(where.params).toContain(AGENCY_ID);
    expect(where.params).toContain(AGENT_ID);
    expect(where.params).toContain("%needle%");
  });

  it("applies each view's own filter columns", () => {
    expect(buildInvoicesWhere(filters("view=invoices&status=open")).sql).toContain("i.status = $1");
    expect(buildFeesWhere(filters("view=fees&kind=dialer")).sql).toContain("f.kind = $1");
    expect(buildPaymentsWhere(filters("view=payments&status=completed")).sql).toContain("p.status = $1");
  });

  it("never binds a payments column that does not exist", () => {
    // `app.payments` has no `call_id` column (migrations 0003/0056/0059/0063).
    const where = buildPaymentsWhere(filters("view=payments&status=completed"));
    expect(where.sql).not.toContain("p.call_id");
    expect(where.params).not.toContain(CALL_ID);
  });
});

describe("buildFinanceReadQuery (shared with the live gate)", () => {
  it("carries the canonical ledger order with the id tiebreaker and the pagination bounds", () => {
    const built = buildFinanceReadQuery(
      "ledger",
      filters(`view=ledger&agent_id=${AGENT_ID}&page=1&limit=25`),
      { page: 3, limit: 25 },
    );
    expect(built.sql).toContain("FROM app.wallet_entries we");
    expect(built.sql).toContain("we.agent_id = $1");
    expect(built.sql).toContain(`ORDER BY ${FINANCE_ORDER_BY.ledger}`);
    expect(built.sql).toContain("ORDER BY we.created_at DESC, we.id DESC");
    expect(built.sql).toContain("LIMIT $2 OFFSET $3");
    expect(built.params).toEqual([AGENT_ID, 25, 50]);
  });
});

describe("listFinance", () => {
  beforeEach(() => {
    queryMock.mockReset();
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("COUNT(*)")) return [{ count: "3" }];
      return [];
    });
  });

  it("uses the same WHERE builder output for the count and row queries", async () => {
    const selected = filters(`view=ledger&agency_id=${AGENCY_ID}&direction=in`);
    const where = buildLedgerWhere(selected);

    const result = await listFinance(selected);
    expect(result.pagination).toEqual({ page: 1, limit: 25, total: 3, totalPages: 1 });

    const countCall = queryMock.mock.calls.find(([sql]) => String(sql).includes("COUNT(*)"));
    const rowCall = queryMock.mock.calls.find(([sql]) => String(sql).includes("ORDER BY"));
    expect(countCall).toBeDefined();
    expect(rowCall).toBeDefined();
    expect(String(countCall?.[0])).toContain(where.sql);
    expect(String(rowCall?.[0])).toContain(where.sql);
    expect(countCall?.[1]).toEqual(where.params);
    expect(rowCall?.[1]?.slice(0, where.params.length)).toEqual(where.params);
    expect(String(rowCall?.[0])).toContain("we.created_at DESC, we.id DESC");
  });

  it("selects the captured checkout IP in the canonical Payments query", async () => {
    await listFinance(filters("view=payments"));
    const rowCall = queryMock.mock.calls.find(([sql]) => String(sql).includes("ORDER BY"));
    expect(String(rowCall?.[0])).toContain("p.ip_address::text AS ip_address");
    expect(String(rowCall?.[0])).toContain("p.ip_source");
    expect(String(rowCall?.[0])).toContain("p.ip_trusted");
  });

  it("returns every money column as a number even when Postgres sends a bigint as a string", async () => {
    // `bigint` (int8) comes back from pg as a string, while `int4` (the fee
    // amount) comes back as a number. A JSON money field that changes type
    // between views makes `sum + row.amount_cents` concatenate, so the
    // service normalises every money column to one type.
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("COUNT(*)")) return [{ count: "1" }];
      return [
        {
          id: "entry-1",
          type: "charge",
          amount_cents: "-1600",
          running_balance: "23400",
          fee_cents: "300",
          total_cents: "5000",
          currency: "usd",
        },
      ];
    });

    const result = await listFinance(filters("view=ledger"));

    expect(result.rows[0].amount_cents).toBe(-1600);
    expect(result.rows[0].running_balance).toBe(23400);
    expect(result.rows[0].fee_cents).toBe(300);
    expect(result.rows[0].total_cents).toBe(5000);
    expect(typeof result.rows[0].amount_cents).toBe("number");
    expect(typeof result.rows[0].running_balance).toBe("number");
    // The two terms must add, never concatenate.
    expect(23400 + (-1600)).toBe(21800);
    expect(String(23400 + (-1600))).not.toBe("23400-1600");
  });

  it("keeps a missing running balance null instead of turning it into zero", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("COUNT(*)")) return [{ count: "1" }];
      return [{ id: "entry-1", amount_cents: "500", running_balance: null }];
    });

    const result = await listFinance(filters("view=ledger"));

    expect(result.rows[0].amount_cents).toBe(500);
    expect(result.rows[0].running_balance).toBeNull();
  });
});

describe("finance exports", () => {
  it("writes an ISO timestamp instead of a server-timezone Date string", () => {
    const rows = buildFinanceExportRows("ledger", [
      {
        id: "entry-1",
        type: "charge",
        amount_cents: -1600,
        running_balance: 23400,
        currency: "USD",
        created_at: new Date("2026-12-15T10:00:00.000Z"),
      },
    ]);

    // `String(date)` would give "Tue Dec 15 2026 15:30:00 GMT+0530 (...)" —
    // a timezone-dependent string that changes with the machine's timezone.
    expect(rows[0].date).toBe("2026-12-15T10:00:00.000Z");
    expect(String(rows[0].date)).not.toContain("GMT+");
  });

  it("keeps a date-only column as a plain calendar date", () => {
    const rows = buildFinanceExportRows("fees", [
      {
        id: "fee-1",
        kind: "dialer",
        amount_cents: 5000,
        status: "pending",
        due_date: "2026-12-20",
        created_at: new Date("2026-12-15T10:00:00.000Z"),
        charged_at: null,
      },
    ]);

    expect(rows[0].due).toBe("2026-12-20");
    expect(rows[0].created).toBe("2026-12-15T10:00:00.000Z");
    expect(rows[0].charged_at).toBe("");
  });

  it("labels the customer address as a checkout IP, not a delivery IP", () => {
    const rows = buildFinanceExportRows("payments", [
      {
        id: "payment-1",
        ip_address: "203.0.113.10",
        ip_source: "x-forwarded-for",
        ip_trusted: true,
        amount_cents: 1000,
        fee_cents: 0,
        currency: "usd",
        livemode: true,
        status: "completed",
      },
    ]);

    expect(rows[0].checkout_ip).toBe("203.0.113.10");
    expect(rows[0].checkout_ip_source).toBe("x-forwarded-for");
    expect(rows[0].checkout_ip_trusted).toBe("true");
    expect(rows[0]).not.toHaveProperty("delivery_ip");
  });

  it("says so when the export was cut at the cap", async () => {
    queryMock.mockReset();
    queryMock.mockImplementation(async () =>
      Array.from({ length: FINANCE_EXPORT_LIMIT + 1 }, (_, index) => ({
        id: `entry-${index}`,
        type: "charge",
        amount_cents: -100,
        running_balance: 0,
        currency: "USD",
        created_at: new Date("2026-12-15T10:00:00.000Z"),
      })),
    );

    const result = await exportFinanceRows(filters("view=ledger"));

    expect(result.truncated).toBe(true);
    expect(result.rows).toHaveLength(FINANCE_EXPORT_LIMIT);
  });

  it("does not claim truncation when everything fitted", async () => {
    queryMock.mockReset();
    queryMock.mockImplementation(async () => [
      {
        id: "entry-1",
        type: "charge",
        amount_cents: -100,
        running_balance: 0,
        currency: "USD",
        created_at: new Date("2026-12-15T10:00:00.000Z"),
      },
    ]);

    const result = await exportFinanceRows(filters("view=ledger"));

    expect(result.truncated).toBe(false);
    expect(result.rows).toHaveLength(1);
  });
});

describe("normaliseMoneyColumns", () => {
  it("converts bigint strings to numbers and leaves other columns alone", () => {
    const row = normaliseMoneyColumns({
      id: "entry-1",
      amount_cents: "-1600",
      running_balance: "23400",
      currency: "usd",
    });
    expect(row.amount_cents).toBe(-1600);
    expect(row.running_balance).toBe(23400);
    expect(row.currency).toBe("usd");
    expect(row.id).toBe("entry-1");
  });

  it("keeps a number a number and a null a null", () => {
    const row = normaliseMoneyColumns({ amount_cents: 500, running_balance: null });
    expect(row.amount_cents).toBe(500);
    expect(row.running_balance).toBeNull();
  });

  it("does not mutate the row it was given", () => {
    const original = { amount_cents: "-1600" };
    normaliseMoneyColumns(original);
    expect(original.amount_cents).toBe("-1600");
  });
});

describe("EXPORT_COLUMNS", () => {
  it("exports human labels plus raw cents for every view", () => {
    expect(EXPORT_COLUMNS.ledger.map((column) => column.label)).toEqual([
      "Date",
      "Agent",
      "Agency",
      "Type",
      "Direction",
      "Amount",
      "Amount (cents)",
      "Currency",
      "Balance After",
      "Balance After (cents)",
      "Call ID",
      "Reference",
      "Idempotency Key",
      "Entry ID",
    ]);
    expect(EXPORT_COLUMNS.invoices.map((column) => column.label)).toEqual([
      "Date",
      "Invoice ID",
      "Call ID",
      "Agency",
      "Agent",
      "Amount",
      "Amount (cents)",
      "Currency",
      "Status",
    ]);
    expect(EXPORT_COLUMNS.fees.map((column) => column.label)).toEqual([
      "Created",
      "Due",
      "Agent",
      "Agency",
      "Type",
      "Amount",
      "Amount (cents)",
      "Status",
      "Invoice ID",
      "Charged At",
      "Fee ID",
    ]);
    expect(EXPORT_COLUMNS.payments.map((column) => column.label)).toEqual([
      "Date",
      "Agency",
      "Agent",
      "Amount",
      "Amount (cents)",
      "Fee",
      "Fee (cents)",
      "Currency",
      "Status",
      "Mode",
      "Stripe Session",
      "Payment Intent",
      "Payment ID",
      "Checkout IP",
      "Checkout IP Source",
      "Checkout IP Trusted",
    ]);
  });
});
