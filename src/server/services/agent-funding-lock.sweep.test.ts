import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * D8 — the daily funding sweep.
 *
 * The sweep is the only writer of the funding notices, and it is the place
 * where the D8 guarantees live:
 *
 *   - it writes ONLY `app.outbox` notices — no ledger row, no pot lock;
 *   - each notice is written EXACTLY ONCE (a deterministic id + the
 *     `ON CONFLICT DO NOTHING` helper);
 *   - a notice carries per-agent money facts, so it must be ADDRESSED to the
 *     owning agent — an outbox row with no personal addressee is visible to
 *     every viewer in the agency;
 *   - the payload must not carry the balance: the message does not need it,
 *     and a balance in a shared payload is a leak waiting to happen.
 */

const queryMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[]) => [] as unknown[]),
);

interface NoticeCall {
  id: string;
  topic: string;
  agencyId?: string | null;
  payload: Record<string, unknown>;
}

const createOnceMock = vi.hoisted(() =>
  vi.fn(
    async (_data: {
      id: string;
      topic: string;
      agencyId?: string | null;
      payload: Record<string, unknown>;
    }) => ({ id: _data.id }),
  ),
);

const warnMailMock = vi.hoisted(() => vi.fn(async () => undefined));
const lockMailMock = vi.hoisted(() => vi.fn(async () => undefined));
const unlockMailMock = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/server/repositories", () => ({
  agents: { findById: vi.fn(async () => ({ id: "agent-1", created_at: "2026-01-01T00:00:00.000Z" })) },
  walletEntries: {
    fundingBalanceByAgent: vi.fn(async () => 0),
    lastFundingAt: vi.fn(async () => null),
  },
}));

vi.mock("@/server/repositories/notifications", () => ({
  notifications: { createOnce: createOnceMock },
}));

vi.mock("@/server/services/action-emails", () => ({
  sendFundingWarningNotice: warnMailMock,
  sendFundingLockNotice: lockMailMock,
  sendFundingUnlockNotice: unlockMailMock,
}));

import {
  listFundingStates,
  sweepFundingLocks,
  FUNDING_NOTICE_TOPICS,
} from "./agent-funding-lock";

interface NoticeCall {
  id: string;
  topic: string;
  agencyId?: string | null;
  payload: Record<string, unknown>;
}

/** The agent row the sweep reads out of the read-only funding view. */
function fundingRow(overrides: Record<string, unknown> = {}) {
  return {
    agent_id: "agent-1",
    agency_id: "agency-1",
    /**
     * The canonical owner id (`COALESCE(m.user_id, a.user_id)`), selected by
     * the sweep's own SQL. NOT `agents.user_id` — that column is NULL for
     * membership-owned agents, so using it alone addressed their funding
     * notices to an id no user matches (and an outbox row with no matching
     * personal addressee is visible to every viewer in the agency).
     */
    effective_user_id: "user-1",
    balance_cents: "0",
    last_funding_at: "2026-11-01T00:00:00.000Z",
    clock_start: "2026-11-01T00:00:00.000Z",
    days_since_funding: "20",
    funding_locked: true,
    funding_warning: true,
    ...overrides,
  };
}

/**
 * The sweep runs two queries: the funding state, then the notice history.
 * The second one (the outbox read) returns nothing, so every notice is new.
 */
function mockSweep(rows: unknown[]) {
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes("agent_funding_state")) return rows;
    return [];
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  createOnceMock.mockImplementation(async (data: NoticeCall) => ({ id: data.id }));
});

describe("the funding sweep", () => {
  it("writes exactly ONE outbox row per notice and takes NO money action", async () => {
    mockSweep([fundingRow()]);
    const result = await sweepFundingLocks();

    expect(result.scanned).toBe(1);
    expect(result.locks).toBe(1);
    // The day-10 warning window is 10–14 days; at 20 days only the lock
    // notice applies.
    expect(result.warnings).toBe(0);

    // EXACTLY ONE notice row. The sweep must never write a ledger row, take
    // a pot lock, or write anything else: it writes notices and nothing else.
    expect(createOnceMock).toHaveBeenCalledTimes(1);
    const call = createOnceMock.mock.calls[0][0] as NoticeCall;
    expect(call.topic).toBe(FUNDING_NOTICE_TOPICS.locked);
    expect(call.id).toMatch(/^[0-9a-f-]{36}$/);

    // No ledger write, no pot lock, no advisory lock: every SQL the sweep ran
    // was a SELECT.
    for (const [sql] of queryMock.mock.calls) {
      expect(String(sql).trim().toLowerCase()).toMatch(/^select /);
      expect(String(sql).toLowerCase()).not.toContain("insert into app.wallet_entries");
      expect(String(sql).toLowerCase()).not.toContain("pg_advisory");
    }
  });

  it("addresses the notice to the OWNING agent and carries no balance", async () => {
    mockSweep([fundingRow()]);
    await sweepFundingLocks();

    const call = createOnceMock.mock.calls[0][0] as NoticeCall;
    // An outbox row with no personal addressee is visible to EVERY viewer in
    // the agency — so a per-agent money notice must name its addressee.
    expect(call.payload.userId).toBe("user-1");
    expect(call.payload.agent_id).toBe("agent-1");
    // The message does not need the balance, and a balance in a payload is a
    // leak waiting to happen.
    expect(call.payload).not.toHaveProperty("balance_cents");
    expect(JSON.stringify(call.payload)).not.toContain("balance");
  });

  it("never leaks the notice to the agency when the agent has no user", async () => {
    // An agent row with no signed-in account still gets a notice, but the
    // addressee token matches no user — so only a platform admin sees it.
    mockSweep([fundingRow({ effective_user_id: null })]);
    await sweepFundingLocks();

    const call = createOnceMock.mock.calls[0][0] as NoticeCall;
    expect(call.payload.userId).toBe("agent-1");
    expect(call.payload.userId).not.toBeNull();
  });

  it("addresses the notice to the MEMBERSHIP owner, not to a null agents.user_id", async () => {
    // THE LIVE DEFECT this test locks down. On the live database 2 of the 20
    // active agents have `agents.user_id = NULL` and a membership owner
    // instead. When the sweep read `agents.user_id`, their notice was
    // addressed to the AGENT UUID — an id no user matches — so the notice
    // was HIDDEN from its intended owner. `findForViewer()` requires the
    // addressee to match the viewer (a non-matching addressee is EXCLUDED),
    // so the impact was a silent miss, not a broadcast: the owner never saw
    // the funding warning that was meant for them.
    mockSweep([
      fundingRow({ agent_id: "agent-membership-owned", effective_user_id: "user-membership-owner" }),
    ]);
    await sweepFundingLocks();

    const call = createOnceMock.mock.calls[0][0] as NoticeCall;
    expect(call.payload.userId).toBe("user-membership-owner");
    expect(call.payload.userId).not.toBe("agent-membership-owned");
  });

  it("reads the CANONICAL owner from the funding view, not from agents.user_id", async () => {
    // The view now owns both the funding state and the canonical owner, so
    // the sweep must not recompute the owner with a second join or expression.
    mockSweep([fundingRow()]);
    await sweepFundingLocks();

    const fundingSql = queryMock.mock.calls
      .map(([sql]) => String(sql))
      .find((sql) => sql.includes("agent_funding_state"));
    expect(fundingSql).toBeDefined();
    expect(fundingSql).toContain("f.effective_user_id");
    expect(fundingSql).not.toContain("LEFT JOIN app.memberships m");
  });

  it("selects effective_user_id in listFundingStates so the row type is honest", async () => {
    mockSweep([fundingRow({ effective_user_id: "canonical-owner" })]);

    const states = await listFundingStates(["agent-1"]);

    expect(states.get("agent-1")?.effective_user_id).toBe("canonical-owner");
    const fundingSql = queryMock.mock.calls
      .map(([sql]) => String(sql))
      .find((sql) => sql.includes("agent_funding_state"));
    expect(fundingSql).toBeDefined();
    expect(fundingSql).toContain("effective_user_id");
    expect(fundingSql).not.toMatch(/select\s+\*/i);
  });

  it("is a no-op when the notice already exists", async () => {
    // The outbox read returns the notice that was written for this fact, so
    // the sweep must not write it again.
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("agent_funding_state")) return [fundingRow()];
      if (sql.toLowerCase().includes("from app.outbox")) {
        return [
          {
            topic: FUNDING_NOTICE_TOPICS.locked,
            payload: { agent_id: "agent-1", cycle: "2026-11-01T00:00:00.000Z" },
          },
        ];
      }
      return [];
    });

    const result = await sweepFundingLocks();
    expect(result.locks).toBe(0);
    expect(createOnceMock).not.toHaveBeenCalled();
  });

  it("writes the day-10 warning inside the notice window", async () => {
    mockSweep([fundingRow({ days_since_funding: "11", funding_locked: false })]);
    const result = await sweepFundingLocks();
    expect(result.warnings).toBe(1);
    expect(result.locks).toBe(0);
    const call = createOnceMock.mock.calls[0][0] as NoticeCall;
    expect(call.topic).toBe(FUNDING_NOTICE_TOPICS.warning);
    expect(call.payload.userId).toBe("user-1");
  });

  it("does not write a warning to an agent whose wallet holds money", async () => {
    // The view computes the lock in SQL, so the fixture must be consistent:
    // a pot that holds money is not locked and not in the warning window.
    mockSweep([fundingRow({ balance_cents: "25000", days_since_funding: "20", funding_locked: false })]);
    const result = await sweepFundingLocks();
    // A pot that holds money is never in trouble — no warning, no lock.
    expect(result.warnings).toBe(0);
    expect(result.locks).toBe(0);
    expect(createOnceMock).not.toHaveBeenCalled();
  });

  it("keeps running when the funding view is unavailable", async () => {
    queryMock.mockImplementation(async () => {
      throw Object.assign(new Error("relation does not exist"), { code: "42P01" });
    });
    const result = await sweepFundingLocks();
    expect(result.scanned).toBe(0);
    expect(result.warnings).toBe(0);
    expect(result.locks).toBe(0);
  });
});
