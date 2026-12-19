import { beforeEach, describe, expect, it, vi } from "vitest";

const getReportExportMock = vi.hoisted(() => vi.fn());
const resolveReportScopeMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/db", () => ({
  query: vi.fn(async () => []),
  queryOne: vi.fn(async () => null),
}));

vi.mock("@/server/services/reports", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/reports")>();
  return {
    ...actual,
    getReportExport: getReportExportMock,
    resolveReportScope: resolveReportScopeMock,
  };
});

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (
      handler: (req: Request, ctx: Record<string, unknown>) => Promise<Response>,
    ) => async (req: Request, ctx: Record<string, unknown>) => {
      try {
        return await handler(req, {
          ...ctx,
          user: { id: "user-1", name: "Test Admin", role: "admin" },
          agencyId: null,
          membership: null,
          isHead: false,
        });
      } catch (error) {
        const err = error as { message?: string; status?: number; errors?: string[] };
        return actual.fail(err.message ?? "Internal server error", err.status ?? 500, err.errors);
      }
    },
  };
});

const route = await import("./route");

const ctx = { params: Promise.resolve({}) };
const PLATFORM_SCOPE = {
  kind: "platform",
  agencyId: null,
  agentId: null,
  publisherId: null,
};
const COLUMNS = [
  { key: "date", label: "Started" },
  { key: "call_code", label: "Call Code" },
  { key: "agent", label: "Agent" },
];

function adminFile(input: { tab: string; filters: { days: number } }) {
  return {
    tab: input.tab,
    rows: [
      {
        date: "2026-12-19T10:00:00.000Z",
        call_code: "CL-0001",
        agent: "Agent A",
      },
      {
        date: "2026-12-20T10:00:00.000Z",
        call_code: "CL-0002",
        agent: "=HYPERLINK(\"https://bad.example\",\"click\")",
      },
    ],
    columns: COLUMNS,
    truncated: false,
    filenameStem: `reports-${input.tab}-export`,
  };
}

beforeEach(() => {
  getReportExportMock.mockReset();
  resolveReportScopeMock.mockReset();
  resolveReportScopeMock.mockResolvedValue(PLATFORM_SCOPE);
  getReportExportMock.mockImplementation(async (input) => adminFile(input));
});

describe("GET /api/v1/reports/export/calls (the fixed legacy export)", () => {
  it("honors format=xlsx with the spreadsheet content type and no-store", async () => {
    const res = await route.GET(
      new Request("http://x/api/v1/reports/export/calls?format=xlsx", { method: "GET" }),
      ctx as never,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("spreadsheetml.sheet");
    expect(res.headers.get("Content-Disposition")).toContain(".xlsx");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("still serves CSV by default", async () => {
    const res = await route.GET(
      new Request("http://x/api/v1/reports/export/calls", { method: "GET" }),
      ctx as never,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
  });

  it("exports the Calls tab under the platform admin's scope (not an empty file)", async () => {
    const res = await route.GET(
      new Request("http://x/api/v1/reports/export/calls", { method: "GET" }),
      ctx as never,
    );
    expect(res.status).toBe(200);
    const csv = await res.text();
    expect(csv).toContain("CL-0001");
    expect(csv).toContain("CL-0002");
    expect(getReportExportMock).toHaveBeenCalledWith({
      tab: "calls",
      filters: { days: 30 },
      scope: PLATFORM_SCOPE,
    });
  });

  it("honours the selected range (days=7) instead of a hard-coded 30 days", async () => {
    const res = await route.GET(
      new Request("http://x/api/v1/reports/export/calls?days=7", { method: "GET" }),
      ctx as never,
    );
    expect(res.status).toBe(200);
    expect(getReportExportMock.mock.calls[0][0]).toMatchObject({
      tab: "calls",
      filters: { days: 7 },
    });
  });

  it("always forces the Calls tab regardless of a tab parameter", async () => {
    const res = await route.GET(
      new Request("http://x/api/v1/reports/export/calls?tab=revenue", { method: "GET" }),
      ctx as never,
    );
    expect(res.status).toBe(200);
    expect(getReportExportMock.mock.calls[0][0].tab).toBe("calls");
  });

  it("signals a capped export with X-Export-Truncated", async () => {
    getReportExportMock.mockImplementation(async (input) => ({
      ...adminFile(input),
      truncated: true,
    }));
    const res = await route.GET(
      new Request("http://x/api/v1/reports/export/calls", { method: "GET" }),
      ctx as never,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Export-Truncated")).toBe("true");
  });

  it("is formula-injection safe", async () => {
    const res = await route.GET(
      new Request("http://x/api/v1/reports/export/calls", { method: "GET" }),
      ctx as never,
    );
    const csv = await res.text();
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toMatch(/\r?\n=/);
  });

  it("rejects an unsupported format", async () => {
    const res = await route.GET(
      new Request("http://x/api/v1/reports/export/calls?format=pdf", { method: "GET" }),
      ctx as never,
    );
    expect(res.status).toBe(400);
  });
});
