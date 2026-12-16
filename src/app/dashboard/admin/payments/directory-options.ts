/**
 * The agent and agency directories behind the Payments tab filters.
 *
 * The agent roster is paged. Loading only the first page would silently
 * hide every agent past it from the filter — an admin would believe the
 * dropdown was the whole roster. The cap matches the Credits tab's own cap
 * (five pages of 100) so every money screen behaves the same way, and the
 * free-text `q` filter still reaches a row by agent name or email when the
 * roster is larger than that.
 */

export interface AgentOption {
  id: string;
  user_name?: string | null;
  user_email?: string | null;
  display_code?: string | null;
}

export interface AgencyOption {
  id: string;
  name?: string | null;
  slug?: string | null;
  display_code?: string | null;
}

const AGENT_PAGE_SIZE = 100;
const MAX_AGENT_PAGES = 5;

function listOf<T>(body: unknown): T[] {
  if (Array.isArray(body)) return body as T[];
  if (body && typeof body === "object" && Array.isArray((body as { data?: unknown }).data)) {
    return (body as { data: T[] }).data;
  }
  return [];
}

export async function loadAgentOptions(signal?: AbortSignal): Promise<AgentOption[]> {
  const collected: AgentOption[] = [];
  for (let page = 1; page <= MAX_AGENT_PAGES; page += 1) {
    const res = await fetch(`/api/v1/agents?limit=${AGENT_PAGE_SIZE}&page=${page}`, { signal });
    if (!res.ok) break;
    const rows = listOf<AgentOption>(await res.json().catch(() => null)).filter((row) => row?.id);
    collected.push(...rows);
    if (rows.length < AGENT_PAGE_SIZE) break;
  }
  return collected;
}

export async function loadAgencyOptions(signal?: AbortSignal): Promise<AgencyOption[]> {
  const res = await fetch("/api/v1/agencies", { signal });
  if (!res.ok) return [];
  return listOf<AgencyOption>(await res.json().catch(() => null)).filter((row) => row?.id);
}
