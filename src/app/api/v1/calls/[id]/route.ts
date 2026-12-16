import { apiHandler, ok, noContent, fail } from "@/server/api-utils";
import { calls, callEvents, agents, campaigns, retreaverCalls } from "@/server/repositories";
import { ForbiddenError, ConflictError } from "@/server/errors";
import { validate, updateCallSchema } from "@/server/validate";
import { assertTransition, type CallState } from "@/domain/calls";
import { callerRevealFor, recordCallerReveals } from "@/server/services/caller-reveal";
import { ensureBufferCharge } from "@/server/services/buffer-charge";
import type { CallRow } from "@/server/repositories/calls";
import type { NextResponse } from "next/server";

const PLATFORM_ROLES = ["admin"];

function scopeFor(context: { agencyId?: string | null; user?: { role?: string } }): string | undefined {
  const scope = context.agencyId ?? undefined;
  if (!scope && !PLATFORM_ROLES.includes(context.user?.role ?? "")) {
    throw new ForbiddenError("Agency scope required");
  }
  return scope;
}

interface CallAccessContext {
  user?: { role?: string } | null;
  membership?: { id: string } | null;
  isHead?: boolean;
}

/**
 * Plain agents may touch ONLY their own calls (unassigned ringing calls stay
 * visible so popup/accept flows never break). Returns the call, or a 40x
 * Response when the caller must not see it. Heads/admins bypass.
 *
 * `viewerAgentId` is the PLAIN agent's own agent row (null for heads/admins).
 * The on-demand buffer settle is gated on it — see the GET.
 */
async function requireCallAccess(
  id: string,
  scope: string | undefined,
  context: CallAccessContext,
): Promise<{ call: CallRow; viewerAgentId: string | null } | { error: NextResponse }> {
  // Fetch unscoped: platform-agency calls (00000000) belong to no member
  // agency, so an agency-scoped lookup 404s agents on their OWN assigned
  // calls (notes/hold/dtmf all broke this way). Authorization below keeps the
  // boundary: admin bypass, heads confined to their agency, agents to their
  // own (or unassigned ringing) calls.
  const call = await calls.findById(id).catch(() => null);
  if (!call) return { error: fail("Call not found", 404) };
  if (context.user?.role !== "admin" && !context.isHead) {
    const me = context.membership ? await agents.findByMembershipId(context.membership.id).catch(() => null) : null;
    if (!me) return { error: fail("Agent profile not found", 403) };
    if (call.agent_id && call.agent_id !== me.id) return { error: fail("Call not found", 404) };
    // Unassigned ringing calls stay visible (popup/accept flows), but they
    // are NOT this agent's call yet — so they are not settled here.
    return { call, viewerAgentId: me.id };
  } else if (context.isHead && scope && call.agency_id !== scope) {
    return { error: fail("Call not found", 404) };
  }
  return { call, viewerAgentId: null };
}

export const GET = apiHandler(async (req, context) => {
  const { params, agencyId, user, membership, isHead } = context;
  const { id } = await params;
  const scope = scopeFor({ agencyId, user });
  const access = await requireCallAccess(id, scope, { user, membership, isHead });
  if ("error" in access) return access.error;
  // Access already enforced above; sub-reads must not re-scope agents off
  // their own platform-agency calls (same 404 class as the call lookup).
  const privileged = user?.role === "admin" || isHead;
  const events = await callEvents.findByCallId(id, privileged ? scope : undefined);
  // Post-buffer caller reveal (Option A escrow): entitled viewers are admin,
  // heads, and the assigned agent (visibility already enforced above). Every
  // reveal is logged for audit.
  const campaign = await campaigns.findById(access.call.campaign_id, privileged ? scope : undefined).catch(() => null);
  // Phase C7: the reveal is the RECEIPT of the atomic reveal+deduction event.
  // The delayed worker job is the normal trigger; this on-demand ensure
  // settles the call the moment the agent opens it, so the number appears
  // exactly when the money has moved (or the reveal is blocked because the
  // wallet was short). It is idempotent — a second call is a no-op.
  if (!privileged) {
    // ONLY for the agent the call is actually assigned to. Settling an
    // UNASSIGNED call here was a real bug: the call has no agent yet, so
    // the event could not be decided — and a naive implementation marked it
    // `not_crossed` (a TERMINAL verdict). The call is assigned and connected
    // a moment later, and the terminal verdict meant the agent was never
    // charged and the caller ID stayed masked for good.
    //
    // The assignment path enqueues the event itself (`acceptCall`), so
    // nothing is lost by not settling an unassigned call here.
    if (access.viewerAgentId && access.call.agent_id === access.viewerAgentId) {
      await ensureBufferCharge(access.call.id).catch(() => {
        // Best effort: the reveal stays masked until the event is settled.
      });
      const refreshed = await calls.findById(id).catch(() => null);
      if (refreshed) access.call = refreshed;
    }
  }
  const reveal = callerRevealFor(access.call, campaign?.buffer_seconds ?? 30, { privileged });
  if (reveal.revealed) {
    // Every reveal is persisted to app.audit_logs (never the raw number).
    // The list/export routes use the same writer so the audit trail is
    // identical whichever endpoint the reveal came through.
    await recordCallerReveals([
      {
        callId: access.call.id,
        agencyId: access.call.agency_id,
        campaignId: access.call.campaign_id,
        viewerId: user?.id ?? "unknown",
        viewerRole: user?.role === "admin" ? "admin" : isHead ? "head" : user?.role ?? "unknown",
      },
    ]);
  }
  // Retreaver-sourced CLI for the same caller (cross-check with the Retreaver
  // portal). Raw numbers never leave unmasked: same buffer-gated reveal
  // policy as our own escrow — full number only when revealed, else masked.
  let retreaver_caller: string | null = null;
  if (access.call.retreaver_call_id) {
    const linked = await retreaverCalls.findById(access.call.retreaver_call_id).catch(() => null);
    const raw = linked?.caller?.trim() || null;
    if (raw) {
      retreaver_caller = reveal.revealed
        ? raw
        : `${raw.slice(0, 4)}•••${raw.slice(-2)}`;
    }
  }
  const { caller_number_encrypted: _escrow, ...rest } = access.call as CallRow & { caller_number_encrypted?: string | null };
  void _escrow;
  // `from_hash` is an UNKEYED SHA-256 of the caller number — reversible by
  // brute force. It is returned only when the number itself was revealed,
  // otherwise the post-buffer reveal gate could be bypassed.
  const fromHash = reveal.revealed ? rest.from_hash : null;
  return ok({ ...rest, from_hash: fromHash, events, caller_revealed: reveal.revealed, caller_number: reveal.caller_number, retreaver_caller, retreaver_caller_revealed: reveal.revealed && retreaver_caller !== null });
}, { resource: "calls", action: "view" });

export const PATCH = apiHandler(async (req, context) => {
  const { params, agencyId, user, membership, isHead } = context;
  const { id } = await params;
  const scope = scopeFor({ agencyId, user });
  // Ownership mirrors GET: without this any agent could force a teammate's
  // call into missed/ended/connected via generic update (dedicated
  // accept/reject/hold/hangup routes carry their own checks).
  //
  // The ownership check runs BEFORE the body is validated: a call that is
  // not the agent's must answer 404 (it does not exist for them), never a
  // validation error that would tell them the body was even parsed.
  const access = await requireCallAccess(id, scope, { user, membership, isHead });
  if ("error" in access) return access.error;
  const current = access.call;

  // The body is validated AFTER the ownership check, and the schema is
  // STRICT: `agent_id`, `connected_at` and `ended_at` are money-critical and
  // answer 422 (naming the field) instead of being silently stripped.
  const body = validate(updateCallSchema, await req.json());

  assertTransition(current.state as CallState, body.state as CallState);
  const claimed = await calls.claimState(id, current.state, body.state, current.agency_id);
  if (!claimed) throw new ConflictError("Call state changed concurrently");
  return ok(claimed, "Call updated");
}, { resource: "calls", action: "update" });

export const DELETE = apiHandler(async (req, { params, agencyId, user }) => {
  const { id } = await params;
  const scope = scopeFor({ agencyId, user });
  await calls.softDelete(id, scope);
  return noContent();
}, { resource: "calls", action: "delete" });
