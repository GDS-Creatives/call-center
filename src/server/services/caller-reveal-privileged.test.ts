import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.hoisted(() => vi.fn(async () => []));

vi.mock("@/server/crypto", () => ({
  decryptSecret: vi.fn((value: string) => {
    if (!value.startsWith("enc:")) throw new Error("Malformed encrypted secret");
    return value.slice(4);
  }),
}));

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: vi.fn(async () => null),
}));

const { callerRevealFor, recordCallerReveals } = await import("./caller-reveal");

const call = {
  connected_at: "2026-12-10T10:00:00.000Z",
  ended_at: "2026-12-10T10:00:10.000Z",
  caller_number_encrypted: "enc:+15551234567",
};

beforeEach(() => {
  vi.clearAllMocks();
  queryMock.mockResolvedValue([]);
});

describe("privileged caller reveal", () => {
  it("reveals immediately for a privileged admin/head viewer", () => {
    expect(callerRevealFor(call, 30, { privileged: true })).toEqual({
      revealed: true,
      caller_number: "+15551234567",
    });
  });

  it("keeps an assigned agent masked before the buffer and reveals after it", () => {
    expect(callerRevealFor(call, 30).revealed).toBe(false);
    expect(callerRevealFor({ ...call, ended_at: "2026-12-10T10:00:31.000Z" }, 30).revealed).toBe(true);
  });

  it("keeps a non-privileged, non-assigned viewer masked", () => {
    expect(callerRevealFor(call, 30, { privileged: false })).toEqual({
      revealed: false,
      caller_number: null,
    });
  });
});

describe("caller reveal audit", () => {
  it("persists the call, viewer, campaign and timestamp without the raw number", async () => {
    await recordCallerReveals([
      {
        callId: "call-1",
        agencyId: "00000000-0000-0000-0000-000000000000",
        campaignId: "campaign-1",
        viewerId: "viewer-1",
        viewerRole: "admin",
      },
    ]);

    expect(queryMock).toHaveBeenCalledTimes(1);
    const [sql, params] = queryMock.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("INSERT INTO app.audit_logs");
    expect(sql).toContain("'caller_revealed'");
    const payload = JSON.stringify(params[0]);
    expect(payload).toContain("call-1");
    expect(payload).toContain("viewer-1");
    expect(payload).toContain("campaign-1");
    expect(payload).not.toContain("15551234567");
  });
});
