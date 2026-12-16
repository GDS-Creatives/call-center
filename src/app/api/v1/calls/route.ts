import { apiHandler, created, paginated, fail } from "@/server/api-utils";
import { calls, agents } from "@/server/repositories";
import { validate, createCallSchema, paginationSchema, searchSchema, sortSchema } from "@/server/validate";
import { callerRevealFor, recordCallerReveals } from "@/server/services/caller-reveal";
import { parseCallFilters, type CallAccessScope } from "@/server/services/calls-filters";

export const GET = apiHandler(async (req, context) => {
  const url = new URL(req.url);
  const params = Object.fromEntries(url.searchParams.entries());
  const { page, limit } = validate(paginationSchema, params);
  const rawSearch = url.searchParams.get("q") ?? url.searchParams.get("search") ?? undefined;
  const { search } = validate(searchSchema, { search: rawSearch });
  const { sortBy, order } = validate(sortSchema, params);
  const callFilters = parseCallFilters(url.searchParams);
  const state = callFilters.state;

  // Platform admin sees every agency's calls; heads see their agency;
  // plain agents see ONLY their own calls (agent_id is forced, never
  // trusted from the query string — otherwise agents could list teammates'
  // calls by omitting it). Everyone else fails closed without an agency.
  const isAdmin = context.user?.role === "admin";
  const scopeAgency = isAdmin ? undefined : (context.agencyId ?? undefined);
  if (!isAdmin && !scopeAgency) return fail("Agency scope required", 403);

  let agentId = url.searchParams.get("agent_id") ?? undefined;
  if (!isAdmin && !context.isHead) {
    const me = context.membership ? await agents.findByMembershipId(context.membership.id).catch(() => null) : null;
    if (!me) return fail("Agent profile not found", 403);
    agentId = me.id;
  }

  // Plain agents see ONLY their own calls (agent_id forced above) — and must
  // NOT also be agency-filtered: platform-agency (00000000) calls belong to
  // no member agency, so the extra filter hid every assigned call from the
  // agent dashboard ("0 total calls", empty lists). Ownership is the scope.
  const ownOnly = !isAdmin && !context.isHead;
  const scope: CallAccessScope = isAdmin
    ? { viewer: "admin" }
    : context.isHead
      ? { viewer: "head", agencyId: scopeAgency }
      : { viewer: "agent", agentId };

  const { rows, pagination } = await calls.findMany({
    pagination: { page, limit },
    search,
    sortBy,
    order,
    agencyId: ownOnly ? undefined : scopeAgency,
    state,
    filters: {
      ...(agentId ? { agent_id: agentId } : {}),
      ...(callFilters.providerAgentCallId ? { provider_agent_call_id: callFilters.providerAgentCallId } : {}),
    },
    callFilters,
    scope,
  });

  const privileged = isAdmin || context.isHead;
  const visible = rows.map((row) => {
    const reveal = callerRevealFor(row, row.buffer_seconds ?? 30, { privileged });
    const {
      caller_number_encrypted: _escrow,
      caller_number_hash: _searchHash,
      ...rest
    } = row;
    void _escrow;
    void _searchHash;
    return {
      ...rest,
      // `from_hash` is an UNKEYED SHA-256 of the caller number
      // (src/domain/phone.ts). The US number space is small enough to reverse
      // by brute force, so handing it to a viewer who is NOT entitled to the
      // caller number would silently bypass the post-buffer reveal gate.
      // It is returned only when the number itself was revealed.
      from_hash: reveal.revealed ? rest.from_hash : null,
      caller_revealed: reveal.revealed,
      caller_number: reveal.caller_number,
    };
  });

  const viewerRole = isAdmin
    ? "admin"
    : context.isHead
      ? "head"
      : context.user?.role ?? "unknown";
  await recordCallerReveals(
    visible
      .filter((row) => row.caller_revealed)
      .map((row) => ({
        callId: row.id,
        agencyId: row.agency_id,
        campaignId: row.campaign_id,
        viewerId: context.user?.id ?? "unknown",
        viewerRole,
      })),
  );

  return paginated(visible, pagination);
}, { resource: "calls", action: "view" });

export const POST = apiHandler(async (req, context) => {
  const body = validate(createCallSchema, await req.json());
  const call = await calls.create({ ...body, agency_id: context.agencyId ?? body.agency_id });
  return created(call);
}, { resource: "calls", action: "create" });
