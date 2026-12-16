import { apiHandler, fail } from "@/server/api-utils";
import { agents } from "@/server/repositories";
import { calls } from "@/server/repositories/calls";
import { NextResponse } from "next/server";
import { toCsv } from "@/lib/csv";
import { toExcelBuffer } from "@/lib/excel";
import { callerRevealFor, recordCallerReveals } from "@/server/services/caller-reveal";
import { parseCallFilters, type CallAccessScope } from "@/server/services/calls-filters";

export const runtime = "nodejs";

export const GET = apiHandler(async (req, context) => {
  const url = new URL(req.url);
  const formatRaw = (url.searchParams.get("format") ?? "csv").toLowerCase();
  // Only csv and xlsx supported; reject json etc. that caused Site wasn’t available
  if (formatRaw !== "csv" && formatRaw !== "xlsx") {
    return fail(`Unsupported export format "${formatRaw}". Use format=csv or format=xlsx`, 400) as unknown as NextResponse;
  }
  const format = formatRaw as "csv" | "xlsx";
  const callFilters = parseCallFilters(url.searchParams);

  // agency scoped - allow privileged admin without agencyId to export across agencies
  const role = context.user?.role ?? "agent";
  const isAdmin = role === "admin";
  if (!context.agencyId && !isAdmin) {
    return fail("Agency scope required", 403) as unknown as NextResponse;
  }
  // Plain agents export ONLY their own calls (mirrors the list route —
  // otherwise the export is a teammate-data leak by another door).
  let forcedAgentId: string | undefined;
  if (!isAdmin && !context.isHead) {
    const me = context.membership ? await agents.findByMembershipId(context.membership.id).catch(() => null) : null;
    if (!me) return fail("Agent profile not found", 403) as unknown as NextResponse;
    forcedAgentId = me.id;
  }

  // Keep the export endpoint's established permission model: an admin with a
  // membership agency remains scoped to that agency, a head sees their
  // agency, and a plain agent sees only their own calls. The active filter
  // contract itself is identical to the list route.
  const scope: CallAccessScope = isAdmin
    ? { viewer: "admin", ...(context.agencyId ? { agencyId: context.agencyId } : {}) }
    : context.isHead
      ? { viewer: "head", agencyId: context.agencyId ?? undefined }
      : { viewer: "agent", agencyId: context.agencyId ?? undefined, agentId: forcedAgentId };

  const { rows } = await calls.findManyFiltered({
    filters: callFilters,
    scope,
    sortBy: "started_at",
    order: "desc",
    literalLimit: 5000,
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
      caller_revealed: reveal.revealed,
      caller_number: reveal.caller_number,
    };
  });

  const viewerRole = isAdmin
    ? "admin"
    : context.isHead
      ? "head"
      : role;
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

  const exportRows = visible as unknown as Array<Record<string, unknown>>;
  const columns = [
    { key: "id", label: "Call ID" },
    { key: "display_code", label: "Call Code" },
    { key: "state", label: "State" },
    { key: "provider", label: "Provider" },
    { key: "provider_call_id", label: "Provider Call ID" },
    { key: "provider_agent_call_id", label: "Provider Agent Call ID" },
    // `from_hash` is an UNKEYED SHA-256 of the caller number (src/domain/phone.ts).
    // The US number space is small enough to reverse by brute force, so it is
    // deliberately NOT exported — a CSV would hand back every caller number.
    // `caller_number` below is the only caller identity in the export, and it
    // is populated only when the viewer was actually allowed to reveal it.
    { key: "caller_number", label: "Caller Number" },
    { key: "caller_number_last4", label: "Caller Last 4" },
    { key: "caller_revealed", label: "Caller Revealed" },
    { key: "caller_state", label: "Caller State" },
    { key: "agency_id", label: "Account ID" },
    { key: "account_name", label: "Account" },
    { key: "campaign_id", label: "Campaign ID" },
    { key: "campaign_name", label: "Campaign" },
    { key: "agent_id", label: "Agent ID" },
    { key: "agent_name", label: "Agent" },
    { key: "publisher_id", label: "Publisher ID" },
    { key: "publisher_name", label: "Publisher" },
    { key: "started_at", label: "Started" },
    { key: "connected_at", label: "Connected" },
    { key: "ended_at", label: "Ended" },
    { key: "connected_seconds", label: "Connected (s)" },
    { key: "buffer_seconds", label: "Buffer (s)" },
    { key: "buffer_crossed", label: "Buffer Crossed" },
    { key: "converted", label: "Converted" },
    { key: "disposition_outcome", label: "Disposition" },
    { key: "annual_premium_cents", label: "Annual Premium (cents)" },
    { key: "ring_started_at", label: "Ring Started" },
    { key: "retreaver_call_id", label: "Retreaver Call ID" },
    { key: "to_number", label: "To Number" },
    { key: "lead_id", label: "Lead ID" },
    { key: "routing_snapshot", label: "Routing Snapshot" },
    { key: "qualification_snapshot", label: "Qualification Snapshot" },
  ];

  if (format === "xlsx") {
    const buffer = await toExcelBuffer(exportRows, columns);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="calls-export-${Date.now()}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const csv = toCsv(exportRows, columns);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="calls-export-${Date.now()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}, { resource: "calls", action: "view" });
