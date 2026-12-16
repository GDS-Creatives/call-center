import { describe, it, expect, vi, beforeEach } from "vitest";

const queryMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => [] as unknown[]),
);
const queryOneMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => null as unknown),
);
const clientQueryMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [], rowCount: 1 })),
);
const transactionMock = vi.hoisted(() =>
  vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({ query: clientQueryMock })),
);
const lockPotMock = vi.hoisted(() =>
  vi.fn(async (_agencyId: string, _agentId: string | null, _client?: unknown) => undefined),
);
const sumByAgentMock = vi.hoisted(() => vi.fn(async (_agentId: string, _client?: unknown) => 0));
const findActiveByAgentMock = vi.hoisted(() => vi.fn(async (_agentId: string, _client?: unknown) => null as unknown));
const findActiveForUpdateMock = vi.hoisted(() => vi.fn(async (_agentId: string, _client?: unknown) => null as unknown));
const incrementCallsUsedMock = vi.hoisted(() =>
  vi.fn(async (_id: string, _callId: string, _client?: unknown) => true),
);
const releaseCallsUsedMock = vi.hoisted(() =>
  vi.fn(async (_id: string, _callId: string, _client?: unknown) => undefined),
);
const findLatestMock = vi.hoisted(() => vi.fn(async (_campaignId: string, _client?: unknown) => null as unknown));

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: queryOneMock,
  transaction: transactionMock,
}));

vi.mock("@/server/repositories", () => ({
  walletEntries: {
    lockPot: lockPotMock,
    sumByAgent: sumByAgentMock,
  },
  agentSubscriptions: {
    findActiveByAgent: findActiveByAgentMock,
    findActiveByAgentForUpdate: findActiveForUpdateMock,
    incrementCallsUsed: incrementCallsUsedMock,
    releaseCallsUsed: releaseCallsUsedMock,
  },
  bidOverrides: {
    findLatest: findLatestMock,
  },
}));

const {
  ensureBufferCharge,
  chargeCentsFor,
  walletPriceCents,
  bufferChargeKey,
  findPendingBufferCalls,
  BUFFER_CHARGE_REFERENCE,
  LEGACY_UNPRICED_CHARGE_CENTS,
} = await import("./buffer-charge");
const { BUFFER_CROSSED_SQL, CONNECTED_ELAPSED_SECONDS_SQL } = await import("./buffer-boundary");

/**
 * The clock the DATABASE reports.
 *
 * The elapsed connected time is computed by PostgreSQL (the database's clock,
 * fractional seconds) and read back by the service — the service never uses
 * the app server's clock. So the tests declare the elapsed seconds the
 * database would report, and the fake row answers the boundary exactly the
 * way the SQL does (`elapsed >= buffer_seconds`).
 */
const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const CONNECTED_90S_AGO = "2026-12-14T11:58:30.000Z";
const CONNECTED_10S_AGO = "2026-12-14T11:59:50.000Z";

interface CallOverrides {
  state?: string;
  agent_id?: string | null;
  connected_at?: string | null;
  ended_at?: string | null;
  campaign_id?: string;
  caller_reveal_state?: string;
  /** The elapsed connected seconds the DATABASE reports. */
  elapsed_seconds?: number;
  /** The campaign's buffer (seconds). */
  buffer_seconds?: number;
  price_cents?: number | null;
}

let callRow: CallOverrides;

/** The row the fake database answers with — the boundary is the SQL's. */
function dbRow(overrides: CallOverrides = callRow) {
  const elapsed = overrides.elapsed_seconds ?? 90;
  const buffer = overrides.buffer_seconds ?? 30;
  return {
    id: "call-1",
    agent_id: overrides.agent_id === undefined ? "agent-1" : overrides.agent_id,
    campaign_id: overrides.campaign_id ?? "campaign-1",
    connected_at:
      overrides.connected_at === undefined ? CONNECTED_90S_AGO : overrides.connected_at,
    ended_at: overrides.ended_at === undefined ? null : overrides.ended_at,
    caller_reveal_state: overrides.caller_reveal_state ?? "pending",
    price_cents: overrides.price_cents === undefined ? 1600 : overrides.price_cents,
    buffer_seconds: buffer,
    elapsed_seconds: elapsed,
    // THE boundary — exactly the SQL: `elapsed >= buffer_seconds`.
    buffer_crossed: elapsed >= buffer,
  };
}

/** The persisted verdict of every call the fake database has seen. */
let verdicts: Map<string, string>;

beforeEach(() => {
  vi.clearAllMocks();
  verdicts = new Map();
  callRow = {
    state: "connected",
    agent_id: "agent-1",
    connected_at: CONNECTED_90S_AGO,
    ended_at: null,
    campaign_id: "campaign-1",
    caller_reveal_state: "pending",
    elapsed_seconds: 90,
  };

  queryOneMock.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes("FROM app.calls")) {
      const callId = String(params?.[0] ?? "call-1");
      if (callId === "call-1") return dbRow();
      return {
        ...dbRow(),
        id: callId,
        agent_id: "agent-1",
      };
    }
    if (sql.includes("FROM app.campaigns")) return { price_cents: 1600, buffer_seconds: 30 };
    if (sql.includes("FROM app.agents")) return { agency_id: "agency-1" };
    if (sql.includes("FROM app.agencies")) return { postpaid_bypass: false };
    return null;
  });

  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes("SELECT c.id")) return [{ id: "call-1" }];
    return [];
  });

  clientQueryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes("UPDATE app.calls")) {
      const state = /caller_reveal_state = '([a-z_]+)'/.exec(sql)?.[1];
      const callId = String(params?.[0] ?? "call-1");
      if (state) {
        if (verdicts.has(callId)) return { rows: [], rowCount: 0 };
        verdicts.set(callId, state);
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("INSERT INTO app.wallet_entries")) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });

  sumByAgentMock.mockResolvedValue(5000);
  findActiveByAgentMock.mockResolvedValue(null);
  findActiveForUpdateMock.mockResolvedValue(null);
  incrementCallsUsedMock.mockResolvedValue(true);
  releaseCallsUsedMock.mockResolvedValue(undefined);
  findLatestMock.mockResolvedValue(null);
});

// ---------------------------------------------------------------------------

describe("chargeCentsFor — what the rules call for", () => {
  it("charges the campaign's per-call price", () => {
    expect(chargeCentsFor({ priceCents: 1600, hasSubscription: false, agencyPostpaid: false })).toBe(1600);
  });

  it("charges nothing when a subscription covers the call", () => {
    // An unpriced call with a subscription is free — the plan pays for it.
    expect(chargeCentsFor({ priceCents: null, hasSubscription: true, agencyPostpaid: false })).toBe(0);
  });

  it("charges nothing for a PRICED call covered by a subscription (plan D6)", () => {
    // The routing gate treats a subscriber as eligible REGARDLESS of the
    // wallet. If the wallet were charged here, a subscriber with an empty
    // wallet would ring a call and be shown nothing — the routing gate and
    // the reveal gate would disagree. The PLAN pays for the call.
    expect(chargeCentsFor({ priceCents: 1600, hasSubscription: true, agencyPostpaid: false })).toBe(0);
  });

  it("charges nothing for a postpaid agency", () => {
    expect(chargeCentsFor({ priceCents: 1600, hasSubscription: false, agencyPostpaid: true })).toBe(0);
  });

  it("falls back to the legacy flat amount for an unpriced call with no subscription", () => {
    expect(chargeCentsFor({ priceCents: null, hasSubscription: false, agencyPostpaid: false })).toBe(
      LEGACY_UNPRICED_CHARGE_CENTS,
    );
  });
});

// ---------------------------------------------------------------------------
// The ONE price rule. Routing, the Go-Online gate and the charge all use it,
// so they can never disagree about what a call costs.
// ---------------------------------------------------------------------------

describe("walletPriceCents — the one price rule", () => {
  it("uses the campaign's real price", () => {
    expect(walletPriceCents(3500)).toBe(3500);
  });

  it("falls back to the legacy flat amount for an UNPRICED campaign", () => {
    expect(walletPriceCents(null)).toBe(LEGACY_UNPRICED_CHARGE_CENTS);
  });

  it("falls back to the legacy flat amount for a ZERO-priced campaign", () => {
    // A zero price is not "free" — the charge rules treat it as unpriced.
    expect(walletPriceCents(0)).toBe(LEGACY_UNPRICED_CHARGE_CENTS);
  });

  it("is the SAME number the charge takes for an unpriced call", () => {
    // THE DIVERGENCE: routing used to fall back to 10 cents while the
    // charge fell back to 100 cents, so an agent with 10 cents was routed
    // to a call that then cost them $1 — and the reveal was blocked after
    // they had already handled it.
    expect(walletPriceCents(null)).toBe(
      chargeCentsFor({ priceCents: null, hasSubscription: false, agencyPostpaid: false }),
    );
  });
});

// ---------------------------------------------------------------------------

describe("ensureBufferCharge — the atomic event", () => {
  it("charges the wallet and unlocks the reveal when the agent can afford it", async () => {
    const outcome = await ensureBufferCharge("call-1");

    expect(outcome).toEqual({ status: "charged", cents: 1600, balanceAfter: 3400 });

    // ONE ledger row, for the right amount, marked as a buffer charge.
    const insert = clientQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO app.wallet_entries"),
    );
    expect(insert).toBeTruthy();
    const params = insert![1] as unknown[];
    expect(params[0]).toBe("agency-1");
    expect(params[1]).toBe("agent-1");
    expect(params[2]).toBe(-1600);
    expect(params[3]).toBe("call-1");
    expect(params[4]).toBe(BUFFER_CHARGE_REFERENCE);
    expect(params[5]).toBe(bufferChargeKey("call-1"));
  });

  it("BLOCKS the reveal when the wallet is short, and writes NO ledger row", async () => {
    sumByAgentMock.mockResolvedValue(500); // $5.00 against a $16.00 call

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome).toEqual({ status: "blocked", requiredCents: 1600, balanceCents: 500 });

    const insert = clientQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO app.wallet_entries"),
    );
    expect(insert).toBeUndefined();

    // The verdict is persisted so the reveal gate stays masked.
    const update = clientQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("caller_reveal_state = 'blocked'"),
    );
    expect(update).toBeTruthy();
  });

  it("never charges more than the balance — there are no partial charges", async () => {
    sumByAgentMock.mockResolvedValue(1599); // one cent short
    const outcome = await ensureBufferCharge("call-1");
    expect(outcome.status).toBe("blocked");
  });

  it("takes the agent's pot lock BEFORE it reads the balance", async () => {
    const order: string[] = [];
    lockPotMock.mockImplementation(async () => {
      order.push("lock");
    });
    sumByAgentMock.mockImplementation(async () => {
      order.push("read");
      return 5000;
    });

    await ensureBufferCharge("call-1");

    expect(order).toEqual(["lock", "read"]);
  });

  it("locks the AGENT's pot, in the AGENT's own agency", async () => {
    await ensureBufferCharge("call-1");
    expect(lockPotMock).toHaveBeenCalledWith("agency-1", "agent-1", expect.anything());
  });

  it("does nothing before the buffer has elapsed", async () => {
    callRow.elapsed_seconds = 10;
    const outcome = await ensureBufferCharge("call-1");

    expect(outcome.status).toBe("not_crossed");
    expect(lockPotMock).not.toHaveBeenCalled();
    const insert = clientQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO app.wallet_entries"),
    );
    expect(insert).toBeUndefined();
  });

  it("records 'not_crossed' when the call ended before the buffer", async () => {
    // Connected 11:58:30, ended 11:59:00 — EXACTLY 30s, and the buffer is
    // 30s. The boundary is `elapsed >= buffer_seconds`: at exactly 30.000s
    // the buffer HAS elapsed, so the call is charged. This case is 29.9s —
    // unambiguously before the buffer.
    callRow.elapsed_seconds = 29.9;
    callRow.ended_at = "2026-12-14T11:58:59.900Z";
    const outcome = await ensureBufferCharge("call-1");

    expect(outcome.status).toBe("ended_before_buffer");
    const update = clientQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("caller_reveal_state = 'not_crossed'"),
    );
    expect(update).toBeTruthy();
    expect(verdicts.get("call-1")).toBe("not_crossed");
  });

  it("charges a call that ran PAST the buffer by a fraction (30.1s vs a 30s buffer)", async () => {
    // THE REGRESSION: the elapsed time used to be rounded to whole seconds,
    // so 30.1s became 30s, which was judged "not crossed" — and once the
    // call had ENDED that verdict was written as the TERMINAL `not_crossed`.
    // The agent handled the call, was never charged and never saw the
    // number. The boundary is now compared in exact fractional seconds.
    callRow.elapsed_seconds = 30.1;
    callRow.ended_at = "2026-12-14T12:00:00.000Z";

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome.status).toBe("charged");
    expect(outcome).toMatchObject({ cents: 1600 });
    expect(verdicts.get("call-1")).toBe("charged");
  });

  it("charges a call that ended EXACTLY on the buffer boundary (30.000s)", async () => {
    // The buffer HAS elapsed at exactly 30 seconds. The delayed job fires at
    // connected_at + buffer_seconds, so this is the moment the event is due
    // — it must settle now, not wait for the 30s sweep.
    callRow.elapsed_seconds = 30;
    callRow.ended_at = "2026-12-14T12:00:00.000Z";

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome.status).toBe("charged");
    expect(verdicts.get("call-1")).toBe("charged");
  });

  it("does NOT charge a call that ended 0.1s BEFORE the buffer", async () => {
    callRow.elapsed_seconds = 29.9;
    callRow.ended_at = "2026-12-14T12:00:00.000Z"; // 29.9s connected

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome.status).toBe("ended_before_buffer");
    expect(verdicts.get("call-1")).toBe("not_crossed");
    const insert = clientQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO app.wallet_entries"),
    );
    expect(insert).toBeUndefined();
  });

  it("is idempotent — a second run reports the decision instead of charging again", async () => {
    await ensureBufferCharge("call-1");
    vi.clearAllMocks();

    callRow.caller_reveal_state = "charged";
    const outcome = await ensureBufferCharge("call-1");

    expect(outcome).toEqual({ status: "already_decided", state: "charged" });
    const insert = clientQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO app.wallet_entries"),
    );
    expect(insert).toBeUndefined();
  });

  it("does not charge when a subscription covers the call", async () => {
    findActiveForUpdateMock.mockResolvedValue({ id: "sub-1", agent_id: "agent-1" });

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome.status).toBe("free");
    const insert = clientQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO app.wallet_entries"),
    );
    expect(insert).toBeUndefined();
  });

  it("consumes the subscription allowance in the SAME transaction as the free verdict (plan D1)", async () => {
    findActiveForUpdateMock.mockResolvedValue({ id: "sub-1", agent_id: "agent-1" });

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome.status).toBe("free");
    expect(incrementCallsUsedMock).toHaveBeenCalledTimes(1);
    expect(incrementCallsUsedMock).toHaveBeenCalledWith("sub-1", "call-1", expect.anything());
  });

  it("does NOT consume an allowance when the call ended before the buffer", async () => {
    callRow.elapsed_seconds = 29.9;
    callRow.ended_at = "2026-12-14T11:58:59.900Z"; // 29.9s connected
    findActiveForUpdateMock.mockResolvedValue({ id: "sub-1", agent_id: "agent-1" });

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome.status).toBe("ended_before_buffer");
    expect(incrementCallsUsedMock).not.toHaveBeenCalled();
  });

  it("does NOT consume an allowance when no agent was assigned", async () => {
    callRow.agent_id = null;
    findActiveForUpdateMock.mockResolvedValue({ id: "sub-1", agent_id: "agent-1" });

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome.status).toBe("no_agent");
    expect(incrementCallsUsedMock).not.toHaveBeenCalled();
  });

  it("does not charge a postpaid agency", async () => {
    queryOneMock.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM app.calls")) return { ...dbRow(), id: String(params?.[0] ?? "call-1") };
      if (sql.includes("FROM app.campaigns")) return { price_cents: 1600, buffer_seconds: 30 };
      if (sql.includes("FROM app.agents")) return { agency_id: "agency-1" };
      if (sql.includes("FROM app.agencies")) return { postpaid_bypass: true };
      return null;
    });

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome.status).toBe("free");
    const insert = clientQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO app.wallet_entries"),
    );
    expect(insert).toBeUndefined();
  });

  it("still counts the allowance of a postpaid agency that has a plan", async () => {
    // The plan is the agent's own allowance: a call the agency settles
    // postpaid still consumes it, exactly as it did before.
    queryOneMock.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM app.calls")) return { ...dbRow(), id: String(params?.[0] ?? "call-1") };
      if (sql.includes("FROM app.campaigns")) return { price_cents: 1600, buffer_seconds: 30 };
      if (sql.includes("FROM app.agents")) return { agency_id: "agency-1" };
      if (sql.includes("FROM app.agencies")) return { postpaid_bypass: true };
      return null;
    });
    findActiveForUpdateMock.mockResolvedValue({ id: "sub-1", agent_id: "agent-1" });

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome.status).toBe("free");
    expect(incrementCallsUsedMock).toHaveBeenCalledWith("sub-1", "call-1", expect.anything());
  });

  it("uses the bid override's price when the campaign has one", async () => {
    findLatestMock.mockResolvedValue({ id: "bo-1", campaign_id: "campaign-1", price_cents: 2500 });
    const outcome = await ensureBufferCharge("call-1");
    expect(outcome).toEqual({ status: "charged", cents: 2500, balanceAfter: 2500 });
  });

  it("does nothing when no agent was assigned", async () => {
    callRow.agent_id = null;
    const outcome = await ensureBufferCharge("call-1");
    expect(outcome.status).toBe("no_agent");
    expect(lockPotMock).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // The two atomicity failures the independent review found.
  // -------------------------------------------------------------------------

  it("does NOT write a terminal verdict when no agent was assigned yet", async () => {
    // An unassigned call is not a DECISION — it is a call that has not
    // started. Writing `not_crossed` (a TERMINAL verdict) poisoned it
    // forever: the call is assigned and connected a moment later, and the
    // real crossing then saw `already_decided` — so the agent was never
    // charged and the caller ID stayed masked for good.
    callRow.agent_id = null;

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome.status).toBe("no_agent");
    const update = clientQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("UPDATE app.calls"),
    );
    expect(update).toBeUndefined();
  });

  it("settles the call normally when the agent is assigned LATER", async () => {
    // GET before assignment -> no terminal verdict -> the assignment lands ->
    // the buffer crossing charges the wallet and unlocks the reveal.
    callRow.agent_id = null;
    const beforeAssignment = await ensureBufferCharge("call-1");
    expect(beforeAssignment.status).toBe("no_agent");

    callRow.agent_id = "agent-1";
    vi.clearAllMocks();
    sumByAgentMock.mockResolvedValue(5000);

    const afterAssignment = await ensureBufferCharge("call-1");

    expect(afterAssignment.status).toBe("charged");
    expect(afterAssignment).toMatchObject({ cents: 1600 });
  });

  it("writes NO ledger row when the verdict claim loses the race", async () => {
    // THE ATOMICITY BUG: the ledger row was inserted BEFORE the conditional
    // state update, so when another writer had already decided the call the
    // insert still committed — the agent was charged and the caller ID
    // stayed masked. The claim now comes FIRST, and a zero-row claim means
    // no row is written at all.
    clientQueryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("UPDATE app.calls")) return { rows: [], rowCount: 0 };
      if (sql.includes("INSERT INTO app.wallet_entries")) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome).toEqual({ status: "already_decided", state: "charged" });
    const insert = clientQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO app.wallet_entries"),
    );
    expect(insert).toBeUndefined();
  });

  it("claims the verdict BEFORE it writes the ledger row", async () => {
    const order: string[] = [];
    clientQueryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("UPDATE app.calls")) order.push("claim");
      if (sql.includes("INSERT INTO app.wallet_entries")) order.push("insert");
      return { rows: [], rowCount: 1 };
    });

    await ensureBufferCharge("call-1");

    expect(order).toEqual(["claim", "insert"]);
  });
});

// ---------------------------------------------------------------------------
// ONE CLOCK, ONE BOUNDARY.
// ---------------------------------------------------------------------------

describe("the buffer boundary — one clock, one expression, one comparison", () => {
  it("measures the elapsed time with the DATABASE, never the app clock", async () => {
    await ensureBufferCharge("call-1");

    const callQuery = queryOneMock.mock.calls.find((c) => String(c[0]).includes("FROM app.calls"));
    const sql = String(callQuery![0]);
    expect(sql).toContain(CONNECTED_ELAPSED_SECONDS_SQL);
    expect(sql).toContain("NOW()");
    expect(sql).not.toContain("Date.now()");
  });

  it("judges the crossing with the SHARED boundary expression", async () => {
    await ensureBufferCharge("call-1");

    const callQuery = queryOneMock.mock.calls.find((c) => String(c[0]).includes("FROM app.calls"));
    expect(String(callQuery![0])).toContain(BUFFER_CROSSED_SQL);
  });

  it("the sweep and the charge use the SAME expression and the SAME comparison", async () => {
    await ensureBufferCharge("call-1");
    await findPendingBufferCalls(10);

    const callQuery = String(
      queryOneMock.mock.calls.find((c) => String(c[0]).includes("FROM app.calls"))![0],
    );
    const sweepQuery = String(queryMock.mock.calls.find((c) => String(c[0]).includes("SELECT c.id"))![0]);

    // ONE elapsed expression…
    expect(callQuery).toContain(CONNECTED_ELAPSED_SECONDS_SQL);
    expect(sweepQuery).toContain(CONNECTED_ELAPSED_SECONDS_SQL);
    // …and ONE boundary comparison (`>=`, not `>`).
    expect(callQuery).toContain(BUFFER_CROSSED_SQL);
    expect(sweepQuery).toContain(BUFFER_CROSSED_SQL);
    expect(sweepQuery).not.toContain("> camp.buffer_seconds");
    expect(BUFFER_CROSSED_SQL).toContain(">=");
  });

  it("the sweep settles an ENDED call whose verdict is still pending", async () => {
    await findPendingBufferCalls(10);

    const sweepQuery = String(queryMock.mock.calls.find((c) => String(c[0]).includes("SELECT c.id"))![0]);
    // `COALESCE(c.ended_at, NOW())` — an ended call is measured to its
    // `ended_at`, so the sweep sees exactly what the charge would see.
    expect(sweepQuery).toContain("COALESCE(c.ended_at, NOW())");
    expect(sweepQuery).toContain("caller_reveal_state = 'pending'");
  });

  it("the sweep and the charge reach the SAME verdict for the same call", async () => {
    // The same call, judged by the sweep's SQL and by the charge: 29.9s is
    // before the buffer (both say so), 30.0s and 30.1s are after it (both
    // charge).
    const boundary = (elapsed: number) => elapsed >= 30;

    for (const elapsed of [29.9, 30, 30.1]) {
      callRow.elapsed_seconds = elapsed;
      callRow.ended_at = "2026-12-14T12:00:00.000Z";
      verdicts.clear();

      const outcome = await ensureBufferCharge("call-1");
      const charged = outcome.status === "charged";
      const swept = boundary(elapsed);

      expect(charged).toBe(swept);
      expect(verdicts.get("call-1")).toBe(swept ? "charged" : "not_crossed");
    }
  });
});

// ---------------------------------------------------------------------------
// The allowance is a CAP, not a suggestion.
// ---------------------------------------------------------------------------

describe("the subscription allowance — a cap, never oversold", () => {
  it("re-reads the plan UNDER the agent's pot lock", async () => {
    const order: string[] = [];
    lockPotMock.mockImplementation(async () => {
      order.push("lock");
    });
    findActiveForUpdateMock.mockImplementation(async () => {
      order.push("read-plan");
      return null;
    });

    await ensureBufferCharge("call-1");

    expect(order).toEqual(["lock", "read-plan"]);
  });

  it("reads the plan with the FOR UPDATE variant, not the unlocked one", async () => {
    await ensureBufferCharge("call-1");

    expect(findActiveForUpdateMock).toHaveBeenCalledTimes(1);
    expect(findActiveByAgentMock).not.toHaveBeenCalled();
  });

  it("falls back to the WALLET when the allowance is gone", async () => {
    // The plan is there, but the conditional increment refuses to consume
    // it (the allowance was consumed by a concurrent crossing). The call is
    // NOT free: the wallet is charged, in the SAME transaction.
    findActiveForUpdateMock.mockResolvedValue({ id: "sub-1", agent_id: "agent-1" });
    incrementCallsUsedMock.mockResolvedValue(false);

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome).toEqual({ status: "charged", cents: 1600, balanceAfter: 3400 });
    expect(verdicts.get("call-1")).toBe("charged");
  });

  it("BLOCKS the reveal when the allowance is gone AND the wallet is short", async () => {
    findActiveForUpdateMock.mockResolvedValue({ id: "sub-1", agent_id: "agent-1" });
    incrementCallsUsedMock.mockResolvedValue(false);
    sumByAgentMock.mockResolvedValue(100);

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome).toEqual({ status: "blocked", requiredCents: 1600, balanceCents: 100 });
    expect(verdicts.get("call-1")).toBe("blocked");
  });

  it("never writes the 'free' verdict when the allowance was NOT consumed", async () => {
    findActiveForUpdateMock.mockResolvedValue({ id: "sub-1", agent_id: "agent-1" });
    incrementCallsUsedMock.mockResolvedValue(false);

    await ensureBufferCharge("call-1");

    const free = clientQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("caller_reveal_state = 'free'"),
    );
    expect(free).toBeUndefined();
  });

  it("releases the allowance when another writer claimed the verdict first", async () => {
    // The allowance was consumed, but the verdict claim lost the race — the
    // counter and the verdict must not disagree, so the allowance goes back.
    findActiveForUpdateMock.mockResolvedValue({ id: "sub-1", agent_id: "agent-1" });
    clientQueryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("UPDATE app.calls")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 1 };
    });

    const outcome = await ensureBufferCharge("call-1");

    expect(outcome).toEqual({ status: "already_decided", state: "free" });
    expect(releaseCallsUsedMock).toHaveBeenCalledWith("sub-1", "call-1", expect.anything());
  });

  it("two concurrent crossings with ONE allowance left: exactly one is free", async () => {
    // THE OVERSELLING BUG: the plan was read BEFORE the pot lock, so both
    // crossings saw "the plan covers this call" and both were free — while
    // `calls_used` was pushed past `call_allowance`.
    //
    // The fake plan below behaves like the real one: the counter is capped
    // at the allowance and the conditional increment refuses to go past it.
    const plan = { id: "sub-1", calls_used: 0, call_allowance: 1 };
    findActiveForUpdateMock.mockImplementation(async () =>
      plan.calls_used < plan.call_allowance ? { id: plan.id } : null,
    );
    incrementCallsUsedMock.mockImplementation(async () => {
      if (plan.calls_used >= plan.call_allowance) return false;
      plan.calls_used += 1;
      return true;
    });

    const [first, second] = await Promise.all([
      ensureBufferCharge("call-1"),
      ensureBufferCharge("call-2"),
    ]);

    const statuses = [first.status, second.status].sort();
    // Exactly one call is covered by the plan; the other falls back to the
    // wallet (it is charged — or blocked when the wallet is short).
    expect(statuses).toEqual(["charged", "free"]);
    // The allowance was NEVER oversold.
    expect(plan.calls_used).toBeLessThanOrEqual(plan.call_allowance);
    expect(plan.calls_used).toBe(1);
  });

  it("two concurrent crossings with ONE allowance left and a short wallet: one free, one blocked", async () => {
    const plan = { id: "sub-1", calls_used: 0, call_allowance: 1 };
    findActiveForUpdateMock.mockImplementation(async () =>
      plan.calls_used < plan.call_allowance ? { id: plan.id } : null,
    );
    incrementCallsUsedMock.mockImplementation(async () => {
      if (plan.calls_used >= plan.call_allowance) return false;
      plan.calls_used += 1;
      return true;
    });
    sumByAgentMock.mockResolvedValue(100); // $1.00 against a $16.00 call

    const [first, second] = await Promise.all([
      ensureBufferCharge("call-1"),
      ensureBufferCharge("call-2"),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual(["blocked", "free"]);
    expect(plan.calls_used).toBe(1);
  });
});
