import {
  identityReadForStatus,
  identityVerificationEnabled,
  type IdentitySetupStatus,
  type IdentityVerificationRead,
  type IdentityVerificationReason,
  type IdentityVerificationState,
} from "@/domain/identity-verification";
import { createDiditProvider } from "@/domain/providers/didit";
import {
  findLatestVerificationStatusForAgent,
  insertPendingVerification,
} from "@/server/repositories/identity-verifications";
import {
  getIdentityVerificationRuntime,
  readIdentityVerificationSettingState,
  type IdentityVerificationRuntime,
} from "@/server/services/identity-verification-settings";

/**
 * G1 — the canonical identity-verification service.
 *
 * THE ONE CROSS-PHASE SEAM (docs/plans/PLAN_E4_AGENT_360_2026-12-18.md §5):
 * `readIdentityVerificationForAgent(agentId)` is the single function E4
 * imports. It returns the typed verdict read and NOTHING else — no document,
 * image, raw PII, provider payload, decision JSON, workflow id, session id
 * or identity IP.
 *
 * Also here:
 *  - `resolveIdentityGoLiveGate()` — the ON + require go-live blocker, which
 *    fails OPEN (and logs) on a provider/read error;
 *  - `startIdentityVerificationSession()` — the Didit session call used by
 *    `POST /api/v1/me/identity/session`.
 */

export type {
  IdentitySetupStatus,
  IdentityVerificationRead,
  IdentityVerificationReason,
  IdentityVerificationState,
};

/** PostgreSQL undefined_table — the 0083 table has not been applied yet. */
function isMissingIdentityTableError(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "42P01";
}

/**
 * Read the identity verdict for ONE agent.
 *
 * The exact E4 state matrix:
 *   flag OFF (env flag off OR the stored toggle off) → not_configured / verification_disabled
 *   flag ON, table absent                            → not_configured / schema_missing
 *   flag ON, no row                                  → not_yet_verified / no_record
 *   latest row pending / review / approved / declined / expired → mapped one-for-one
 *   unexpected read failure                          → unavailable / read_error
 *   status outside the closed vocabulary             → unavailable / unknown_status
 *
 * Flag OFF wins: an old approved row is preserved but never presented as the
 * current configuration.
 */
export async function readIdentityVerificationForAgent(
  agentId: string,
): Promise<IdentityVerificationRead> {
  if (!identityVerificationEnabled()) {
    return { state: "not_configured", reason: "verification_disabled", decided_at: null };
  }

  let settingEnabled: boolean;
  try {
    const settings = await readIdentityVerificationSettingState();
    settingEnabled = settings.enabled;
  } catch {
    // An unexpected settings read failure is NOT "not configured".
    return { state: "unavailable", reason: "read_error", decided_at: null };
  }

  if (!settingEnabled) {
    return { state: "not_configured", reason: "verification_disabled", decided_at: null };
  }

  return readVerdictForAgent(agentId);
}

/** The verdict read once the effective flag is known to be ON. */
async function readVerdictForAgent(agentId: string): Promise<IdentityVerificationRead> {
  try {
    const row = await findLatestVerificationStatusForAgent(agentId);
    if (!row) {
      return { state: "not_yet_verified", reason: "no_record", decided_at: null };
    }
    return identityReadForStatus(row.status, row.decided_at);
  } catch (error) {
    if (isMissingIdentityTableError(error)) {
      return { state: "not_configured", reason: "schema_missing", decided_at: null };
    }
    return { state: "unavailable", reason: "read_error", decided_at: null };
  }
}

/** The blocker shown on the go-live checklist and the availability gate. */
export const IDENTITY_VERIFICATION_BLOCKER =
  "identity verification approval (your identity must be verified before going live)";

export interface IdentityGoLiveGate {
  /** What the setup checklist reports as `identity_status`. */
  status: IdentitySetupStatus;
  /** The go-live blocker, or null when clear (or when the gate fails open). */
  blocker: string | null;
}

/**
 * The go-live gate.
 *
 *  - effective flag OFF  → `not_required`, no blocker (today's behaviour);
 *  - flag ON, require OFF → the real status, no blocker;
 *  - flag ON + require   → blocked until `approved`;
 *  - a provider/read error, a missing table or an unknown status FAILS OPEN
 *    and logs — a provider outage is not evidence of fraud.
 */
export async function resolveIdentityGoLiveGate(agentId: string): Promise<IdentityGoLiveGate> {
  if (!identityVerificationEnabled()) {
    return { status: "not_required", blocker: null };
  }

  let settings;
  try {
    settings = await readIdentityVerificationSettingState();
  } catch (error) {
    console.warn(
      "[identity-verification] settings read failed — go-live gate fails open:",
      String(error).slice(0, 200),
    );
    return { status: "unavailable", blocker: null };
  }

  if (!settings.enabled) {
    return { status: "not_required", blocker: null };
  }

  const read = await readVerdictForAgent(agentId);
  if (!settings.require_before_go_live) {
    return { status: read.state, blocker: null };
  }

  if (read.state === "approved") {
    return { status: "approved", blocker: null };
  }

  if (read.state === "unavailable" || read.state === "not_configured") {
    // A read failure / missing schema / unknown status must never lock an
    // agent out — that would make a provider outage look like fraud.
    console.warn(
      `[identity-verification] go-live gate fails open (${read.state}/${read.reason})`,
    );
    return { status: read.state, blocker: null };
  }

  return { status: read.state, blocker: IDENTITY_VERIFICATION_BLOCKER };
}

export type StartIdentitySessionOutcome =
  | { status: "disabled" }
  | { status: "not_configured" }
  | { status: "started"; url: string; sessionId: string };

/**
 * Create a Didit verification session for ONE agent and store the PENDING row.
 *
 * OFF → no provider call at all. A missing API key / workflow id is a
 * controlled `not_configured` (no traffic). Only the redirect URL is handed
 * back — the API key never leaves the server.
 */
export async function startIdentityVerificationSession(input: {
  agentId: string;
  agencyId: string | null;
  userId: string;
  callbackUrl: string;
  ip: string | null;
  /** An already-resolved runtime, so the route does not read settings twice. */
  runtime?: IdentityVerificationRuntime;
}): Promise<StartIdentitySessionOutcome> {
  if (!identityVerificationEnabled()) return { status: "disabled" };

  const runtime = input.runtime ?? (await getIdentityVerificationRuntime());
  if (!runtime.enabled) return { status: "disabled" };
  if (!runtime.apiKey || !runtime.workflowId) return { status: "not_configured" };

  const provider = createDiditProvider({
    apiKey: runtime.apiKey,
    workflowId: runtime.workflowId,
  });
  if (!provider.configured()) return { status: "not_configured" };

  const session = await provider.createSession({
    vendorData: input.userId,
    callback: input.callbackUrl,
  });

  await insertPendingVerification({
    userId: input.userId,
    agentId: input.agentId,
    agencyId: input.agencyId,
    sessionId: session.sessionId,
    workflowId: runtime.workflowId,
    ip: input.ip,
  });

  return { status: "started", url: session.url, sessionId: session.sessionId };
}
