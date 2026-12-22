import { beforeEach, describe, expect, it, vi } from "vitest";

const findByIdMock = vi.hoisted(() => vi.fn());
const updateMock = vi.hoisted(() => vi.fn());
const softDeleteMock = vi.hoisted(() => vi.fn());
const findAgentMock = vi.hoisted(() => vi.fn());
const notifyMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/repositories", () => ({
  leads: { findById: findByIdMock, update: updateMock, softDelete: softDeleteMock },
  agents: { findByIdWithUser: findAgentMock },
}));
vi.mock("@/server/services/notify", () => ({ notify: notifyMock }));

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (handler: (req: Request, ctx: unknown) => Promise<Response>) => {
      return async (req: Request, ctx: unknown) => {
        try {
          return await handler(req, {
            ...(ctx as object),
            user: { id: "admin-1", role: "admin" },
            // A platform admin can also hold an agency membership; detail
            // routes must still be platform-wide.
            agencyId: "admin-membership-agency",
            membership: { id: "m-1", agency_id: "admin-membership-agency", role: "admin" },
          });
        } catch (e: unknown) {
          const err = e as { message?: string; status?: number };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500);
        }
      };
    },
  };
});

const { GET, PATCH } = await import("./route");

const ctx = { params: Promise.resolve({ id: "lead-1" }) };

beforeEach(() => {
  vi.clearAllMocks();
  findByIdMock.mockResolvedValue({ id: "lead-1", agency_id: "other-agency", status: "new" });
  updateMock.mockResolvedValue({ id: "lead-1", agency_id: "other-agency", status: "contacted" });
});

describe("admin lead detail scope", () => {
  it("GET reads cross-agency leads unscoped for platform admins", async () => {
    const res = await GET(new Request("http://x/api/v1/leads/lead-1"), ctx);
    expect(res.status).toBe(200);
    expect(findByIdMock).toHaveBeenCalledWith("lead-1", undefined);
  });

  it("PATCH updates cross-agency leads unscoped for platform admins", async () => {
    const res = await PATCH(
      new Request("http://x/api/v1/leads/lead-1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "contacted" }),
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith("lead-1", { status: "contacted" }, undefined);
  });
});
