import { beforeEach, describe, expect, it, vi } from "vitest";

const roleState = vi.hoisted(() => ({ role: "admin" }));
const getViewMock = vi.hoisted(() => vi.fn());
const saveMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/services/identity-verification-settings", () => ({
  getIdentityVerificationAdminView: getViewMock,
  saveIdentityVerificationSettings: saveMock,
}));

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (
      handler: (req: Request, ctx: Record<string, unknown>) => Promise<Response>,
      options: { resource?: "settings"; action?: "view" | "manage" } = {},
    ) => async (req: Request, ctx: Record<string, unknown>) => {
      try {
        if (options.resource && options.action) {
          actual.requirePermission(roleState.role, options.resource, options.action);
        }
        return await handler(req, {
          ...ctx,
          user: { id: "user-1", name: "Admin", role: roleState.role },
        });
      } catch (error) {
        const err = error as { message?: string; status?: number; errors?: string[] };
        return actual.fail(err.message ?? "Internal server error", err.status ?? 500, err.errors);
      }
    },
  };
});

const { GET, PUT } = await import("./route");

const MASKED_VIEW = {
  enabled: true,
  require_before_go_live: true,
  workflow_id: "wf-123",
  api_key_configured: true,
  api_key_masked: "••••••••1234",
  webhook_secret_configured: true,
  webhook_secret_masked: "••••••••5678",
  env_flag_enabled: true,
  effective_enabled: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  roleState.role = "admin";
  getViewMock.mockResolvedValue(MASKED_VIEW);
  saveMock.mockResolvedValue(MASKED_VIEW);
});

describe("/api/v1/settings/identity-verification", () => {
  it("returns the masked view to an admin (no plaintext secret fields)", async () => {
    const response = await GET(new Request("http://x/api/v1/settings/identity-verification"), {} as never);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toEqual(MASKED_VIEW);
    expect(JSON.stringify(body)).not.toContain("api_key_encrypted");
    expect(JSON.stringify(body)).not.toContain("webhook_secret_encrypted");
  });

  it("refuses an agent before the settings service is read", async () => {
    roleState.role = "agent";
    const response = await GET(new Request("http://x/api/v1/settings/identity-verification"), {} as never);
    expect(response.status).toBe(403);
    expect(getViewMock).not.toHaveBeenCalled();
  });

  it("saves as admin and validates the workflow id shape", async () => {
    const response = await PUT(
      new Request("http://x/api/v1/settings/identity-verification", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: true,
          require_before_go_live: true,
          workflow_id: "wf-123",
          api_key: "didit-key-1234",
          webhook_secret: "didit-secret-5678",
        }),
      }),
      {} as never,
    );
    expect(response.status).toBe(200);
    expect(saveMock).toHaveBeenCalledWith({
      enabled: true,
      require_before_go_live: true,
      workflow_id: "wf-123",
      api_key: "didit-key-1234",
      webhook_secret: "didit-secret-5678",
    });
    const body = await response.json();
    expect(JSON.stringify(body)).not.toContain("didit-key-1234");
    expect(JSON.stringify(body)).not.toContain("didit-secret-5678");

    const bad = await PUT(
      new Request("http://x/api/v1/settings/identity-verification", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflow_id: "wf with spaces" }),
      }),
      {} as never,
    );
    expect(bad.status).toBe(422);
    expect(saveMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a non-admin PUT", async () => {
    roleState.role = "agent";
    const response = await PUT(
      new Request("http://x/api/v1/settings/identity-verification", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      }),
      {} as never,
    );
    expect(response.status).toBe(403);
    expect(saveMock).not.toHaveBeenCalled();
  });
});
