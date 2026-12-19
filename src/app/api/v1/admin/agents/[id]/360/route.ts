import { apiHandler, ok } from "@/server/api-utils";
import { getAgent360 } from "@/server/services/agent-360";

/**
 * GET /api/v1/admin/agents/[id]/360 — Phase E4 Agent 360 read API.
 *
 * THE PERMISSION BOUNDARY: `agents:manage` is matrix-only (resource + action,
 * NO `allowHead`). Only the platform-admin role holds it; an ordinary agent or
 * an agency head is refused by the guard BEFORE any evidence reader runs.
 *
 * THE SUBJECT: the path id is the only subject selector. The server resolves
 * the agent (and its agency) through the canonical repository; a query-string
 * `agent_id` or `agency_id` is rejected by the service parser.
 */
export const GET = apiHandler(async (req, { params }) => {
  const { id } = await params;
  const url = new URL(req.url);
  const result = await getAgent360(id, url.searchParams);
  const response = ok(result);
  // Evidence is per-request and must never be cached by a proxy or browser.
  response.headers.set("Cache-Control", "no-store");
  return response;
}, { resource: "agents", action: "manage" });
