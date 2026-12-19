import { beforeEach, describe, expect, it, vi } from "vitest";

const AGENT_ID = "00000000-0000-4000-8000-000000000001";
const authState = vi.hoisted(() => ({ role: "admin", isHead: false }));
const exportAgent360Mock = vi.hoisted(() => vi.fn());
const capturedOptions = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock("@/server/services/agent-360", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/agent-360")>();
  return {
    ...actual,
    exportAgent360: exportAgent360Mock,
  };
});

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (
      handler: (req: Request, ctx: Record<string, unknown>) => Promise<Response>,
      options: { resource?: "agents"; action?: "manage"; allowHead?: boolean } = {},
    ) => {
      capturedOptions.push(options as Record<string, unknown>);
      return async (req: Request, ctx: Record<string, unknown>) => {
        try {
          if (options.resource && options.action) {
            actual.requirePermission(authState.role, options.resource, options.action);
          }
          return await handler(req, {
            ...ctx,
            user: {
              id: "user-1",
              name: "Admin",
              email: "admin@example.com",
              role: authState.role,
            },
            agencyId: "agency-1",
            membership: { id: "membership-1", agency_id: "agency-1", role: authState.role },
            isHead: authState.isHead,
          });
        } catch (error) {
          const err = error as { message?: string; status?: number; errors?: string[] };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500, err.errors);
        }
      };
    },
  };
});

const { GET } = await import("./route");

function exportRequest(search = "", id = AGENT_ID) {
  return GET(
    new Request(`http://x/api/v1/admin/agents/${id}/360/export${search}`, { method: "GET" }),
    { params: Promise.resolve({ id }) } as never,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  authState.role = "admin";
  authState.isHead = false;
  exportAgent360Mock.mockResolvedValue({
    tab: "calls",
    rows: [{ path: "=HYPERLINK(\"https://bad.example\",\"open\")", amount_cents: -1600 }],
    columns: [
      { key: "path", label: "Path" },
      { key: "amount_cents", label: "Amount (cents)" },
    ],
    truncated: false,
  });
});

describe("GET /api/v1/admin/agents/[id]/360/export", () => {
  it("requires agents:manage with no head elevation", () => {
    expect(capturedOptions[0]).toEqual({ resource: "agents", action: "manage" });
    expect(capturedOptions[0]).not.toHaveProperty("allowHead");
  });

  it("refuses an agency head before the export service runs", async () => {
    authState.role = "agent";
    authState.isHead = true;
    const response = await exportRequest("?tab=overview");
    expect(response.status).toBe(403);
    expect(exportAgent360Mock).not.toHaveBeenCalled();
  });

  it("refuses an ordinary agent and a publisher", async () => {
    authState.role = "agent";
    expect((await exportRequest()).status).toBe(403);
    authState.role = "publisher";
    expect((await exportRequest()).status).toBe(403);
    expect(exportAgent360Mock).not.toHaveBeenCalled();
  });

  it("rejects an unsupported format before any export runs", async () => {
    const response = await exportRequest("?tab=calls&format=json");
    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe(
      'Unsupported export format "json". Use format=csv or format=xlsx',
    );
    expect(exportAgent360Mock).not.toHaveBeenCalled();
  });

  it("passes the path id and the filters (without format) to the export service", async () => {
    await exportRequest("?tab=calls&format=csv&type=ended");
    const [id, params] = exportAgent360Mock.mock.calls[0];
    expect(id).toBe(AGENT_ID);
    expect(params.get("tab")).toBe("calls");
    expect(params.get("type")).toBe("ended");
    expect(params.get("format")).toBeNull();
  });

  it("neutralises a formula-looking cell in the CSV and writes numbers as numbers", async () => {
    const response = await exportRequest("?tab=calls&format=csv");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Export-Truncated")).toBeNull();
    const csv = await response.text();
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toContain("\r\n=HYPERLINK");
    expect(csv).toContain("-1600");
  });

  it("signals a capped export with X-Export-Truncated: true", async () => {
    exportAgent360Mock.mockResolvedValue({
      tab: "compliance",
      rows: [{ evidence_type: "identity_verification" }],
      columns: [{ key: "evidence_type", label: "Evidence Type" }],
      truncated: true,
    });
    const response = await exportRequest("?tab=compliance&format=csv");
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Export-Truncated")).toBe("true");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("supports an XLSX attachment named for the tab", async () => {
    exportAgent360Mock.mockResolvedValue({
      tab: "webhooks",
      rows: [],
      columns: [{ key: "source", label: "Source" }],
      truncated: false,
    });
    const response = await exportRequest("?tab=webhooks&format=xlsx");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(response.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="agent-360-webhooks-\d+\.xlsx"$/,
    );
  });
});
