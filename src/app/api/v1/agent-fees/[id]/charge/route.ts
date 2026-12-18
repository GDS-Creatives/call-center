import { NextResponse } from "next/server";
import { apiHandler, fail, ok } from "@/server/api-utils";
import { agentFees } from "@/server/repositories";
import { clientIpDetails } from "@/server/rate-limit";
import {
  chargeAgentFee,
  type ChargeAgentFeeResult,
} from "@/server/services/fee-autocharge";

function statusForOutcome(outcome: ChargeAgentFeeResult["outcome"]): number {
  switch (outcome) {
    case "charged":
    case "already_charged":
      return 200;
    case "not_found":
      return 404;
    case "not_pending":
    case "consent_required":
    case "revoked":
    case "insufficient_funds":
    case "inconsistent_state":
    case "agency_changed":
      return 409;
    case "policy_not_active":
    case "fee_charging_disabled":
      return 503;
  }
}

function failureResponse(charge: ChargeAgentFeeResult): NextResponse {
  return NextResponse.json(
    {
      success: false,
      message: charge.reason,
      data: {
        outcome: charge.outcome,
        fee_id: charge.feeId,
        required_cents: charge.requiredCents,
        available_cents: charge.availableCents,
      },
    },
    { status: statusForOutcome(charge.outcome) },
  );
}

export const POST = apiHandler(async (req, { params, agencyId, user }) => {
  const { id } = await params;
  const scope = agencyId ?? undefined;
  if (!scope && user?.role !== "admin") return fail("Agency scope required", 403);

  // Preserve the existing authorization scope. The canonical writer performs
  // the money decision; this read only prevents an agency-scoped caller from
  // naming a fee outside their agency.
  const scopedFee = scope
    ? await agentFees.findByIdForAgency(id, scope)
    : await agentFees.findById(id);
  if (!scopedFee) {
    return failureResponse({
      outcome: "not_found",
      reason: "Fee not found.",
      feeId: id,
    });
  }

  const ip = clientIpDetails(req);
  const charge = await chargeAgentFee({
    feeId: id,
    source: "manual",
    actor: {
      userId: user?.id ?? null,
      ip: ip.ip,
      ipSource: ip.source,
      ipTrusted: ip.trusted,
      userAgent: req.headers.get("user-agent"),
    },
  });

  if (charge.outcome === "charged" || charge.outcome === "already_charged") {
    return ok(charge, charge.reason);
  }
  return failureResponse(charge);
}, { resource: "wallet", action: "manage" });
