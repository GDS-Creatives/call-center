import { beforeEach, describe, expect, it, vi } from "vitest";

const findAgentMock = vi.hoisted(() => vi.fn());
const findUserAgentMock = vi.hoisted(() => vi.fn());
const readMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/repositories", () => ({
  agents: { findByMembershipId: findAgentMock, findByUserId: findUserAgentMock },
}));

vi.mock("@/server/services/identity-verification", () => ({
  readIdentityVerificationForAgent: readMock,
}));

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (handler: (req: Request, ctx: unknown) => Promise<Response>) => {
      return async (req: Request, ctx: unknown) => {
        try {
          return await handler(req, {
            ...(ctx as object),
            user: { id: "user-1", role: "agent" },
            membership: { id: "membership-1", agency_id: "agency-1", role: "agent" },
          });
        } catch (e: unknown) {
          const err = e as { message?: string; status?: number };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500);
        }
      };
    },
  };
});

const { GET } = await import("./route");
const ctx = { params: Promise.resolve({}) } as never;

beforeEach(() => {
  vi.clearAllMocks();
  findAgentMock.mockResolvedValue({ id: "agent-self", agency_id: "agency-1" });
  findUserAgentMock.mockResolvedValue(null);
  readMock.mockResolvedValue({
    state: "approved",
    reason: "approved",
    decided_at: "2026-12-19T10:00:00.000Z",
  });
});

describe("GET /api/v1/me/identity", () => {
  it("returns the three allowlisted seam fields for the signed-in agent", async () => {
    const response = await GET(new Request("http://x/api/v1/me/identity"), ctx);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toEqual({
      state: "approved",
      reason: "approved",
      decided_at: "2026-12-19T10:00:00.000Z",
    });
    expect(readMock).toHaveBeenCalledWith("agent-self");
  });

  it("returns 403 when the signed-in user has no agent profile", async () => {
    findAgentMock.mockResolvedValue(null);
    findUserAgentMock.mockResolvedValue(null);
    const response = await GET(new Request("http://x/api/v1/me/identity"), ctx);
    expect(response.status).toBe(403);
    expect(readMock).not.toHaveBeenCalled();
  });
});
