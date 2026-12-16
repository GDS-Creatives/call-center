import { describe, it, expect } from "vitest";
import {
  judgeCall,
  summarize,
  chargeCentsFor,
  LEGACY_UNQUALIFIED_CHARGE_CENTS,
  type ReconciliationRow,
} from "./ledger-reconciliation";

/**
 * The judge's input. Every test states the whole shape, so a change to the
 * rules shows up here as a changed verdict rather than as a silently
 * different number.
 */
function row(over: Partial<ReconciliationRow> = {}): ReconciliationRow {
  return {
    call_id: "call-1",
    call_code: "CL-0001",
    agency_id: "agency-1",
    agency_name: "Acme Agency",
    agency_code: "AC-0001",
    agent_id: "agent-1",
    agent_code: "AG-0002",
    agent_name: "Jane Doe",
    campaign_id: "campaign-1",
    campaign_name: "Spring Leads",
    campaign_price_cents: 1600,
    effective_bid_cents: 1600,
    // A legacy-era call was never settled by the C7 event, so no amount was
    // persisted on it.
    persisted_buffer_charge_cents: null,
    buffer_seconds: 30,
    caller_reveal_state: "legacy",
    state: "ended",
    started_at: "2026-12-14T10:00:00.000Z",
    connected_at: "2026-12-14T10:00:10.000Z",
    ended_at: "2026-12-14T10:01:10.000Z",
    connected_seconds: 60,
    marketplace: {
      qualified: true,
      revenue_cents: 1600,
      cost_cents: 1000,
      margin_cents: 600,
      reason: null,
    },
    had_subscription: false,
    invoice_id: "invoice-1",
    invoice_total_cents: "4800",
    invoice_status: "paid",
    invoice_created_at: "2026-12-14T10:01:11.000Z",
    parent_agency_id: null,
    parent_agency_name: null,
    parent_agency_code: null,
    parent_commission_cents: "0",
    parent_commission_rows: "0",
    agency_charge_cents: "-4800",
    agency_charge_rows: "1",
    agency_positive_charge_rows: "0",
    wrong_agency_charge_rows: "0",
    agent_charge_cents: "-1600",
    agent_charge_rows: "1",
    agent_pool_charge_cents: "0",
    agent_pool_charge_rows: "0",
    buffer_charge_cents: "0",
    buffer_charge_rows: "0",
    agent_positive_charge_rows: "0",
    wrong_agent_charge_rows: "0",
    agent_balance_before: "5000",
    agent_balance_at_finalize: "5000",
    agent_balance_at_call: "6600",
    agent_rows_after_call: "0",
    payout_cents: "0",
    payout_rows: "0",
    ...over,
  };
}

const codes = (r: { issues: Array<{ code: string }> }) => r.issues.map((i) => i.code);

describe("judgeCall — the rules the money code follows", () => {
  it("accepts a fully paid call where the agent was charged the bid", () => {
    const result = judgeCall(row());
    expect(result.status).toBe("reconciled");
    expect(result.agency_charge_cents_abs).toBe(4800);
    expect(result.agent_charge_cents_abs).toBe(1600);
    expect(result.expected_agent_charge_cents).toBe(1600);
    expect(result.bid_cents).toBe(1600);
  });

  it("calls a short wallet 'short', not a mismatch", () => {
    // The agent had $10.00 and the call was worth $16.00 — the rule charges
    // what the wallet had. That is correct behaviour, not a discrepancy.
    const result = judgeCall(
      row({ agent_balance_before: "1000", agent_charge_cents: "-1000" }),
    );
    expect(result.status).toBe("short");
    expect(codes(result)).toContain("agent_short");
  });

  it("accepts a qualified call where the agent had nothing", () => {
    const result = judgeCall(
      row({
        agent_charge_cents: "0",
        agent_charge_rows: "0",
        agent_balance_before: null,
        agent_balance_at_finalize: "0",
        agent_balance_at_call: "0",
      }),
    );
    expect(result.status).toBe("reconciled");
    expect(result.agent_charge_cents_abs).toBe(0);
  });

  it("rejects an agent charged more than the bid", () => {
    const result = judgeCall(
      row({ agent_charge_cents: "-2000", agent_balance_before: "5000" }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_charge_over_bid");
  });

  it("rejects an agent charged less than the rule says", () => {
    // The agent had $50.00 and the call was worth $16.00 — the agent must
    // have been charged exactly $16.00.
    const result = judgeCall(
      row({ agent_charge_cents: "-1000", agent_balance_before: "5000" }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_charge_mismatch");
  });

  it("rejects a charged agency on a failed invoice", () => {
    const result = judgeCall(row({ invoice_status: "failed" }));
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agency_charged_failed_invoice");
  });

  it("accepts a failed invoice with no charge — the agency had no money", () => {
    const result = judgeCall(
      row({
        invoice_status: "failed",
        agency_charge_cents: "0",
        agency_charge_rows: "0",
      }),
    );
    expect(result.status).toBe("reconciled");
    expect(result.expected_agency_charge_cents).toBe(0);
  });

  it("rejects a paid invoice that was never charged", () => {
    const result = judgeCall(
      row({ agency_charge_cents: "0", agency_charge_rows: "0" }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agency_charge_mismatch");
  });

  it("rejects an agency charge that disagrees with the invoice", () => {
    const result = judgeCall(row({ agency_charge_cents: "-4000" }));
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agency_charge_mismatch");
  });

  it("accepts a disposition payout equal to the invoice, with no charge", () => {
    const result = judgeCall(
      row({
        invoice_total_cents: "4800",
        agency_charge_cents: "0",
        agency_charge_rows: "0",
        payout_cents: "4800",
        payout_rows: "1",
      }),
    );
    expect(result.status).toBe("reconciled");
  });

  it("rejects a call that was both charged and paid out", () => {
    const result = judgeCall(
      row({
        payout_cents: "4800",
        payout_rows: "1",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("charge_and_payout");
  });

  it("rejects a payout that disagrees with the invoice", () => {
    const result = judgeCall(
      row({
        invoice_total_cents: "4800",
        agency_charge_cents: "0",
        agency_charge_rows: "0",
        payout_cents: "5000",
        payout_rows: "1",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("payout_mismatch");
  });

  it("reports a call that was never finalized", () => {
    const result = judgeCall(
      row({
        invoice_id: null,
        invoice_total_cents: null,
        invoice_status: null,
        agency_charge_cents: "0",
        agency_charge_rows: "0",
        agent_charge_cents: "0",
        agent_charge_rows: "0",
        agent_balance_before: null,
        agent_balance_at_finalize: null,
        agent_balance_at_call: "0",
      }),
    );
    expect(result.status).toBe("not_charged");
    expect(codes(result)).toContain("never_finalized");
  });

  it("rejects money that moved for a call that was never invoiced", () => {
    const result = judgeCall(
      row({
        invoice_id: null,
        invoice_total_cents: null,
        invoice_status: null,
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("movement_without_invoice");
  });

  it("rejects an agent charged for a call with no agent assigned", () => {
    const result = judgeCall(row({ agent_id: null }));
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_charged_without_agent");
  });

  it("charges the legacy flat $1 on an unqualified call", () => {
    const result = judgeCall(
      row({
        marketplace: { qualified: false, revenue_cents: null, reason: "unconfigured" },
        agent_charge_cents: `-${LEGACY_UNQUALIFIED_CHARGE_CENTS}`,
        agent_balance_before: "5000",
      }),
    );
    expect(result.status).toBe("reconciled");
    expect(chargeCentsFor(row({ marketplace: { qualified: false } }))).toBe(
      LEGACY_UNQUALIFIED_CHARGE_CENTS,
    );
  });

  it("charges nothing on an unqualified call the agent's plan covered", () => {
    const result = judgeCall(
      row({
        marketplace: { qualified: false, revenue_cents: null, reason: "unconfigured" },
        had_subscription: true,
        agent_charge_cents: "0",
        agent_charge_rows: "0",
        agent_balance_before: null,
        agent_balance_at_call: "5000",
        agent_rows_after_call: "0",
      }),
    );
    // The agent had money, but their plan covered the call, so $0 is right.
    expect(result.status).toBe("reconciled");
    expect(result.expected_agent_charge_cents).toBe(0);
  });

  it("rejects an agent who had money and was not charged", () => {
    // No charge row, the pot held $66.00 when the call ended, and nothing
    // touched the pot afterwards — so the balance at finalize is known and
    // the agent should have been charged.
    const result = judgeCall(
      row({
        agent_charge_cents: "0",
        agent_charge_rows: "0",
        agent_balance_before: null,
        agent_balance_at_call: "6600",
        agent_rows_after_call: "0",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_not_charged_with_balance");
  });

  it("reconstructs the pre-finalize balance even when the pot moved later", () => {
    const result = judgeCall(
      row({
        agent_charge_cents: "0",
        agent_charge_rows: "0",
        agent_balance_before: null,
        agent_balance_at_finalize: "6600",
        agent_balance_at_call: "6600",
        agent_rows_after_call: "2",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_not_charged_with_balance");
    expect(result.status).not.toBe("reconciled");
  });

  it("keeps a genuinely unreconstructable balance out of the reconciled bucket", () => {
    const result = judgeCall(
      row({
        agent_charge_cents: "0",
        agent_charge_rows: "0",
        agent_balance_before: null,
        agent_balance_at_finalize: null,
        agent_balance_at_call: "6600",
        agent_rows_after_call: "2",
      }),
    );
    expect(result.status).toBe("unknown");
    expect(codes(result)).toContain("agent_balance_ambiguous");
    expect(result.status).not.toBe("reconciled");
  });

  it("rejects a positive agency charge as money minted", () => {
    const result = judgeCall(
      row({
        agency_charge_cents: "4800",
        agency_positive_charge_rows: "1",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agency_charge_positive");
  });

  it("rejects offsetting or duplicate agency charge rows by count", () => {
    const result = judgeCall(
      row({
        agency_charge_cents: "-4800",
        agency_charge_rows: "2",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agency_charge_extra_rows");
  });

  it("rejects an agency charge booked against another pot", () => {
    const result = judgeCall(
      row({
        agency_charge_cents: "0",
        agency_charge_rows: "0",
        wrong_agency_charge_rows: "1",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agency_charge_wrong_pot");
  });

  it("rejects a positive agent charge as money minted", () => {
    const result = judgeCall(
      row({
        agent_charge_cents: "1600",
        agent_positive_charge_rows: "1",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_charge_positive");
  });

  it("rejects duplicate agent charge rows by count", () => {
    const result = judgeCall(
      row({
        agent_charge_cents: "-1600",
        agent_charge_rows: "2",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_charge_extra_rows");
  });

  it("rejects an agent charge booked against another agent", () => {
    const result = judgeCall(
      row({
        agent_charge_cents: "0",
        agent_charge_rows: "0",
        wrong_agent_charge_rows: "1",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_charge_wrong_pot");
  });

  it("surfaces a parent-agency commission without comparing it with the invoice", () => {
    const result = judgeCall(
      row({
        agency_charge_cents: "0",
        agency_charge_rows: "0",
        payout_cents: "4800",
        payout_rows: "1",
        parent_agency_id: "parent-agency-1",
        parent_agency_name: "Parent Agency",
        parent_agency_code: "AC-0002",
        parent_commission_cents: "480",
        parent_commission_rows: "1",
      }),
    );
    expect(result.status).toBe("reconciled");
    expect(codes(result)).toContain("parent_agency_commission");
    expect(codes(result)).not.toContain("payout_mismatch");
    expect(result.parent_commission_cents_abs).toBe(480);
  });
});

describe("summarize", () => {
  it("counts the verdicts", () => {
    const rows = [
      judgeCall(row()),
      judgeCall(row({ invoice_id: null, invoice_total_cents: null, invoice_status: null, agency_charge_cents: "0", agency_charge_rows: "0", agent_charge_cents: "0", agent_charge_rows: "0", agent_balance_before: null, agent_balance_at_finalize: null, agent_balance_at_call: "0" })),
      judgeCall(row({ invoice_status: "failed" })),
      judgeCall(row({ agent_charge_cents: "-1000", agent_balance_before: "1000" })),
      judgeCall(row({ agent_charge_cents: "0", agent_charge_rows: "0", agent_balance_before: null, agent_balance_at_finalize: null })),
    ];
    const summary = summarize(rows);
    expect(summary.total).toBe(5);
    expect(summary.mismatch).toBe(1);
    expect(summary.short).toBe(1);
    expect(summary.not_charged).toBe(1);
    expect(summary.unknown).toBe(1);
    expect(summary.reconciled).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Phase C7 — the judge is REGIME-AWARE. The history must never be judged by
// the wrong rules: a pre-C7 call keeps the old partial-charge rules, and a
// C7 call is judged by the atomic reveal+deduction rules.
// ---------------------------------------------------------------------------

describe("the judge is regime-aware (Phase C7)", () => {
  /** A call settled by the C7 buffer-crossing event. */
  function c7Row(over: Partial<ReconciliationRow> = {}): ReconciliationRow {
    return row({
      caller_reveal_state: "charged",
      buffer_charge_cents: "-1600",
      buffer_charge_rows: "1",
      ...over,
    });
  }

  it("applies the QUALIFIED_ERA rules to a pre-C7 call", () => {
    const result = judgeCall(row());
    expect(result.regime).toBe("qualified_era");
    expect(result.status).toBe("reconciled");
  });

  it("applies the C7 rules to a charged call: the FULL price, never a partial charge", () => {
    const result = judgeCall(c7Row());
    expect(result.regime).toBe("c7");
    expect(result.reveal_state).toBe("charged");
    expect(result.expected_agent_charge_cents).toBe(1600);
    expect(result.status).toBe("reconciled");
  });

  it("charges the campaign's per-call price even when the call did NOT qualify", () => {
    // Qualification decides the agency's payout, not the agent's price.
    const result = judgeCall(
      c7Row({
        marketplace: { qualified: false, revenue_cents: 0, cost_cents: null, margin_cents: null, reason: "below_min_connected" },
        agent_charge_cents: "-1600",
        buffer_charge_cents: "-1600",
      }),
    );
    expect(result.expected_agent_charge_cents).toBe(1600);
    expect(result.status).toBe("reconciled");
  });

  it("uses the bid override's price when the campaign has one", () => {
    const result = judgeCall(c7Row({ effective_bid_cents: 2500, agent_charge_cents: "-2500", buffer_charge_cents: "-2500" }));
    expect(result.expected_agent_charge_cents).toBe(2500);
    expect(result.status).toBe("reconciled");
  });

  it("flags a C7 charge that is LESS than the full price — no partial charges", () => {
    const result = judgeCall(c7Row({ agent_charge_cents: "-800", buffer_charge_cents: "-800" }));
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_charge_mismatch");
  });

  it("flags a C7 charge with no verdict row (the reveal and the payment must be one event)", () => {
    const result = judgeCall(c7Row({ buffer_charge_rows: "0", buffer_charge_cents: "0" }));
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_charge_without_verdict");
  });

  it("treats a BLOCKED reveal as correct — the wallet was short and that is the contract", () => {
    const result = judgeCall(
      c7Row({
        caller_reveal_state: "blocked",
        buffer_charge_cents: "0",
        buffer_charge_rows: "0",
        agent_charge_cents: "0",
        agent_charge_rows: "0",
      }),
    );
    expect(result.regime).toBe("c7");
    // The agency was billed normally; the agent's wallet was short, so the
    // reveal was blocked and no agent money moved. That matches the rules.
    expect(result.status).toBe("reconciled");
    expect(codes(result)).toContain("reveal_blocked");
    expect(codes(result)).not.toContain("agent_charge_missing_rows");
  });

  it("reports a blocked reveal as not_charged when nothing moved at all", () => {
    const result = judgeCall(
      c7Row({
        caller_reveal_state: "blocked",
        buffer_charge_cents: "0",
        buffer_charge_rows: "0",
        agent_charge_cents: "0",
        agent_charge_rows: "0",
        agency_charge_cents: "0",
        agency_charge_rows: "0",
        invoice_total_cents: "0",
      }),
    );
    expect(result.status).toBe("not_charged");
    expect(codes(result)).toContain("reveal_blocked");
  });

  it("treats a FREE reveal as correct — a plan covered the call", () => {
    const result = judgeCall(
      c7Row({
        caller_reveal_state: "free",
        buffer_charge_cents: "0",
        buffer_charge_rows: "0",
        agent_charge_cents: "0",
        agent_charge_rows: "0",
      }),
    );
    expect(result.status).toBe("reconciled");
    expect(codes(result)).toContain("reveal_free");
  });

  it("treats a NOT_CROSSED reveal as correct — the call ended before the buffer", () => {
    const result = judgeCall(
      c7Row({
        caller_reveal_state: "not_crossed",
        buffer_charge_cents: "0",
        buffer_charge_rows: "0",
        agent_charge_cents: "0",
        agent_charge_rows: "0",
      }),
    );
    expect(result.status).toBe("reconciled");
    expect(codes(result)).toContain("reveal_not_crossed");
  });

  it("flags money that moved for a reveal that was BLOCKED", () => {
    const result = judgeCall(
      c7Row({
        caller_reveal_state: "blocked",
        buffer_charge_cents: "-1600",
        buffer_charge_rows: "1",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_charge_extra_rows");
  });

  it("never reports a C7 partial charge as `short` — a short wallet BLOCKS the reveal", () => {
    const result = judgeCall(c7Row({ agent_charge_cents: "-800", buffer_charge_cents: "-800" }));
    expect(result.status).not.toBe("short");
  });

  it("judges a deploy-window call (legacy charge, pending verdict) with the old rules", () => {
    const result = judgeCall(row({ caller_reveal_state: "pending", buffer_charge_cents: "0", buffer_charge_rows: "0" }));
    expect(result.regime).toBe("qualified_era");
    expect(result.status).toBe("reconciled");
  });

  it("judges an unsettled C7 call (pending verdict, no charge) as settled-nothing-yet", () => {
    const result = judgeCall(
      row({
        caller_reveal_state: "pending",
        buffer_charge_cents: "0",
        buffer_charge_rows: "0",
        agent_charge_cents: "0",
        agent_charge_rows: "0",
        agent_balance_before: null,
        agent_balance_at_finalize: null,
      }),
    );
    expect(result.regime).toBe("c7");
    expect(result.status).toBe("reconciled");
    expect(codes(result)).toContain("reveal_pending");
    // The agency was billed; the agent's event has not settled yet.
    expect(codes(result)).not.toContain("agent_charge_missing_rows");
  });

  it("accepts a C7 charge on a LIVE call (no invoice yet — the charge happens first)", () => {
    // The buffer crossing happens while the call is still live; the invoice
    // is written when the call ends. So a charged call with no invoice is
    // NOT "money moved for a call that was never invoiced".
    const result = judgeCall(
      c7Row({
        invoice_id: null,
        invoice_total_cents: null,
        invoice_status: null,
        agency_charge_cents: "0",
        agency_charge_rows: "0",
        agent_balance_before: null,
        agent_balance_at_finalize: null,
      }),
    );
    expect(result.regime).toBe("c7");
    expect(result.status).toBe("reconciled");
    expect(codes(result)).not.toContain("movement_without_invoice");
    expect(codes(result)).not.toContain("agent_charge_extra_rows");
    expect(result.expected_agent_charge_cents).toBe(1600);
  });

  it("still flags a charge on a LIVE call that the C7 event did not write", () => {
    // A legacy-style charge on a call with no invoice is unexplained money.
    const result = judgeCall(
      c7Row({
        invoice_id: null,
        invoice_total_cents: null,
        invoice_status: null,
        agency_charge_cents: "0",
        agency_charge_rows: "0",
        buffer_charge_cents: "0",
        buffer_charge_rows: "0",
        agent_charge_cents: "-1600",
        agent_charge_rows: "1",
        agent_balance_before: null,
        agent_balance_at_finalize: null,
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("movement_without_invoice");
  });

  it("flags a C7 charge whose row does not carry the full price", () => {
    const result = judgeCall(
      c7Row({
        agent_charge_cents: "-1600",
        agent_charge_rows: "1",
        buffer_charge_cents: "-800",
        buffer_charge_rows: "1",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_charge_mismatch");
  });
});

// ---------------------------------------------------------------------------
// The history spans THREE eras. A call settled before 2026-10-15 followed the
// `subscription_era` rules (a subscription COVERED the call — no wallet
// charge); from 2026-10-15 the `qualified_era` rules applied (a qualified
// call is charged the bid even with a subscription).
// ---------------------------------------------------------------------------

describe("the judge knows which era settled the call", () => {
  /** A call finalized BEFORE the Oct-15 rule change. */
  function subscriptionEraRow(over: Partial<ReconciliationRow> = {}): ReconciliationRow {
    return row({
      invoice_created_at: "2026-10-04T03:00:00.000Z",
      ended_at: "2026-10-04T02:58:00.000Z",
      ...over,
    });
  }

  it("applies the subscription_era rules to a call finalized before Oct 15", () => {
    const result = judgeCall(subscriptionEraRow());
    expect(result.regime).toBe("subscription_era");
  });

  it("a QUALIFIED call with a subscription was NOT charged before Oct 15 (the plan covered it)", () => {
    const result = judgeCall(
      subscriptionEraRow({
        had_subscription: true,
        agent_charge_cents: "0",
        agent_charge_rows: "0",
        agent_balance_before: null,
        agent_balance_at_finalize: "25000",
      }),
    );
    expect(result.regime).toBe("subscription_era");
    expect(result.expected_agent_charge_cents).toBe(0);
    expect(result.status).toBe("reconciled");
    expect(codes(result)).not.toContain("agent_not_charged_with_balance");
  });

  it("the SAME call after Oct 15 WAS charged the bid, subscription or not", () => {
    const result = judgeCall(
      row({
        had_subscription: true,
        agent_charge_cents: "-1600",
        agent_charge_rows: "1",
        agent_balance_before: "25000",
      }),
    );
    expect(result.regime).toBe("qualified_era");
    expect(result.expected_agent_charge_cents).toBe(1600);
    expect(result.status).toBe("reconciled");
  });

  it("flags a missing charge in the qualified_era (the agent had money and a qualified call)", () => {
    const result = judgeCall(
      row({
        had_subscription: true,
        agent_charge_cents: "0",
        agent_charge_rows: "0",
        agent_balance_before: null,
        agent_balance_at_finalize: "25000",
      }),
    );
    expect(result.regime).toBe("qualified_era");
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_not_charged_with_balance");
  });

  it("flags a charge in the subscription_era that the plan already covered", () => {
    const result = judgeCall(
      subscriptionEraRow({
        had_subscription: true,
        agent_charge_cents: "-1600",
        agent_charge_rows: "1",
        agent_balance_before: "25000",
      }),
    );
    expect(result.regime).toBe("subscription_era");
    expect(result.status).toBe("mismatch");
  });

  it("a FAILED invoice does NOT excuse a missing agent charge in the old eras", () => {
    // The agent charge ran BEFORE the agency's balance gate, so the agent
    // was charged even when the buyer's invoice failed.
    const result = judgeCall(
      row({
        invoice_status: "failed",
        had_subscription: true,
        agent_charge_cents: "0",
        agent_charge_rows: "0",
        agent_balance_before: null,
        agent_balance_at_finalize: "25000",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_not_charged_with_balance");
  });
});

// ---------------------------------------------------------------------------
// The Phase D money review. The judge must use the facts that CANNOT change
// after the money moved, and it must accept the historical shapes the old
// writer really produced.
// ---------------------------------------------------------------------------

describe("the judge uses the immutable facts (Phase D review)", () => {
  /** A call settled by the C7 buffer-crossing event. */
  function c7Row(over: Partial<ReconciliationRow> = {}): ReconciliationRow {
    return row({
      caller_reveal_state: "charged",
      buffer_charge_cents: "-1600",
      buffer_charge_rows: "1",
      ...over,
    });
  }

  it("judges a C7 charge by the PERSISTED amount, not by today's price", () => {
    // The campaign price was RAISED after the call was charged. The price the
    // agent actually paid is the one persisted on the call, so the call still
    // reconciles — a mutable price must never create a false mismatch.
    const raised = judgeCall(
      c7Row({
        persisted_buffer_charge_cents: 1600,
        effective_bid_cents: 2500,
        agent_charge_cents: "-1600",
        buffer_charge_cents: "-1600",
      }),
    );
    expect(raised.expected_agent_charge_cents).toBe(1600);
    expect(raised.status).toBe("reconciled");

    // The price was LOWERED after the call — the persisted amount still wins.
    const lowered = judgeCall(
      c7Row({
        persisted_buffer_charge_cents: 2500,
        effective_bid_cents: 1600,
        agent_charge_cents: "-2500",
        buffer_charge_cents: "-2500",
      }),
    );
    expect(lowered.expected_agent_charge_cents).toBe(2500);
    expect(lowered.status).toBe("reconciled");
  });

  it("flags a C7 charge that disagrees with the PERSISTED amount", () => {
    // The charge matches today's price but not the price persisted on the
    // call — that is exactly the wrongly-priced charge the persisted amount
    // exists to catch.
    const result = judgeCall(
      c7Row({
        persisted_buffer_charge_cents: 1600,
        effective_bid_cents: 1600,
        agent_charge_cents: "-800",
        buffer_charge_cents: "-800",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_charge_mismatch");
  });

  it("accepts the historical TWO-ROW charge: a personal row plus an agency-pool row", () => {
    // The old writer charged the personal wallet first ($10.00 of a $16.00
    // call) and then the agency-pool allocation took the rest ($6.00). Both
    // rows sit in the agent's pot and their SUM is what the rule charged.
    const result = judgeCall(
      row({
        agent_charge_cents: "-1600",
        agent_charge_rows: "2",
        agent_pool_charge_cents: "-600",
        agent_pool_charge_rows: "1",
        agent_balance_before: "1000",
      }),
    );
    expect(result.status).toBe("reconciled");
    expect(codes(result)).not.toContain("agent_charge_extra_rows");
    expect(codes(result)).not.toContain("agent_charge_mismatch");
    expect(result.agent_charge_cents_abs).toBe(1600);
  });

  it("still allows only ONE row for a C7 charge", () => {
    // The C7 writer writes exactly one row per call — the two-row shape is
    // the OLD writer's, so it is a mismatch under C7.
    const result = judgeCall(
      c7Row({
        agent_charge_cents: "-1600",
        agent_charge_rows: "2",
        agent_pool_charge_cents: "-600",
        agent_pool_charge_rows: "1",
      }),
    );
    expect(result.status).toBe("mismatch");
    expect(codes(result)).toContain("agent_charge_extra_rows");
  });

  it("charges the legacy $1 when a QUALIFIED call has no POSITIVE bid", () => {
    // The historical writer took the bid path only when the price was
    // `!= null && > 0` — a qualified call with a zero (or absent) bid fell
    // through to the flat $1.
    const zeroBid = judgeCall(
      row({
        marketplace: { qualified: true, revenue_cents: 0, cost_cents: null, margin_cents: null, reason: null },
        agent_charge_cents: "-100",
      }),
    );
    expect(zeroBid.expected_agent_charge_cents).toBe(LEGACY_UNQUALIFIED_CHARGE_CENTS);
    expect(zeroBid.status).toBe("reconciled");
    expect(
      chargeCentsFor(row({ marketplace: { qualified: true, revenue_cents: 0 } })),
    ).toBe(LEGACY_UNQUALIFIED_CHARGE_CENTS);

    const noBid = judgeCall(
      row({
        marketplace: { qualified: true, revenue_cents: null, cost_cents: null, margin_cents: null, reason: null },
        agent_charge_cents: "-100",
      }),
    );
    expect(noBid.expected_agent_charge_cents).toBe(LEGACY_UNQUALIFIED_CHARGE_CENTS);
    expect(noBid.status).toBe("reconciled");
  });
});
