import { query, queryOne } from "@/server/db";
import { ghlConfigured, upsertGhlContact, GhlError } from "@/domain/providers/ghl";

/**
 * G4 — GoHighLevel signup workflow sync.
 *
 * Fires after an agent profile/signup selection commits. Analytics/integration
 * work is strictly a side-effect: a GHL outage or bad credential can never
 * fail a signup. Every attempt is recorded in app.integration_sync_log with
 * PII-free request/response summaries; failed syncs are retried by the worker
 * (bounded, latest-status lookup).
 */

export function ghlSyncEnabled(): boolean {
  const raw = (process.env.GHL_SYNC_ENABLED ?? "").trim().toLowerCase();
  return (raw === "true" || raw === "1") && ghlConfigured();
}

interface AgentGhlRow {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  skills: string[] | null;
  states: string[] | null;
}

export interface GhlSyncOutcome {
  status: "ok" | "error" | "skipped";
  reason?: string;
  contactId?: string | null;
  logId?: string | null;
}

async function loadAgentForGhl(agentId: string): Promise<AgentGhlRow | null> {
  return queryOne<AgentGhlRow>(
    `SELECT a.id,
            COALESCE(NULLIF(TRIM(COALESCE(u.name, u2.name, '')), ''), 'Agent') AS first_name,
            NULL::text AS last_name,
            COALESCE(u.email, u2.email) AS email,
            COALESCE(u.phone_number, u2.phone_number) AS phone,
            a.skills,
            a.states
       FROM app.agents a
       LEFT JOIN app.memberships m ON m.id = a.membership_id
       LEFT JOIN "user" u ON u.id = m.user_id
       LEFT JOIN "user" u2 ON u2.id = a.user_id
      WHERE a.id = $1 AND a.deleted_at IS NULL`,
    [agentId],
  );
}

async function logSync(input: {
  event: string;
  entityId: string;
  status: "ok" | "error" | "skipped";
  requestRedacted?: Record<string, unknown> | null;
  responseRedacted?: Record<string, unknown> | null;
  errorMessage?: string | null;
}): Promise<string | null> {
  try {
    const row = await queryOne<{ id: string }>(
      `INSERT INTO app.integration_sync_log
         (provider, event, entity_type, entity_id, status, request_redacted, response_redacted, error_message)
       VALUES ('ghl', $1, 'agent', $2, $3, $4::jsonb, $5::jsonb, $6)
       RETURNING id`,
      [
        input.event,
        input.entityId,
        input.status,
        input.requestRedacted ? JSON.stringify(input.requestRedacted) : null,
        input.responseRedacted ? JSON.stringify(input.responseRedacted) : null,
        input.errorMessage ? input.errorMessage.slice(0, 500) : null,
      ],
    );
    return row?.id ?? null;
  } catch (error) {
    console.warn("[ghl-sync] could not write integration_sync_log:", String(error).slice(0, 160));
    return null;
  }
}

/**
 * Create/update the agent's GHL contact with products + licensed states.
 * Never throws. When the flag/config is off it returns skipped without logging
 * (all flags off = today's behaviour, no DB writes).
 */
export async function syncAgentToGhl(
  agentId: string,
  event = "agent.signup",
): Promise<GhlSyncOutcome> {
  if (!ghlSyncEnabled()) return { status: "skipped", reason: "disabled" };

  let agent: AgentGhlRow | null = null;
  try {
    agent = await loadAgentForGhl(agentId);
  } catch (error) {
    console.warn("[ghl-sync] agent lookup failed:", String(error).slice(0, 160));
    return { status: "error", reason: "lookup_failed" };
  }
  if (!agent) return { status: "skipped", reason: "agent_not_found" };
  if (!agent.email) {
    const logId = await logSync({
      event,
      entityId: agentId,
      status: "skipped",
      requestRedacted: { products: agent.skills ?? [], licensed_states: agent.states ?? [] },
      errorMessage: "Agent has no email address",
    });
    return { status: "skipped", reason: "no_email", logId };
  }

  const nameParts = agent.first_name.trim().split(/\s+/);
  const firstName = nameParts[0] || "Agent";
  const lastName = nameParts.slice(1).join(" ");
  const products = Array.isArray(agent.skills) ? agent.skills : [];
  const licensedStates = Array.isArray(agent.states) ? agent.states : [];
  const requestSummary = {
    products,
    licensed_states: licensedStates,
    has_email: true,
    has_phone: Boolean(agent.phone),
  };

  try {
    const result = await upsertGhlContact({
      firstName,
      lastName,
      email: agent.email,
      phone: agent.phone,
      products,
      licensedStates,
    });
    const logId = await logSync({
      event,
      entityId: agentId,
      status: "ok",
      requestRedacted: requestSummary,
      responseRedacted: { contact_id: result.contactId, created: result.created },
    });
    return { status: "ok", contactId: result.contactId, logId };
  } catch (error) {
    const safeMessage =
      error instanceof GhlError
        ? error.message
        : `GHL sync failed: ${String((error as { name?: string } | null)?.name ?? error).slice(0, 100)}`;
    const logId = await logSync({
      event,
      entityId: agentId,
      status: "error",
      requestRedacted: requestSummary,
      errorMessage: safeMessage,
    });
    console.warn("[ghl-sync] sync failed:", safeMessage);
    return { status: "error", reason: safeMessage, logId };
  }
}

/**
 * Retry agents whose latest GHL sync failed (worker scheduled job). Bounded to
 * one pass per entity per run; a success writes a new 'ok' row so the latest
 * status becomes ok and it drops out of future retries.
 */
export async function retryFailedGhlSyncs(limit = 20): Promise<{
  retried: number;
  ok: number;
  failed: number;
}> {
  if (!ghlSyncEnabled()) return { retried: 0, ok: 0, failed: 0 };
  let rows: { entity_id: string }[] = [];
  try {
    rows = await query<{ entity_id: string }>(
      `SELECT entity_id
         FROM (
           SELECT DISTINCT ON (entity_id) entity_id, status
             FROM app.integration_sync_log
            WHERE provider = 'ghl' AND entity_type = 'agent'
            ORDER BY entity_id, created_at DESC
         ) latest
        WHERE status = 'error'
        ORDER BY entity_id
        LIMIT $1`,
      [Math.max(1, Math.min(100, Math.trunc(limit)))],
    );
  } catch (error) {
    console.warn("[ghl-sync] retry query failed:", String(error).slice(0, 160));
    return { retried: 0, ok: 0, failed: 0 };
  }
  let ok = 0;
  let failed = 0;
  for (const row of rows) {
    const outcome = await syncAgentToGhl(row.entity_id, "agent.signup.retry");
    if (outcome.status === "ok") ok++;
    else if (outcome.status === "error") failed++;
  }
  return { retried: rows.length, ok, failed };
}
