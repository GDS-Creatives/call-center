import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * PHASE C7 — the finalize / buffer race.
 *
 * `finalizeCall` used to decide the C7 verdict ITSELF: it rounded the
 * connected duration to whole seconds and wrote the TERMINAL `not_crossed`
 * when the rounded value was `<= buffer_seconds`. The charge compares the
 * EXACT elapsed time (`elapsed >= buffer_seconds`), so the two disagreed:
 *
 *   - 30.1s against a 30-second buffer → finalize wrote `not_crossed`
 *     (the call was NEVER charged, the allowance was NEVER consumed and the
 *     caller ID stayed masked for good);
 *   - exactly 30.000s → finalize's `<=` said "not crossed" while the charge
 *     said "crossed".
 *
 * The verdict now belongs to `ensureBufferCharge` — the ONE writer — and
 * `finalizeCall` routes it there. These tests run the REAL charge against a
 * fake database whose clock is the DATABASE's, so the boundary is exercised
 * exactly as PostgreSQL would judge it.
 */

interface FakeCall {
  id: string;
  agency_id: string;
  campaign_id: string;
  agent_id: string | null;
  provider: string;
  provider_call_id: string;
  state: string;
  connected_at: string | null;
  ended_at: string | null;
  caller_reveal_state: string;
}

/** The DATABASE's clock. The app server's clock is never consulted. */
const DB_NOW = "2026-12-14T12:00:00.000Z";
const CONNECTED_AT = "2026-12-14T11:59:30.000Z";

interface FakeState {
  call: FakeCall;
  /** The persisted verdict per call id. */
  verdicts: Map<string, string>;
  /** Every ledger row the fake database was asked to write. */
  walletRows: Array<{ sql: string; params: unknown[] }>;
  /** The idempotency keys already written (the unique anchor). */
  walletKeys: Set<string>;
  invoices: Array<{ total_cents: number }>;
  /** When set, the charge's call read throws (a failed settle). */
  failChargeRead: boolean;
}

/** The elapsed connected seconds — the SQL's expression, in JavaScript. */
function elapsedSeconds(call: FakeCall): number {
  if (!call.connected_at) return 0;
  const end = call.ended_at ? Date.parse(call.ended_at) : Date.parse(DB_NOW);
  return (end - Date.parse(call.connected_at)) / 1000;
}

function fakeClient(state: FakeState) {
  return {
    async query(sql: string, params: unknown[] = []) {
      const text = String(sql);

      if (text.includes("FROM app.calls c")) {
        if (state.failChargeRead) throw new Error("charge read failed");
        const call = state.call;
        const elapsed = elapsedSeconds(call);
        const buffer = 30;
        return {
          rows: [
            {
              id: call.id,
              agent_id: call.agent_id,
              campaign_id: call.campaign_id,
              connected_at: call.connected_at,
              ended_at: call.ended_at,
              caller_reveal_state: state.verdicts.get(call.id) ?? call.caller_reveal_state,
              price_cents: 3500,
              buffer_seconds: buffer,
              elapsed_seconds: elapsed,
              // THE boundary, exactly as the SQL computes it.
              buffer_crossed: elapsed >= buffer,
            },
          ],
          rowCount: 1,
        };
      }

      if (text.includes("FROM app.agents")) return { rows: [{ agency_id: "agency-1" }], rowCount: 1 };
      if (text.includes("FROM app.agencies")) return { rows: [{ postpaid_bypass: false }], rowCount: 1 };

      // The verdict claim — the ONE place a C7 verdict is written.
      if (text.includes("caller_reveal_state =")) {
        const verdict = /caller_reveal_state = '([a-z_]+)'/.exec(text)?.[1] ?? "unknown";
        const callId = String(params[0]);
        if (state.verdicts.has(callId)) return { rows: [], rowCount: 0 };
        state.verdicts.set(callId, verdict);
        return { rows: [], rowCount: 1 };
      }

      if (text.includes("INSERT INTO app.invoices")) {
        if (state.invoices.length > 0) return { rows: [], rowCount: 0 };
        state.invoices.push({ total_cents: Number(params[2]) });
        return { rows: [{ id: "inv-1", status: "paid" }], rowCount: 1 };
      }

      if (text.includes("INSERT INTO app.wallet_entries")) {
        const key = String(params[params.length - 1]);
        if (state.walletKeys.has(key)) return { rows: [], rowCount: 0 };
        state.walletKeys.add(key);
        state.walletRows.push({ sql: text, params });
        return { rows: [], rowCount: 1 };
      }

      if (text.includes("COALESCE(SUM(amount_cents)")) {
        return { rows: [{ balance: 100000 }], rowCount: 1 };
      }

      return { rows: [], rowCount: 1 };
    },
  };
}

const state: FakeState = {
  call: {
    id: "call-1",
    agency_id: "agency-1",
    campaign_id: "camp-1",
    agent_id: "agent-1",
    provider: "telnyx",
    provider_call_id: "pcid",
    state: "ended",
    connected_at: CONNECTED_AT,
    ended_at: DB_NOW,
    caller_reveal_state: "pending",
  },
  verdicts: new Map(),
  walletRows: [],
  walletKeys: new Set(),
  invoices: [],
  failChargeRead: false,
};

const client = fakeClient(state);

vi.mock("@/server/db", () => ({
  transaction: vi.fn(async (fn: (c: unknown) => Promise<unknown>) => fn(client)),
  query: vi.fn(async (sql: string, params?: unknown[], c?: unknown) =>
    (c ? await (c as { query: (s: string, p: unknown[]) => Promise<{ rows: unknown[] }> }).query(sql, params ?? []) : { rows: [] }),
  ),
  queryOne: vi.fn(async (sql: string, params?: unknown[], c?: unknown) => {
    const result = await (c as { query: (s: string, p: unknown[]) => Promise<{ rows: unknown[] }> }).query(sql, params ?? []);
    return (result.rows[0] ?? null) as unknown;
  }),
}));

vi.mock("@/server/repositories", () => ({
  calls: { findById: vi.fn(async () => state.call) },
  campaigns: {
    findById: vi.fn(async () => ({
      id: "camp-1",
      price_cents: 3500,
      min_connected_seconds: 0,
      buffer_seconds: 30,
    })),
  },
  bidOverrides: { findLatest: vi.fn(async () => null) },
  dispositions: { findByCallId: vi.fn(async () => null) },
  dispositionPayouts: { findByAgency: vi.fn(async () => []) },
  agents: { findById: vi.fn(async () => ({ id: "agent-1", agency_id: "agency-1" })) },
  walletEntries: {
    lockPot: vi.fn(async () => undefined),
    sumByAgent: vi.fn(async () => 5000),
    create: vi.fn(),
  },
  agentSubscriptions: {
    findActiveByAgent: vi.fn(async () => null),
    findActiveByAgentForUpdate: vi.fn(async () => null),
    incrementCallsUsed: vi.fn(async () => true),
    releaseCallsUsed: vi.fn(async () => undefined),
  },
}));

const { finalizeCall } = await import("./call-orchestrator");

/** A call that ran `seconds` against a 30-second buffer. */
function endedCallAfter(seconds: number): void {
  state.call.connected_at = CONNECTED_AT;
  state.call.ended_at = new Date(Date.parse(CONNECTED_AT) + seconds * 1000).toISOString();
}

/** The ledger rows written for the AGENT's pot (the buffer charge). */
function agentCharges() {
  return state.walletRows.filter((row) => row.sql.includes("app.ledger_type"));
}

beforeEach(() => {
  state.verdicts.clear();
  state.walletRows.length = 0;
  state.walletKeys.clear();
  state.invoices.length = 0;
  state.failChargeRead = false;
  state.call.agent_id = "agent-1";
  state.call.caller_reveal_state = "pending";
  endedCallAfter(30);
});

describe("finalizeCall — the C7 verdict belongs to the charge", () => {
  it("does NOT write a verdict of its own (one writer, one verdict)", async () => {
    await finalizeCall("call-1");

    // The verdict was written exactly once — by the charge, through the
    // shared `caller_reveal_state = ...` claim.
    const claim = state.verdicts.get("call-1");
    expect(claim).toBe("charged");
  });

  it("29.9s → not_crossed, and NO charge", async () => {
    endedCallAfter(29.9);

    await finalizeCall("call-1");

    expect(state.verdicts.get("call-1")).toBe("not_crossed");
    expect(agentCharges()).toHaveLength(0);
  });

  it("exactly 30.000s → charged, NOT not_crossed", async () => {
    endedCallAfter(30);

    await finalizeCall("call-1");

    expect(state.verdicts.get("call-1")).toBe("charged");
    expect(agentCharges()).toHaveLength(1);
    expect(agentCharges()[0].params[2]).toBe(-3500);
  });

  it("30.1s → charged, NOT not_crossed", async () => {
    endedCallAfter(30.1);

    await finalizeCall("call-1");

    expect(state.verdicts.get("call-1")).toBe("charged");
    expect(agentCharges()).toHaveLength(1);
    expect(agentCharges()[0].params[2]).toBe(-3500);
  });

  it("still bills the agency when the charge settles the call", async () => {
    endedCallAfter(30.1);

    const result = await finalizeCall("call-1");

    // The agency's own money is untouched by C7 — it is still billed.
    expect(state.invoices).toHaveLength(1);
    expect(result).toMatchObject({ totalCents: expect.any(Number) });
  });

  it("still bills the agency when the charge FAILS (the call must not fail)", async () => {
    state.failChargeRead = true;

    const result = await finalizeCall("call-1");

    // The verdict stays pending — the sweep recovers it — but the agency is
    // billed and the call is not failed.
    expect(state.verdicts.get("call-1")).toBeUndefined();
    expect(state.invoices).toHaveLength(1);
    expect(result).toMatchObject({ totalCents: expect.any(Number) });
  });

  it("a redelivered finalize does not charge the agent twice", async () => {
    endedCallAfter(30.1);

    await finalizeCall("call-1");
    const second = await finalizeCall("call-1");

    expect(second).toMatchObject({ skipped: true, reason: "already_finalized" });
    expect(agentCharges()).toHaveLength(1);
  });
});
