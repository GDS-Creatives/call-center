import { describe, it, expect, vi, beforeEach } from "vitest";

const importCsvMock = vi.hoisted(() =>
  vi.fn(async () => ({
    batchId: "b1",
    contentFingerprint: "f1",
    applied: 2,
    skipped: 0,
    lines: [],
    errors: [],
  })),
);

vi.mock("@/server/services/admin-credits", () => ({
  importCreditCsv: importCsvMock,
}));

vi.mock("@/server/rate-limit", () => ({
  clientIp: (req: Request) =>
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown",
  clientIpSource: (req: Request) =>
    req.headers.get("x-forwarded-for") ? "x-forwarded-for" : "unknown",
  clientIpDetails: (req: Request) => ({
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown",
    source: req.headers.get("x-forwarded-for") ? ("x-forwarded-for" as const) : ("unknown" as const),
    trusted: Boolean(req.headers.get("x-forwarded-for")),
  }),
  createRateLimiter: () => async () => true,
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
            user: { id: "admin-1", name: "Admin", role: "admin" },
            agencyId: null,
            membership: null,
            isHead: false,
          });
        } catch (e: unknown) {
          const err = e as { message?: string; status?: number; errors?: string[] };
          return actual.fail(err.message ?? "Internal server error", err.status ?? 500, err.errors);
        }
      };
    },
  };
});

const { POST } = await import("./route");

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://x/api/v1/admin/credits/import", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) } as never,
  );
}

const CSV = "kind,target,amount,direction,reason\nagent,AG-0002,250.00,credit,Goodwill\n";

beforeEach(() => {
  vi.clearAllMocks();
  importCsvMock.mockResolvedValue({
    batchId: "b1",
    contentFingerprint: "f1",
    applied: 2,
    skipped: 0,
    lines: [],
    errors: [],
  } as never);
});

describe("POST /api/v1/admin/credits/import", () => {
  it("imports the CSV with the admin's IP stamped on every movement", async () => {
    const res = await post({ csv: CSV }, { "x-forwarded-for": "203.0.113.9" });
    expect(res.status).toBe(200);
    expect(importCsvMock).toHaveBeenCalledWith(
      expect.objectContaining({
        csv: CSV,
        confirmRepeat: undefined,
        actor: expect.objectContaining({ ip: "203.0.113.9", userId: "admin-1" }),
      }),
    );
  });

  it("forwards the repeat confirmation", async () => {
    await post({ csv: CSV, confirm_repeat: true });
    expect(importCsvMock).toHaveBeenCalledWith(
      expect.objectContaining({ confirmRepeat: true }),
    );
  });

  it("422s with EVERY error line when the file has a bad line", async () => {
    importCsvMock.mockResolvedValue({
      batchId: "b1",
      contentFingerprint: "f1",
      applied: 0,
      skipped: 0,
      lines: [],
      errors: [
        { line: 2, message: "No agent matches \"AG-9999\"." },
        { line: 4, message: "The amount cannot be zero." },
      ],
    } as never);

    const res = await post({ csv: CSV });
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.errors).toHaveLength(2);
    expect(body.errors[0]).toContain("Line 2");
    expect(body.errors[1]).toContain("Line 4");
    expect(body.message).toContain("Nothing was applied");
  });

  it("422s an empty file", async () => {
    const res = await post({ csv: "" });
    expect(res.status).toBe(422);
    expect(importCsvMock).not.toHaveBeenCalled();
  });

  it("422s an over-sized file", async () => {
    const res = await post({ csv: "a".repeat(600_000) });
    expect(res.status).toBe(422);
    expect(importCsvMock).not.toHaveBeenCalled();
  });
});
