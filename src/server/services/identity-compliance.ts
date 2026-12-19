import { AppError } from "@/server/errors";
import { query, transaction } from "@/server/db";
import {
  applyAdminDecision,
  findVerificationForDecision,
  listDeclinedThenRetriedAgentIds,
  listIdentityComplianceQueue as listIdentityComplianceQueueRows,
  listSharedDeviceUserIds,
  listSharedIdentityIpGroups,
} from "@/server/repositories/identity-verifications";

/**
 * G1 — the Compliance queue.
 *
 * A platform-admin queue of PENDING / REVIEW identity verifications. The
 * admin can approve a row, or override it to approved/declined WITH A
 * REASON; every admin decision is written to `app.audit_logs` in the same
 * transaction as the verdict change.
 *
 * Fraud signals are DERIVED AT READ TIME (never stored):
 *   shared_ip            — several agents started a verification from one IP
 *   shared_device        — several login users share one access-log fingerprint
 *   declined_then_retried — a declined verification was followed by a retry
 *
 * A badge is a review lead, not a verdict.
 */

export const IDENTITY_AUDIT_ACTION_APPROVED = "identity_verification_approved";
export const IDENTITY_AUDIT_ACTION_OVERRIDDEN = "identity_verification_overridden";

/** "Several agents" — two can be a household or an office; three is the review threshold. */
export const IDENTITY_FRAUD_MIN_AGENTS = 3;

export type IdentityFraudSignal = "shared_ip" | "shared_device" | "declined_then_retried";

export interface IdentityComplianceQueueItem {
  id: string;
  agent_id: string | null;
  agency_id: string | null;
  status: string;
  ip: string | null;
  created_at: string | null;
  decided_at: string | null;
  agent_name: string | null;
  agent_email: string | null;
  agent_code: string | null;
  agency_name: string | null;
  signals: IdentityFraudSignal[];
}

export class IdentityComplianceError extends AppError {
  constructor(message: string, status: number) {
    super(message, status);
    this.name = "IdentityComplianceError";
  }
}

function toIsoString(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  return String(value);
}

/** List the pending/review queue with the derived fraud-signal badges. */
export async function listIdentityComplianceQueue(
  options: { limit?: number } = {},
): Promise<IdentityComplianceQueueItem[]> {
  const rows = await listIdentityComplianceQueueRows(options.limit ?? 100);

  const [sharedIpGroups, declinedRetryAgentIds] = await Promise.all([
    listSharedIdentityIpGroups(IDENTITY_FRAUD_MIN_AGENTS).catch(() => []),
    listDeclinedThenRetriedAgentIds().catch(() => []),
  ]);
  const sharedIps = new Set(sharedIpGroups.map((group) => group.ip));
  const declinedRetry = new Set(declinedRetryAgentIds);

  const userIds = Array.from(
    new Set(
      rows
        .map((row) => row.effective_user_id)
        .filter((value): value is string => typeof value === "string" && value.length > 0),
    ),
  );
  const sharedDeviceUsers = await listSharedDeviceUserIds(userIds, IDENTITY_FRAUD_MIN_AGENTS).catch(
    () => [] as string[],
  );
  const sharedDevices = new Set(sharedDeviceUsers);

  return rows.map((row) => {
    const signals: IdentityFraudSignal[] = [];
    if (row.ip && sharedIps.has(row.ip)) signals.push("shared_ip");
    if (row.effective_user_id && sharedDevices.has(row.effective_user_id)) {
      signals.push("shared_device");
    }
    if (row.agent_id && declinedRetry.has(row.agent_id)) signals.push("declined_then_retried");
    return {
      id: row.id,
      agent_id: row.agent_id,
      agency_id: row.agency_id,
      status: row.status,
      ip: row.ip,
      created_at: toIsoString(row.created_at),
      decided_at: toIsoString(row.decided_at),
      agent_name: row.agent_name,
      agent_email: row.agent_email,
      agent_code: row.agent_code,
      agency_name: row.agency_name,
      signals,
    };
  });
}

export type IdentityDecisionAction = "approve" | "override";

export interface DecideIdentityVerificationInput {
  id: string;
  action: IdentityDecisionAction;
  /** Required for an override: the status the admin is setting. */
  status?: "approved" | "declined";
  /** Required for an override; optional for an approve. Capped at 500 chars. */
  reason?: string | null;
  actorUserId: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

export interface DecideIdentityVerificationResult {
  id: string;
  agent_id: string | null;
  agency_id: string | null;
  previous_status: string;
  status: string;
  action: IdentityDecisionAction;
  reason: string | null;
}

/**
 * Approve or override one pending/review verification.
 *
 * An OVERRIDE MUST CARRY A REASON — the API refuses without one. The verdict
 * change and the `app.audit_logs` row are written in ONE transaction, so a
 * decision can never exist without its audit entry (and vice versa). Already
 * decided rows are refused (409) — a verdict is never silently rewritten.
 */
export async function decideIdentityVerification(
  input: DecideIdentityVerificationInput,
): Promise<DecideIdentityVerificationResult> {
  if (input.action !== "approve" && input.action !== "override") {
    throw new IdentityComplianceError("Unsupported identity decision action", 400);
  }

  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length > 500) {
    throw new IdentityComplianceError("The reason must be 500 characters or fewer", 400);
  }

  let targetStatus: "approved" | "declined";
  if (input.action === "approve") {
    targetStatus = "approved";
  } else {
    if (input.status !== "approved" && input.status !== "declined") {
      throw new IdentityComplianceError("An override must choose approved or declined", 400);
    }
    if (!reason) {
      throw new IdentityComplianceError(
        "A reason is required to override an identity verification decision",
        400,
      );
    }
    targetStatus = input.status;
  }

  const auditAction =
    input.action === "override"
      ? IDENTITY_AUDIT_ACTION_OVERRIDDEN
      : IDENTITY_AUDIT_ACTION_APPROVED;

  return transaction(async (client) => {
    // The read shares the transaction's client, so the audited
    // `previous_status` is read in the same transaction as the verdict
    // change (never stale from a read taken before BEGIN), and the
    // conditional UPDATE still rejects a concurrent decision with a 409.
    const existing = await findVerificationForDecision(input.id, client);
    if (!existing) {
      throw new IdentityComplianceError("Identity verification not found", 404);
    }
    if (existing.status !== "pending" && existing.status !== "review") {
      throw new IdentityComplianceError("This identity verification has already been decided", 409);
    }

    const updated = await applyAdminDecision(client, {
      id: input.id,
      status: targetStatus,
    });
    if (!updated) {
      throw new IdentityComplianceError(
        "This identity verification has already been decided",
        409,
      );
    }

    await query(
      `INSERT INTO app.audit_logs
         (agency_id, actor_user_id, action, target_type, target_id, ip_address, user_agent, metadata)
       VALUES ($1, $2, $3, 'identity_verification', $4, $5, $6, $7::jsonb)`,
      [
        updated.agency_id,
        input.actorUserId,
        auditAction,
        updated.id,
        input.ip ?? null,
        input.userAgent ?? null,
        JSON.stringify({
          reason: reason || null,
          previous_status: existing.status,
          new_status: updated.status,
          action: input.action,
          agent_id: updated.agent_id,
        }),
      ],
      client,
    );

    return {
      id: updated.id,
      agent_id: updated.agent_id,
      agency_id: updated.agency_id,
      previous_status: existing.status,
      status: updated.status,
      action: input.action,
      reason: reason || null,
    };
  });
}
