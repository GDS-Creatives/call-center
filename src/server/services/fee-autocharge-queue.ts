import type { PgBoss } from "pg-boss";
import {
  FEE_AUTOCHARGE_QUEUE,
  FEE_AUTOCHARGE_SWEEP_QUEUE,
  feeAutochargeConfig,
  type FeeAutochargeConfig,
} from "@/domain/fee-autocharge";
import { agentFees } from "@/server/repositories/agent-fees";
import {
  chargeAgentFee,
  type ChargeAgentFeeResult,
} from "@/server/services/fee-autocharge";

export interface FeeAutochargeJobData {
  feeId: string;
  agentId: string;
  amountCents: number;
}

export interface FeeAutochargeWorkerJob {
  id: string;
  data: unknown;
}

export interface FeeAutochargeJobResult {
  id: string;
  status: "completed" | "failed";
  output: {
    feeId: string;
    agentId: string;
    outcome?: ChargeAgentFeeResult["outcome"] | "transient_error";
    reason?: string;
    retryable?: boolean;
  };
}

export interface FeeAutochargeSweepDependencies {
  boss: Pick<PgBoss, "send">;
  findDue?: typeof agentFees.findDueForAutocharge;
  config?: FeeAutochargeConfig;
  info?: (event: Record<string, unknown>) => void;
  error?: (event: Record<string, unknown>) => void;
}

export interface FeeAutochargeChargeDependencies {
  charge?: typeof chargeAgentFee;
  info?: (event: Record<string, unknown>) => void;
  error?: (event: Record<string, unknown>) => void;
}

function defaultInfo(event: Record<string, unknown>): void {
  console.info(JSON.stringify(event));
}

function defaultError(event: Record<string, unknown>): void {
  console.error(JSON.stringify(event));
}

function safeReason(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/[\r\n]+/g, " ").slice(0, 200);
}

function amountNumber(value: number | string): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

function parseJobData(value: unknown): FeeAutochargeJobData {
  if (!value || typeof value !== "object") {
    throw new Error("Fee auto-charge job data is missing");
  }
  const record = value as Record<string, unknown>;
  if (typeof record.feeId !== "string" || typeof record.agentId !== "string") {
    throw new Error("Fee auto-charge job data is invalid");
  }
  return {
    feeId: record.feeId,
    agentId: record.agentId,
    amountCents: amountNumber(
      typeof record.amountCents === "number" || typeof record.amountCents === "string"
        ? record.amountCents
        : 0,
    ),
  };
}

/**
 * Discover every due pending fee and enqueue ONE charge job per fee.
 *
 * The sweep moves no money. One enqueue failure is logged and the sweep
 * continues; the next hourly sweep can pick that fee up again.
 */
export async function sweepFeeAutocharge(
  dependencies: FeeAutochargeSweepDependencies,
): Promise<{ discovered: number; enqueued: number; failed: number }> {
  const config = dependencies.config ?? feeAutochargeConfig();
  const info = dependencies.info ?? defaultInfo;
  const error = dependencies.error ?? defaultError;

  // Both flags are required. The sweep flag never enables a debit by itself.
  if (!config.walletDebitEnabled || !config.sweepEnabled) {
    return { discovered: 0, enqueued: 0, failed: 0 };
  }

  const findDue = dependencies.findDue ?? agentFees.findDueForAutocharge.bind(agentFees);
  let afterId: string | null = null;
  let discovered = 0;
  let enqueued = 0;
  let failed = 0;

  // Keyset pagination: every due fee is considered, and the page size is not
  // a total-work cap.
  for (;;) {
    const page = await findDue(afterId, config.pageSize);
    discovered += page.length;

    for (const fee of page) {
      const data: FeeAutochargeJobData = {
        feeId: fee.id,
        agentId: fee.agent_id,
        amountCents: amountNumber(fee.amount_cents),
      };
      try {
        await dependencies.boss.send(
          FEE_AUTOCHARGE_QUEUE,
          data,
          {
            retryLimit: config.retryLimit,
            retryDelay: config.retryDelaySeconds,
          },
        );
        enqueued++;
        info({
          event: "fee_autocharge_enqueued",
          feeId: data.feeId,
          agentId: data.agentId,
          outcome: "enqueued",
          amountCents: data.amountCents,
          reason: "queued",
        });
      } catch (enqueueError) {
        failed++;
        error({
          event: "fee_autocharge_failed",
          feeId: data.feeId,
          agentId: data.agentId,
          outcome: "enqueue_failed",
          amountCents: data.amountCents,
          reason: safeReason(enqueueError),
        });
      }
    }

    if (page.length < config.pageSize) break;
    const nextId = page[page.length - 1]?.id;
    if (!nextId || (afterId !== null && nextId <= afterId)) {
      throw new Error("Fee auto-charge discovery cursor did not advance");
    }
    afterId = nextId;
  }

  return { discovered, enqueued, failed };
}

/**
 * Run one per-fee charge job.
 *
 * Business outcomes complete normally and never cause pointless retries.
 * A thrown database/network/unknown error is marked failed so pg-boss can
 * apply the bounded retry policy.
 */
export async function processFeeAutochargeJob(
  job: FeeAutochargeWorkerJob,
  dependencies: FeeAutochargeChargeDependencies = {},
): Promise<FeeAutochargeJobResult> {
  const charge = dependencies.charge ?? chargeAgentFee;
  const info = dependencies.info ?? defaultInfo;
  const error = dependencies.error ?? defaultError;
  let data: FeeAutochargeJobData;
  try {
    data = parseJobData(job.data);
  } catch (parseError) {
    const reason = safeReason(parseError);
    error({
      event: "fee_autocharge_retryable_error",
      feeId: "unknown",
      agentId: "unknown",
      outcome: "transient_error",
      amountCents: 0,
      reason,
    });
    return {
      id: job.id,
      status: "failed",
      output: {
        feeId: "unknown",
        agentId: "unknown",
        outcome: "transient_error",
        reason,
        retryable: true,
      },
    };
  }

  try {
    const outcome = await charge({
      feeId: data.feeId,
      source: "sweep",
      actor: {
        userId: null,
        ip: "unknown",
        ipSource: "unknown",
        ipTrusted: false,
        userAgent: null,
      },
    });

    const successful = outcome.outcome === "charged" || outcome.outcome === "already_charged";
    const event = successful ? "fee_autocharge_completed" : "fee_autocharge_failed";
    const log = successful ? info : error;
    log({
      event,
      feeId: data.feeId,
      agentId: data.agentId,
      outcome: outcome.outcome,
      amountCents: data.amountCents,
      reason: outcome.reason,
    });

    return {
      id: job.id,
      status: "completed",
      output: {
        feeId: data.feeId,
        agentId: data.agentId,
        outcome: outcome.outcome,
        reason: outcome.reason,
      },
    };
  } catch (chargeError) {
    const reason = safeReason(chargeError);
    error({
      event: "fee_autocharge_retryable_error",
      feeId: data.feeId,
      agentId: data.agentId,
      outcome: "transient_error",
      amountCents: data.amountCents,
      reason,
    });
    return {
      id: job.id,
      status: "failed",
      output: {
        feeId: data.feeId,
        agentId: data.agentId,
        outcome: "transient_error",
        reason,
        retryable: true,
      },
    };
  }
}

/** Process one pg-boss batch with per-job result isolation. */
export async function processFeeAutochargeJobs(
  jobs: FeeAutochargeWorkerJob[],
  dependencies: FeeAutochargeChargeDependencies = {},
): Promise<FeeAutochargeJobResult[]> {
  const results: FeeAutochargeJobResult[] = [];
  for (const job of jobs) {
    results.push(await processFeeAutochargeJob(job, dependencies));
  }
  return results;
}

export { FEE_AUTOCHARGE_QUEUE, FEE_AUTOCHARGE_SWEEP_QUEUE };
