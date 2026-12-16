import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const queryOneMock = vi.hoisted(() => vi.fn());
const sendAfterMock = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("@/server/db", () => ({
  query: vi.fn(async () => []),
  queryOne: queryOneMock,
  transaction: vi.fn(),
}));

vi.mock("@/server/services/boss", () => ({
  sharedBoss: async () => ({ sendAfter: sendAfterMock }),
}));

const { enqueueBufferCharge } = await import("./buffer-queue");

const CONNECTED_AT = "2026-12-14T12:00:00.000Z";

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-14T12:00:05.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

function campaign(bufferSeconds: number | null) {
  queryOneMock.mockResolvedValue({
    buffer_seconds: bufferSeconds,
    connected_at: CONNECTED_AT,
  });
}

/** The delay (seconds) the job was scheduled with. */
function scheduledDelay(): number {
  const call = sendAfterMock.mock.calls[0] as unknown as [string, unknown, unknown, number] | undefined;
  return call?.[3] ?? -1;
}

describe("enqueueBufferCharge — when the event is due", () => {
  it("schedules the event at connected_at + the campaign's buffer", async () => {
    campaign(30);
    await enqueueBufferCharge("call-1");
    // Connected at 12:00:00, now 12:00:05 -> 25 seconds remain.
    expect(scheduledDelay()).toBe(25);
  });

  it("keeps an EXPLICIT ZERO buffer — no buffer means charge immediately", async () => {
    // THE BUG: `buffer_seconds > 0` treated a zero as "missing" and fell
    // back to 30 seconds, so a campaign that asks for NO buffer had its
    // charge delayed by half a minute — a contract violation.
    campaign(0);
    await enqueueBufferCharge("call-1");
    // Connected 5 seconds ago with a zero buffer: the event is already due.
    expect(scheduledDelay()).toBe(0);
  });

  it("falls back to the default only when the campaign has NO buffer value", async () => {
    campaign(null);
    await enqueueBufferCharge("call-1");
    expect(scheduledDelay()).toBe(25);
  });

  it("does not schedule anything for a call that never connected", async () => {
    queryOneMock.mockResolvedValue({ buffer_seconds: 30, connected_at: null });
    await enqueueBufferCharge("call-1");
    expect(sendAfterMock).not.toHaveBeenCalled();
  });

  it("schedules immediately when the buffer already elapsed", async () => {
    vi.setSystemTime(new Date("2026-12-14T12:01:00.000Z"));
    campaign(30);
    await enqueueBufferCharge("call-1");
    expect(scheduledDelay()).toBe(0);
  });
});
