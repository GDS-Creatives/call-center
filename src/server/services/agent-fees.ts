import { feeAgentWalletDebitEnabled } from "@/domain/fee-autocharge";
import { query, transaction } from "@/server/db";
import { agentFees } from "@/server/repositories/agent-fees";
import { sendWeeklyInvoice } from "@/server/services/invoice-delivery";

interface FeeCandidate {
  id: string;
  agency_id: string;
  plan_price_cents: number | null;
  plan_billing_type: string | null;
}

/**
 * Monthly fee generation (client decision 2026-12-26 — per-call only):
 * - Pay-as-you-go/prepaid agents are NOT charged a monthly "Software Access"
 *   platform fee. Their only charge is the per-call wallet charge, so no
 *   monthly fee is generated for them.
 * - Postpaid plan agents (`billing_type = 'postpaid'` with an active plan and
 *   remaining allowance): "Dialer Fee" = plan price (adjustable per plan).
 *   Prepaid plan agents already paid for their plan at checkout and are not
 *   billed again here.
 * Idempotent per (agent, kind, due month) via the unique constraint.
 */
export async function generateMonthlyFees(dueDate: Date = new Date()): Promise<{ generated: number; skipped: number }> {
  const due = dueDate.toISOString().slice(0, 10);

  const rows = await query<FeeCandidate>(
    `SELECT a.id, a.agency_id,
            pl.price_cents AS plan_price_cents,
            pl.billing_type AS plan_billing_type
       FROM app.agents a
       LEFT JOIN LATERAL (
         SELECT p.price_cents, p.billing_type
           FROM app.agent_subscriptions s
           JOIN app.agent_plans p ON p.id = s.plan_id
          WHERE s.agent_id = a.id
            AND s.status = 'active'
            AND (s.end_date IS NULL OR s.end_date > now())
            AND s.calls_used < p.call_allowance
          ORDER BY s.created_at DESC
          LIMIT 1
       ) pl ON true
      WHERE a.agency_id IS NOT NULL
        AND a.deleted_at IS NULL`,
  );

  let generated = 0;
  let skipped = 0;
  for (const a of rows) {
    const isPostpaidPlan = a.plan_billing_type === "postpaid" && a.plan_price_cents != null;
    if (!isPostpaidPlan) { skipped++; continue; }
    const amount = a.plan_price_cents!;
    if (amount <= 0) { skipped++; continue; }
    const row = await agentFees.ensureMonthlyFee({
      agent_id: a.id,
      agency_id: a.agency_id,
      kind: "dialer",
      amount_cents: amount,
      due_date: due,
    });
    if (row) generated++;
    else skipped++;
  }
  return { generated, skipped };
}

/**
 * Weekly invoice generation (client Q6): every Monday, roll all fees due in
 * the last 7 days into ONE pending invoice per agency (call_id NULL), then
 * email it to the agency head + active agents automatically.
 * Idempotent: fees already attached to an invoice are skipped, and invoices
 * already marked sent are never re-emailed (delivery failures retry next run).
 */
export async function generateWeeklyInvoices(sinceDate: Date = new Date(Date.now() - 7 * 86400_000)): Promise<{
  invoices: number;
  feesIncluded: number;
  emailsSent: number;
}> {
  // D6 mutual exclusion: agent-wallet debit mode and the legacy agency
  // weekly invoice must never claim the same fee. While agent-wallet mode
  // is OFF the legacy path below is unchanged. While it is ON this generator
  // claims NO new fee and leaves every existing invoice untouched.
  if (feeAgentWalletDebitEnabled()) {
    return { invoices: 0, feesIncluded: 0, emailsSent: 0 };
  }

  const since = sinceDate.toISOString().slice(0, 10);

  // Claim-first under one transaction: FOR UPDATE SKIP LOCKED means a
  // concurrent scheduler run (or retry) skips rows this run already holds,
  // so the same fees can never land on two invoices. Previously the SELECT
  // ran outside any txn and both runners INSERTed duplicates.
  const claimed = await transaction(async (client) => {
    const locked = await client.query<{ id: string; agency_id: string; amount_cents: number }>(
      `SELECT id, agency_id, amount_cents
        FROM app.agent_fees
       WHERE status = 'pending' AND invoice_id IS NULL AND due_date >= $1
       FOR UPDATE SKIP LOCKED`,
      [since],
    );
    const byAgency = new Map<string, { ids: string[]; total: number }>();
    for (const f of locked.rows) {
      const agg = byAgency.get(f.agency_id) ?? { ids: [], total: 0 };
      agg.ids.push(f.id);
      agg.total += f.amount_cents;
      byAgency.set(f.agency_id, agg);
    }
    const made: { invoiceId: string; feeCount: number }[] = [];
    for (const [agencyId, agg] of byAgency) {
      const invoice = await client.query<{ id: string }>(
        `INSERT INTO app.invoices (agency_id, call_id, total_cents, currency, status)
          VALUES ($1, NULL, $2, 'USD', 'pending')
          RETURNING id`,
        [agencyId, agg.total],
      );
      // Rows are ours (locked + still unclaimed); the IS NULL guard stays as
      // belt-and-braces against anything committed between lock and write.
      await client.query(
        `UPDATE app.agent_fees SET invoice_id = $2, updated_at = now()
          WHERE id = ANY($1::uuid[]) AND invoice_id IS NULL`,
        [agg.ids, invoice.rows[0].id],
      );
      made.push({ invoiceId: invoice.rows[0].id, feeCount: agg.ids.length });
    }
    return made;
  });

  let invoices = 0;
  let feesIncluded = 0;
  let emailsSent = 0;
  for (const { invoiceId, feeCount } of claimed) {
    invoices++;
    feesIncluded += feeCount;
    // Best-effort delivery next to invoice creation: a send failure never
    // rolls back the invoice; the next run retries unsent invoices.
    try {
      const delivery = await sendWeeklyInvoice(invoiceId);
      if (delivery.sent) emailsSent++;
    } catch (e) {
      console.warn(`[agent-fees] invoice delivery threw for ${invoiceId}:`, String(e).slice(0, 200));
    }
  }
  return { invoices, feesIncluded, emailsSent };
}
