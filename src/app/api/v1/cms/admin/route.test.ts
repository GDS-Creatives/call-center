import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const updateMock = vi.hoisted(() => vi.fn(async () => null as unknown));
const updatePrivacyPolicyMock = vi.hoisted(() => vi.fn(async () => null as unknown));

vi.mock("@/server/repositories", () => ({
  cmsSections: {
    update: updateMock,
    updatePrivacyPolicy: updatePrivacyPolicyMock,
  },
}));

let currentContext: Record<string, unknown> = {};

vi.mock("@/server/api-utils", () => ({
  apiHandler: (handler: (req: Request, ctx: unknown) => Promise<Response>) =>
    async (req: Request, ctx: unknown) =>
      handler(req, { ...(ctx as object), ...currentContext }),
  ok: (data: unknown, message = "Success") =>
    NextResponse.json({ success: true, message, data }, { status: 200 }),
  created: (data: unknown, message = "Created") =>
    NextResponse.json({ success: true, message, data }, { status: 201 }),
  fail: (message: string, status = 400) =>
    NextResponse.json({ success: false, message }, { status }),
  noContent: () => new NextResponse(null, { status: 204 }),
}));

const { PATCH } = await import("./route");

function request(content: Record<string, unknown>): Request {
  return new Request("http://x/api/v1/cms/admin?slug=privacy", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  currentContext = { membership: { id: "membership-1" } };
  updateMock.mockResolvedValue({ id: "section-1" });
  updatePrivacyPolicyMock.mockResolvedValue({ id: "section-1" });
});

describe("PATCH /api/v1/cms/admin privacy publication", () => {
  it("refuses a versionless first publication without writing anything", async () => {
    const response = await PATCH(request({ body: "Draft policy" }), {} as never);
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.message).toBe("Privacy Policy version is required");
    expect(updatePrivacyPolicyMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("persists the body and explicit version through one privacy repository call", async () => {
    const response = await PATCH(
      request({ body: "Final approved policy", policy_version: "2026-12-19" }),
      {} as never,
    );

    expect(response.status).toBe(200);
    expect(updatePrivacyPolicyMock).toHaveBeenCalledTimes(1);
    expect(updatePrivacyPolicyMock).toHaveBeenCalledWith(
      "privacy",
      expect.objectContaining({
        body: "Final approved policy",
        policyVersion: "2026-12-19",
      }),
    );
    expect(updateMock).not.toHaveBeenCalled();
  });
});
