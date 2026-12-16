/**
 * verify:reconciliation — the live-database gate for Phase D7.
 *
 * The spec's gate, in the spec's words:
 *
 *   "for 20 historical calls, SUM(wallet_entries) == displayed balance and
 *    charge == campaign bid. Any mismatch blocks release."
 *
 * What it proves, against the REAL database:
 *
 *   1. The reconciliation service and the independent history query cover
 *      exactly the same FINALIZED calls.
 *   2. NONE of the historical calls is a mismatch or an unverified row.
 *   3. Agent charges follow the ACTUAL money contract: qualified calls use
 *      the effective bid, unqualified calls use the legacy $1 unless a
 *      subscription-call usage row covered the call, and the charge is capped
 *      by the balance at finalize. This check is deliberately implemented
 *      again here rather than copied from judgeCall.
 *   4. Every pot's displayed balance equals the sum of its rows, and no row
 *      is stitched wrong.
 *   5. EVERY call that ever moved money is judged, with pagination — there
 *      is no silent 200-row cap.
 *   6. Deterministic adversarial fixtures prove that the gate and the service
 *      DETECT a positive charge, a wrong-pot charge, a parent-agency
 *      commission, a missing agent charge with a later wallet row, and an
 *      exhausted subscription.
 *
 * Everything runs inside ONE transaction that is ROLLED BACK, so the live
 * database is not touched.
 *
 * Usage: npm run verify:reconciliation
 */
import "dotenv/config";
import { pool } from "../src/server/db";
import {
  listReconciliation,
  reconcileCall,
  reconcilePots,
  QUALIFIED_CHARGE_ERA_START,
} from "../src/server/services/ledger-reconciliation";
import type { PoolClient } from "pg";

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail = "") {
  if (ok) {
    passed++;
    console.log(`  [PASS] ${label}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.log(`  [FAIL] ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n=== ${title} ===`);
}

const HISTORY = 20;
const PAGE_SIZE = 200;
const LEGACY_UNQUALIFIED_CHARGE_CENTS = 100;

interface HistoryRow {
  call_id: string;
  call_code: string | null;
  invoice_created_at: string;
  invoice_status: string;
  /** When the call ended — the era fallback when there is no invoice yet. */
  ended_at: string | null;
  agent_id: string | null;
  qualified: boolean | null;
  bid_cents: string | null;
  had_subscription: boolean;
  agent_charge_cents: string;
  agent_charge_rows: string;
  agent_positive_charge_rows: string;
  wrong_agent_charge_rows: string;
  agent_balance_before: string | null;
  agent_balance_at_finalize: string | null;
  /** The C7 reveal verdict (null on a row read before migration 0090). */
  caller_reveal_state: string | null;
  /** The campaign's per-call price (the bid override wins). */
  effective_bid_cents: string | null;
  /** The charge rows written by the C7 buffer-crossing event. */
  buffer_charge_rows: string;
  /**
   * The amount the C7 buffer-crossing event PERSISTED on the call
   * (`app.calls.buffer_charge_cents`). Immutable: it is the price the call
   * was actually charged, written in the same transaction as the ledger row.
   */
  persisted_buffer_charge_cents: string | null;
  /** The agent's AGENCY-POOL part of an old-era charge (the pool row). */
  agent_pool_charge_cents: string;
  agent_pool_charge_rows: string;
}

/**
 * THE IMMUTABLE FACTS THIS GATE TRUSTS.
 *
 * The gate re-derives the money contract from facts that CANNOT change after
 * the money moved, so a later edit to a campaign, a bid override or a price
 * can never make a settled call look wrong:
 *
 *   1. `app.calls.buffer_charge_cents` — the amount the C7 event charged.
 *      Written by the money path in the same transaction as the ledger row.
 *      A campaign price or a bid override is MUTABLE, so the CURRENT price is
 *      only ever a fallback for a call that has no persisted amount.
 *   2. `app.calls.caller_reveal_state` — the persisted C7 verdict
 *      (`charged` / `blocked` / `free` / `not_crossed` / `pending`). It
 *      decides which set of rules judged the call.
 *   3. `app.wallet_entries.idempotency_key` — the old writer's own markers:
 *      `agent_charge_<callId>` (the personal part) and
 *      `agent_charge_pool_<callId>` (the agency-pool part). One call can
 *      carry BOTH rows, and their sum is what the rule charged.
 *   4. `app.invoices.created_at` — the finalize instant, which anchors the
 *      balance the old rules charged against and the era the call belongs to.
 */

/**
 * The `qualified_era` charge contract (2026-10-15 → C7), written
 * independently from judgeCall.
 *
 * `finalizeCall` did this:
 *   - qualified: worth = marketplace.revenue_cents (EVEN WITH a
 *     subscription — that era's rule: allowance counted AND wallet charged);
 *   - unqualified: worth = $1 unless THIS call has a subscription usage row;
 *   - the PERSONAL wallet is charged first (capped by its balance) and the
 *     AGENCY-POOL allocation takes whatever is left — so one call can carry
 *     TWO charge rows (see `independentOldEraContractIssue`).
 *
 * THE BID PATH IS ONLY TAKEN WHEN THE BID IS POSITIVE. The historical
 * writer read the price as `marketplace.qualified ? revenue_cents : null`
 * and took the bid path only when it was `!= null && > 0` — so a qualified
 * call whose bid was 0 (or absent) fell through to the legacy rule: the
 * flat $1, or nothing when a plan covered it.
 */
function independentChargeContractIssue(row: HistoryRow): string | null {
  const qualifiedBid =
    row.qualified && row.bid_cents !== null ? Number(row.bid_cents) : null;
  const worth =
    qualifiedBid !== null && qualifiedBid > 0
      ? qualifiedBid
      : row.had_subscription
        ? 0
        : LEGACY_UNQUALIFIED_CHARGE_CENTS;
  return independentOldEraContractIssue(row, worth);
}

/**
 * The `subscription_era` charge contract (before 2026-10-15), written
 * independently from judgeCall.
 *
 * The rule then was: a SUBSCRIPTION COVERS THE CALL — the allowance is
 * counted and the wallet is NOT charged, qualified or not. Without a
 * subscription the call cost the flat $1, capped by the wallet.
 */
function independentSubscriptionEraContractIssue(row: HistoryRow): string | null {
  return independentOldEraContractIssue(row, LEGACY_UNQUALIFIED_CHARGE_CENTS, true);
}

/**
 * The OLD eras' charge contract, written independently from judgeCall.
 *
 * The old writer charged the agent from the PERSONAL wallet first and then
 * from the AGENCY-POOL allocation, so ONE call can carry TWO charge rows:
 *
 *   * `agent_charge_<callId>`      — the personal part, capped by the
 *     agent's own balance, and written ONLY when that balance was positive;
 *   * `agent_charge_pool_<callId>` — the pool part, which takes what is left
 *     of the call's value and is written ONLY when the allocation had
 *     money.
 *
 * Their SUM is what the rule charged. The pool allocation itself is not in
 * the ledger (the pool tables were retired in D2), so the sum is the only
 * provable number: it is never more than the call's value, and a sum below
 * it means the effective balance was short.
 *
 * `covered` marks the `subscription_era` rule: a subscription COVERED the
 * call, so the wallet was never charged — whatever is on the ledger is wrong.
 */
function independentOldEraContractIssue(
  row: HistoryRow,
  worth: number,
  covered = false,
): string | null {
  const rows = Number(row.agent_charge_rows ?? 0);
  const amount = Number(row.agent_charge_cents ?? 0);
  const positiveRows = Number(row.agent_positive_charge_rows ?? 0);
  const wrongPotRows = Number(row.wrong_agent_charge_rows ?? 0);
  const poolRows = Number(row.agent_pool_charge_rows ?? 0);
  const poolAmount = Number(row.agent_pool_charge_cents ?? 0);
  const personalRows = rows - poolRows;
  const personalAmount = amount - poolAmount;

  if (wrongPotRows > 0) {
    return `${wrongPotRows} charge row(s) are booked against another agent's pot`;
  }
  if (row.agent_id === null) {
    return rows > 0 ? "a charge exists for a call with no agent" : null;
  }
  if (positiveRows > 0 || amount > 0) {
    return "a positive charge mints money instead of charging it";
  }
  if (covered) {
    return rows > 0
      ? "the agent was charged even though the plan covered the call"
      : null;
  }
  if (poolRows > 1 || personalRows > 1) {
    return (
      `${rows} charge rows exist for one call; the old writer wrote at most ` +
      "one personal row (agent_charge_<callId>) and one pool row (agent_charge_pool_<callId>)"
    );
  }

  if (rows === 0) {
    // Nothing was charged: the wallet must have been empty at finalize.
    if (worth <= 0) return null;
    if (row.agent_balance_at_finalize === null) {
      return "the balance at finalize cannot be reconstructed";
    }
    const balanceAtFinalize = Number(row.agent_balance_at_finalize);
    if (balanceAtFinalize > 0) {
      return `no charge exists; the balance at finalize required ${Math.min(balanceAtFinalize, worth)}`;
    }
    return null;
  }

  if (row.agent_balance_before === null) {
    return "the pre-charge balance cannot be reconstructed";
  }
  const balanceBefore = Number(row.agent_balance_before);
  const expectedPersonal = balanceBefore > 0 ? Math.min(balanceBefore, worth) : 0;

  if (personalRows === 0) {
    if (expectedPersonal > 0) {
      return `the personal charge is missing; the balance before the charge required ${expectedPersonal}`;
    }
  } else if (personalAmount !== -expectedPersonal) {
    return `the personal part charged ${personalAmount}, expected ${-expectedPersonal}`;
  }

  if (poolRows === 1) {
    const poolPaid = Math.abs(poolAmount);
    const roomLeft = worth - expectedPersonal;
    if (poolAmount >= 0 || poolPaid > roomLeft) {
      return (
        `the pool part charged ${poolPaid}, but only ${roomLeft} of the call's ` +
        `${worth} was left to charge`
      );
    }
  }

  const chargedTotal = Math.abs(amount);
  if (chargedTotal > worth) {
    return `the agent was charged ${chargedTotal} but the call was worth ${worth}`;
  }
  return null;
}

/**
 * The C7 charge contract, written independently from judgeCall.
 *
 * The atomic buffer-crossing event (Phase C7):
 *
 *   - the amount is the campaign's PER-CALL PRICE (the bid override wins),
 *     whether or not the call qualified;
 *   - there are NO partial charges: the full price, or NOTHING;
 *   - a short wallet BLOCKS the reveal — it never pays what it has;
 *   - the charge row carries the `buffer-crossing` marker, because the
 *     reveal and the payment are ONE event.
 *
 * So the persisted verdict decides what must be on the ledger:
 *
 *   charged     → exactly one row of exactly the full price, marked.
 *   blocked     → no row at all (the wallet was short).
 *   free        → no row at all (a plan covered it).
 *   not_crossed → no row at all (the call ended before the buffer).
 *   pending     → no row yet (the event has not settled).
 *
 * THE PERSISTED AMOUNT WINS. `app.calls.buffer_charge_cents` is the price
 * THIS call was charged, written by the money path in the same transaction
 * as the ledger row. The campaign price and the bid override are MUTABLE,
 * so the current price is only a fallback — and only when it is positive
 * (an unpriced call still costs the legacy flat $1).
 */
function independentC7ChargeContractIssue(row: HistoryRow): string | null {
  const rows = Number(row.agent_charge_rows ?? 0);
  const amount = Number(row.agent_charge_cents ?? 0);
  const bufferRows = Number(row.buffer_charge_rows ?? 0);
  const positiveRows = Number(row.agent_positive_charge_rows ?? 0);
  const wrongPotRows = Number(row.wrong_agent_charge_rows ?? 0);

  if (wrongPotRows > 0) {
    return `${wrongPotRows} charge row(s) are booked against another agent's pot`;
  }
  if (row.agent_id === null) {
    return rows > 0 ? "a charge exists for a call with no agent" : null;
  }
  if (positiveRows > 0 || amount > 0) {
    return "a positive charge mints money instead of charging it";
  }

  const persisted = row.persisted_buffer_charge_cents;
  const current = row.effective_bid_cents === null ? null : Number(row.effective_bid_cents);
  const price =
    persisted !== null
      ? Number(persisted)
      : current !== null && current > 0
        ? current
        : LEGACY_UNQUALIFIED_CHARGE_CENTS;
  const state = row.caller_reveal_state ?? "legacy";

  if (state === "charged") {
    if (rows !== 1) {
      return `the verdict says the agent paid ${price}, but there are ${rows} charge row(s)`;
    }
    if (amount !== -price) {
      return `charged ${amount}, expected ${-price} — the buffer charge is always the FULL price`;
    }
    if (bufferRows !== 1) {
      return `the charge row does not carry the buffer-crossing marker (${bufferRows} marked rows)`;
    }
    return null;
  }

  if (rows > 0) {
    return `the verdict is "${state}", so no charge row may exist, but ${rows} do`;
  }
  return null;
}

/**
 * Which set of money rules produced this call's ledger rows.
 *
 * The discriminator is the persisted C7 verdict; the ledger's own
 * `provider_reference` and the finalize instant are the other anchors.
 * Written independently from the service so the gate does not simply
 * re-run the service's own logic.
 *
 * The eras (the boundary is the commit that changed the rule — commit
 * `bf3aa5b`, 2026-10-15T16:39:49Z):
 *
 *   subscription_era — before it: a subscription COVERED the call (no
 *                      wallet charge), otherwise the flat $1.
 *   qualified_era    — from it: a qualified call is charged the bid even
 *                      with a subscription.
 *   c7               — the atomic buffer-crossing reveal.
 */
function independentRegime(row: HistoryRow): "subscription_era" | "qualified_era" | "c7" {
  const state = row.caller_reveal_state ?? null;
  if (state === "charged" || state === "blocked" || state === "free" || state === "not_crossed") {
    return "c7";
  }
  if (state === "pending") {
    const legacyRows = Number(row.agent_charge_rows ?? 0) - Number(row.buffer_charge_rows ?? 0);
    return legacyRows > 0 ? "qualified_era" : "c7";
  }
  const finalizedAt = row.invoice_created_at ?? row.ended_at ?? null;
  if (finalizedAt === null) return "qualified_era";
  const at = Date.parse(finalizedAt);
  if (Number.isNaN(at)) return "qualified_era";
  return at < Date.parse(QUALIFIED_CHARGE_ERA_START)
    ? "subscription_era"
    : "qualified_era";
}

/** The contract that applies to this call, whichever era produced it. */
function contractIssueFor(row: HistoryRow): string | null {
  const regime = independentRegime(row);
  if (regime === "c7") return independentC7ChargeContractIssue(row);
  if (regime === "subscription_era") return independentSubscriptionEraContractIssue(row);
  return independentChargeContractIssue(row);
}

const FIXTURES = {
  parentAgencyId: "f0000000-0000-4000-8000-000000000001",
  callAgencyId: "f0000000-0000-4000-8000-000000000002",
  wrongAgencyId: "f0000000-0000-4000-8000-000000000003",
  agentId: "f0000000-0000-4000-8000-000000000004",
  campaignId: "f0000000-0000-4000-8000-000000000005",
  planId: "f0000000-0000-4000-8000-000000000006",
  subscriptionId: "f0000000-0000-4000-8000-000000000007",
  positiveChargeCallId: "f2000000-0000-4000-8000-000000000001",
  wrongPotCallId: "f2000000-0000-4000-8000-000000000002",
  parentCommissionCallId: "f2000000-0000-4000-8000-000000000003",
  missingAgentChargeCallId: "f2000000-0000-4000-8000-000000000004",
  exhaustedSubscriptionCallId: "f2000000-0000-4000-8000-000000000005",
  // Phase C7 — the atomic buffer-crossing reveal.
  c7ChargedCallId: "f2000000-0000-4000-8000-000000000006",
  c7PartialChargeCallId: "f2000000-0000-4000-8000-000000000007",
  c7BlockedCallId: "f2000000-0000-4000-8000-000000000008",
  c7BlockedWithChargeCallId: "f2000000-0000-4000-8000-000000000009",
  c7UnmarkedChargeCallId: "f2000000-0000-4000-8000-00000000000a",
  // The `subscription_era` (before the Oct-15 rule change): a subscription
  // COVERED the call, so the wallet was not charged.
  subscriptionEraCoveredCallId: "f2000000-0000-4000-8000-00000000000b",
  subscriptionEraChargedCallId: "f2000000-0000-4000-8000-00000000000c",
  // The historical TWO-ROW charge: the old writer charged the personal
  // wallet first and then the agency-pool allocation, so one call can carry
  // BOTH `agent_charge_<callId>` and `agent_charge_pool_<callId>`.
  twoRowChargeCallId: "f2000000-0000-4000-8000-00000000000d",
  // The era fixtures use their OWN agent, so their pot never disturbs the
  // balance the other fixtures assert.
  eraAgentId: "f0000000-0000-4000-8000-000000000008",
  eraPlanId: "f0000000-0000-4000-8000-000000000009",
  eraSubscriptionId: "f0000000-0000-4000-8000-00000000000a",
  // The two-row fixture's own agent (its pot is separate again).
  poolAgentId: "f0000000-0000-4000-8000-00000000000b",
} as const;

interface FixtureCall {
  id: string;
  invoiceId: string;
  agentId: string | null;
  endedAt: string;
  invoiceCreatedAt: string;
  /** The persisted C7 reveal verdict this fixture pretends to have. */
  revealState: "legacy" | "charged" | "blocked" | "free" | "not_crossed";
}

interface FixtureWalletRow {
  id: string;
  agencyId: string;
  agentId: string | null;
  type: "top_up" | "charge" | "disposition_payout";
  amountCents: number;
  callId: string | null;
  idempotencyKey: string;
  createdAt: string;
  /** The C7 marker on the buffer-crossing rows. */
  providerReference?: string;
}

/**
 * Seed adversarial shapes with FIXED ids and FIXED money. Every row is
 * inserted in the gate's single transaction, which is always rolled back.
 */
async function seedAdversarialFixtures(client: PoolClient): Promise<void> {
  await client.query(
    `INSERT INTO app.agencies (id, name, slug, status, parent_agency_id, commission_rate)
     VALUES ($1, 'Reconciliation Fixture Parent', 'verify-reconciliation-parent', 'active', NULL, 0),
            ($2, 'Reconciliation Fixture Agency', 'verify-reconciliation-agency', 'active', $1, 10),
            ($3, 'Reconciliation Fixture Wrong Agency', 'verify-reconciliation-wrong-agency', 'active', NULL, 0)`,
    [FIXTURES.parentAgencyId, FIXTURES.callAgencyId, FIXTURES.wrongAgencyId],
  );

  await client.query(
    `INSERT INTO app.agents (id, agency_id, approval_status, availability)
     VALUES ($1, $2, 'approved', 'offline')`,
    [FIXTURES.agentId, FIXTURES.callAgencyId],
  );

  // The era fixtures' own agent (its pot is separate from the other
  // fixtures', so the balances they assert stay exact).
  await client.query(
    `INSERT INTO app.agents (id, agency_id, approval_status, availability)
     VALUES ($1, $2, 'approved', 'offline')`,
    [FIXTURES.eraAgentId, FIXTURES.callAgencyId],
  );

  // The two-row fixture's own agent (its pot is separate again).
  await client.query(
    `INSERT INTO app.agents (id, agency_id, approval_status, availability)
     VALUES ($1, $2, 'approved', 'offline')`,
    [FIXTURES.poolAgentId, FIXTURES.callAgencyId],
  );

  await client.query(
    `INSERT INTO app.campaigns (id, agency_id, name, status, price_cents, min_connected_seconds)
     VALUES ($1, $2, 'Reconciliation Fixture Campaign', 'active', 100, 0)`,
    [FIXTURES.campaignId, FIXTURES.callAgencyId],
  );

  // The plan is ACTIVE but exhausted (calls_used == allowance). The writer's
  // finder rejects it, so this call must fall back to the legacy $1. There is
  // deliberately NO subscription_call_charges row for this call.
  await client.query(
    `INSERT INTO app.agent_plans (id, agency_id, name, price_cents, call_allowance)
     VALUES ($1, $2, 'Reconciliation Fixture Exhausted Plan', 0, 1)`,
    [FIXTURES.planId, FIXTURES.callAgencyId],
  );
  await client.query(
    `INSERT INTO app.agent_subscriptions
       (id, agent_id, plan_id, status, start_date, end_date, calls_used)
     VALUES ($1, $2, $3, 'active', '2026-10-20T00:00:00.000Z', NULL, 1)`,
    [FIXTURES.subscriptionId, FIXTURES.agentId, FIXTURES.planId],
  );

  // The era agent's plan: ACTIVE with room to spare, so the writer's finder
  // accepts it and the call is covered by the plan.
  await client.query(
    `INSERT INTO app.agent_plans (id, agency_id, name, price_cents, call_allowance)
     VALUES ($1, $2, 'Reconciliation Fixture Era Plan', 0, 100)`,
    [FIXTURES.eraPlanId, FIXTURES.callAgencyId],
  );
  await client.query(
    `INSERT INTO app.agent_subscriptions
       (id, agent_id, plan_id, status, start_date, end_date, calls_used)
     VALUES ($1, $2, $3, 'active', '2026-10-01T00:00:00.000Z', NULL, 0)`,
    [FIXTURES.eraSubscriptionId, FIXTURES.eraAgentId, FIXTURES.eraPlanId],
  );

  const marketplace = {
    marketplace: {
      qualified: false,
      revenue_cents: null,
      cost_cents: null,
      margin_cents: null,
      reason: "below_min_connected",
    },
  };
  const calls: FixtureCall[] = [
    {
      id: FIXTURES.positiveChargeCallId,
      invoiceId: "f3000000-0000-4000-8000-000000000001",
      agentId: null,
      endedAt: "2026-10-20T10:00:00.000Z",
      invoiceCreatedAt: "2026-10-20T10:00:01.000Z",
      revealState: "legacy",
    },
    {
      id: FIXTURES.wrongPotCallId,
      invoiceId: "f3000000-0000-4000-8000-000000000002",
      agentId: null,
      endedAt: "2026-10-20T11:00:00.000Z",
      invoiceCreatedAt: "2026-10-20T11:00:01.000Z",
      revealState: "legacy",
    },
    {
      id: FIXTURES.parentCommissionCallId,
      invoiceId: "f3000000-0000-4000-8000-000000000003",
      agentId: null,
      endedAt: "2026-10-20T10:00:00.000Z",
      invoiceCreatedAt: "2026-10-20T10:00:01.000Z",
      revealState: "legacy",
    },
    {
      id: FIXTURES.missingAgentChargeCallId,
      invoiceId: "f3000000-0000-4000-8000-000000000004",
      agentId: FIXTURES.agentId,
      endedAt: "2026-10-20T10:00:00.000Z",
      invoiceCreatedAt: "2026-10-20T10:00:01.000Z",
      revealState: "legacy",
    },
    {
      id: FIXTURES.exhaustedSubscriptionCallId,
      invoiceId: "f3000000-0000-4000-8000-000000000005",
      agentId: FIXTURES.agentId,
      endedAt: "2026-10-20T10:00:00.000Z",
      invoiceCreatedAt: "2026-10-20T10:00:01.000Z",
      revealState: "legacy",
    },
    // --- Phase C7 -----------------------------------------------------------
    {
      id: FIXTURES.c7ChargedCallId,
      invoiceId: "f3000000-0000-4000-8000-000000000006",
      agentId: FIXTURES.agentId,
      endedAt: "2026-10-21T10:00:00.000Z",
      invoiceCreatedAt: "2026-10-21T10:00:01.000Z",
      revealState: "charged",
    },
    {
      id: FIXTURES.c7PartialChargeCallId,
      invoiceId: "f3000000-0000-4000-8000-000000000007",
      agentId: FIXTURES.agentId,
      endedAt: "2026-10-21T10:00:00.000Z",
      invoiceCreatedAt: "2026-10-21T10:00:01.000Z",
      revealState: "charged",
    },
    {
      id: FIXTURES.c7BlockedCallId,
      invoiceId: "f3000000-0000-4000-8000-000000000008",
      agentId: FIXTURES.agentId,
      endedAt: "2026-10-21T10:00:00.000Z",
      invoiceCreatedAt: "2026-10-21T10:00:01.000Z",
      revealState: "blocked",
    },
    {
      id: FIXTURES.c7BlockedWithChargeCallId,
      invoiceId: "f3000000-0000-4000-8000-000000000009",
      agentId: FIXTURES.agentId,
      endedAt: "2026-10-21T10:00:00.000Z",
      invoiceCreatedAt: "2026-10-21T10:00:01.000Z",
      revealState: "blocked",
    },
    {
      id: FIXTURES.c7UnmarkedChargeCallId,
      invoiceId: "f3000000-0000-4000-8000-00000000000a",
      agentId: FIXTURES.agentId,
      endedAt: "2026-10-21T10:00:00.000Z",
      invoiceCreatedAt: "2026-10-21T10:00:01.000Z",
      revealState: "charged",
    },
    // --- The `subscription_era` (BEFORE 2026-10-15) -------------------------
    {
      id: FIXTURES.subscriptionEraCoveredCallId,
      invoiceId: "f3000000-0000-4000-8000-00000000000b",
      agentId: FIXTURES.eraAgentId,
      endedAt: "2026-10-04T10:00:00.000Z",
      invoiceCreatedAt: "2026-10-04T10:00:01.000Z",
      revealState: "legacy",
    },
    {
      id: FIXTURES.subscriptionEraChargedCallId,
      invoiceId: "f3000000-0000-4000-8000-00000000000c",
      agentId: FIXTURES.eraAgentId,
      endedAt: "2026-10-04T11:00:00.000Z",
      invoiceCreatedAt: "2026-10-04T11:00:01.000Z",
      revealState: "legacy",
    },
    // --- The historical TWO-ROW charge ---------------------------------------
    {
      id: FIXTURES.twoRowChargeCallId,
      invoiceId: "f3000000-0000-4000-8000-00000000000d",
      agentId: FIXTURES.poolAgentId,
      endedAt: "2026-10-20T12:00:00.000Z",
      invoiceCreatedAt: "2026-10-20T12:00:01.000Z",
      revealState: "legacy",
    },
  ];

  for (const call of calls) {
    await client.query(
      `INSERT INTO app.calls
         (id, agency_id, campaign_id, agent_id, provider, provider_call_id, state,
          started_at, connected_at, ended_at, qualification_snapshot, caller_reveal_state)
       VALUES ($1, $2, $3, $4, 'verify-reconciliation', $5, 'ended',
               $6, $7, $8, $9::jsonb, $10)`,
      [
        call.id,
        FIXTURES.callAgencyId,
        FIXTURES.campaignId,
        call.agentId,
        `verify-reconciliation-${call.id}`,
        call.endedAt,
        call.endedAt,
        call.endedAt,
        JSON.stringify(marketplace),
        call.revealState,
      ],
    );
    await client.query(
      `INSERT INTO app.invoices
         (id, agency_id, call_id, total_cents, currency, status, created_at)
       VALUES ($1, $2, $3, 100, 'USD', 'paid', $4)`,
      [call.invoiceId, FIXTURES.callAgencyId, call.id, call.invoiceCreatedAt],
    );
  }

  const walletRows: FixtureWalletRow[] = [
    {
      id: "f1000000-0000-4000-8000-000000000001",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "top_up",
      amountCents: 1000,
      callId: null,
      idempotencyKey: "verify_reconciliation_fixture_agency_topup",
      createdAt: "2026-10-20T00:00:00.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000002",
      agencyId: FIXTURES.wrongAgencyId,
      agentId: null,
      type: "top_up",
      amountCents: 1000,
      callId: null,
      idempotencyKey: "verify_reconciliation_fixture_wrong_agency_topup",
      createdAt: "2026-10-20T00:00:00.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000003",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "top_up",
      amountCents: 5000,
      callId: null,
      idempotencyKey: "verify_reconciliation_fixture_agency_second_topup",
      createdAt: "2026-10-20T00:00:00.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000004",
      agencyId: FIXTURES.callAgencyId,
      agentId: FIXTURES.agentId,
      type: "top_up",
      amountCents: 5000,
      callId: null,
      idempotencyKey: "verify_reconciliation_fixture_agent_topup",
      createdAt: "2026-10-20T00:00:00.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000005",
      agencyId: FIXTURES.callAgencyId,
      agentId: FIXTURES.agentId,
      type: "top_up",
      amountCents: 1000,
      callId: null,
      idempotencyKey: "verify_reconciliation_fixture_agent_later_topup",
      createdAt: "2026-10-25T00:00:00.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000006",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "charge",
      amountCents: 100,
      callId: FIXTURES.positiveChargeCallId,
      idempotencyKey: "verify_reconciliation_fixture_positive_charge",
      createdAt: "2026-10-20T10:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000007",
      agencyId: FIXTURES.wrongAgencyId,
      agentId: null,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.wrongPotCallId,
      idempotencyKey: "verify_reconciliation_fixture_wrong_pot_charge",
      createdAt: "2026-10-20T11:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000008",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.missingAgentChargeCallId,
      idempotencyKey: "verify_reconciliation_fixture_missing_agent_agency_charge",
      createdAt: "2026-10-20T10:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000009",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.exhaustedSubscriptionCallId,
      idempotencyKey: "verify_reconciliation_fixture_exhausted_agency_charge",
      createdAt: "2026-10-20T10:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-00000000000a",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "disposition_payout",
      amountCents: 100,
      callId: FIXTURES.parentCommissionCallId,
      idempotencyKey: "verify_reconciliation_fixture_parent_payout",
      createdAt: "2026-10-20T10:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-00000000000b",
      agencyId: FIXTURES.parentAgencyId,
      agentId: null,
      type: "disposition_payout",
      amountCents: 10,
      callId: FIXTURES.parentCommissionCallId,
      idempotencyKey: "verify_reconciliation_fixture_parent_commission",
      createdAt: "2026-10-20T10:00:01.000Z",
    },
    // --- Phase C7 -----------------------------------------------------------
    {
      id: "f1000000-0000-4000-8000-00000000000c",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.c7ChargedCallId,
      idempotencyKey: "verify_reconciliation_fixture_c7_agency_charge",
      createdAt: "2026-10-21T10:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-00000000000d",
      agencyId: FIXTURES.callAgencyId,
      agentId: FIXTURES.agentId,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.c7ChargedCallId,
      idempotencyKey: "verify_reconciliation_fixture_c7_buffer_charge",
      createdAt: "2026-10-21T10:00:31.000Z",
      providerReference: "buffer-crossing",
    },
    {
      id: "f1000000-0000-4000-8000-00000000000e",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.c7PartialChargeCallId,
      idempotencyKey: "verify_reconciliation_fixture_c7_partial_agency_charge",
      createdAt: "2026-10-21T10:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-00000000000f",
      agencyId: FIXTURES.callAgencyId,
      agentId: FIXTURES.agentId,
      type: "charge",
      amountCents: -50,
      callId: FIXTURES.c7PartialChargeCallId,
      idempotencyKey: "verify_reconciliation_fixture_c7_partial_buffer_charge",
      createdAt: "2026-10-21T10:00:31.000Z",
      providerReference: "buffer-crossing",
    },
    {
      id: "f1000000-0000-4000-8000-000000000010",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.c7BlockedCallId,
      idempotencyKey: "verify_reconciliation_fixture_c7_blocked_agency_charge",
      createdAt: "2026-10-21T10:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000011",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.c7BlockedWithChargeCallId,
      idempotencyKey: "verify_reconciliation_fixture_c7_blocked_with_charge_agency",
      createdAt: "2026-10-21T10:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000012",
      agencyId: FIXTURES.callAgencyId,
      agentId: FIXTURES.agentId,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.c7BlockedWithChargeCallId,
      idempotencyKey: "verify_reconciliation_fixture_c7_blocked_with_charge_buffer",
      createdAt: "2026-10-21T10:00:31.000Z",
      providerReference: "buffer-crossing",
    },
    {
      id: "f1000000-0000-4000-8000-000000000013",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.c7UnmarkedChargeCallId,
      idempotencyKey: "verify_reconciliation_fixture_c7_unmarked_agency_charge",
      createdAt: "2026-10-21T10:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000014",
      agencyId: FIXTURES.callAgencyId,
      agentId: FIXTURES.agentId,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.c7UnmarkedChargeCallId,
      idempotencyKey: "verify_reconciliation_fixture_c7_unmarked_buffer_charge",
      createdAt: "2026-10-21T10:00:31.000Z",
      // NO provider_reference: the reveal and the payment are not one event.
    },
    // --- The `subscription_era` (BEFORE 2026-10-15) -------------------------
    {
      id: "f1000000-0000-4000-8000-000000000015",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.subscriptionEraCoveredCallId,
      idempotencyKey: "verify_reconciliation_fixture_subscription_era_agency_charge",
      createdAt: "2026-10-04T10:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000016",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.subscriptionEraChargedCallId,
      idempotencyKey: "verify_reconciliation_fixture_subscription_era_agency_charge_2",
      createdAt: "2026-10-04T11:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000017",
      agencyId: FIXTURES.callAgencyId,
      agentId: FIXTURES.eraAgentId,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.subscriptionEraChargedCallId,
      idempotencyKey: "verify_reconciliation_fixture_era_agent_charge",
      createdAt: "2026-10-04T11:00:31.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-000000000018",
      agencyId: FIXTURES.callAgencyId,
      agentId: FIXTURES.eraAgentId,
      type: "top_up",
      amountCents: 5000,
      callId: null,
      idempotencyKey: "verify_reconciliation_fixture_era_agent_topup",
      createdAt: "2026-10-01T00:00:00.000Z",
    },
    // --- The historical TWO-ROW charge ---------------------------------------
    // The old writer charged the PERSONAL wallet first (capped by its
    // balance: $0.40) and then the AGENCY-POOL allocation took what was
    // left of the $1 call ($0.60). Both rows sit in the agent's pot and
    // their SUM is what the rule charged.
    {
      id: "f1000000-0000-4000-8000-000000000019",
      agencyId: FIXTURES.callAgencyId,
      agentId: FIXTURES.poolAgentId,
      type: "top_up",
      amountCents: 40,
      callId: null,
      idempotencyKey: "verify_reconciliation_fixture_pool_agent_topup",
      createdAt: "2026-10-20T11:00:00.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-00000000001a",
      agencyId: FIXTURES.callAgencyId,
      agentId: null,
      type: "charge",
      amountCents: -100,
      callId: FIXTURES.twoRowChargeCallId,
      idempotencyKey: "verify_reconciliation_fixture_two_row_agency_charge",
      createdAt: "2026-10-20T12:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-00000000001b",
      agencyId: FIXTURES.callAgencyId,
      agentId: FIXTURES.poolAgentId,
      type: "charge",
      amountCents: -40,
      callId: FIXTURES.twoRowChargeCallId,
      idempotencyKey: `agent_charge_${FIXTURES.twoRowChargeCallId}`,
      createdAt: "2026-10-20T12:00:01.000Z",
    },
    {
      id: "f1000000-0000-4000-8000-00000000001c",
      agencyId: FIXTURES.callAgencyId,
      agentId: FIXTURES.poolAgentId,
      type: "charge",
      amountCents: -60,
      callId: FIXTURES.twoRowChargeCallId,
      idempotencyKey: `agent_charge_pool_${FIXTURES.twoRowChargeCallId}`,
      createdAt: "2026-10-20T12:00:02.000Z",
    },
  ];

  for (const row of walletRows) {
    await client.query(
      `INSERT INTO app.wallet_entries
         (id, agency_id, agent_id, type, amount_cents, currency, call_id,
          idempotency_key, created_at, provider_reference)
       VALUES ($1, $2, $3, $4::app.ledger_type, $5, 'USD', $6, $7, $8, $9)`,
      [
        row.id,
        row.agencyId,
        row.agentId,
        row.type,
        row.amountCents,
        row.callId,
        row.idempotencyKey,
        row.createdAt,
        row.providerReference ?? null,
      ],
    );
  }

  // The per-call subscription usage records. The judge reads THIS row (the
  // writer's own coverage record) to decide whether a plan covered the
  // call — never the subscription's status.
  await client.query(
    `INSERT INTO app.subscription_call_charges (id, subscription_id, call_id, created_at)
     VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)`,
    [
      "f5000000-0000-4000-8000-000000000001",
      FIXTURES.eraSubscriptionId,
      FIXTURES.subscriptionEraCoveredCallId,
      "2026-10-04T10:00:01.000Z",
      "f5000000-0000-4000-8000-000000000002",
      FIXTURES.eraSubscriptionId,
      FIXTURES.subscriptionEraChargedCallId,
      "2026-10-04T11:00:01.000Z",
    ],
  );
}

async function main() {
  const client = await pool.connect();
  try {
    // SESSION GUARDS. `idle_in_transaction_session_timeout` makes the SERVER
    // kill the backend if this client goes idle mid-transaction — a crashed
    // or killed client would otherwise leave the transaction open on the
    // server, holding table locks and blocking the app's workers.
    await client.query("SET idle_in_transaction_session_timeout = '60s'");
    await client.query("SET statement_timeout = '10min'");
    await client.query("BEGIN");

    // -----------------------------------------------------------------------
    section("the historical calls the gate covers");
    // -----------------------------------------------------------------------
    const history = await client.query<HistoryRow>(
      `SELECT c.id::text AS call_id,
              c.display_code AS call_code,
              i.created_at AS invoice_created_at,
              i.status AS invoice_status,
              c.ended_at,
              c.agent_id::text AS agent_id,
              (c.qualification_snapshot->'marketplace'->>'qualified')::boolean AS qualified,
              (c.qualification_snapshot->'marketplace'->>'revenue_cents')::bigint AS bid_cents,
              EXISTS (
                SELECT 1
                  FROM app.subscription_call_charges scc
                  JOIN app.agent_subscriptions s ON s.id = scc.subscription_id
                 WHERE scc.call_id = c.id
                   AND s.agent_id = c.agent_id
              ) AS had_subscription,
              (SELECT COALESCE(SUM(w.amount_cents), 0)
                 FROM app.wallet_entries w
                WHERE w.call_id = c.id
                  AND w.agent_id = c.agent_id
                  AND w.type = 'charge')::text AS agent_charge_cents,
              (SELECT count(*)
                 FROM app.wallet_entries w
                WHERE w.call_id = c.id
                  AND w.agent_id = c.agent_id
                  AND w.type = 'charge')::text AS agent_charge_rows,
              (SELECT count(*)
                 FROM app.wallet_entries w
                WHERE w.call_id = c.id
                  AND w.agent_id IS NOT NULL
                  AND w.type = 'charge'
                  AND w.amount_cents > 0)::text AS agent_positive_charge_rows,
              (SELECT count(*)
                 FROM app.wallet_entries w
                WHERE w.call_id = c.id
                  AND w.agent_id IS NOT NULL
                  AND w.agent_id IS DISTINCT FROM c.agent_id
                  AND w.type = 'charge')::text AS wrong_agent_charge_rows,
              (SELECT (w.running_balance - w.amount_cents)::text
                 FROM app.wallet_entries w
                WHERE w.call_id = c.id
                  AND w.agent_id = c.agent_id
                  AND w.type = 'charge'
                ORDER BY w.created_at ASC, w.id ASC
                LIMIT 1) AS agent_balance_before,
              (SELECT COALESCE(SUM(w.amount_cents), 0)::text
                 FROM app.wallet_entries w
                WHERE w.agent_id = c.agent_id
                  AND w.call_id IS DISTINCT FROM c.id
                  AND w.created_at <= i.created_at) AS agent_balance_at_finalize,
              c.caller_reveal_state,
              COALESCE(bo.price_cents, camp.price_cents)::text AS effective_bid_cents,
              c.buffer_charge_cents::text AS persisted_buffer_charge_cents,
              (SELECT COALESCE(SUM(w.amount_cents), 0)
                 FROM app.wallet_entries w
                WHERE w.call_id = c.id
                  AND w.agent_id = c.agent_id
                  AND w.type = 'charge'
                  AND COALESCE(starts_with(w.idempotency_key, 'agent_charge_pool_'), false))::text AS agent_pool_charge_cents,
              (SELECT count(*)
                 FROM app.wallet_entries w
                WHERE w.call_id = c.id
                  AND w.agent_id = c.agent_id
                  AND w.type = 'charge'
                  AND COALESCE(starts_with(w.idempotency_key, 'agent_charge_pool_'), false))::text AS agent_pool_charge_rows,
              (SELECT count(*)
                 FROM app.wallet_entries w
                WHERE w.call_id = c.id
                  AND w.agent_id = c.agent_id
                  AND w.type = 'charge'
                  AND w.provider_reference = 'buffer-crossing')::text AS buffer_charge_rows
         FROM app.calls c
         JOIN app.invoices i ON i.call_id = c.id
         LEFT JOIN app.campaigns camp ON camp.id = c.campaign_id
         LEFT JOIN app.bid_overrides bo ON bo.campaign_id = c.campaign_id
        ORDER BY COALESCE(c.ended_at, c.started_at) DESC NULLS LAST, c.id DESC
        LIMIT $1`,
      [HISTORY],
    );

    check(
      `the database has ${HISTORY} historical calls with an invoice to reconcile`,
      history.rows.length === HISTORY,
      `found=${history.rows.length}`,
    );

    // -----------------------------------------------------------------------
    section("the reconciliation service");
    // -----------------------------------------------------------------------
    const listed = await listReconciliation({
      page: 1,
      limit: HISTORY,
      finalizedOnly: true,
      client,
    });
    const historyIds = history.rows.map((row) => row.call_id);
    const listedIds = listed.rows.map((row) => row.call_id);
    check(
      "the history query and the service cover exactly the same finalized calls",
      historyIds.length === listedIds.length && historyIds.every((id, index) => id === listedIds[index]),
      `history=${historyIds.length}, service=${listedIds.length}`,
    );
    check(
      "every historical call has a verdict",
      listed.rows.every((row) => typeof row.status === "string" && row.status.length > 0),
    );

    const mismatches = listed.rows.filter((row) => row.status === "mismatch");
    check(
      "NO historical call is a mismatch — any mismatch blocks release",
      mismatches.length === 0,
      mismatches.length
        ? mismatches.map((row) => `${row.call_code ?? row.call_id}: ${row.issues.map((issue) => issue.code).join(",")}`).join(" | ")
        : "0 mismatches",
    );

    const unverified = listed.rows.filter((row) => row.status === "unknown");
    check(
      "NO historical call is left unverified",
      unverified.length === 0,
      unverified.length
        ? unverified.map((row) => `${row.call_code ?? row.call_id}: ${row.issues.map((issue) => issue.code).join(",")}`).join(" | ")
        : "0 unverified",
    );

    const explained = listed.rows.filter(
      (row) => row.status === "not_charged" || row.status === "short" || row.status === "unknown",
    );
    check(
      "every call that did not move money says WHY",
      explained.every((row) => row.issues.length > 0),
      `${explained.length} explained`,
    );

    // -----------------------------------------------------------------------
    section("the actual charge contract (checked independently of the service)");
    // -----------------------------------------------------------------------
    const byCall = new Map(listed.rows.map((row) => [row.call_id, row]));
    const wrongCharge: string[] = [];
    for (const historical of history.rows) {
      const issue = contractIssueFor(historical);
      if (issue) {
        wrongCharge.push(`${historical.call_code ?? historical.call_id}: ${issue}`);
      }
      const verdict = byCall.get(historical.call_id);
      if (!verdict) {
        wrongCharge.push(`${historical.call_code ?? historical.call_id}: the service has no verdict`);
      }
    }
    check(
      "every historical agent charge follows the money code's charge contract",
      wrongCharge.length === 0,
      wrongCharge.join(" | "),
    );

    const regimes = new Set(history.rows.map((row) => independentRegime(row)));
    check(
      "the history's regime is identified for every call (legacy vs C7)",
      regimes.size > 0,
      `regimes=${[...regimes].join(",")}`,
    );

    const chargedCalls = history.rows.filter(
      (row) => Number(row.agent_charge_rows ?? 0) > 0,
    );
    // The historical TWO-ROW charge: the old writer charged the personal
    // wallet first and then the agency-pool allocation, so one call can
    // carry BOTH `agent_charge_<callId>` and `agent_charge_pool_<callId>`.
    // The gate accepts that shape (it is the writer's own contract) and
    // reports how many calls in the live history carry it.
    const twoRowCalls = history.rows.filter(
      (row) =>
        Number(row.agent_pool_charge_rows ?? 0) > 0 &&
        Number(row.agent_charge_rows ?? 0) > 1,
    );
    check(
      "the historical data actually exercises the charge path",
      chargedCalls.length > 0,
      `${chargedCalls.length} of ${history.rows.length} calls carry an agent charge; ` +
        `${twoRowCalls.length} carry a historical personal+pool (two-row) charge` +
        (twoRowCalls.length > 0
          ? ` — ${twoRowCalls.map((row) => row.call_code ?? row.call_id).join(", ")}`
          : ""),
    );

    // -----------------------------------------------------------------------
    section("every call that EVER moved money reconciles (paginated, no cap)");
    // -----------------------------------------------------------------------
    const movedCalls = await client.query<{ call_id: string; call_code: string | null }>(
      `SELECT DISTINCT ON (c.id) c.id::text AS call_id, c.display_code AS call_code
         FROM app.calls c
         JOIN app.wallet_entries w ON w.call_id = c.id
        ORDER BY c.id`,
    );

    const movedVerdicts = [];
    let page = 1;
    let movedPage: Awaited<ReturnType<typeof listReconciliation>>;
    do {
      movedPage = await listReconciliation({
        page,
        limit: PAGE_SIZE,
        finalizedOnly: true,
        client,
      });
      movedVerdicts.push(...movedPage.rows);
      page++;
    } while (movedVerdicts.length < movedPage.total && movedPage.rows.length > 0);

    const movedByCall = new Map(movedVerdicts.map((row) => [row.call_id, row]));
    const movedUnreconciled = movedCalls.rows.filter((call) => {
      const verdict = movedByCall.get(call.call_id);
      return !verdict || (verdict.status !== "reconciled" && verdict.status !== "short");
    });
    check(
      "the database has calls whose money moved at all (so the charge path is exercised)",
      movedCalls.rows.length > 0,
      `calls=${movedCalls.rows.length}`,
    );
    check(
      "EVERY call that moved money reconciles (all pages checked)",
      movedUnreconciled.length === 0,
      movedUnreconciled
        .map((call) => `${call.call_code ?? call.call_id}: ${movedByCall.get(call.call_id)?.status ?? "no verdict"}; ${movedByCall.get(call.call_id)?.issues.map((issue) => issue.code).join(",") ?? ""}`)
        .join(" | "),
    );

    // -----------------------------------------------------------------------
    section("SUM(wallet_entries) == displayed balance, for every pot");
    // -----------------------------------------------------------------------
    const pots = await reconcilePots(client);
    check("the service reports every pot", pots.length > 0, `pots=${pots.length}`);
    const brokenPots = pots.filter((pot) => !pot.ok);
    check(
      "every pot's displayed balance equals the sum of its rows",
      brokenPots.length === 0,
      brokenPots.map((pot) => `${pot.agent_code ?? pot.agency_id}: ${pot.displayed_balance_cents} vs ${pot.ledger_sum_cents}`).join(" | "),
    );
    check(
      "no row is stitched wrong (running_balance == the window sum)",
      pots.every((pot) => pot.mismatched_rows === 0),
      `rows checked=${pots.reduce((count, pot) => count + pot.rows, 0)}`,
    );

    const independent = await client.query<{
      pot_key: string;
      ledger_sum: string;
      displayed: string;
    }>(
      // The AUTHORITATIVE pot key (migration 0087/0088): one pot per AGENT
      // (`agent_id` when present), one per AGENCY (`agent_id IS NULL`). The
      // `agency_id` on an agent row is bookkeeping, not balance identity.
      `WITH entries AS (
         SELECT w.*,
                CASE WHEN w.agent_id IS NOT NULL THEN 'agent:' || w.agent_id::text
                     ELSE 'agency:' || w.agency_id::text
                END AS pot_key
           FROM app.wallet_entries w
       ),
       totals AS (
         SELECT pot_key, SUM(amount_cents) AS ledger_sum
           FROM entries GROUP BY pot_key
       ),
       displayed AS (
         SELECT DISTINCT ON (pot_key) pot_key, running_balance
           FROM entries
          ORDER BY pot_key, created_at DESC, id DESC
       )
       SELECT t.pot_key,
              t.ledger_sum::text AS ledger_sum,
              COALESCE(d.running_balance, 0)::text AS displayed
         FROM totals t
         LEFT JOIN displayed d ON d.pot_key = t.pot_key
        ORDER BY t.pot_key`,
    );
    const independentByKey = new Map(independent.rows.map((row) => [row.pot_key, row]));
    let potMismatches = 0;
    for (const pot of pots) {
      const key =
        pot.agent_id !== null ? `agent:${pot.agent_id}` : `agency:${pot.agency_id}`;
      const row = independentByKey.get(key);
      if (!row) {
        potMismatches++;
        continue;
      }
      if (Number(row.ledger_sum) !== pot.ledger_sum_cents || Number(row.displayed) !== pot.displayed_balance_cents) {
        potMismatches++;
      }
    }
    check(
      "the view's pot numbers match an independent query",
      potMismatches === 0,
      `mismatches=${potMismatches}`,
    );

    if (history.rows[0]) {
      const raw = await reconcileCall(history.rows[0].call_id, client);
      check(
        "the reconciliation row shape the judge reads is complete",
        raw !== null &&
          typeof raw.call_id === "string" &&
          typeof raw.agency_charge_rows === "string" &&
          typeof raw.agent_charge_rows === "string" &&
          typeof raw.agent_balance_at_finalize === "string" &&
          Array.isArray(raw.issues),
      );
    }

    // -----------------------------------------------------------------------
    section("deterministic adversarial fixtures (all rolled back)");
    // -----------------------------------------------------------------------
    await seedAdversarialFixtures(client);

    const positive = await reconcileCall(FIXTURES.positiveChargeCallId, client);
    const positiveCodes = positive?.issues.map((issue) => issue.code) ?? [];
    check(
      "the gate detects a POSITIVE agency charge (money minted)",
      positive?.status === "mismatch" && positiveCodes.includes("agency_charge_positive"),
      `status=${positive?.status ?? "missing"}; codes=${positiveCodes.join(",")}`,
    );

    const wrongPot = await reconcileCall(FIXTURES.wrongPotCallId, client);
    const wrongPotCodes = wrongPot?.issues.map((issue) => issue.code) ?? [];
    check(
      "the gate detects an agency charge booked against the WRONG pot",
      wrongPot?.status === "mismatch" && wrongPotCodes.includes("agency_charge_wrong_pot"),
      `status=${wrongPot?.status ?? "missing"}; codes=${wrongPotCodes.join(",")}`,
    );

    const parentCommission = await reconcileCall(FIXTURES.parentCommissionCallId, client);
    const parentCodes = parentCommission?.issues.map((issue) => issue.code) ?? [];
    check(
      "a parent-agency commission is surfaced separately and is NOT an invoice mismatch",
      parentCommission?.status === "reconciled" &&
        parentCommission.parent_commission_cents_abs === 10 &&
        parentCodes.includes("parent_agency_commission") &&
        !parentCodes.includes("payout_mismatch"),
      `status=${parentCommission?.status ?? "missing"}; commission=${parentCommission?.parent_commission_cents_abs ?? "missing"}; codes=${parentCodes.join(",")}`,
    );

    const missingAgentCharge = await reconcileCall(FIXTURES.missingAgentChargeCallId, client);
    const missingAgentCodes = missingAgentCharge?.issues.map((issue) => issue.code) ?? [];
    check(
      "the gate detects a MISSING agent charge even when the pot moved later",
      missingAgentCharge?.status === "mismatch" &&
        missingAgentCharge.agent_balance_at_finalize === "5000" &&
        missingAgentCodes.includes("agent_not_charged_with_balance"),
      `status=${missingAgentCharge?.status ?? "missing"}; balanceAtFinalize=${missingAgentCharge?.agent_balance_at_finalize ?? "missing"}; codes=${missingAgentCodes.join(",")}`,
    );

    const exhaustedSubscription = await reconcileCall(FIXTURES.exhaustedSubscriptionCallId, client);
    const exhaustedCodes = exhaustedSubscription?.issues.map((issue) => issue.code) ?? [];
    check(
      "the gate detects an EXHAUSTED subscription as legacy $1 coverage, not free",
      exhaustedSubscription?.status === "mismatch" &&
        exhaustedSubscription.had_subscription === false &&
        exhaustedSubscription.expected_agent_charge_cents === LEGACY_UNQUALIFIED_CHARGE_CENTS &&
        exhaustedCodes.includes("agent_not_charged_with_balance"),
      `status=${exhaustedSubscription?.status ?? "missing"}; hadSubscription=${exhaustedSubscription?.had_subscription ?? "missing"}; expected=${exhaustedSubscription?.expected_agent_charge_cents ?? "missing"}; codes=${exhaustedCodes.join(",")}`,
    );

    // -----------------------------------------------------------------------
    section("Phase C7 — the atomic buffer-crossing reveal");
    // -----------------------------------------------------------------------
    const c7Charged = await reconcileCall(FIXTURES.c7ChargedCallId, client);
    const c7ChargedCodes = c7Charged?.issues.map((issue) => issue.code) ?? [];
    check(
      "a C7 reveal that PAID is reconciled: one row, the FULL price, marked",
      c7Charged?.status === "reconciled" &&
        c7Charged.regime === "c7" &&
        c7Charged.reveal_state === "charged" &&
        c7Charged.expected_agent_charge_cents === 100 &&
        c7Charged.agent_charge_cents_signed === -100 &&
        !c7ChargedCodes.includes("agent_charge_mismatch"),
      `status=${c7Charged?.status ?? "missing"}; regime=${c7Charged?.regime ?? "missing"}; expected=${c7Charged?.expected_agent_charge_cents ?? "missing"}; codes=${c7ChargedCodes.join(",")}`,
    );

    const c7Partial = await reconcileCall(FIXTURES.c7PartialChargeCallId, client);
    const c7PartialCodes = c7Partial?.issues.map((issue) => issue.code) ?? [];
    check(
      "a C7 reveal that was only PARTIALLY paid is a mismatch (no partial charges)",
      c7Partial?.status === "mismatch" && c7PartialCodes.includes("agent_charge_mismatch"),
      `status=${c7Partial?.status ?? "missing"}; codes=${c7PartialCodes.join(",")}`,
    );

    const c7Blocked = await reconcileCall(FIXTURES.c7BlockedCallId, client);
    const c7BlockedCodes = c7Blocked?.issues.map((issue) => issue.code) ?? [];
    check(
      "a C7 reveal that was BLOCKED (short wallet) moves NO money and is NOT a mismatch",
      c7Blocked?.status === "reconciled" &&
        c7Blocked.reveal_state === "blocked" &&
        c7Blocked.expected_agent_charge_cents === 0 &&
        c7Blocked.agent_charge_rows === "0" &&
        c7BlockedCodes.includes("reveal_blocked") &&
        !c7BlockedCodes.includes("agent_charge_missing_rows"),
      `status=${c7Blocked?.status ?? "missing"}; expected=${c7Blocked?.expected_agent_charge_cents ?? "missing"}; rows=${c7Blocked?.agent_charge_rows ?? "missing"}; codes=${c7BlockedCodes.join(",")}`,
    );

    const c7BlockedWithCharge = await reconcileCall(FIXTURES.c7BlockedWithChargeCallId, client);
    const c7BlockedWithChargeCodes =
      c7BlockedWithCharge?.issues.map((issue) => issue.code) ?? [];
    check(
      "money that moved for a BLOCKED reveal is a mismatch",
      c7BlockedWithCharge?.status === "mismatch" &&
        c7BlockedWithChargeCodes.includes("agent_charge_extra_rows"),
      `status=${c7BlockedWithCharge?.status ?? "missing"}; codes=${c7BlockedWithChargeCodes.join(",")}`,
    );

    const c7Unmarked = await reconcileCall(FIXTURES.c7UnmarkedChargeCallId, client);
    const c7UnmarkedCodes = c7Unmarked?.issues.map((issue) => issue.code) ?? [];
    check(
      "a C7 charge without the buffer-crossing marker is a mismatch (reveal ≠ payment)",
      c7Unmarked?.status === "mismatch" &&
        c7UnmarkedCodes.includes("agent_charge_without_verdict"),
      `status=${c7Unmarked?.status ?? "missing"}; codes=${c7UnmarkedCodes.join(",")}`,
    );

    const legacyFixture = await reconcileCall(FIXTURES.exhaustedSubscriptionCallId, client);
    // The historical TWO-ROW charge: the old writer charged the personal
    // wallet first and then the agency-pool allocation, so one call can
    // carry BOTH rows. That is the writer's own contract, so the gate must
    // RECONCILE it — not report a mismatch.
    const twoRowFixture = await reconcileCall(FIXTURES.twoRowChargeCallId, client);
    const twoRowFixtureCodes = twoRowFixture?.issues.map((issue) => issue.code) ?? [];
    check(
      "a LEGACY call is still judged by the legacy rules — and a historical personal+pool (two-row) charge reconciles",
      legacyFixture?.regime === "qualified_era" &&
        legacyFixture.expected_agent_charge_cents === LEGACY_UNQUALIFIED_CHARGE_CENTS &&
        twoRowFixture?.status === "reconciled" &&
        twoRowFixture.regime === "qualified_era" &&
        twoRowFixture.agent_charge_rows === "2" &&
        twoRowFixture.agent_pool_charge_rows === "1" &&
        twoRowFixture.agent_charge_cents_signed === -100 &&
        !twoRowFixtureCodes.includes("agent_charge_extra_rows") &&
        !twoRowFixtureCodes.includes("agent_charge_mismatch"),
      `regime=${legacyFixture?.regime ?? "missing"}; expected=${legacyFixture?.expected_agent_charge_cents ?? "missing"}; ` +
        `twoRow: status=${twoRowFixture?.status ?? "missing"}; rows=${twoRowFixture?.agent_charge_rows ?? "missing"}; ` +
        `poolRows=${twoRowFixture?.agent_pool_charge_rows ?? "missing"}; codes=${twoRowFixtureCodes.join(",")}`,
    );

    // -----------------------------------------------------------------------
    section("the subscription era (before the Oct-15 rule change)");
    // -----------------------------------------------------------------------
    const subscriptionEraCovered = await reconcileCall(FIXTURES.subscriptionEraCoveredCallId, client);
    const subscriptionEraCoveredCodes =
      subscriptionEraCovered?.issues.map((issue) => issue.code) ?? [];
    check(
      "before Oct 15 a subscription COVERED the call — no wallet charge, no mismatch",
      subscriptionEraCovered?.regime === "subscription_era" &&
        subscriptionEraCovered.had_subscription === true &&
        subscriptionEraCovered.expected_agent_charge_cents === 0 &&
        subscriptionEraCovered.agent_charge_rows === "0" &&
        subscriptionEraCovered.status === "reconciled" &&
        !subscriptionEraCoveredCodes.includes("agent_not_charged_with_balance"),
      `regime=${subscriptionEraCovered?.regime ?? "missing"}; hadSubscription=${subscriptionEraCovered?.had_subscription ?? "missing"}; status=${subscriptionEraCovered?.status ?? "missing"}; codes=${subscriptionEraCoveredCodes.join(",")}`,
    );

    const subscriptionEraCharged = await reconcileCall(FIXTURES.subscriptionEraChargedCallId, client);
    const subscriptionEraChargedCodes =
      subscriptionEraCharged?.issues.map((issue) => issue.code) ?? [];
    check(
      "before Oct 15 a charge on a subscription-covered call is a mismatch",
      subscriptionEraCharged?.regime === "subscription_era" &&
        subscriptionEraCharged.status === "mismatch" &&
        subscriptionEraChargedCodes.includes("agent_charge_extra_rows"),
      `regime=${subscriptionEraCharged?.regime ?? "missing"}; status=${subscriptionEraCharged?.status ?? "missing"}; codes=${subscriptionEraChargedCodes.join(",")}`,
    );

    console.log(
      `\n${passed} passed, ${failed} failed` +
        (failed === 0 ? " — the ledger reconciles." : " — THE LEDGER DOES NOT RECONCILE."),
    );
    if (failed > 0) process.exitCode = 1;
  } finally {
    try {
      await client.query("ROLLBACK");
      console.log("(transaction rolled back — the live database is untouched)");
    } catch (error) {
      console.error("ROLLBACK FAILED:", (error as Error).message);
      client.release(true);
      await pool.end().catch(() => {});
      process.exit(1);
    }
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
