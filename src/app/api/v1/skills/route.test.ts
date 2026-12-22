import { beforeEach, describe, expect, it, vi } from "vitest";

const createMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/repositories", () => ({
  skills: { create: createMock },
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
            user: { id: "admin-1", role: "admin" },
            membership: { id: "m-1", agency_id: "agency-1" },
            agencyId: "agency-1",
          });
        } catch (e: unknown) {
          const err = e as { message?: string; status?: number };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500);
        }
      };
    },
  };
});

const { POST } = await import("./route");

function post(body: unknown) {
  return POST(
    new Request("http://x/api/v1/skills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );
}

beforeEach(() => {
  createMock.mockReset();
});

describe("POST /api/v1/skills", () => {
  it("creates a product", async () => {
    createMock.mockResolvedValueOnce({ id: "s-1", name: "Final Expense", slug: "final-expense" });
    const res = await post({ name: "Final Expense", sort: 0 });
    expect(res.status).toBe(201);
  });

  it("returns 409 (not 500) on duplicate name or slug", async () => {
    createMock.mockRejectedValueOnce(Object.assign(new Error("duplicate key"), { code: "23505" }));
    const res = await post({ name: "Final Expense", sort: 0 });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.message).toMatch(/already exists/i);
  });

  it("still surfaces unexpected DB errors as 500", async () => {
    createMock.mockRejectedValueOnce(new Error("connection lost"));
    const res = await post({ name: "Final Expense", sort: 0 });
    expect(res.status).toBe(500);
  });
});
