/**
 * G4 — GoHighLevel (LeadConnector) contact sync adapter.
 *
 * API contract (LeadConnector v2): POST /contacts/upsert with an Agency/
 * Location API token (Authorization: Bearer), Version 2021-07-28, and a JSON
 * body containing locationId + contact fields. The token stays server-side.
 * Products and licensed states travel as tags (plus optional custom fields
 * when the client supplies their ids in the environment) so the GHL workflow
 * can branch on them without a second schema.
 */

export const GHL_API_BASE = "https://services.leadconnectorhq.com";
export const GHL_API_VERSION = "2021-07-28";
export const GHL_TIMEOUT_MS = 15_000;

export class GhlError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "GhlError";
  }
}

export interface GhlConfig {
  apiKey: string;
  locationId: string;
}

export function ghlConfigFromEnv(): GhlConfig | null {
  const apiKey = (process.env.GHL_API_KEY ?? process.env.GOHIGHLEVEL_API_KEY ?? "").trim();
  const locationId = (process.env.GHL_LOCATION_ID ?? process.env.GOHIGHLEVEL_LOCATION_ID ?? "").trim();
  if (!apiKey || !locationId) return null;
  return { apiKey, locationId };
}

export function ghlConfigured(): boolean {
  return ghlConfigFromEnv() !== null;
}

export interface GhlContactInput {
  firstName: string;
  lastName?: string | null;
  email: string;
  phone?: string | null;
  products: string[];
  licensedStates: string[];
}

function slug(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

export function ghlContactTags(input: GhlContactInput): string[] {
  const tags = new Set<string>(["coverage_calls"]);
  for (const product of input.products) {
    const s = slug(product);
    if (s) tags.add(`product_${s}`);
  }
  for (const state of input.licensedStates) {
    const s = slug(state);
    if (s) tags.add(`state_${s}`);
  }
  return [...tags];
}

export function buildGhlContactPayload(
  input: GhlContactInput,
  locationId: string,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    locationId,
    firstName: input.firstName.trim(),
    lastName: (input.lastName ?? "").trim(),
    email: input.email.trim(),
    source: "Coverage Calls",
    tags: ghlContactTags(input),
  };
  if (input.phone && input.phone.trim()) payload.phone = input.phone.trim();

  const customFields: Array<{ id: string; value: string }> = [];
  const productsField = (process.env.GHL_PRODUCTS_FIELD_ID ?? "").trim();
  const statesField = (process.env.GHL_STATES_FIELD_ID ?? "").trim();
  if (productsField) {
    customFields.push({ id: productsField, value: input.products.join(", ") });
  }
  if (statesField) {
    customFields.push({ id: statesField, value: input.licensedStates.join(", ") });
  }
  if (customFields.length > 0) payload.customFields = customFields;
  return payload;
}

export interface GhlUpsertResult {
  contactId: string | null;
  created: boolean | null;
}

/** Create or update one GHL contact. Throws a sanitized GhlError on failure. */
export async function upsertGhlContact(input: GhlContactInput): Promise<GhlUpsertResult> {
  const config = ghlConfigFromEnv();
  if (!config) {
    throw new GhlError("GoHighLevel is not configured", 503);
  }
  let response: Response;
  try {
    response = await fetch(`${GHL_API_BASE}/contacts/upsert`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        Version: GHL_API_VERSION,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(buildGhlContactPayload(input, config.locationId)),
      signal: AbortSignal.timeout(GHL_TIMEOUT_MS),
    });
  } catch (error) {
    throw new GhlError(
      `GHL request failed: ${String((error as { name?: string } | null)?.name ?? error).slice(0, 100)}`,
      408,
    );
  }
  let body: Record<string, unknown> | null = null;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    body = null;
  }
  if (!response.ok) {
    // Never echo the response body: it can contain contact PII/token hints.
    throw new GhlError(`GHL request was rejected (HTTP ${response.status})`, response.status);
  }
  const contact = (body?.contact ?? null) as Record<string, unknown> | null;
  const contactId =
    (typeof contact?.id === "string" && contact.id) ||
    (typeof body?.id === "string" && body.id) ||
    null;
  const created =
    typeof body?.new === "boolean"
      ? body.new
      : typeof body?.created === "boolean"
        ? body.created
        : null;
  return { contactId, created };
}
