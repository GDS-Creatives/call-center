import { beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ role: "admin", isHead: false }));
const listAdminLogsMock = vi.hoisted(() => vi.fn());
const exportAdminLogsMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/services/admin-logs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/admin-logs")>();
  return {
    ...actual,
    listAdminLogs: listAdminLogsMock,
    exportAdminLogs: exportAdminLogsMock,
  };
});

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (
      handler: (req: Request, ctx: Record<string, unknown>) => Promise<Response>,
      options: { resource?: "logs"; action?: "manage" } = {},
    ) => async (req: Request, ctx: Record<string, unknown>) => {
      try {
        if (options.resource && options.action) {
          actual.requirePermission(authState.role, options.resource, options.action);
        }
        return await handler(req, {
          ...ctx,
          user: { id: "user-1", name: "Test User", role: authState.role },
          agencyId: "agency-1",
          membership: { id: "membership-1", agency_id: "agency-1", role: "agent" },
          isHead: authState.isHead,
        });
      } catch (error) {
        const err = error as { message?: string; status?: number; errors?: string[] };
        return actual.fail(err.message ?? "Internal server error", err.status ?? 500, err.errors);
      }
    },
  };
});

const { GET: listGet } = await import("./route");
const { GET: exportGet } = await import("./export/route");

function listRequest(url = "http://x/api/v1/admin/logs?tab=access") {
  return listGet(new Request(url, { method: "GET" }), { params: Promise.resolve({}) } as never);
}

function exportRequest(url = "http://x/api/v1/admin/logs/export?tab=access") {
  return exportGet(new Request(url, { method: "GET" }), { params: Promise.resolve({}) } as never);
}

beforeEach(() => {
  authState.role = "admin";
  authState.isHead = false;
  listAdminLogsMock.mockReset();
  exportAdminLogsMock.mockReset();
  listAdminLogsMock.mockResolvedValue({
    rows: [{ id: "access-1" }],
    pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
  });
  exportAdminLogsMock.mockResolvedValue({
    rows: [{ path: "=HYPERLINK(\"https://bad.example\",\"open\")" }],
    columns: [{ key: "path", label: "Path" }],
    truncated: false,
  });
});

describe("GET /api/v1/admin/logs", () => {
  it("refuses an agent before any evidence query runs", async () => {
    authState.role = "agent";
    const response = await listRequest();
    expect(response.status).toBe(403);
    expect((await response.json()).message).toContain("logs:manage");
    expect(listAdminLogsMock).not.toHaveBeenCalled();
  });

  it("does not elevate an agency head", async () => {
    authState.role = "agent";
    authState.isHead = true;
    const response = await listRequest();
    expect(response.status).toBe(403);
    expect(listAdminLogsMock).not.toHaveBeenCalled();
  });

  it("refuses a publisher", async () => {
    authState.role = "publisher";
    const response = await listRequest();
    expect(response.status).toBe(403);
    expect(listAdminLogsMock).not.toHaveBeenCalled();
  });

  it("returns the canonical list result with pagination", async () => {
    const response = await listRequest();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toHaveLength(1);
    expect(body.pagination).toEqual({ page: 1, limit: 25, total: 1, totalPages: 1 });
  });
});

describe("GET /api/v1/admin/logs/export", () => {
  it("refuses an agency head before the export service runs", async () => {
    authState.role = "agent";
    authState.isHead = true;
    const response = await exportRequest();
    expect(response.status).toBe(403);
    expect(exportAdminLogsMock).not.toHaveBeenCalled();
  });

  it("rejects an unsupported format", async () => {
    const response = await exportRequest("http://x/api/v1/admin/logs/export?tab=access&format=json");
    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe(
      'Unsupported export format "json". Use format=csv or format=xlsx',
    );
  });

  it("neutralises a spreadsheet formula in exported evidence", async () => {
    const response = await exportRequest();
    expect(response.status).toBe(200);
    const csv = await response.text();
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toContain("\r\n=HYPERLINK");
  });

  it("signals a capped export with X-Export-Truncated", async () => {
    exportAdminLogsMock.mockResolvedValue({
      rows: [{ path: "/dashboard" }],
      columns: [{ key: "path", label: "Path" }],
      truncated: true,
    });
    const response = await exportRequest();
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Export-Truncated")).toBe("true");
  });

  it("does not claim truncation when every row fitted", async () => {
    const response = await exportRequest();
    expect(response.headers.get("X-Export-Truncated")).toBeNull();
  });

  it("supports an XLSX attachment", async () => {
    const response = await exportRequest("http://x/api/v1/admin/logs/export?tab=access&format=xlsx");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(response.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="access-logs-export-\d+\.xlsx"$/,
    );
  });
});
