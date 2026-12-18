/**
 * D6 slice 2 — fee auto-charge rollout configuration and pure contracts.
 *
 * This is the ONLY module allowed to read the D6 runtime environment. Both
 * flags default OFF and fail closed: only the exact values `true` and `1`
 * enable a flag. Every other value (including `yes`, `TRUE ` and garbage)
 * is OFF.
 */

/** Environment variable that enables the canonical agent-wallet debit. */
export const FEE_AGENT_WALLET_DEBIT_ENV = "FEE_AGENT_WALLET_DEBIT_ENABLED";

/** Environment variable that enables fee auto-charge discovery/enqueueing. */
export const FEE_AUTOCHARGE_SWEEP_ENV = "FEE_AUTOCHARGE_SWEEP_ENABLED";

/** Environment variable that overrides the hourly sweep cron. */
export const FEE_AUTOCHARGE_SWEEP_CRON_ENV = "FEE_AUTOCHARGE_SWEEP_CRON";

/** Environment variable that overrides the bounded pg-boss retry count. */
export const FEE_AUTOCHARGE_RETRY_LIMIT_ENV = "FEE_AUTOCHARGE_RETRY_LIMIT";

/** Environment variable that overrides the pg-boss retry delay in seconds. */
export const FEE_AUTOCHARGE_RETRY_DELAY_SECONDS_ENV =
  "FEE_AUTOCHARGE_RETRY_DELAY_SECONDS";

/** Environment variable that overrides the keyset discovery page size. */
export const FEE_AUTOCHARGE_PAGE_SIZE_ENV = "FEE_AUTOCHARGE_PAGE_SIZE";

/** The queue that runs one fee charge per job. */
export const FEE_AUTOCHARGE_QUEUE = "charge-agent-fee";

/** The queue that discovers due fees and enqueues one charge job per fee. */
export const FEE_AUTOCHARGE_SWEEP_QUEUE = "sweep-fee-autocharge";

/** The audit action written by the canonical fee writer. */
export const FEE_AUTOCHARGE_AUDIT_ACTION = "agent_fee_charge";

/** Default hourly discovery cadence (minute five of every hour). */
export const FEE_AUTOCHARGE_DEFAULT_SWEEP_CRON = "5 * * * *";

/** One initial attempt plus at most three retries. */
export const FEE_AUTOCHARGE_DEFAULT_RETRY_LIMIT = 3;

/** Delay between bounded retries. */
export const FEE_AUTOCHARGE_DEFAULT_RETRY_DELAY_SECONDS = 60;

/** Keyset discovery page size; this is not a total-work cap. */
export const FEE_AUTOCHARGE_DEFAULT_PAGE_SIZE = 500;

/**
 * Parse a D6 boolean flag. Only `true` and `1` are ON.
 *
 * The comparison is deliberately exact: no trimming, lower-casing or
 * truthiness coercion is allowed. A malformed rollout value must fail
 * closed.
 */
export function parseFeeAutochargeFlag(value: string | undefined | null): boolean {
  return value === "true" || value === "1";
}

/** True only when the canonical agent-wallet debit is explicitly enabled. */
export function feeAgentWalletDebitEnabled(): boolean {
  return parseFeeAutochargeFlag(process.env[FEE_AGENT_WALLET_DEBIT_ENV]);
}

/** True only when fee auto-charge discovery is explicitly enabled. */
export function feeAutochargeSweepEnabled(): boolean {
  return parseFeeAutochargeFlag(process.env[FEE_AUTOCHARGE_SWEEP_ENV]);
}

function positiveIntegerOrDefault(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export interface FeeAutochargeConfig {
  /** Enables the canonical debit itself. */
  walletDebitEnabled: boolean;
  /** Enables discovery/enqueueing. It never enables a debit by itself. */
  sweepEnabled: boolean;
  /** Hourly discovery cadence. */
  sweepCron: string;
  /** Maximum pg-boss retries after the initial attempt. */
  retryLimit: number;
  /** Delay between retries, in seconds. */
  retryDelaySeconds: number;
  /** Keyset discovery page size. */
  pageSize: number;
}

/**
 * Read the complete D6 runtime configuration from the one central place.
 *
 * Invalid numeric overrides fall back to the documented defaults. Invalid
 * booleans are OFF. The cron override is used only when it is non-empty.
 */
export function feeAutochargeConfig(): FeeAutochargeConfig {
  const cron = process.env[FEE_AUTOCHARGE_SWEEP_CRON_ENV];
  return {
    walletDebitEnabled: feeAgentWalletDebitEnabled(),
    sweepEnabled: feeAutochargeSweepEnabled(),
    sweepCron: cron && cron.trim() ? cron : FEE_AUTOCHARGE_DEFAULT_SWEEP_CRON,
    retryLimit: positiveIntegerOrDefault(
      process.env[FEE_AUTOCHARGE_RETRY_LIMIT_ENV],
      FEE_AUTOCHARGE_DEFAULT_RETRY_LIMIT,
    ),
    retryDelaySeconds: positiveIntegerOrDefault(
      process.env[FEE_AUTOCHARGE_RETRY_DELAY_SECONDS_ENV],
      FEE_AUTOCHARGE_DEFAULT_RETRY_DELAY_SECONDS,
    ),
    pageSize: positiveIntegerOrDefault(
      process.env[FEE_AUTOCHARGE_PAGE_SIZE_ENV],
      FEE_AUTOCHARGE_DEFAULT_PAGE_SIZE,
    ),
  };
}

/** Which caller asked the canonical writer to charge a fee. */
export type FeeChargeSource = "manual" | "sweep";

/**
 * Every business outcome the canonical writer can return.
 *
 * `not_pending` is reserved for a fee whose state is not chargeable while it
 * still has no ledger proof. A terminal `charged` row without its ledger key
 * is the distinct `inconsistent_state` outcome.
 */
export type FeeChargeOutcome =
  | "charged"
  | "already_charged"
  | "not_found"
  | "not_pending"
  | "consent_required"
  | "policy_not_active"
  | "revoked"
  | "insufficient_funds"
  | "inconsistent_state"
  | "agency_changed"
  | "fee_charging_disabled";

/** Build the one deterministic wallet key for a fee. */
export function agentFeeIdempotencyKey(feeId: string): string {
  return `agent_fee_${feeId}`;
}
