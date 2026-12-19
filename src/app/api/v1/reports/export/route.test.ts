import { beforeEach, describe, expect, it, vi } from "vitest";

const getReportExportMock = vi.hoisted(() => vi.fn());
const resolveReportScopeMock = vi.hoisted(() => vi.fn());
const authState = vi.hoisted(() => ({ role: "admin" }));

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
          user: { id: "user-1", name: "Test User", role: authState.role },
          agencyId: "agency-1",
          membership: { id: "membership-1", agency_id: "agency-1", role: "agent" },
          isHead: false,
        });
      } catch (error) {
        const err = error as { message?: string; status?: number; errors?: string[] };
        return actual.fail(err.message ?? "Internal server error", err.status ?? 500, err.errors);
      }
    },
  };
});

const { GET: exportGet } = await import("./route");
const { ForbiddenError } = await import("@/server/errors");

const PLATFORM_SCOPE = {
  kind: "platform",
  agencyId: null,
  agentId: null,
  publisherId: null,
};

function exportRequest(url = "http://x/api/v1/reports/export?tab=calls") {
  return exportGet(new Request(url, { method: "GET" }), { params: Promise.resolve({}) } as never);
}

const COLUMNS = [
  { key: "date", label: "Started" },
  { key: "call_code", label: "Call Code" },
  { key: "campaign", label: "Campaign" },
];

function defaultFile(input: { tab: string; filters: { days: number } }) {
  return {
    tab: input.tab,
    rows: [
      {
        date: "2026-12-19T10:00:00.000Z",
        call_code: "CL-0001",
        campaign: '=HYPERLINK("https://bad.example","click")',
        days: input.filters.days,
      },
    ],
    columns: COLUMNS,
    truncated: false,
    filenameStem: `reports-${input.tab}-export`,
  };
}

beforeEach(() => {
  authState.role = "admin";
  getReportExportMock.mockReset();
  resolveReportScopeMock.mockReset();
  resolveReportScopeMock.mockResolvedValue(PLATFORM_SCOPE);
  getReportExportMock.mockImplementation(async (input) => defaultFile(input));
});

describe("GET /api/v1/reports/export (every tab exports the same service call)", () => {
  it("rejects an unsupported format with a 400 before calling the service", async () => {
    const response = await exportRequest("http://x/api/v1/reports/export?tab=calls&format=json");
    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe(
      'Unsupported export format "json". Use format=csv or format=xlsx',
    );
    expect(getReportExportMock).not.toHaveBeenCalled();
  });

  it("forwards the tab, filters and resolved scope to getReportExport", async () => {
    const agencyId = "10000000-0000-4000-8000-000000000001";
    const response = await exportRequest(
      `http://x/api/v1/reports/export?tab=revenue&format=csv&days=7&agency_id=${agencyId}`,
    );
    expect(response.status).toBe(200);
    expect(resolveReportScopeMock).toHaveBeenCalledTimes(1);
    expect(getReportExportMock).toHaveBeenCalledWith({
      tab: "revenue",
      filters: { days: 7, agency_id: agencyId },
      scope: PLATFORM_SCOPE,
    });
  });

  it("serves every one of the five tabs as an attachment with no-store", async () => {
    for (const tab of ["overview", "calls", "revenue", "agents", "publishers"]) {
      const response = await exportRequest(
        `http://x/api/v1/reports/export?tab=${tab}&format=csv`,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toContain("text/csv");
      expect(response.headers.get("Content-Disposition")).toMatch(
        new RegExp(`^attachment; filename="reports-${tab}-export-\\d+\\.csv"$`),
      );
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
    expect(getReportExportMock.mock.calls.map(([input]) => input.tab)).toEqual([
      "overview",
      "calls",
      "revenue",
      "agents",
      "publishers",
    ]);
  });

  it("neutralises a spreadsheet formula in the CSV", async () => {
    const response = await exportRequest();
    expect(response.status).toBe(200);
    const csv = await response.text();
    expect(csv).toContain("CL-0001");
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toMatch(/\r?\n=/);
  });

  it("signals a capped export with X-Export-Truncated", async () => {
    getReportExportMock.mockImplementation(async (input) => ({
      ...defaultFile(input),
      truncated: true,
    }));
    const response = await exportRequest();
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Export-Truncated")).toBe("true");
  });

  it("does not claim truncation when every row fitted", async () => {
    const response = await exportRequest();
    expect(response.headers.get("X-Export-Truncated")).toBeNull();
  });

  it("supports an XLSX attachment with no-store", async () => {
    const response = await exportRequest("http://x/api/v1/reports/export?tab=calls&format=xlsx");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(response.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="reports-calls-export-\d+\.xlsx"$/,
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns a 403 when the scope resolver refuses the caller", async () => {
    authState.role = "other";
    resolveReportScopeMock.mockRejectedValue(new ForbiddenError("Reports access required"));
    const response = await exportRequest();
    expect(response.status).toBe(403);
    expect(getReportExportMock).not.toHaveBeenCalled();
  });
});
