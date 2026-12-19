import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LogStorageStatus } from "@/server/services/log-maintenance";

/**
 * GET /api/v1/admin/logs/storage — the read-only storage status behind the
 * log centre's storage panel. The permission matrix is the same `logs:manage`
 * guard as the list and export routes: platform admin only, never an agency
 * head.
 */

const authState = vi.hoisted(() => ({ role: "admin", isHead: false }));
const storageStatusMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/services/log-maintenance", () => ({
  getLogStorageStatus: storageStatusMock,
}));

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

const { GET } = await import("./route");

const STATUS: LogStorageStatus = {
  tables: [
    { table: "access_logs", bytes: 4096 },
    { table: "webhook_events", bytes: 8192 },
  ],
  total_bytes: 12288,
  budget_bytes: 1_000_000,
  budget_configured: true,
  percentage: 1.2,
  threshold_percent: 70,
  alert: false,
  retention_days: 180,
  retention_source: "default",
  checked_at: "2026-12-20T03:00:00.000Z",
};

function request() {
  return GET(
    new Request("http://x/api/v1/admin/logs/storage", { method: "GET" }),
    { params: Promise.resolve({}) } as never,
  );
}

beforeEach(() => {
  authState.role = "admin";
  authState.isHead = false;
  storageStatusMock.mockReset();
  storageStatusMock.mockResolvedValue(STATUS);
});

describe("GET /api/v1/admin/logs/storage", () => {
  it("refuses an agent before any storage query runs", async () => {
    authState.role = "agent";
    const response = await request();
    expect(response.status).toBe(403);
    expect((await response.json()).message).toContain("logs:manage");
    expect(storageStatusMock).not.toHaveBeenCalled();
  });

  it("does not elevate an agency head", async () => {
    authState.role = "agent";
    authState.isHead = true;
    const response = await request();
    expect(response.status).toBe(403);
    expect(storageStatusMock).not.toHaveBeenCalled();
  });

  it("refuses a publisher", async () => {
    authState.role = "publisher";
    const response = await request();
    expect(response.status).toBe(403);
    expect(storageStatusMock).not.toHaveBeenCalled();
  });

  it("returns the read-only storage status to a platform admin, uncached", async () => {
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.data).toEqual(STATUS);
    expect(storageStatusMock).toHaveBeenCalledTimes(1);
  });

  it("passes through the honest not-configured state without inventing a percentage", async () => {
    storageStatusMock.mockResolvedValue({
      ...STATUS,
      budget_bytes: null,
      budget_configured: false,
      percentage: null,
      alert: false,
    });
    const response = await request();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.budget_configured).toBe(false);
    expect(body.data.budget_bytes).toBeNull();
    expect(body.data.percentage).toBeNull();
    expect(body.data.alert).toBe(false);
  });
});
