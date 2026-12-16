/**
 * Ledger reconciliation — Phase D7.
 *
 * WHAT THIS SERVICE IS
 * --------------------
 * One screen that answers the only question that matters about money:
 *
 *     "For this call, who was supposed to pay what, who actually paid it,
 *      and does the number on the wallet still add up?"
 *
 * It is NOT a second ledger. It READS the append-only ledger, the invoices
 * and the calls, and it judges them against the SAME rules the money code
 * follows when it writes (`finalizeCall` in `call-orchestrator.ts`). The
 * rules are written out once, here, and they are a pure function
 * (`judgeCall`) so they can be unit-tested without a database.
 *
 * THE RULES (mirroring `finalizeCall` exactly)
 * --------------------------------------------
 * 1. The BILLED AGENCY (the agency the invoice names — the call's agency)
 *    pays `invoice.total_cents` through a `charge` row on its own pot. If
 *    the invoice is `failed`, the agency had no money: the invoice failed
 *    and NOTHING was charged. A charge on a failed invoice is a MISMATCH.
 * 2. The AGENT pays for the call, under the rules that were in force when it
 *    was settled (three eras — see `RevealRegime`):
 *      - `subscription_era`: a plan covered the call, otherwise the flat $1;
 *      - `qualified_era`: a qualified call is charged the bid, EVEN WITH a
 *        plan (the allowance was counted AND the wallet was charged);
 *      - `c7`: the price PERSISTED on the call (`calls.buffer_charge_cents`),
 *        in full or not at all.
 *    In the two old eras the charge is capped by the balance the agent had at
 *    the time: charged = balanceBefore > 0 ? min(balanceBefore, worth) : 0.
 *    An agent with an empty wallet is NOT charged — that is the rule, not a
 *    bug, and the ledger proves it (the balance before the charge row is 0).
 *    The old writer could write TWO rows for one call (the personal part and
 *    the agency-pool remainder); their SUM is what the rule charged.
 * 3. A DISPOSITION-based call writes a `disposition_payout` of the same
 *    total instead of a charge. It must not do both.
 * 4. Every pot's displayed balance (the last row's `running_balance`) must
 *    equal the sum of its rows. That is the "the ledger adds up" half of the
 *    gate, and it is checked per pot, not per call.
 *
 * A call with no movement is NOT a mismatch when there is a reason for it
 * (below the minimum connected time, an unfunded agency, an unfunded agent).
 * A call WITH a movement that the rules do not allow IS a mismatch. The
 * whole point of the view is to tell those two apart.
 */

import { query, queryOne } from "@/server/db";
import type { PoolClient } from "pg";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ReconciliationStatus =
  /** Everything that should have moved did, and moved the right amount. */
  | "reconciled"
  /** Nothing moved, and there is a documented reason why. */
  | "not_charged"
  /** The agent was charged less than the bid — their wallet was short. */
  | "short"
  /** The ledger could not prove either a match or a mismatch. */
  | "unknown"
  /** The numbers disagree with the rules. This is what the view is for. */
  | "mismatch";

export interface ReconciliationIssue {
  /** A stable machine-readable code (`buyer_charged_failed_invoice`, …). */
  code: string;
  message: string;
}

export interface MarketplaceSnapshot {
  qualified?: boolean;
  revenue_cents?: number | null;
  cost_cents?: number | null;
  margin_cents?: number | null;
  reason?: string | null;
}

/** The C7 reveal verdict persisted on the call (migration 0090). */
export type CallerRevealState =
  | "legacy"
  | "pending"
  | "charged"
  | "blocked"
  | "free"
  | "not_crossed";

/**
 * Which set of money rules produced this call's ledger rows.
 *
 * The history spans THREE eras, and the history must never be judged by the
 * wrong rules (plan decision D8).
 *
 * - `subscription_era` — before 2026-10-15. The rule was: a SUBSCRIPTION
 *   COVERS THE CALL (the allowance is counted, the wallet is not charged);
 *   without a subscription the call cost the flat $1, capped by the wallet.
 *   A qualified call was NOT charged the bid — that did not exist yet.
 *
 * - `qualified_era` — from 2026-10-15 (commit `bf3aa5b`) until C7. The rule
 *   was: a QUALIFIED call is charged the bid — EVEN WHEN the agent has a
 *   subscription (the allowance is counted AND the wallet is charged). An
 *   unqualified call kept the old rule (the subscription covers it, or $1).
 *
 * - `c7` — the atomic buffer-crossing reveal (Phase C7). The buffer crossing
 *   charges the FULL per-call price, or nothing at all: a short wallet
 *   BLOCKS the reveal instead of paying what it has. A subscription covers
 *   the call again (plan decision D6 — the rule the `subscription_era` had
 *   before the Oct-15 change).
 *
 * The boundary is the commit that changed the rule, so it is a fact about
 * the codebase, not a guess about the data.
 */
export type RevealRegime = "subscription_era" | "qualified_era" | "c7";

/**
 * The instant the `qualified_era` rule went live.
 *
 * Commit `bf3aa5b` ("qualified calls debit the campaign price ON TOP of
 * allowance counting") — committed 2026-10-15T22:09:49+05:30
 * (= 2026-10-15T16:39:49Z). A call finalized before this was settled by the
 * `subscription_era` rules; a call finalized at or after it by the
 * `qualified_era` rules.
 *
 * The instant used is the FINALIZE instant (the invoice's `created_at`),
 * because that is the moment the money code decided what to charge.
 */
export const QUALIFIED_CHARGE_ERA_START = "2026-10-15T16:39:49.000Z";

/** The raw row the SQL produces — the judge's input. */
export interface ReconciliationRow {
  call_id: string;
  call_code: string | null;
  agency_id: string;
  agency_name: string | null;
  agency_code: string | null;
  agent_id: string | null;
  agent_code: string | null;
  agent_name: string | null;
  campaign_id: string;
  campaign_name: string | null;
  campaign_price_cents: number | null;
  /**
   * The call's effective per-call price: the bid override when there is one,
   * else the campaign's price. This is what the agent pays under C7 —
   * regardless of whether the call QUALIFIED (qualification decides the
   * agency's payout, not the agent's price).
   *
   * MUTABLE: a bid override is edited in place and a campaign price can be
   * changed, so this is only a FALLBACK — the price a historical call was
   * actually charged is `persisted_buffer_charge_cents`.
   */
  effective_bid_cents: number | null;
  /**
   * The amount the C7 buffer-crossing event persisted on the call
   * (`app.calls.buffer_charge_cents`).
   *
   * This is the price THIS call was charged, written by the money path in
   * the same transaction as the ledger row. It never changes, while the
   * campaign price and the bid override do — so it is the only honest
   * "what was this call worth" for a historical C7 call. `null` when the
   * call was never settled by the C7 event (the legacy eras).
   */
  persisted_buffer_charge_cents: number | null;
  /** The campaign's buffer, in seconds. */
  buffer_seconds: number | null;
  /**
   * The C7 reveal verdict. `null` for a row read before migration 0090 was
   * applied — the judge then treats it as the legacy regime.
   */
  caller_reveal_state: string | null;
  state: string;
  started_at: string | null;
  connected_at: string | null;
  ended_at: string | null;
  connected_seconds: number | null;
  marketplace: MarketplaceSnapshot | null;
  /**
   * Whether THIS call consumed a subscription allowance. The ground truth is
   * the writer's per-call usage row, not a date-range guess.
   */
  had_subscription: boolean;
  invoice_id: string | null;
  invoice_total_cents: string | null;
  invoice_status: string | null;
  /** The invoice's creation time: the finalize transaction's instant. */
  invoice_created_at: string | null;
  /** The billed agency's parent agency, when the call agency has one. */
  parent_agency_id: string | null;
  parent_agency_name: string | null;
  parent_agency_code: string | null;
  /** Parent-agency commission written for this call (a different wallet). */
  parent_commission_cents: string;
  parent_commission_rows: string;
  /** The billed agency's charge rows for this call (negative = money out). */
  agency_charge_cents: string;
  agency_charge_rows: string;
  /** Charge rows on the billed agency's pot with the wrong sign. */
  agency_positive_charge_rows: string;
  /** Agency charge rows attached to the call but booked against another pot. */
  wrong_agency_charge_rows: string;
  /** The agent's charge rows for this call (negative = money out). */
  agent_charge_cents: string;
  agent_charge_rows: string;
  /**
   * The agent's AGENCY-POOL part of the charge for this call: the rows the
   * old writer wrote with the `agent_charge_pool_<callId>` idempotency key.
   *
   * The pool part was NOT an extra movement: the allocation was part of the
   * agent's spendable balance, and the SUM of the personal and pool rows is
   * what the rule charged.
   */
  agent_pool_charge_cents: string;
  agent_pool_charge_rows: string;
  /**
   * The agent's charge rows written by the C7 buffer-crossing event
   * (`provider_reference = 'buffer-crossing'`). The rest are legacy rows
   * from the old finalize-time charge.
   */
  buffer_charge_cents: string;
  buffer_charge_rows: string;
  /** Charge rows on the agent's pot with the wrong sign. */
  agent_positive_charge_rows: string;
  /** Agent charge rows attached to the call but booked against another agent. */
  wrong_agent_charge_rows: string;
  /** The agent's pot balance immediately BEFORE their charge row. */
  agent_balance_before: string | null;
  /**
   * The agent's pot balance at the invoice's finalize instant, reconstructed
   * from rows that existed at that time. This is the balance used when the
   * call has no agent charge row.
   */
  agent_balance_at_finalize: string | null;
  /** Legacy display field: the agent's pot balance when the call ended. */
  agent_balance_at_call: string | null;
  /** Legacy display field: rows written after the call ended. */
  agent_rows_after_call: string;
  /** The disposition payout written for this call (positive = money in). */
  payout_cents: string;
  payout_rows: string;
}

export interface CallReconciliation extends ReconciliationRow {
  /** What the billed agency was supposed to pay (null when never billed). */
  expected_agency_charge_cents: number | null;
  /** What the billed agency actually paid (magnitude; sign is checked separately). */
  agency_charge_cents_abs: number;
  /** The signed agency charge sum (a valid money-out charge is negative). */
  agency_charge_cents_signed: number;
  /** What the agent was supposed to pay (null when it cannot be known). */
  expected_agent_charge_cents: number | null;
  /** What the agent actually paid (magnitude; sign is checked separately). */
  agent_charge_cents_abs: number;
  /** The signed agent charge sum (a valid money-out charge is negative). */
  agent_charge_cents_signed: number;
  /** The separately-surfaced parent-agency commission amount. */
  parent_commission_cents_abs: number;
  /** The campaign's effective bid for this call. */
  bid_cents: number | null;
  /** Which set of money rules produced this call's ledger rows. */
  regime: RevealRegime;
  /** The persisted C7 reveal verdict (null for a pre-0090 row). */
  reveal_state: string | null;
  status: ReconciliationStatus;
  issues: ReconciliationIssue[];
}

/** One pot's ledger-sum vs its displayed balance. */
export interface PotReconciliation {
  agency_id: string;
  agency_name: string | null;
  agent_id: string | null;
  agent_code: string | null;
  agent_name: string | null;
  /** `SUM(amount_cents)` over the pot. */
  ledger_sum_cents: number;
  /** The `running_balance` of the pot's last row — what the screen shows. */
  displayed_balance_cents: number;
  /** Rows whose `running_balance` disagrees with the window sum. */
  mismatched_rows: number;
  rows: number;
  ok: boolean;
}

export interface ReconciliationSummary {
  reconciled: number;
  not_charged: number;
  short: number;
  unknown: number;
  mismatch: number;
  total: number;
}

// ---------------------------------------------------------------------------
// The judge — a pure function, so the rules can be tested without a database
// ---------------------------------------------------------------------------

/** The legacy flat charge for an UNQUALIFIED call (one dollar). */
export const LEGACY_UNQUALIFIED_CHARGE_CENTS = 100;

/** The provider reference the C7 buffer-crossing charge writes. */
export const BUFFER_CHARGE_REFERENCE = "buffer-crossing";

/** Issue codes that mean "the rules were broken" — not an explained outcome. */
export const MISMATCH_CODES = [
  "movement_without_invoice",
  "agency_charged_failed_invoice",
  "agency_charge_mismatch",
  "agency_charge_missing_rows",
  "agency_charge_extra_rows",
  "agency_charge_positive",
  "agency_charge_wrong_pot",
  "agency_not_charged",
  "payout_without_invoice",
  "payout_mismatch",
  "charge_and_payout",
  "agent_charged_without_agent",
  "agent_charge_over_bid",
  "agent_charge_mismatch",
  "agent_charge_missing_rows",
  "agent_charge_extra_rows",
  "agent_charge_positive",
  "agent_charge_wrong_pot",
  "agent_not_charged_with_balance",
  "agent_charge_without_verdict",
] as const;

function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/**
 * The amount the agent was supposed to pay for this call under the
 * `qualified_era` rules (2026-10-15 → C7).
 *
 * A qualified call is worth the campaign's effective bid — EVEN WHEN the
 * agent has a subscription (that era's rule: the allowance is counted AND
 * the wallet is charged). An unqualified call falls back to the legacy flat
 * $1 — unless the agent's plan covered it, in which case the call is free
 * to them.
 *
 * THE BID PATH IS ONLY TAKEN WHEN THE BID IS POSITIVE. The historical
 * writer read the price as `marketplace.qualified ? revenue_cents : null`
 * and took the bid path only when it was `!= null && > 0` — so a
 * qualified call whose bid was 0 (or absent) fell through to the legacy
 * rule: the flat $1, or nothing when a plan covered it. Judging a
 * zero-bid call against $0 would report a mismatch for a charge the writer
 * legitimately made.
 */
export function chargeCentsFor(row: ReconciliationRow): number {
  const marketplace = row.marketplace ?? {};
  if (marketplace.qualified === true) {
    const bid = marketplace.revenue_cents ?? null;
    if (bid !== null && bid > 0) return bid;
  }
  return row.had_subscription ? 0 : LEGACY_UNQUALIFIED_CHARGE_CENTS;
}

/**
 * The amount the agent was supposed to pay for this call under the
 * `subscription_era` rules (before 2026-10-15).
 *
 * A SUBSCRIPTION COVERS THE CALL: the allowance is counted and the wallet
 * is NOT charged — qualified or not. Without a subscription the call cost
 * the flat $1, capped by the wallet.
 */
export function subscriptionEraChargeCentsFor(row: ReconciliationRow): number {
  return row.had_subscription ? 0 : LEGACY_UNQUALIFIED_CHARGE_CENTS;
}

/**
 * The amount the agent was supposed to pay for this call under the C7
 * regime — the buffer-crossing reveal.
 *
 * The C7 rules are NOT the legacy rules:
 *
 * - the amount is the price THIS call was charged, or the campaign's
 *   PER-CALL PRICE (`bidOverride ?? campaign.price_cents`) whether or
 *   not the call qualified — qualification decides the agency's payout,
 *   not the agent's price;
 * - there are NO partial charges: the full price, or nothing;
 * - a subscription covers the call entirely (the plan pays), so the agent's
 *   wallet is not charged (plan decision D6);
 * - an unpriced call with no plan still costs the legacy flat $1.
 *
 * THE PERSISTED AMOUNT WINS. `app.calls.buffer_charge_cents` is written by
 * the money path in the same transaction as the ledger row, so it is the
 * price the agent was ACTUALLY charged. The campaign price and the bid
 * override are MUTABLE (an override is edited in place, a campaign price is
 * editable), so judging a historical call against today's price reports
 * false mismatches — and masks a wrongly-priced charge when the two
 * happen to be equal. The current price is only a FALLBACK, for a call
 * whose persisted amount is absent.
 */
export function c7ChargeCentsFor(row: ReconciliationRow): number {
  const persisted = row.persisted_buffer_charge_cents ?? null;
  if (persisted !== null) return persisted;
  const price = row.effective_bid_cents ?? row.campaign_price_cents ?? null;
  if (price !== null && price > 0) return price;
  return LEGACY_UNQUALIFIED_CHARGE_CENTS;
}

/**
 * Which set of money rules produced this call's ledger rows.
 *
 * The discriminator is the persisted C7 verdict (`caller_reveal_state`),
 * with the ledger's own `provider_reference` and the finalize instant as
 * the other anchors:
 *
 * - a settled C7 verdict (`charged` / `blocked` / `free` / `not_crossed`)
 *   means the atomic event decided this call — the C7 rules apply;
 * - `legacy` (or a row read before migration 0090) means the old
 *   finalize-time rule produced it — WHICH old rule depends on when the
 *   call was finalized (see `QUALIFIED_CHARGE_ERA_START`);
 * - `pending` means the event has not settled yet. If the OLD path already
 *   charged the agent (a deploy window), the old rules apply; otherwise
 *   the C7 rules apply and nothing is expected yet.
 */
export function regimeFor(
  row: ReconciliationRow,
  agentChargeRows: number,
  bufferChargeRows: number,
): RevealRegime {
  const state = row.caller_reveal_state ?? null;
  if (state === "charged" || state === "blocked" || state === "free" || state === "not_crossed") {
    return "c7";
  }
  if (state === "pending") {
    return agentChargeRows - bufferChargeRows > 0 ? "qualified_era" : "c7";
  }
  // `legacy` (or no verdict at all): the finalize instant decides which
  // old rule was in force.
  const finalizedAt = row.invoice_created_at ?? row.ended_at ?? null;
  if (finalizedAt === null) return "qualified_era";
  const at = Date.parse(finalizedAt);
  if (Number.isNaN(at)) return "qualified_era";
  return at < Date.parse(QUALIFIED_CHARGE_ERA_START)
    ? "subscription_era"
    : "qualified_era";
}

/**
 * Judge one call against the money rules.
 *
 * Pure: it takes the row the SQL produced and returns the verdict. Every
 * rule the money code follows is stated here, and nothing here touches the
 * database — so a rule change is a code change with a test, not a data
 * migration.
 */
export function judgeCall(row: ReconciliationRow): CallReconciliation {
  const issues: ReconciliationIssue[] = [];

  const invoiceTotal = row.invoice_id === null ? null : Number(row.invoice_total_cents ?? 0);
  const agencyChargeAmount = Number(row.agency_charge_cents ?? 0);
  const agentChargeAmount = Number(row.agent_charge_cents ?? 0);
  const agencyPaid = Math.abs(agencyChargeAmount);
  const agentPaid = Math.abs(agentChargeAmount);
  const agencyChargeRows = Number(row.agency_charge_rows ?? 0);
  const agentChargeRows = Number(row.agent_charge_rows ?? 0);
  const bufferChargeRows = Number(row.buffer_charge_rows ?? 0);
  const bufferChargeAmount = Number(row.buffer_charge_cents ?? 0);
  const agencyPositiveChargeRows = Number(row.agency_positive_charge_rows ?? 0);
  const agentPositiveChargeRows = Number(row.agent_positive_charge_rows ?? 0);
  const wrongAgencyChargeRows = Number(row.wrong_agency_charge_rows ?? 0);
  const wrongAgentChargeRows = Number(row.wrong_agent_charge_rows ?? 0);
  const payout = Number(row.payout_cents ?? 0);
  const payoutRows = Number(row.payout_rows ?? 0);
  const hasPayout = payoutRows > 0;
  const parentCommission = Number(row.parent_commission_cents ?? 0);
  const parentCommissionRows = Number(row.parent_commission_rows ?? 0);
  const balanceBefore =
    row.agent_balance_before === null ? null : Number(row.agent_balance_before);
  const balanceAtFinalize =
    row.agent_balance_at_finalize === null ? null : Number(row.agent_balance_at_finalize);

  const marketplace = row.marketplace ?? {};
  const qualified = marketplace.qualified === true;
  const bid = qualified ? (marketplace.revenue_cents ?? null) : null;

  // The regime decides WHICH rules judge the agent's payment. The history
  // must never be judged by the wrong rules (plan decision D8).
  const regime = regimeFor(row, agentChargeRows, bufferChargeRows);
  const revealState = row.caller_reveal_state ?? null;

  // --- RULE 3 first: a disposition call is paid, not charged ---------------
  let expectedAgencyCharge: number | null = null;
  let expectedAgencyChargeRows = 0;
  if (hasPayout) {
    // A disposition-based call: the agency is PAID the disposition amount
    // instead of being charged for the call.
    expectedAgencyCharge = 0;
    expectedAgencyChargeRows = 0;
    if (agencyChargeRows > 0) {
      issues.push({
        code: "charge_and_payout",
        message:
          "The call was both charged to the agency and paid out as a disposition — it must be one or the other.",
      });
    }
    if (invoiceTotal === null) {
      issues.push({
        code: "payout_without_invoice",
        message: "A disposition payout was written for a call with no invoice.",
      });
    } else if (payout !== invoiceTotal) {
      issues.push({
        code: "payout_mismatch",
        message:
          `The disposition payout was ${money(payout)} but the invoice total is ${money(invoiceTotal)}.`,
      });
    }
  }

  // --- RULE 1: the billed agency ------------------------------------------
  if (!hasPayout) {
    if (row.invoice_id === null) {
      // The call was never finalized — no invoice was ever written.
      expectedAgencyChargeRows = 0;
      // A C7 buffer charge is a LEGITIMATE movement even without an invoice:
      // the charge happens at the buffer crossing, while the invoice is
      // written when the call ends. Only a charge that the C7 event did not
      // write is unexplained here.
      const unexplainedAgentRows =
        regime === "c7" ? agentChargeRows - bufferChargeRows : agentChargeRows;
      if (
        agencyChargeRows > 0 ||
        unexplainedAgentRows > 0 ||
        wrongAgencyChargeRows > 0 ||
        wrongAgentChargeRows > 0 ||
        payoutRows > 0 ||
        parentCommissionRows > 0
      ) {
        issues.push({
          code: "movement_without_invoice",
          message:
            "Money moved for a call that was never invoiced — the call was never finalized.",
        });
      } else {
        issues.push({
          code: "never_finalized",
          message: "The call was never finalized, so it was never billed.",
        });
      }
    } else if (row.invoice_status === "failed") {
      // The agency had no money: the invoice failed and NOTHING was charged.
      expectedAgencyCharge = 0;
      expectedAgencyChargeRows = 0;
      if (agencyChargeRows > 0) {
        issues.push({
          code: "agency_charged_failed_invoice",
          message:
            `The agency was charged ${money(agencyPaid)} even though the invoice failed — ` +
            "an unfunded agency must not be charged.",
        });
      }
    } else {
      expectedAgencyCharge = invoiceTotal;
      expectedAgencyChargeRows = invoiceTotal !== null && invoiceTotal > 0 ? 1 : 0;
      if (agencyChargeAmount !== -(invoiceTotal ?? 0)) {
        issues.push({
          code: "agency_charge_mismatch",
          message:
            `The agency was charged ${money(agencyPaid)} but the invoice says ${money(invoiceTotal ?? 0)}.`,
        });
      }
    }
  }

  // The pot identity and the row count are part of the charge contract. A
  // netted sum can never make an extra or wrongly-signed movement disappear.
  if (agencyChargeRows < expectedAgencyChargeRows) {
    issues.push({
      code: "agency_charge_missing_rows",
      message:
        `The billed agency has ${agencyChargeRows} charge row(s) for this call; ` +
        `the invoice requires ${expectedAgencyChargeRows}.`,
    });
  } else if (agencyChargeRows > expectedAgencyChargeRows) {
    issues.push({
      code: "agency_charge_extra_rows",
      message:
        `The billed agency has ${agencyChargeRows} charge rows for this call; ` +
        `only ${expectedAgencyChargeRows} is allowed.`,
    });
  }
  if (agencyPositiveChargeRows > 0 || agencyChargeAmount > 0) {
    issues.push({
      code: "agency_charge_positive",
      message:
        "An agency charge is money out and must be negative; a positive charge mints money.",
    });
  }
  if (wrongAgencyChargeRows > 0) {
    issues.push({
      code: "agency_charge_wrong_pot",
      message:
        `${wrongAgencyChargeRows} agency charge row(s) for this call are booked against another agency's pot.`,
    });
  }

  // A parent-agency commission belongs to a DIFFERENT wallet. It is surfaced
  // separately and never compared with the call agency's invoice.
  if (parentCommissionRows > 0 || parentCommission !== 0) {
    const parentName =
      row.parent_agency_name ?? row.parent_agency_code ?? row.parent_agency_id ?? "the parent agency";
    issues.push({
      code: "parent_agency_commission",
      message:
        `A parent-agency commission of ${money(Math.abs(parentCommission))} was paid against ${parentName}.`,
    });
  }

  // --- RULE 2: the agent ---------------------------------------------------
  let expectedAgentCharge: number | null = null;
  if (row.agent_id === null) {
    // Nobody was assigned to the call, so nobody was charged.
    expectedAgentCharge = 0;
    if (agentChargeRows > 0 || wrongAgentChargeRows > 0) {
      issues.push({
        code: "agent_charged_without_agent",
        message: "The agent's pot was charged for a call with no agent assigned.",
      });
    }
  } else if (regime !== "c7" && row.invoice_id === null) {
    // No finalize transaction means no agent charge contract to judge. Any
    // movement was already reported as movement_without_invoice.
    // (Under C7 the charge is decided at the buffer crossing, which happens
    // BEFORE the invoice exists — that case is handled by the C7 branch.)
    expectedAgentCharge = 0;
    if (agentChargeRows > 0) {
      issues.push({
        code: "agent_charge_extra_rows",
        message: "The agent has a charge row for a call that was never invoiced.",
      });
    }
  } else if (regime === "c7") {
    // --- RULE 2 (C7): the atomic buffer-crossing reveal ---------------------
    //
    // The persisted verdict IS the contract:
    //
    //   charged     — the wallet paid the full price. Exactly one negative
    //                 row of exactly that amount.
    //   blocked     — the wallet was short. NO row. The reveal stayed masked.
    //   free        — nothing to pay (a plan covered it). NO row.
    //   not_crossed — the call ended before the buffer. NO row.
    //   pending     — the event has not settled yet. NO row yet.
    //
    // There are NO partial charges in this regime: a short wallet BLOCKS the
    // reveal instead of paying what it has. So `short` is a legacy concept.
    //
    // This branch runs BEFORE the invoice check on purpose: under C7 the
    // agent's payment is decided by the buffer crossing, which happens while
    // the call is still live — long before the invoice is written.
    //
    // THE C7 WRITER WRITES EXACTLY ONE ROW. That is why this branch is
    // strict about the row count, while the old eras below accept the
    // historical personal+pool pair.
    const c7Price = c7ChargeCentsFor(row);
    const settledPaid = revealState === "charged";
    expectedAgentCharge = settledPaid ? c7Price : 0;
    const expectedAgentChargeRows = settledPaid ? 1 : 0;

    if (agentChargeRows < expectedAgentChargeRows) {
      issues.push({
        code: "agent_charge_missing_rows",
        message:
          `The reveal verdict says the agent paid ${money(c7Price)}, but there is no charge row for this call.`,
      });
    } else if (agentChargeRows > expectedAgentChargeRows) {
      issues.push({
        code: "agent_charge_extra_rows",
        message:
          `The agent has ${agentChargeRows} charge row(s) for this call, but the verdict ` +
          `(${revealState ?? "pending"}) allows ${expectedAgentChargeRows}.`,
      });
    }

    // THE CROSS-CHECK. `c7Price` is the amount PERSISTED on the call by the
    // money path, so a ledger row that disagrees with it is a real
    // mismatch — exactly the case the persisted amount exists to catch.
    if (settledPaid && agentChargeRows === 1 && agentChargeAmount !== -c7Price) {
      issues.push({
        code: "agent_charge_mismatch",
        message:
          `The agent was charged ${money(agentPaid)} but the amount persisted for this call is ${money(c7Price)} — ` +
          "the buffer-crossing charge is always the FULL price.",
      });
    }
    if (settledPaid && bufferChargeRows === 1 && bufferChargeAmount !== -c7Price) {
      issues.push({
        code: "agent_charge_mismatch",
        message:
          `The buffer-crossing row is ${money(Math.abs(bufferChargeAmount))} but the amount persisted for this call is ` +
          `${money(c7Price)} — the buffer-crossing charge is always the FULL price.`,
      });
    }
    if (settledPaid && bufferChargeRows !== 1) {
      issues.push({
        code: "agent_charge_without_verdict",
        message:
          `The agent was charged ${money(agentPaid)}, but only ${bufferChargeRows} of the charge row(s) ` +
          `carry the buffer-crossing marker ("${BUFFER_CHARGE_REFERENCE}") — the reveal and the payment ` +
          "must be the same event.",
      });
    }

    if (agentPositiveChargeRows > 0 || agentChargeAmount > 0) {
      issues.push({
        code: "agent_charge_positive",
        message: "An agent charge is money out and must be negative; a positive charge mints money.",
      });
    }
    if (wrongAgentChargeRows > 0) {
      issues.push({
        code: "agent_charge_wrong_pot",
        message:
          `${wrongAgentChargeRows} agent charge row(s) for this call are booked against another agent's pot.`,
      });
    }

    if (!settledPaid && revealState === "blocked") {
      issues.push({
        code: "reveal_blocked",
        message:
          "The wallet was short, so the reveal was blocked and no money moved — " +
          "that is the contract, not a missing charge.",
      });
    } else if (!settledPaid && revealState === "free") {
      issues.push({
        code: "reveal_free",
        message: "There was nothing to pay (a plan covered the call), so no money moved.",
      });
    } else if (!settledPaid && revealState === "not_crossed") {
      issues.push({
        code: "reveal_not_crossed",
        message: "The call ended before the buffer, so the reveal stayed masked and no money moved.",
      });
    } else if (!settledPaid && revealState === "pending") {
      issues.push({
        code: "reveal_pending",
        message: "The buffer-crossing event has not settled this call yet.",
      });
    }
  } else {
    // --- RULE 2 (the OLD eras) ------------------------------------------------
    //
    // The old writer charged the agent from the PERSONAL wallet first and
    // then from the AGENCY-POOL allocation, so ONE call can carry TWO
    // charge rows: `agent_charge_<callId>` (the personal part) and
    // `agent_charge_pool_<callId>` (the pool remainder). Both rows sit in
    // the same agent pot and their SUM is what the rule charged — the pool
    // allocation was part of the agent's spendable balance, NOT an extra
    // movement. The C7 writer (the branch above) writes EXACTLY ONE row per
    // call, which is why the rule is strict there and relaxed here.
    //
    // Both old eras charged the agent BEFORE the agency's balance gate, so a
    // FAILED invoice does NOT excuse a missing agent charge: the agent did
    // the work and the reveal was theirs.
    const worth =
      regime === "subscription_era"
        ? subscriptionEraChargeCentsFor(row)
        : chargeCentsFor(row);
    const balanceForRule =
      agentChargeRows > 0 ? balanceBefore : balanceAtFinalize;
    if (balanceForRule === null && worth > 0) {
      issues.push({
        code: "agent_balance_ambiguous",
        message:
          "The agent's balance at the finalize transaction cannot be reconstructed from the ledger.",
      });
    } else {
      // The personal part is capped by the agent's OWN balance; the pool
      // part takes whatever was left of the call's value.
      const expectedPersonal =
        balanceForRule !== null && balanceForRule > 0
          ? Math.min(balanceForRule, worth)
          : 0;
      const poolRows = Number(row.agent_pool_charge_rows ?? 0);
      const poolAmount = Number(row.agent_pool_charge_cents ?? 0);
      // Everything that is not a pool row is the agent's own (personal)
      // charge — the old writer wrote at most one of each.
      const personalRows = agentChargeRows - poolRows;
      const personalAmount = agentChargeAmount - poolAmount;
      const chargedTotal = Math.abs(agentChargeAmount);

      if (personalRows > 1 || poolRows > 1) {
        issues.push({
          code: "agent_charge_extra_rows",
          message:
            `The agent has ${agentChargeRows} charge row(s) for this call; the old writer wrote at most ` +
            "one personal row (agent_charge_<callId>) and one pool row (agent_charge_pool_<callId>).",
        });
      }

      if (expectedPersonal > 0) {
        // The wallet could pay, so a personal charge row was required.
        if (personalRows === 0) {
          issues.push({
            code: "agent_charge_missing_rows",
            message:
              `The agent's wallet held ${money(balanceForRule ?? 0)} at the finalize transaction, so a personal ` +
              `charge of ${money(expectedPersonal)} was required — there is no personal charge row for this call.`,
          });
          if (agentChargeRows === 0) {
            issues.push({
              code: "agent_not_charged_with_balance",
              message:
                `The agent's wallet held ${money(balanceForRule ?? 0)} at the finalize transaction, but the agent was not charged — ` +
                `the rule says ${money(expectedPersonal)}.`,
            });
          }
        } else if (personalRows === 1 && personalAmount !== -expectedPersonal) {
          issues.push({
            code: "agent_charge_mismatch",
            message:
              `The personal part of the agent's charge was ${money(Math.abs(personalAmount))}; the rule says ` +
              `${money(expectedPersonal)} (balance before the call: ${money(balanceBefore ?? balanceAtFinalize ?? 0)}, ` +
              `call value: ${money(worth)}).`,
          });
        }
      } else if (personalRows > 0) {
        issues.push({
          code: "agent_charge_extra_rows",
          message:
            "The agent's personal balance was zero, so this call may not carry a personal charge row.",
        });
      }

      // The pool part can never take more than what was left of the call's
      // value after the personal part.
      if (poolRows === 1) {
        const poolPaid = Math.abs(poolAmount);
        const roomLeft = worth - expectedPersonal;
        if (poolAmount >= 0 || poolPaid > roomLeft) {
          issues.push({
            code: "agent_charge_over_bid",
            message:
              `The pool part of the agent's charge was ${money(poolPaid)}, but only ${money(roomLeft)} of the ` +
              `call's ${money(worth)} was left to charge.`,
          });
        }
      }

      if (chargedTotal > worth) {
        issues.push({
          code: "agent_charge_over_bid",
          message:
            `The agent was charged ${money(chargedTotal)} but the call was worth ${money(worth)} — ` +
            "the agent was charged more than the bid.",
        });
      }

      // The rule charged `min(effective balance, worth)` and the ledger holds
      // the SUM of the personal and pool rows. Without a pool row the
      // personal balance IS the effective balance, so the sum is exactly the
      // rule's number. WITH a pool row the allocation itself is NOT in the
      // ledger (the pool tables were retired in D2), so the sum is the only
      // provable number: it is never more than the call's value, and a sum
      // below it means the effective balance was short.
      expectedAgentCharge = poolRows > 0 ? chargedTotal : expectedPersonal;
    }

    if (agentPositiveChargeRows > 0 || agentChargeAmount > 0) {
      issues.push({
        code: "agent_charge_positive",
        message:
          "An agent charge is money out and must be negative; a positive charge mints money.",
      });
    }
    if (wrongAgentChargeRows > 0) {
      issues.push({
        code: "agent_charge_wrong_pot",
        message:
          `${wrongAgentChargeRows} agent charge row(s) for this call are booked against another agent's pot.`,
      });
    }
  }

  // --- The verdict ---------------------------------------------------------
  //
  // A mismatch is anything the rules forbid. A call with no money movement
  // is `not_charged`; a call where the agent was short is `short`; a call
  // whose historical balance cannot be proved is `unknown`. None of those
  // may hide behind `reconciled`.
  const hasMismatch = issues.some((i) =>
    (MISMATCH_CODES as readonly string[]).includes(i.code),
  );
  const hasAmbiguity = issues.some((i) => i.code === "agent_balance_ambiguous");

  let status: ReconciliationStatus;
  const legacyWorth =
    regime === "subscription_era"
      ? subscriptionEraChargeCentsFor(row)
      : chargeCentsFor(row);
  if (hasMismatch) {
    status = "mismatch";
  } else if (hasAmbiguity) {
    status = "unknown";
  } else if (
    regime !== "c7" &&
    agentChargeAmount < 0 &&
    legacyWorth > 0 &&
    Math.abs(agentChargeAmount) < legacyWorth
  ) {
    // A partial charge is an OLD-ERA concept. Under C7 a short wallet BLOCKS
    // the reveal — it never pays what it has.
    //
    // The old eras charged `min(effective balance, worth)`, so a charge
    // below the call's value means the effective balance (the personal
    // wallet PLUS any agency-pool allocation) was short. A mismatch would
    // have been reported above, so this is a real, explained outcome.
    status = "short";
  } else if (agencyChargeRows === 0 && agentChargeRows === 0 && payoutRows === 0) {
    status = "not_charged";
  } else {
    status = "reconciled";
  }

  if (status === "short") {
    issues.push({
      code: "agent_short",
      message:
        `The agent's effective balance (their own wallet plus any agency-pool allocation) was less than the ` +
        `${money(legacyWorth)} the call was worth. The wallet was charged what it had.`,
    });
  }
  // Every verdict that is not `reconciled` says WHY. A call that moved no
  // money is not a discrepancy — but it is never unexplained either.
  if (status === "not_charged") {
    if (row.invoice_status === "failed") {
      issues.push({
        code: "invoice_failed",
        message:
          "The buyer's invoice failed — the agency had no money, so the agency was not charged. " +
          "The agent's payment follows the call's own rules.",
      });
    } else if (regime === "subscription_era" && row.had_subscription) {
      issues.push({
        code: "subscription_covered",
        message:
          "The agent's plan covered this call, so the wallet was not charged — that was the rule before 2026-10-15.",
      });
    } else if (!qualified && typeof marketplace.reason === "string" && marketplace.reason) {
      issues.push({
        code: "call_not_qualified",
        message: `The call did not qualify (${marketplace.reason}), so there was nothing to charge.`,
      });
    } else if (row.invoice_id !== null) {
      issues.push({
        code: "no_movement",
        message: "Nothing moved for this call.",
      });
    } else {
      issues.push({
        code: "never_finalized",
        message: "The call was never finalized, so it was never billed.",
      });
    }
  }

  return {
    ...row,
    expected_agency_charge_cents: expectedAgencyCharge,
    agency_charge_cents_abs: agencyPaid,
    agency_charge_cents_signed: agencyChargeAmount,
    expected_agent_charge_cents: expectedAgentCharge,
    agent_charge_cents_abs: agentPaid,
    agent_charge_cents_signed: agentChargeAmount,
    parent_commission_cents_abs: Math.abs(parentCommission),
    bid_cents: bid,
    regime,
    reveal_state: revealState,
    status,
    issues,
  };
}

// ---------------------------------------------------------------------------
// The SQL
// ---------------------------------------------------------------------------

const RECONCILIATION_SELECT = `
  SELECT c.id::text AS call_id,
         c.display_code AS call_code,
         c.agency_id::text AS agency_id,
         ag.name AS agency_name,
         ag.display_code AS agency_code,
         c.agent_id::text AS agent_id,
         a.display_code AS agent_code,
         COALESCE(u.name, u2.name, '') AS agent_name,
         c.campaign_id::text AS campaign_id,
         camp.name AS campaign_name,
         camp.price_cents AS campaign_price_cents,
         COALESCE(bo.price_cents, camp.price_cents) AS effective_bid_cents,
         c.buffer_charge_cents AS persisted_buffer_charge_cents,
         camp.buffer_seconds::int AS buffer_seconds,
         c.caller_reveal_state,
         c.state::text AS state,
         c.started_at,
         c.connected_at,
         c.ended_at,
         CASE WHEN c.connected_at IS NOT NULL AND c.ended_at IS NOT NULL
              THEN EXTRACT(EPOCH FROM (c.ended_at - c.connected_at))::int
              ELSE NULL END AS connected_seconds,
         c.qualification_snapshot->'marketplace' AS marketplace,
         EXISTS (
           SELECT 1 FROM app.subscription_call_charges scc
              JOIN app.agent_subscriptions s ON s.id = scc.subscription_id
            WHERE scc.call_id = c.id
              AND s.agent_id = c.agent_id
              -- no date/status guess: the per-call usage row is the coverage record
         ) AS had_subscription,
         i.id::text AS invoice_id,
         i.total_cents AS invoice_total_cents,
         i.status AS invoice_status,
         i.created_at AS invoice_created_at,
         pag.id::text AS parent_agency_id,
         pag.name AS parent_agency_name,
         pag.display_code AS parent_agency_code,
         COALESCE(pcomm.amount, 0) AS parent_commission_cents,
         COALESCE(pcomm.rows, 0) AS parent_commission_rows,
         COALESCE(asum.amount, 0) AS agency_charge_cents,
         COALESCE(asum.rows, 0) AS agency_charge_rows,
         COALESCE(apos.rows, 0) AS agency_positive_charge_rows,
         COALESCE(awrong.rows, 0) AS wrong_agency_charge_rows,
         COALESCE(gsum.amount, 0) AS agent_charge_cents,
         COALESCE(gsum.rows, 0) AS agent_charge_rows,
         COALESCE(gpool.amount, 0) AS agent_pool_charge_cents,
         COALESCE(gpool.rows, 0) AS agent_pool_charge_rows,
         COALESCE(bsum.amount, 0) AS buffer_charge_cents,
         COALESCE(bsum.rows, 0) AS buffer_charge_rows,
         COALESCE(gpos.rows, 0) AS agent_positive_charge_rows,
         COALESCE(gwrong.rows, 0) AS wrong_agent_charge_rows,
         gbefore.balance_before AS agent_balance_before,
         gfinal.balance_at_finalize AS agent_balance_at_finalize,
         gcall.balance_at_call AS agent_balance_at_call,
         gcall.rows_after_call AS agent_rows_after_call,
         COALESCE(psum.amount, 0) AS payout_cents,
         COALESCE(psum.rows, 0) AS payout_rows
    FROM app.calls c
    LEFT JOIN app.agencies ag ON ag.id = c.agency_id
     LEFT JOIN app.agencies pag ON pag.id = ag.parent_agency_id
    LEFT JOIN app.agents a ON a.id = c.agent_id
    LEFT JOIN app.memberships m ON m.id = a.membership_id
    LEFT JOIN "user" u ON u.id = m.user_id
    LEFT JOIN "user" u2 ON u2.id = a.user_id
    LEFT JOIN app.campaigns camp ON camp.id = c.campaign_id
    LEFT JOIN app.bid_overrides bo ON bo.campaign_id = c.campaign_id
    LEFT JOIN app.invoices i ON i.call_id = c.id
    LEFT JOIN LATERAL (
      SELECT SUM(w.amount_cents) AS amount, COUNT(*) AS rows
        FROM app.wallet_entries w
       WHERE w.call_id = c.id
         AND w.agency_id = c.agency_id
         AND w.agent_id IS NULL
         AND w.type = 'charge'
    ) asum ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(*) AS rows
         FROM app.wallet_entries w
        WHERE w.call_id = c.id
          AND w.agent_id IS NULL
          AND w.type = 'charge'
          AND w.amount_cents > 0
     ) apos ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(*) AS rows
         FROM app.wallet_entries w
        WHERE w.call_id = c.id
          AND w.agent_id IS NULL
          AND w.agency_id <> c.agency_id
          AND w.type = 'charge'
     ) awrong ON TRUE
    LEFT JOIN LATERAL (
      SELECT SUM(w.amount_cents) AS amount, COUNT(*) AS rows
        FROM app.wallet_entries w
       WHERE w.call_id = c.id
         AND w.agent_id = c.agent_id
         AND w.type = 'charge'
    ) gsum ON TRUE
     LEFT JOIN LATERAL (
       -- The agent's charge rows, split by the historical writer's two
       -- paths. The pool row is identified by its idempotency-key prefix
       -- (agent_charge_pool_<callId>) — the only marker that writer
       -- left. The pool part was part of the agent's spendable balance,
       -- not an extra movement, so the two sums are judged together.
       SELECT SUM(w.amount_cents) AS amount, COUNT(*) AS rows
         FROM app.wallet_entries w
        WHERE w.call_id = c.id
          AND w.agent_id = c.agent_id
          AND w.type = 'charge'
          AND COALESCE(starts_with(w.idempotency_key, 'agent_charge_pool_'), false)
     ) gpool ON TRUE
     LEFT JOIN LATERAL (
       -- The agent's charge rows written by the C7 buffer-crossing event.
       -- The provider reference is the second anchor of the regime: a row
       -- with this marker was written by the atomic reveal+deduction event,
       -- a row without it came from the old finalize-time charge.
       SELECT SUM(w.amount_cents) AS amount, COUNT(*) AS rows
         FROM app.wallet_entries w
        WHERE w.call_id = c.id
          AND w.agent_id = c.agent_id
          AND w.type = 'charge'
          AND w.provider_reference = 'buffer-crossing'
     ) bsum ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(*) AS rows
         FROM app.wallet_entries w
        WHERE w.call_id = c.id
          AND w.agent_id IS NOT NULL
          AND w.type = 'charge'
          AND w.amount_cents > 0
     ) gpos ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(*) AS rows
         FROM app.wallet_entries w
        WHERE w.call_id = c.id
          AND w.agent_id IS NOT NULL
          AND w.agent_id IS DISTINCT FROM c.agent_id
          AND w.type = 'charge'
     ) gwrong ON TRUE
    LEFT JOIN LATERAL (
      -- The balance the agent's pot held immediately BEFORE their charge
      -- row: running_balance is the balance AFTER the row, so the balance
      -- before it is the running balance minus the row's own amount. This is
      -- what proves an agent with an empty wallet was not charged.
      SELECT (w.running_balance - w.amount_cents)::text AS balance_before
        FROM app.wallet_entries w
       WHERE w.call_id = c.id
         AND w.agent_id = c.agent_id
         AND w.type = 'charge'
       ORDER BY w.created_at ASC, w.id ASC
       LIMIT 1
    ) gbefore ON TRUE
     LEFT JOIN LATERAL (
       -- Historical balance at the ACTUAL finalize instant. The invoice is
       -- inserted inside the finalize transaction, so invoice.created_at is
       -- the anchor. Later wallet rows are irrelevant: only rows that
       -- existed at that instant contribute to the balance.
       SELECT CASE
                WHEN i.id IS NULL THEN NULL
                WHEN EXISTS (
                  SELECT 1 FROM app.wallet_entries w
                   WHERE w.call_id = c.id
                     AND w.agent_id = c.agent_id
                     AND w.type = 'charge'
                ) THEN (
                  SELECT (w.running_balance - w.amount_cents)::text
                    FROM app.wallet_entries w
                   WHERE w.call_id = c.id
                     AND w.agent_id = c.agent_id
                     AND w.type = 'charge'
                   ORDER BY w.created_at ASC, w.id ASC
                   LIMIT 1
                )
                ELSE (
                  SELECT COALESCE(SUM(w.amount_cents), 0)::text
                    FROM app.wallet_entries w
                   WHERE w.agent_id = c.agent_id
                     AND w.call_id IS DISTINCT FROM c.id
                     AND w.created_at <= i.created_at
                )
              END AS balance_at_finalize
     ) gfinal ON TRUE
    LEFT JOIN LATERAL (
      -- The balance the agent held when the call ended (this call's own rows
      -- excluded), and how many rows the pot took afterwards. Together they
      -- say whether the agent's balance at the moment of the charge can be
      -- reconstructed from the ledger.
      SELECT COALESCE((
               SELECT (w.running_balance)::text
                 FROM app.wallet_entries w
                WHERE w.agent_id = c.agent_id
                  AND w.call_id IS DISTINCT FROM c.id
                  AND w.created_at <= COALESCE(c.ended_at, c.started_at, now())
                ORDER BY w.created_at DESC, w.id DESC
                LIMIT 1
             ), '0') AS balance_at_call,
             (
               SELECT count(*)::text
                 FROM app.wallet_entries w
                WHERE w.agent_id = c.agent_id
                  AND w.call_id IS DISTINCT FROM c.id
                  AND w.created_at > COALESCE(c.ended_at, c.started_at, now())
             ) AS rows_after_call
    ) gcall ON TRUE
     LEFT JOIN LATERAL (
       -- The call agency's invoice payout is the disposition amount. A
       -- parent-agency commission is a different movement against a
       -- different wallet, so it is aggregated separately.
       SELECT SUM(w.amount_cents) AS amount, COUNT(*) AS rows
         FROM app.wallet_entries w
        WHERE w.call_id = c.id
          AND w.agency_id = ag.parent_agency_id
          AND w.agency_id <> c.agency_id
          AND w.type = 'disposition_payout'
     ) pcomm ON TRUE
    LEFT JOIN LATERAL (
      SELECT SUM(w.amount_cents) AS amount, COUNT(*) AS rows
        FROM app.wallet_entries w
       WHERE w.call_id = c.id
         AND w.agency_id = c.agency_id
         AND w.type = 'disposition_payout'
    ) psum ON TRUE`;

/**
 * The calls to reconcile.
 *
 * `status` filters on the JUDGE's verdict, which is computed in TypeScript,
 * so a status filter cannot be pushed into SQL without duplicating the
 * rules. The page is therefore fetched with a generous cap and filtered
 * afterwards — the call count is bounded by the ledger, not by the UI.
 */
export async function listReconciliation(
  params: {
    page?: number;
    limit?: number;
    agencyId?: string;
    agentId?: string;
    /** Only calls that have an invoice (i.e. that were actually finalized). */
    finalizedOnly?: boolean;
    client?: PoolClient;
  } = {},
): Promise<{ rows: CallReconciliation[]; total: number; summary: ReconciliationSummary }> {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(200, Math.max(1, params.limit ?? 50));

  const conditions: string[] = ["1 = 1"];
  const args: unknown[] = [];
  if (params.agencyId) {
    args.push(params.agencyId);
    conditions.push(`c.agency_id = $${args.length}::uuid`);
  }
  if (params.agentId) {
    args.push(params.agentId);
    conditions.push(`c.agent_id = $${args.length}::uuid`);
  }
  if (params.finalizedOnly) {
    conditions.push("i.id IS NOT NULL");
  }
  const where = conditions.join(" AND ");

  const raw = await query<ReconciliationRow>(
    `${RECONCILIATION_SELECT}
      WHERE ${where}
      ORDER BY COALESCE(c.ended_at, c.started_at) DESC NULLS LAST, c.id DESC
      LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
    [...args, limit, (page - 1) * limit],
    params.client,
  );

  const totalRow = await queryOne<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM app.calls c
       LEFT JOIN app.invoices i ON i.call_id = c.id
      WHERE ${where}`,
    args,
    params.client,
  );

  const rows = raw.map(judgeCall);
  return {
    rows,
    total: parseInt(totalRow?.count ?? "0", 10),
    summary: summarize(rows),
  };
}

/** Count the verdicts. */
export function summarize(rows: CallReconciliation[]): ReconciliationSummary {
  const summary: ReconciliationSummary = {
    reconciled: 0,
    not_charged: 0,
    short: 0,
    unknown: 0,
    mismatch: 0,
    total: rows.length,
  };
  for (const row of rows) summary[row.status]++;
  return summary;
}

/** Reconcile ONE call. */
export async function reconcileCall(
  callId: string,
  client?: PoolClient,
): Promise<CallReconciliation | null> {
  const rows = await query<ReconciliationRow>(
    `${RECONCILIATION_SELECT} WHERE c.id = $1::uuid`,
    [callId],
    client,
  );
  if (rows.length === 0) return null;
  return judgeCall(rows[0]);
}

/**
 * Every pot: does the ledger sum equal the balance the screen shows?
 *
 * This is the "the numbers add up" half of the D7 gate, checked per pot:
 *
 *   * `ledger_sum_cents`  — `SUM(amount_cents)` over the pot
 *   * `displayed_balance_cents` — the `running_balance` of its LAST row
 *   * `mismatched_rows` — rows whose `running_balance` disagrees with the
 *     authoritative window sum (the 0087 re-stitch's job)
 *
 * A pot is ok when the sum and the displayed balance agree AND no row is
 * stitched wrong.
 *
 * THE POT KEY IS THE AUTHORITATIVE ONE (migration 0087/0088): one pot per
 * AGENT (`agent_id` when present), one per AGENCY (`agent_id IS NULL`). The
 * `agency_id` on an agent row is bookkeeping, NOT part of the balance
 * identity — AG-0022's rows genuinely span two agencies and still show ONE
 * balance. Grouping by `(agency_id, agent_id)` would split that pot in two
 * and make both halves look wrong.
 */
export async function reconcilePots(client?: PoolClient): Promise<PotReconciliation[]> {
  const rows = await query<{
    pot_key: string;
    agency_id: string;
    agency_name: string | null;
    agent_id: string | null;
    agent_code: string | null;
    agent_name: string | null;
    ledger_sum_cents: string;
    displayed_balance_cents: string;
    mismatched_rows: string;
    rows: string;
  }>(
    `WITH entries AS (
       SELECT w.*,
              CASE WHEN w.agent_id IS NOT NULL THEN 'agent:' || w.agent_id::text
                   ELSE 'agency:' || w.agency_id::text
              END AS pot_key
         FROM app.wallet_entries w
     ),
     pot_totals AS (
       SELECT pot_key,
              SUM(amount_cents) AS ledger_sum_cents,
              COUNT(*) AS rows
         FROM entries
        GROUP BY pot_key
     ),
     pot_displayed AS (
       SELECT DISTINCT ON (pot_key)
              pot_key, agency_id, agent_id, running_balance
         FROM entries
        ORDER BY pot_key, created_at DESC, id DESC
     ),
     pot_stitch AS (
       SELECT pot_key,
              COUNT(*) FILTER (WHERE running_balance <> window_sum) AS mismatched_rows
         FROM (
           SELECT pot_key,
                  running_balance,
                  SUM(amount_cents) OVER (
                    PARTITION BY pot_key
                    ORDER BY created_at, id
                    ROWS UNBOUNDED PRECEDING
                  ) AS window_sum
             FROM entries
         ) stitched
        GROUP BY pot_key
     )
     SELECT p.pot_key,
            d.agency_id::text AS agency_id,
            ag.name AS agency_name,
            d.agent_id::text AS agent_id,
            a.display_code AS agent_code,
            COALESCE(u.name, u2.name, '') AS agent_name,
            p.ledger_sum_cents,
            COALESCE(d.running_balance, 0) AS displayed_balance_cents,
            COALESCE(s.mismatched_rows, 0) AS mismatched_rows,
            p.rows
       FROM pot_totals p
       JOIN pot_displayed d ON d.pot_key = p.pot_key
       LEFT JOIN pot_stitch s ON s.pot_key = p.pot_key
       LEFT JOIN app.agencies ag ON ag.id = d.agency_id
       LEFT JOIN app.agents a ON a.id = d.agent_id
       LEFT JOIN app.memberships m ON m.id = a.membership_id
       LEFT JOIN "user" u ON u.id = m.user_id
       LEFT JOIN "user" u2 ON u2.id = a.user_id
      ORDER BY ag.name NULLS LAST, a.display_code NULLS LAST`,
    [],
    client,
  );

  return rows.map((r) => {
    const ledgerSum = parseInt(r.ledger_sum_cents, 10);
    const displayed = parseInt(r.displayed_balance_cents, 10);
    const mismatched = parseInt(r.mismatched_rows, 10);
    return {
      agency_id: r.agency_id,
      agency_name: r.agency_name,
      agent_id: r.agent_id,
      agent_code: r.agent_code,
      agent_name: r.agent_name,
      ledger_sum_cents: ledgerSum,
      displayed_balance_cents: displayed,
      mismatched_rows: mismatched,
      rows: parseInt(r.rows, 10),
      ok: ledgerSum === displayed && mismatched === 0,
    };
  });
}
