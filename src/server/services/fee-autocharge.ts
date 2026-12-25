import type { PoolClient } from "pg";
import { isIP } from "node:net";
import {
  FEE_AUTOCHARGE_AUDIT_ACTION,
  agentFeeIdempotencyKey,
  feeAutochargeConfig,
  type FeeChargeOutcome,
  type FeeChargeSource,
} from "@/domain/fee-autocharge";
import { query, transaction } from "@/server/db";
import { agentFees } from "@/server/repositories/agent-fees";
import { walletEntries, type WalletEntryRow } from "@/server/repositories/wallet-entries";
import { feeConsentPolicyState, resolveCurrentFeeConsent } from "@/server/services/fee-consent";
import type { ClientIpSource } from "@/server/rate-limit";

/** Actor evidence for the canonical fee writer. */
export interface FeeChargeActor {
  /** The validated user id, or null for the automatic worker. */
  userId: string | null;
  /** The canonical resolver's address (`unknown` when no address was resolved). */
  ip: string;
  ipSource: ClientIpSource;
  ipTrusted: boolean;
  userAgent: string | null;
}

export interface ChargeAgentFeeInput {
  feeId: string;
  source: FeeChargeSource;
  actor: FeeChargeActor;
}

export interface ChargeAgentFeeResult {
  outcome: FeeChargeOutcome;
  /** Safe, server-owned explanation. It never contains consent text. */
  reason: string;
  feeId: string;
  agencyId?: string;
  agentId?: string;
  amountCents?: number;
  requiredCents?: number;
  availableCents?: number;
  balanceBeforeCents?: number;
  balanceAfterCents?: number;
  walletEntryId?: string | null;
  consentEventId?: string | null;
  policyVersion?: string;
}

function result(
  outcome: FeeChargeOutcome,
  reason: string,
  feeId: string,
  extra: Partial<ChargeAgentFeeResult> = {},
): ChargeAgentFeeResult {
  return { outcome, reason, feeId, ...extra };
}

function safeAuditIp(ip: string | null | undefined): string | null {
  return typeof ip === "string" && isIP(ip) !== 0 ? ip : null;
}

/**
 * Write one fee-charge audit outcome in the caller's transaction.
 *
 * The audit row is part of the money transaction: if it cannot be written,
 * the ledger and the fee projection roll back with it.
 */
async function writeFeeChargeAudit(
  input: {
    feeId: string;
    agencyId: string;
    agentId: string;
    source: FeeChargeSource;
    outcome: FeeChargeOutcome;
    reason: string;
    amountCents: number;
    balanceBeforeCents: number;
    balanceAfterCents: number;
    walletEntryId: string | null;
    consentEventId: string | null;
    policyVersion: string;
    requiredCents?: number;
    availableCents?: number;
    actor: FeeChargeActor;
  },
  client: PoolClient,
): Promise<void> {
  await query(
    `INSERT INTO app.audit_logs
       (agency_id, actor_user_id, action, target_type, target_id, ip_address, user_agent, metadata)
     VALUES (
       $1::uuid, $2, $3, 'agent_fee', $4::text, $5, $6,
       jsonb_build_object(
         'source', $7::text,
         'outcome', $8::text,
         'reason', $9::text,
         'amount_cents', $10::bigint,
         'balance_before_cents', $11::bigint,
         'balance_after_cents', $12::bigint,
         'wallet_entry_id', $13::text,
         'fee_id', $4::text,
         'agent_id', $14::text,
         'consent_event_id', $15::text,
         'policy_version', $16::text,
         'required_cents', $17::bigint,
         'available_cents', $18::bigint,
         'ip_source', $19::text,
         'ip_trusted', $20::boolean
       )
     )`,
    [
      input.agencyId,
      input.actor.userId,
      FEE_AUTOCHARGE_AUDIT_ACTION,
      input.feeId,
      safeAuditIp(input.actor.ip),
      input.actor.userAgent,
      input.source,
      input.outcome,
      input.reason,
      input.amountCents,
      input.balanceBeforeCents,
      input.balanceAfterCents,
      input.walletEntryId,
      input.agentId,
      input.consentEventId,
      input.policyVersion,
      input.requiredCents ?? null,
      input.availableCents ?? null,
      input.actor.ipSource,
      input.actor.ipTrusted === true && safeAuditIp(input.actor.ip) !== null,
    ],
    client,
  );
}

function isExpectedFeeLedger(
  row: WalletEntryRow,
  fee: {
    id: string;
    agency_id: string;
    agent_id: string;
    amount_cents: number;
  },
  idempotencyKey: string,
): boolean {
  const storedAmount = Number(row.amount_cents);
  return (
    row.agency_id === fee.agency_id &&
    row.agent_id === fee.agent_id &&
    storedAmount === -fee.amount_cents &&
    row.type === "charge" &&
    row.currency === "USD" &&
    row.call_id === null &&
    row.provider_reference === `agent-fee:${fee.id}` &&
    row.idempotency_key === idempotencyKey
  );
}

/**
 * The canonical transactional agent-fee debit.
 *
 * Money moves only as one append-only wallet row. The fee status is a
 * projection in the SAME transaction and is never accepted as proof that
 * money moved. The deterministic `agent_fee_<feeId>` key is the anchor.
 *
 * The caller may supply its own transaction client. In that case this
 * service never commits or rolls it back; the owner decides the transaction
 * boundary (the live gate uses one rolled-back transaction).
 */
export async function chargeAgentFee(
  input: ChargeAgentFeeInput,
  client?: PoolClient,
): Promise<ChargeAgentFeeResult> {
  const run = async (c: PoolClient): Promise<ChargeAgentFeeResult> => {
    // 1. The rollout flag is checked before ANY write. Disabled means no fee,
    // invoice, audit or ledger mutation at all.
    if (!feeAutochargeConfig().walletDebitEnabled) {
      return result(
        "fee_charging_disabled",
        "Fee charging is not enabled.",
        input.feeId,
      );
    }

    // 2. Read the fee to learn which wallet locks are required.
    const discovered = await agentFees.findById(input.feeId, c);
    if (!discovered) {
      return result("not_found", "Fee not found.", input.feeId);
    }
    if (!discovered.agency_id) {
      return result(
        "inconsistent_state",
        "The fee has no agency and cannot be charged safely.",
        input.feeId,
      );
    }

    // 3. The ONE global money lock order:
    //    agency-funds advisory -> AGENCY pot -> AGENT pot.
    // The AGENCY pot lock is deliberate even though no agency row is written.
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `agency-funds:${discovered.agency_id}`,
    ]);
    await walletEntries.lockPot(discovered.agency_id, null, c);
    await walletEntries.lockPot(discovered.agency_id, discovered.agent_id, c);

    // 4. Lock and re-read the fee. Everything below is decided from this
    // locked row, never from the unlocked discovery read.
    const fee = await agentFees.lockById(input.feeId, c);
    if (!fee) {
      return result("not_found", "Fee not found.", input.feeId);
    }
    if (!fee.agency_id) {
      return result(
        "inconsistent_state",
        "The fee has no agency and cannot be charged safely.",
        input.feeId,
        { agencyId: undefined, agentId: fee.agent_id },
      );
    }
    if (fee.agency_id !== discovered.agency_id || fee.agent_id !== discovered.agent_id) {
      return result(
        "inconsistent_state",
        "The fee changed while it was being locked and cannot be charged safely.",
        input.feeId,
        { agencyId: fee.agency_id, agentId: fee.agent_id },
      );
    }
    if (!Number.isSafeInteger(fee.amount_cents) || fee.amount_cents <= 0) {
      return result(
        "inconsistent_state",
        "The fee amount is invalid and cannot be charged safely.",
        input.feeId,
        { agencyId: fee.agency_id, agentId: fee.agent_id },
      );
    }

    const agent = await agentFees.findAgentForCharge(fee.agent_id, c);
    if (!agent || agent.deleted_at) {
      return result(
        "inconsistent_state",
        "The agent is unavailable and the fee was not charged.",
        input.feeId,
        { agencyId: fee.agency_id, agentId: fee.agent_id },
      );
    }
    if (!agent.agency_id) {
      return result(
        "inconsistent_state",
        "The agent has no agency and the fee was not charged.",
        input.feeId,
        { agencyId: fee.agency_id, agentId: fee.agent_id },
      );
    }
    if (agent.agency_id !== fee.agency_id) {
      return result(
        "agency_changed",
        "The agent has moved agency since this fee was created.",
        input.feeId,
        { agencyId: fee.agency_id, agentId: fee.agent_id },
      );
    }

    // 5. The idempotency key is checked under the fee-row lock. An exact
    // existing debit is never repeated; a projection gap is repaired only.
    const idempotencyKey = agentFeeIdempotencyKey(fee.id);
    const existing = await walletEntries.findByIdempotencyKey(idempotencyKey, c);
    if (existing) {
      if (!isExpectedFeeLedger(existing, fee, idempotencyKey)) {
        return result(
          "inconsistent_state",
          "The fee wallet key exists with unexpected money details.",
          input.feeId,
          { agencyId: fee.agency_id, agentId: fee.agent_id },
        );
      }
      if (fee.status === "pending") {
        const repaired = await agentFees.markCharged(fee.id, c);
        if (!repaired) {
          throw new Error("Fee projection repair failed after the ledger debit was found");
        }
      }
      return result(
        "already_charged",
        "This fee has already been charged.",
        input.feeId,
        {
          agencyId: fee.agency_id,
          agentId: fee.agent_id,
          amountCents: fee.amount_cents,
          walletEntryId: existing.id,
        },
      );
    }

    // A charged projection without its ledger proof is inconsistent. Other
    // terminal/non-chargeable states (waived, failed) are simply not pending.
    if (fee.status !== "pending") {
      if (fee.status === "charged") {
        return result(
          "inconsistent_state",
          "The fee is marked charged but has no matching wallet debit.",
          input.feeId,
          { agencyId: fee.agency_id, agentId: fee.agent_id },
        );
      }
      return result(
        "not_pending",
        "The fee is not pending and cannot be charged.",
        input.feeId,
        { agencyId: fee.agency_id, agentId: fee.agent_id },
      );
    }

    // 6. Resolve the LIVE CMS policy and current consent in this same
    // transaction, using the canonical fail-closed consent resolver.
    const policy = await feeConsentPolicyState(c);
    if (!policy.active) {
      return result(
        "policy_not_active",
        policy.reason ?? "The Privacy Policy is not active.",
        input.feeId,
        {
          agencyId: fee.agency_id,
          agentId: fee.agent_id,
          amountCents: fee.amount_cents,
          policyVersion: policy.version,
        },
      );
    }
    const consent = await resolveCurrentFeeConsent(fee.agent_id, {
      policy,
      client: c,
    });
    if (!consent.mayCharge) {
      const outcome: FeeChargeOutcome =
        consent.reason === "revoked" ? "revoked" : "consent_required";
      const reason =
        consent.reason === "revoked"
          ? "The agent revoked auto-charge consent."
          : "The agent has not granted auto-charge consent at the current policy version.";
      return result(outcome, reason, input.feeId, {
        agencyId: fee.agency_id,
        agentId: fee.agent_id,
        amountCents: fee.amount_cents,
        consentEventId: consent.event?.id ?? null,
        policyVersion: consent.policyVersion,
      });
    }

    // 7. Read the effective balance only after the AGENT pot lock is held.
    const balanceBefore = await walletEntries.sumByAgent(fee.agent_id, c);

    // 8. No overdraft and no partial debit. The fee remains pending and the
    // only write is the explicit insufficient-funds audit outcome.
    if (balanceBefore < fee.amount_cents) {
      const reason = `The agent wallet has ${balanceBefore} cents available; the fee requires ${fee.amount_cents} cents.`;
      await writeFeeChargeAudit(
        {
          feeId: fee.id,
          agencyId: fee.agency_id,
          agentId: fee.agent_id,
          source: input.source,
          outcome: "insufficient_funds",
          reason,
          amountCents: fee.amount_cents,
          balanceBeforeCents: balanceBefore,
          balanceAfterCents: balanceBefore,
          walletEntryId: null,
          consentEventId: consent.event?.id ?? null,
          policyVersion: consent.policyVersion,
          requiredCents: fee.amount_cents,
          availableCents: balanceBefore,
          actor: input.actor,
        },
        c,
      );
      return result(
        "insufficient_funds",
        reason,
        input.feeId,
        {
          agencyId: fee.agency_id,
          agentId: fee.agent_id,
          amountCents: fee.amount_cents,
          requiredCents: fee.amount_cents,
          availableCents: balanceBefore,
          balanceBeforeCents: balanceBefore,
          balanceAfterCents: balanceBefore,
          walletEntryId: null,
          consentEventId: consent.event?.id ?? null,
          policyVersion: consent.policyVersion,
        },
      );
    }

    // 9-10. Append exactly one full negative debit, then update the locked
    // fee projection. `invoice_id` is never changed.
    const entry = await walletEntries.insertFeeCharge(
      {
        agencyId: fee.agency_id,
        agentId: fee.agent_id,
        amountCents: -fee.amount_cents,
        providerReference: `agent-fee:${fee.id}`,
        idempotencyKey,
      },
      c,
    );
    if (!entry) {
      // The unique key is the final race guard. Reaching this branch means
      // another writer won after our locked read; fail the transaction and
      // let the idempotent retry observe the winning debit.
      throw new Error("Fee debit conflicted with an existing wallet entry");
    }

    const charged = await agentFees.markCharged(fee.id, c);
    if (!charged) {
      throw new Error("Fee projection update failed after the wallet debit was written");
    }

    // 11. The audit evidence is in the SAME transaction as the debit.
    const balanceAfter = balanceBefore - fee.amount_cents;
    await writeFeeChargeAudit(
      {
        feeId: fee.id,
        agencyId: fee.agency_id,
        agentId: fee.agent_id,
        source: input.source,
        outcome: "charged",
        reason: "The fee was charged from the agent wallet.",
        amountCents: fee.amount_cents,
        balanceBeforeCents: balanceBefore,
        balanceAfterCents: balanceAfter,
        walletEntryId: entry.id,
        consentEventId: consent.event?.id ?? null,
        policyVersion: consent.policyVersion,
        actor: input.actor,
      },
      c,
    );

    return result("charged", "The fee was charged from the agent wallet.", input.feeId, {
      agencyId: fee.agency_id,
      agentId: fee.agent_id,
      amountCents: fee.amount_cents,
      requiredCents: fee.amount_cents,
      availableCents: balanceBefore,
      balanceBeforeCents: balanceBefore,
      balanceAfterCents: balanceAfter,
      walletEntryId: entry.id,
      consentEventId: consent.event?.id ?? null,
      policyVersion: consent.policyVersion,
    });
  };

  return client ? run(client) : transaction(run);
}
