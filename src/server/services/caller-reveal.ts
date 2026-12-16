import { decryptSecret } from "@/server/crypto";
import { query } from "@/server/db";
import type { CallRow } from "@/server/repositories/calls";

export interface CallerReveal {
  revealed: boolean;
  caller_number: string | null;
}

export interface CallerRevealOptions {
  /** Platform admins and agency heads bypass the buffer gate. */
  privileged?: boolean;
}

/** Elapsed connected seconds (live calls measured to now). */
export function connectedSecondsOf(call: Pick<CallRow, "connected_at" | "ended_at">, nowMs = Date.now()): number {
  if (!call.connected_at) return 0;
  const endMs = call.ended_at ? new Date(call.ended_at).getTime() : nowMs;
  return Math.max(0, Math.round((endMs - new Date(call.connected_at).getTime()) / 1000));
}

/**
 * Caller-number reveal gate.
 *
 * - privileged (admin/head): reveal the encrypted number immediately;
 * - assigned agent: reveal ONLY when the buffer-crossing event says the
 *   money is settled (Phase C7);
 * - every other viewer: the caller/tenant scope must exclude the row, and
 *   this non-privileged gate remains masked.
 *
 * PHASE C7 — THE REVEAL IS THE RECEIPT
 * -------------------------------------
 * The client's contract (docs/client/CLIENT_DECISIONS_2026-12-10.md §2):
 *
 *   "the 19 dollars will only be deducted from the wallet after the 30
 *    seconds crossed and the caller ID will be revealed"
 *
 *   "Under any circumstances if the client has less balance … then he should
 *    be out of routing"
 *
 *   "A blocked reveal writes no ledger row."
 *
 * So the reveal is no longer a TIME gate — it is the PERSISTED VERDICT of the
 * atomic reveal+deduction event (`app.calls.caller_reveal_state`, migration
 * 0090). The money path writes the verdict; this gate reads it. They read the
 * SAME fact, so they cannot disagree:
 *
 *   charged     — the wallet paid. The reveal opens.
 *   free        — there was nothing to pay. The reveal opens.
 *   pending     — the buffer has not elapsed yet (or the event has not run).
 *                  The number stays masked.
 *   blocked     — the wallet was short. The number stays masked and NO money
 *                  moved.
 *   not_crossed — the call ended before the buffer. The number stays masked.
 *   legacy      — the call predates C7 and was settled by the OLD rule (a
 *                  partial charge at call end), so the OLD time-only rule
 *                  applies to it.
 *
 * A row whose state is missing (`undefined`/`null`) was read before
 * migration 0090 was applied, so it falls back to the legacy time-only rule
 * rather than masking every historical number.
 */
export function callerRevealFor(
  call: Pick<CallRow, "connected_at" | "ended_at" | "caller_number_encrypted" | "caller_reveal_state">,
  bufferSeconds: number,
  options: CallerRevealOptions = {},
  nowMs = Date.now(),
): CallerReveal {
  if (!call.caller_number_encrypted) return { revealed: false, caller_number: null };
  const buffer = Number.isFinite(bufferSeconds) && bufferSeconds > 0 ? bufferSeconds : 0;
  if (!options.privileged) {
    const state = call.caller_reveal_state ?? undefined;
    if (state === "charged" || state === "free") {
      // Settled — the reveal opens.
    } else if (state === "legacy" || state === undefined) {
      // A pre-C7 call (or a row read before migration 0090): the OLD
      // time-only rule applies.
      if (connectedSecondsOf(call, nowMs) <= buffer) {
        return { revealed: false, caller_number: null };
      }
    } else {
      // pending | blocked | not_crossed — the money has not settled, so the
      // number stays masked. A short wallet blocks the reveal outright.
      return { revealed: false, caller_number: null };
    }
  }
  try {
    return { revealed: true, caller_number: decryptSecret(call.caller_number_encrypted) };
  } catch {
    return { revealed: false, caller_number: null };
  }
}

export interface CallerRevealAuditEntry {
  callId: string;
  agencyId: string;
  campaignId: string;
  viewerId: string;
  viewerRole: string;
}

/**
 * Persist reveal audits in the existing app.audit_logs table.
 *
 * Phase E migration 0081 will add the richer app.access_logs table and its
 * admin UI. Until then this existing audit table is the repository's real
 * persistence mechanism. The raw caller number is never included: only the
 * call id, viewer, campaign, role and timestamp are recorded.
 */
export async function recordCallerReveals(entries: CallerRevealAuditEntry[]): Promise<void> {
  if (entries.length === 0) return;

  const payload = entries.map((entry) => ({
    agency_id: entry.agencyId,
    actor_user_id: entry.viewerId,
    target_id: entry.callId,
    campaign_id: entry.campaignId,
    viewer_role: entry.viewerRole,
  }));

  await query(
    `INSERT INTO app.audit_logs
       (agency_id, actor_user_id, action, target_type, target_id, metadata)
     SELECT
       x.agency_id::uuid,
       x.actor_user_id,
       'caller_revealed',
       'call',
       x.target_id,
       jsonb_build_object(
         'campaign_id', x.campaign_id,
         'viewer_role', x.viewer_role,
         'revealed_at', NOW()
       )
     FROM jsonb_to_recordset($1::jsonb) AS x(
       agency_id text,
       actor_user_id text,
       target_id text,
       campaign_id text,
       viewer_role text
     )`,
    [JSON.stringify(payload)],
  );
}
