import crypto from "node:crypto";
import type { PoolClient } from "pg";
import { clientIpDetails } from "@/server/rate-limit";
import { webhookEvidencePool } from "@/server/webhook-db";

/**
 * THE WEBHOOK EVIDENCE WRITER (Phase E2).
 *
 * WHAT IT IS FOR
 * --------------
 * Every delivery from a provider leaves a row — including the duplicates and
 * the signature failures. That is the fraud signal the client asked for, and
 * it is the evidence behind the future Admin › Logs › Webhooks tab.
 *
 * FOUR RULES THIS FILE KEEPS
 * --------------------------
 * 1. THE WRITER NEVER CHANGES THE PROVIDER'S BUSINESS SEMANTICS. The money
 *    branches, the acknowledgement codes and the 401-on-bad-signature
 *    behaviour stay exactly as they are. The writer wraps them.
 * 2. NOTHING SENSITIVE IS EVER STORED. Not the signature, not the cookies,
 *    not the Authorization header, not card data, not full caller PII, not
 *    the unredacted payload. The redaction is an ALLOWLIST **OF KEYS *AND*
 *    OF VALUE SHAPES** — see the long note on the rules below.
 * 3. THE REPEAT COUNTER LIVES IN EXACTLY ONE PLACE. `app.webhook_event_keys`
 *    answers "have we seen this event before?" and "how many times was it
 *    delivered?". The delivery rows are the evidence; the key is the index.
 * 4. AN UNVERIFIED DELIVERY MAY NEVER CLAIM AN EVENT ID. Otherwise anyone
 *    could POST forged deliveries claiming a real event id and inflate its
 *    repeat count — a denial of evidence.
 */

/** The closed status vocabulary. The precedence is error > duplicate > ignored > ok. */
export const WEBHOOK_STATUSES = ["ok", "error", "ignored", "duplicate"] as const;
export type WebhookStatus = (typeof WEBHOOK_STATUSES)[number];

/** The closed source vocabulary. */
export const WEBHOOK_SOURCES = ["stripe", "retreaver", "telnyx", "didit"] as const;
export type WebhookSource = (typeof WEBHOOK_SOURCES)[number];

/**
 * WHY A KEY ALLOWLIST IS NOT ENOUGH
 * =================================
 * The first version of this file allowed a set of KEY NAMES and stored
 * whatever value sat under them. The independent review found the hole:
 * `{"metadata":{"id":"victim@example.com"}}` was stored as `metadata.id`,
 * and a card number could sit under `amount`, and a whole JSON document
 * could sit under `id`. A key name is a NAME, not a SHAPE — and anybody
 * controls the body.
 *
 * So the allowlist is now two-dimensional: **a key must be allowed AND its
 * value must match the shape that key is allowed to carry.** The rules are
 * deliberately structural, not semantic:
 *
 *   - OUR ids (`agent_id`, `agency_id`, …) must be UUIDs.
 *   - A PROVIDER's object id must carry one of the provider's own prefixes
 *     (`pi_…`, `cs_…`, `ch_…`, `cus_…`, …). A card number does not.
 *   - MONEY must be an integer in a sane range. A 16-digit card number
 *     passed as a number is far outside any real amount.
 *   - A CURRENCY is three uppercase letters.
 *   - A free-form word is a token or a phrase of safe characters only.
 *
 * And then every string — whatever its rule — passes one more screen: the
 * PERSONAL-DATA SCREEN below. That screen is the backstop: an email address
 * has an `@`, a phone number has a long run of digits, a card number has a
 * long run of digits, a URL has `://`, an embedded document starts with `{`.
 */

/** A value's allowed shape. */
type ValueRule =
  /** Our own ids. A uuid, or nothing. */
  | { kind: "uuid" }
  /** A provider object id — must carry one of the provider's prefixes. */
  | { kind: "provider_id" }
  /** An amount in cents — an integer in a sane range. */
  | { kind: "money" }
  /** A currency — three uppercase letters. */
  | { kind: "currency" }
  /** A boolean. */
  | { kind: "bool" }
  /** A unix timestamp in seconds. */
  | { kind: "timestamp" }
  /** A single safe word — no spaces. */
  | { kind: "token" }
  /** A short safe phrase — spaces allowed. */
  | { kind: "phrase" }
  /** An opaque provider tracking id. */
  | { kind: "opaque_id" }
  /** An object or array whose children are filtered by the same rules. */
  | { kind: "container" };

/**
 * The provider prefixes a real object id carries.
 *
 * COMPLETE for the event types we actually instrument. The first version of
 * this list was missing `dp_` (disputes), `di_` (discounts), `li_` (line
 * items), `po_` (payouts), `tr_` (transfers) and `cbtxn_` (customer balance
 * transactions), so those legitimate ids simply vanished from the evidence.
 *
 * The alternation is regex-ordered, so a longer prefix is safe next to a
 * shorter one that shares a stem (`ch` before `chset`): the engine backtracks
 * and tries the longer alternative when the shorter one leaves a stray `_`.
 */
const PROVIDER_ID_PREFIXES = [
  "acct", "cbtxn", "ch", "chset", "cn", "cs", "cus", "di", "dp", "evt", "fee",
  "file", "ii", "il", "in", "li", "mandate", "payment", "pi", "plan", "pm", "po",
  "price", "prod", "re", "rp", "set", "seti", "si", "sour", "src", "sub", "tok",
  "tr", "txn",
] as const;

const PROVIDER_ID_RE = new RegExp(
  `^(?:${PROVIDER_ID_PREFIXES.join("|")})_[A-Za-z0-9_]{1,64}$`,
);

/** A uuid, lower or upper case. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A currency code. Stripe sends them LOWERCASE ("usd"), so both cases are accepted. */
const CURRENCY_RE = /^[A-Za-z]{3}$/;
/** A single safe word. */
const TOKEN_RE = /^[A-Za-z0-9_.:-]{1,120}$/;
/** A short safe phrase. */
const PHRASE_RE = /^[A-Za-z0-9 _.,:;()'/-]{1,120}$/;
/** An opaque provider tracking id. */
const OPAQUE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * A Stripe EVENT id — `evt_` plus a base62 token. This is deliberately
 * narrower than the object-id list: the event id is the key of the repeat
 * counter, so only a real event id may claim it.
 */
const STRIPE_EVENT_ID_RE = /^evt_[A-Za-z0-9_]{1,64}$/;
/** A generic provider event id (telnyx / didit), before the personal-data screen. */
const PROVIDER_EVENT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/** The largest amount we will believe, in cents ($1,000,000). */
const MAX_MONEY_CENTS = 100_000_000;
/** The largest timestamp we will believe (year 2096). */
const MAX_TIMESTAMP = 4_000_000_000;

/**
 * THE PAYLOAD RULES — the key is the allowlist, the value is the rule.
 *
 * A key that is not in this map is DROPPED, along with its value. There is
 * no "unknown key, keep it anyway" path.
 */
const PAYLOAD_RULES: Record<string, ValueRule> = {
  // Object identity and shape.
  // `object` is FLEXIBLE: Stripe sends `"object": "event"` at the top level
  // and `"object": { … }` inside `data`. The container rule accepts both —
  // a scalar under a container is validated as a plain token.
  id: { kind: "provider_id" },
  object: { kind: "container" },
  type: { kind: "token" },
  status: { kind: "token" },
  reason: { kind: "phrase" },
  created: { kind: "timestamp" },
  livemode: { kind: "bool" },

  // Money.
  amount: { kind: "money" },
  amount_total: { kind: "money" },
  amount_refunded: { kind: "money" },
  amount_cents: { kind: "money" },
  currency: { kind: "currency" },
  fee_cents: { kind: "money" },
  credit_cents: { kind: "money" },
  payout: { kind: "money" },

  // Links between objects — always a provider id.
  payment_intent: { kind: "provider_id" },
  payment_method: { kind: "provider_id" },
  client_reference_id: { kind: "provider_id" },
  session: { kind: "provider_id" },
  subscription: { kind: "provider_id" },
  invoice: { kind: "provider_id" },
  charge: { kind: "provider_id" },
  refund: { kind: "provider_id" },

  // Our own references (the platform's ids, stored in provider metadata).
  agent_id: { kind: "uuid" },
  agency_id: { kind: "uuid" },
  plan_id: { kind: "uuid" },
  campaign_id: { kind: "uuid" },
  publisher_id: { kind: "uuid" },

  // A provider's own uuid (the Retreaver call uuid).
  uuid: { kind: "uuid" },

  // Opaque advertising/affiliate tracking ids.
  afid: { kind: "opaque_id" },
  cid: { kind: "opaque_id" },
  sid: { kind: "opaque_id" },

  // CONTAINERS. These keys survive only so their CHILDREN can be reached —
  // the rules are applied at every depth, so a container never smuggles a
  // value through. `metadata` is the important one: Stripe's metadata is
  // where our own agent/agency/plan ids live, and a metadata field we did
  // not put there is still dropped, because a metadata key must be on the
  // list AND its value must match that key's rule.
  data: { kind: "container" },
  metadata: { kind: "container" },
  refunds: { kind: "container" },
  items: { kind: "container" },
  lines: { kind: "container" },
  discounts: { kind: "container" },
};

/**
 * THE KEYS THAT ARE NEVER STORED, even if they ever appeared on the
 * allowlist. Defence in depth: the allowlist is already strictly positive,
 * so this list can only ever narrow it.
 */
const DENIED_PAYLOAD_KEYS = new Set([
  "authorization",
  "card",
  "card_number",
  "client_secret",
  "cookie",
  "cvc",
  "cvv",
  "email",
  "ip",
  "name",
  "number",
  "password",
  "phone",
  "phone_number",
  "caller",
  "caller_phone_number",
  "caller_number",
  "inbound_number",
  "target_number",
  "did",
  "secret",
  "signature",
  "ssn",
  "token",
  "url",
  "address",
]);

/**
 * THE PERSONAL-DATA SCREEN — the backstop every string passes.
 *
 * An email address has an `@`. A phone number or a card number has a long
 * run of digits. A URL has `://`. An embedded document starts with `{` or
 * `[`. A phone number in E.164 has a `+`.
 *
 * The structural rules above already reject most of these; this screen is
 * what catches the case where a shape was too permissive.
 */
function looksLikePersonalData(value: string, allowSpaces: boolean): boolean {
  if (value.includes("@")) return true;
  if (/\d{7,}/.test(value)) return true;
  if (value.includes("://")) return true;
  if (/^\s*[[{]/.test(value)) return true;
  if (value.includes("+")) return true;
  if (!allowSpaces && /\s/.test(value)) return true;
  return false;
}

/** The header rules — a header name is allowed AND its value must fit. */
const HEADER_RULES: Record<string, { pattern: RegExp; allowSpaces: boolean }> = {
  "content-type": { pattern: /^[a-z0-9.+-]{1,60}\/[a-z0-9.+-]{1,60}$/i, allowSpaces: false },
  "content-length": { pattern: /^\d{1,9}$/, allowSpaces: false },
  accept: { pattern: /^[a-z0-9.*+_-]{1,80}(,\s*[a-z0-9.*+_-]{1,80})?$/i, allowSpaces: true },
  "accept-encoding": { pattern: /^[a-z0-9.*+_-]{1,40}(,\s*[a-z0-9.*+_-]{1,40})?$/i, allowSpaces: true },
  "user-agent": { pattern: /^[A-Za-z0-9 ._/()+,;:=@\-]{1,200}$/, allowSpaces: true },
  "x-request-id": { pattern: /^[A-Za-z0-9_-]{1,64}$/, allowSpaces: false },
  "x-forwarded-proto": { pattern: /^https?$/i, allowSpaces: false },
  "cf-ray": { pattern: /^[A-Za-z0-9_-]{1,64}$/, allowSpaces: false },
  "stripe-version": { pattern: /^[A-Za-z0-9._-]{1,40}$/, allowSpaces: false },
};

/** The most characters kept from any single string value. */
const MAX_STRING_LENGTH = 200;
/** The deepest level of the tree that is walked. */
const MAX_DEPTH = 6;
/** The most items kept from any one array. */
const MAX_ARRAY_ITEMS = 20;
/** The most keys kept in any one object. */
const MAX_OBJECT_KEYS = 50;
/** The hard cap on the STORED FRAGMENT, in characters. */
export const MAX_REDACTED_CHARS = 8_000;

interface RedactionBudget {
  left: number;
  truncated: boolean;
}

/** The cost of one key in the serialized output (quotes, colon, comma). */
const KEY_COST = 6;

/**
 * Validate a value against its rule.
 *
 * Returns the value to store, or `undefined` when the value does not fit the
 * rule — in which case the key is DROPPED entirely (not blanked), so the
 * value can never be reconstructed from the stored fragment.
 */
function validateValue(value: unknown, rule: ValueRule): unknown {
  switch (rule.kind) {
    case "uuid":
      return typeof value === "string" && UUID_RE.test(value) ? value : undefined;

    case "provider_id":
      // A provider id passes the PERSONAL-DATA SCREEN too. The prefix is
      // not a guarantee: anybody controls the body, so `pi_4242424242424242`
      // is a well-shaped provider id that is actually a card number. The
      // screen rejects a run of seven or more digits, which no real Stripe
      // id contains.
      if (typeof value !== "string" || !PROVIDER_ID_RE.test(value)) return undefined;
      return looksLikePersonalData(value, false) ? undefined : value;

    case "money":
      return typeof value === "number" &&
        Number.isInteger(value) &&
        value >= 0 &&
        value <= MAX_MONEY_CENTS
        ? value
        : undefined;

    case "currency":
      return typeof value === "string" && CURRENCY_RE.test(value) ? value : undefined;

    case "bool":
      return typeof value === "boolean" ? value : undefined;

    case "timestamp":
      return typeof value === "number" &&
        Number.isInteger(value) &&
        value >= 0 &&
        value <= MAX_TIMESTAMP
        ? value
        : undefined;

    case "token":
      if (typeof value !== "string" || !TOKEN_RE.test(value)) return undefined;
      return looksLikePersonalData(value, false) ? undefined : value;

    case "phrase":
      if (typeof value !== "string" || !PHRASE_RE.test(value)) return undefined;
      return looksLikePersonalData(value, true) ? undefined : value;

    case "opaque_id":
      if (typeof value !== "string" || !OPAQUE_ID_RE.test(value)) return undefined;
      return looksLikePersonalData(value, false) ? undefined : value;

    case "container":
      // The container itself carries no value; its children are filtered by
      // the same rules at the next depth.
      return value;

    default:
      return undefined;
  }
}

/**
 * A primitive that sits inside a container must LOOK LIKE AN IDENTIFIER.
 *
 * A bare word in an array is free text, not evidence: `"JaneDoe"` is a
 * name, `"Pending"` is a status somebody typed, and neither is worth
 * keeping. An identifier carries a digit or a separator — `evt_1`,
 * `cs_test_abc`, `checkout.session.completed` — so a primitive string must
 * carry one too.
 *
 * This rule applies to ARRAY ELEMENTS ONLY. A keyed value has its own rule
 * (a status is a token, a reason is a phrase), so nothing that the
 * allowlist explicitly permits is affected.
 */
const IDENTIFIER_HINT_RE = /[0-9_.:-]/;

/**
 * Validate a PRIMITIVE that sits inside a container.
 *
 * WHY THIS EXISTS
 * ---------------
 * A key on the allowlist has a rule, so its value is checked against that
 * rule. An ARRAY ELEMENT has no key, so there was nothing to check it
 * against — and the first version of this file let every primitive through
 * untouched. That was a hole straight into the evidence table:
 *
 *     { "data": ["victim@example.com"] }        -> stored verbatim
 *     { "data": [4242424242424242] }            -> stored verbatim
 *     { "metadata": { "items": ["JaneDoe"] } }  -> stored verbatim
 *
 * So an element with no key gets the strictest generic rule there is:
 *
 *   - a STRING must look like an identifier (a digit or a separator), be a
 *     single safe TOKEN — no spaces, so a name like "Jane Doe" cannot slip
 *     through — and pass the personal-data screen (no `@`, no run of seven
 *     or more digits, no `://`, no `{`/`[`, no `+`);
 *   - a NUMBER must be an integer inside a sane range and must not carry a
 *     long run of digits, so a card number cannot slip through;
 *   - a BOOLEAN is always safe.
 *
 * A value that does not fit is DROPPED, not blanked.
 */
function validatePrimitive(value: unknown): unknown {
  if (value === null) return null;

  if (typeof value === "boolean") return value;

  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value)) return undefined;
    if (value < -MAX_MONEY_CENTS || value > MAX_MONEY_CENTS) return undefined;
    // A long digit run in the number itself is the card-number shape.
    if (/\d{7,}/.test(String(value))) return undefined;
    return value;
  }

  if (typeof value === "string") {
    const kept = value.length > MAX_STRING_LENGTH ? value.slice(0, MAX_STRING_LENGTH) : value;
    // A TOKEN only — no spaces. A phrase in an array is almost always a
    // name, a note or a free-text field, and none of those belong here.
    if (!TOKEN_RE.test(kept)) return undefined;
    // A bare word is free text, not an identifier.
    if (!IDENTIFIER_HINT_RE.test(kept)) return undefined;
    if (looksLikePersonalData(kept, false)) return undefined;
    return kept;
  }

  return undefined;
}

/**
 * Reduce one value to the allowlisted shape.
 *
 * The budget is shared across the whole fragment and counts the KEYS as
 * well as the values, so the serialized output stays inside the cap. A key
 * that is not allowed is DROPPED (not blanked), so its value can never be
 * reconstructed from the stored fragment.
 */
function redactValue(value: unknown, depth: number, budget: RedactionBudget): unknown {
  if (budget.left <= 0) {
    budget.truncated = true;
    return undefined;
  }

  if (value === null) return null;

  if (typeof value === "string") {
    const kept = value.length > MAX_STRING_LENGTH ? value.slice(0, MAX_STRING_LENGTH) : value;
    budget.left -= kept.length + 2;
    if (value.length > MAX_STRING_LENGTH) budget.truncated = true;
    return kept;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    budget.left -= 8;
    return value;
  }

  if (typeof value === "boolean") {
    budget.left -= 5;
    return value;
  }

  if (Array.isArray(value)) {
    if (depth >= MAX_DEPTH) {
      budget.truncated = true;
      return [];
    }
    budget.left -= 2;
    const kept: unknown[] = [];
    for (const item of value.slice(0, MAX_ARRAY_ITEMS)) {
      if (budget.left <= 0) {
        budget.truncated = true;
        break;
      }
      // An OBJECT element is walked by the key rules at the next depth. A
      // PRIMITIVE element has no key, so it gets the generic primitive rule
      // instead — the hole that let an email sit inside an array.
      const redacted =
        item !== null && typeof item === "object"
          ? redactValue(item, depth + 1, budget)
          : validatePrimitive(item);
      if (redacted === undefined) continue;
      if (typeof redacted === "string") budget.left -= redacted.length + 2;
      else if (typeof redacted === "number") budget.left -= 8;
      else if (typeof redacted === "boolean") budget.left -= 5;
      kept.push(redacted);
    }
    if (value.length > MAX_ARRAY_ITEMS) budget.truncated = true;
    return kept;
  }

  if (typeof value === "object") {
    if (depth >= MAX_DEPTH) {
      budget.truncated = true;
      return {};
    }
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    let keptKeys = 0;
    for (const [key, child] of Object.entries(source)) {
      if (budget.left <= 0) {
        budget.truncated = true;
        break;
      }
      if (keptKeys >= MAX_OBJECT_KEYS) {
        budget.truncated = true;
        break;
      }
      const lowered = key.toLowerCase();
      if (DENIED_PAYLOAD_KEYS.has(lowered)) continue;
      const rule = PAYLOAD_RULES[lowered];
      if (!rule) continue;
      // A container's children are filtered by the same map at the next
      // depth; a leaf's value must match its rule.
      //
      // A container may also hold a SCALAR in some provider shapes (Stripe
      // sends `"object": "event"` at the top level and `"object": { … }`
      // inside `data`), so a scalar under a container is validated as a
      // plain token rather than dropped.
      const redacted =
        rule.kind === "container"
          ? child !== null && typeof child === "object"
            ? redactValue(child, depth + 1, budget)
            : validateValue(child, { kind: "token" })
          : validateValue(child, rule);
      if (redacted === undefined) continue;
      budget.left -= key.length + KEY_COST;
      if (budget.left <= 0) {
        budget.truncated = true;
        break;
      }
      out[key] = redacted;
      keptKeys++;
    }
    return out;
  }

  // A function, a symbol, a bigint — nothing worth keeping.
  return undefined;
}

/**
 * Drop keys until the SERIALIZED fragment fits the cap.
 *
 * The budget above already counts keys and values, so this is a belt-and-
 * braces guarantee: whatever the budget allowed, the string that actually
 * goes into the database is at most `cap` characters. Keys are removed
 * breadth-first from the deepest object, so the fragment keeps its shape.
 */
function enforceCharCap(root: unknown, cap: number): { value: unknown; truncated: boolean } {
  if (JSON.stringify(root).length <= cap) return { value: root, truncated: false };

  const objects: Array<Record<string, unknown>> = [];
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(collect);
      return;
    }
    if (node && typeof node === "object") {
      const record = node as Record<string, unknown>;
      objects.push(record);
      Object.values(record).forEach(collect);
    }
  };
  collect(root);

  // Remove the LAST key of the DEEPEST object first — that drops the
  // least structural information.
  const deepestFirst = [...objects].sort((a, b) => depthOf(b) - depthOf(a));
  let truncated = true;
  for (const record of deepestFirst) {
    while (Object.keys(record).length > 0) {
      const lastKey = Object.keys(record).pop();
      if (lastKey === undefined) break;
      delete record[lastKey];
      if (JSON.stringify(root).length <= cap) return { value: root, truncated };
    }
  }
  return { value: root, truncated };
}

function depthOf(node: unknown): number {
  if (Array.isArray(node)) return 1 + Math.max(0, ...node.map(depthOf));
  if (node && typeof node === "object") {
    return 1 + Math.max(0, ...Object.values(node).map(depthOf));
  }
  return 0;
}

/**
 * The redacted fragment of a payload.
 *
 * NEVER the raw payload. This is what may be stored.
 */
export function redactWebhookPayload(payload: unknown): {
  redacted: Record<string, unknown> | null;
  truncated: boolean;
} {
  if (payload === null || payload === undefined) return { redacted: null, truncated: false };
  if (typeof payload !== "object") return { redacted: null, truncated: false };

  const budget: RedactionBudget = { left: MAX_REDACTED_CHARS, truncated: false };
  const redacted = redactValue(payload, 0, budget);
  if (redacted === undefined || typeof redacted !== "object" || Array.isArray(redacted)) {
    return { redacted: null, truncated: budget.truncated };
  }
  const capped = enforceCharCap(redacted, MAX_REDACTED_CHARS);
  return {
    redacted: capped.value as Record<string, unknown>,
    truncated: budget.truncated || capped.truncated,
  };
}

/**
 * The redacted headers.
 *
 * Only the allowlisted names are read, and each value must match that
 * header's shape. The signature header is never read, so it can never be
 * stored.
 */
export function redactWebhookHeaders(headers: Headers | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [rawName, rawValue] of headers.entries()) {
    const name = rawName.toLowerCase();
    const rule = HEADER_RULES[name];
    if (!rule) continue;
    const value = rawValue.length > MAX_STRING_LENGTH ? rawValue.slice(0, MAX_STRING_LENGTH) : rawValue;
    if (!rule.pattern.test(value)) continue;
    if (looksLikePersonalData(value, rule.allowSpaces)) continue;
    out[name] = value;
  }
  return out;
}

/** The SHA-256 of the raw body, as hex. Proves two bodies were identical. */
export function webhookPayloadHash(rawBody: string | null | undefined): string | null {
  if (rawBody === null || rawBody === undefined) return null;
  return crypto.createHash("sha256").update(rawBody, "utf8").digest("hex");
}

/**
 * THE STATUS PRECEDENCE — one pure function, one truth.
 *
 *   error > duplicate > ignored > ok
 *
 * A repeated event id that ERRORS stays `error`: the delivery failed, and
 * that is the more important fact. A repeated SUCCESSFUL delivery is
 * `duplicate`. A valid delivery of an event type we have no branch for is
 * `ignored`.
 */
export function resolveWebhookStatus(input: {
  errored: boolean;
  deliveryCount: number;
  actedOn: boolean;
}): WebhookStatus {
  if (input.errored) return "error";
  if (input.deliveryCount > 1) return "duplicate";
  if (!input.actedOn) return "ignored";
  return "ok";
}

/** A uuid, or null. The identity columns are uuid, so a non-uuid is dropped. */
export function asUuid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return UUID_RE.test(trimmed) ? trimmed : null;
}

/**
 * A SAFE EVENT TYPE, or null.
 *
 * The event type is stored in its own column, outside the payload
 * redaction, so it must be validated on its own terms. An unverified
 * delivery may not carry the caller's claimed event type at all — the
 * caller chose it, so it is data, not fact.
 */
export function safeEventType(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 120) return null;
  if (!TOKEN_RE.test(trimmed)) return null;
  if (looksLikePersonalData(trimmed, false)) return null;
  return trimmed;
}

/**
 * A SAFE PROVIDER EVENT ID, or null.
 *
 * WHY THIS IS A SEPARATE, SOURCE-SPECIFIC RULE
 * ---------------------------------------------
 * `provider_event_id` is not part of the redacted fragment. It is its own
 * column AND it is the key of `app.webhook_event_keys` — the authoritative
 * repeat counter. So a value that reaches it reaches the one piece of
 * evidence the whole log centre is built on.
 *
 * The redaction rules could not protect it, because the redaction only
 * touches the payload: the event id arrives as a separate argument. The
 * first version took **any** string the route handed it, so an
 * authenticated Retreaver body with `uuid = "victim@example.com"` put that
 * email in the column and incremented the counter against it.
 *
 * So the event id gets its own rule, per source:
 *
 *   - **stripe** — a Stripe event id is `evt_` plus a base62 token. Nothing
 *     else is accepted, so a session id or a crafted string cannot pose as
 *     an event id.
 *   - **retreaver** — the call uuid is an opaque token. It must be a safe
 *     token AND pass the personal-data screen, which is what rejects an
 *     email or a card number.
 *   - **telnyx / didit** — a bounded provider token. Didit's documented
 *     envelope `event_id` is a UUID, so a canonical RFC-4122 UUID is
 *     accepted for every source except stripe BEFORE the digit-run screen:
 *     a UUID can carry a run of 7+ digits (e.g.
 *     `11111111-2222-3333-4444-555555555555`) and that screen would drop it,
 *     yet the fixed 8-4-4-4-12 hex layout cannot be a phone number, an email,
 *     an SSN or a card number. `safeRelatedId` already uses the same
 *     UUID-first precedence.
 *
 * A value that does not fit becomes **null**: the delivery is still
 * recorded, it simply carries no event id and does not touch the key
 * table — exactly the treatment an unverified delivery gets.
 */
export function safeProviderEventId(source: WebhookSource, value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return null;

  // A structured RFC-4122 UUID is safe by SHAPE — no phone, email, SSN or
  // card number has that 8-4-4-4-12 hex layout — so it is accepted before
  // the digit-run screen. Stripe stays strict: only `evt_…` may claim its
  // event id.
  if (source !== "stripe" && UUID_RE.test(trimmed)) return trimmed;

  // The screen runs before every other shape, so no token can smuggle an
  // email or a digit run past it.
  if (looksLikePersonalData(trimmed, false)) return null;

  switch (source) {
    case "stripe":
      return STRIPE_EVENT_ID_RE.test(trimmed) ? trimmed : null;
    case "retreaver":
      return OPAQUE_ID_RE.test(trimmed) ? trimmed : null;
    case "telnyx":
    case "didit":
      return PROVIDER_EVENT_ID_RE.test(trimmed) ? trimmed : null;
    default:
      return null;
  }
}

/**
 * A SAFE RELATED ID, or null.
 *
 * `related_id` is also its own column (a `text`, because provider ids are
 * strings), so it needs the same treatment as the event id: it must look
 * like a provider object id or a uuid, and it must pass the personal-data
 * screen. A relationship pointer that cannot be recognised is not worth
 * storing.
 */
export function safeRelatedId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (UUID_RE.test(trimmed)) return trimmed;
  if (!PROVIDER_ID_RE.test(trimmed)) return null;
  return looksLikePersonalData(trimmed, false) ? null : trimmed;
}

/**
 * A SAFE RELATED TYPE, or null.
 *
 * The relationship kind is our own vocabulary, not the provider's, so it
 * is a short token.
 */
export function safeRelatedType(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 80) return null;
  if (!TOKEN_RE.test(trimmed)) return null;
  if (looksLikePersonalData(trimmed, false)) return null;
  return trimmed;
}

export interface WebhookDeliveryInput {
  request: Request;
  source: WebhookSource;
  /** The delivery failed: a bad signature, an unauthorised token, a throw. */
  errored: boolean;
  /** The route has a branch for this event type and ran it. */
  actedOn: boolean;
  /** The event type, when one is known. */
  eventType?: string | null;
  /**
   * The provider's event id. ONLY set for a VERIFIED delivery — an
   * unverified body may never claim an event id.
   */
  providerEventId?: string | null;
  /** Whether the body was verified (a valid signature / token). */
  verified: boolean;
  /** The HTTP code the route returned. */
  responseCode?: number | null;
  /** The RAW body, used only for the hash. It is never stored. */
  rawBody?: string | null;
  /** The parsed body, used only for the allowlisted fragment. */
  payload?: unknown;
  /** The request headers, used only for the allowlisted fragment. */
  headers?: Headers;
  relatedType?: string | null;
  relatedId?: string | null;
  agentId?: string | null;
  agencyId?: string | null;
}

export interface WebhookDeliveryResult {
  status: WebhookStatus;
  deliveryCount: number;
}

/**
 * The options a caller may pass.
 *
 * `client` lets a TEST or a LIVE GATE run the real writer inside its own
 * transaction, so the acceptance test can be exercised against a real
 * database and rolled back. Production never passes it: the writer then
 * uses its own dedicated pool and its own transaction.
 */
export interface WebhookDeliveryOptions {
  /** Run inside this caller's transaction. The caller owns it. */
  client?: PoolClient;
}

/**
 * Record ONE delivery.
 *
 * The repeat counter and the delivery row are written in ONE transaction, so
 * they can never disagree: the counter says "delivered twice" only when two
 * delivery rows exist.
 *
 * The write NEVER throws to the caller. A webhook that fails to write its
 * evidence must still answer the provider — the provider's answer is what
 * stops a retry storm, and the money branch has already run. The failure is
 * warned about so a broken evidence pipeline is visible.
 */
export async function recordWebhookDelivery(
  input: WebhookDeliveryInput,
  options: WebhookDeliveryOptions = {},
): Promise<WebhookDeliveryResult> {
  const ip = clientIpDetails(input.request);
  const payloadHash = webhookPayloadHash(input.rawBody);
  const payload = redactWebhookPayload(input.payload);
  const headers = redactWebhookHeaders(input.headers ?? input.request.headers);

  // An unverified delivery may not claim an event id, and may not touch the
  // key table at all.
  //
  // A VERIFIED delivery still does not get a free pass: the event id is its
  // own column and the key of the repeat counter, so it must match its
  // source's shape AND pass the personal-data screen. An id that does not
  // fit becomes null, which means the delivery is recorded without an event
  // id and the key table is left alone.
  const providerEventId = input.verified
    ? safeProviderEventId(input.source, input.providerEventId)
    : null;
  const relatedType = safeRelatedType(input.relatedType);
  const relatedId = safeRelatedId(input.relatedId);

  const fallback = (): WebhookDeliveryResult => ({
    status: resolveWebhookStatus({
      errored: input.errored,
      deliveryCount: 0,
      actedOn: input.actedOn,
    }),
    deliveryCount: 0,
  });

  // The pool acquisition is INSIDE the failure boundary: a pool that cannot
  // hand out a connection must not turn into an exception in the caller.
  //
  // THREE FLAGS, because they answer different questions:
  //   `acquired`        — we took a client from the pool, so we MUST give it
  //                       back, even if the BEGIN failed.
  //   `transactionOpen` — we are about to issue BEGIN (or have issued it),
  //                       so a plain ROLLBACK is the right cleanup. It is
  //                       set BEFORE the await, because a BEGIN that
  //                       throws still leaves the client in a state we
  //                       must roll back rather than hand on.
  //   `ownsTransaction` — the BEGIN succeeded, so we own the transaction
  //                       and may COMMIT it.
  let client: PoolClient | null = null;
  let acquired = false;
  let transactionOpen = false;
  let ownsTransaction = false;
  let released = false;
  try {
    if (options.client) {
      client = options.client;
    } else {
      client = await webhookEvidencePool().connect();
      acquired = true;
      // Set BEFORE the await: a BEGIN that fails must still be cleaned up
      // with a plain ROLLBACK, never with a ROLLBACK TO SAVEPOINT (which
      // was never created).
      transactionOpen = true;
      await client.query("BEGIN");
      ownsTransaction = true;
    }

    // Inside a caller's transaction we use a SAVEPOINT, so a failed
    // evidence write rolls back only THIS write and leaves the caller's
    // transaction usable.
    const savepoint = "webhook_log_write";
    if (!ownsTransaction) {
      await client.query(`SAVEPOINT ${savepoint}`);
    }

    let deliveryCount = 0;
    if (providerEventId) {
      const key = await client.query(
        `INSERT INTO app.webhook_event_keys (source, provider_event_id, delivery_count, last_seen_at)
         VALUES ($1, $2, 1, now())
         ON CONFLICT (source, provider_event_id)
         DO UPDATE SET delivery_count = app.webhook_event_keys.delivery_count + 1,
                       last_seen_at = now()
         RETURNING delivery_count`,
        [input.source, providerEventId],
      );
      deliveryCount = Number(key.rows[0]?.delivery_count ?? 0);
    }

    const status = resolveWebhookStatus({
      errored: input.errored,
      deliveryCount,
      actedOn: input.actedOn,
    });

    await client.query(
      `INSERT INTO app.webhook_events
         (source, event_type, provider_event_id, status,
          request_ip, ip_source, ip_trusted, response_code,
          headers_redacted, payload_redacted, payload_hash,
          related_type, related_id, agent_id, agency_id)
       VALUES ($1, $2, $3, $4,
               $5::inet, $6, $7, $8,
               $9::jsonb, $10::jsonb, $11,
               $12, $13, $14::uuid, $15::uuid)`,
      [
        input.source,
        safeEventType(input.eventType),
        providerEventId,
        status,
        ip.ip === "unknown" ? null : ip.ip,
        ip.source,
        ip.trusted,
        input.responseCode ?? null,
        JSON.stringify(headers),
        payload.redacted ? JSON.stringify(payload.redacted) : null,
        payloadHash,
        relatedType,
        relatedId,
        asUuid(input.agentId),
        asUuid(input.agencyId),
      ],
    );

    if (!ownsTransaction) {
      await client.query(`RELEASE SAVEPOINT ${savepoint}`);
    } else {
      await client.query("COMMIT");
    }
    return { status, deliveryCount };
  } catch (error) {
    console.warn(
      "[webhook-log] evidence write failed:",
      String(error).slice(0, 200),
    );
    // A failed cleanup means the connection may be in an unknown state —
    // an open transaction, a broken socket, a half-written command. Such a
    // client must NOT go back into the pool as if it were healthy, so it is
    // released WITH the error, which tells node-postgres to destroy it.
    let cleanupFailed = false;
    try {
      if (client && transactionOpen) {
        // A plain ROLLBACK is correct for our own transaction, and it is
        // also the right cleanup for a BEGIN that failed before it opened.
        await client.query("ROLLBACK");
      } else if (client) {
        // Undo only this write, and leave the caller's transaction alive.
        await client.query("ROLLBACK TO SAVEPOINT webhook_log_write");
        await client.query("RELEASE SAVEPOINT webhook_log_write");
      }
    } catch {
      cleanupFailed = true;
    }
    if (cleanupFailed && client && acquired) {
      client.release(error instanceof Error ? error : new Error(String(error)));
      released = true;
    }
    return fallback();
  } finally {
    // The caller's client is the caller's; only release what we took.
    if (client && acquired && !released) {
      client.release();
    }
  }
}
