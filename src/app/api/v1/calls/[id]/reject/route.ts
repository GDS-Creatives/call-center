import { apiHandler, ok, fail } from "@/server/api-utils";
import { rejectCall } from "@/server/services/call-orchestrator";
import { calls, agents } from "@/server/repositories";
import { hasPermission } from "@/server/services/permission-data";

export const POST = apiHandler(async (req, context: any) => {
  const { id } = await context.params;
  const { user, membership } = context;
  const canManage = Boolean(user && hasPermission(user.role as any, "calls", "manage"));
  // Unscoped lookup: platform-agency calls belong to no member agency, so an
  // agency-scoped fetch 404s an agent/admin rejecting their own call.
  const call = await calls.findById(id).catch(() => null);
  if (!call) return fail("Call not found", 404);
  if (!canManage) {
    if (!membership) return fail("Agent membership required", 403);
    const agent = call.agent_id ? await agents.findById(call.agent_id).catch(() => null) : null;
    if (!agent || agent.membership_id !== membership.id) return fail("Not your call to reject", 403);
  }
  const result = await rejectCall(id);
  return ok(result);
}, { resource: "calls", action: "update" });
