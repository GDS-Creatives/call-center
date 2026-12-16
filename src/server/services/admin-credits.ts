/**
 * Admin wallet adjustments — Phase D3 (Admin › Payments › Credits).
 *
 * WHAT THIS SERVICE IS
 * --------------------
 * A manual credit or debit is money moving with no Stripe receipt behind
 * it. The platform therefore has to be able to answer, later and without
 * asking anyone: who moved it, from which IP, how much, to whose wallet,
 * and why. This service is the ONLY way an admin touches a wallet pot
 * outside the normal payment flow, and it always writes BOTH halves in one
 * transaction:
 *
 *   * `app.wallet_entries` — the money movement itself (append-only).
 *   * `app.audit_logs`     — the trail (who / from where / why).
 *
 * If the audit row cannot be written, the money does not move. A wallet
 * change without a trail is worse than no wallet change at all.
 *
 * THE MONEY RULES (Phase D1/D2 invariants, restated)
 * ---------------------------------------------------
 * 1. One pot per AGENT (`agent_id` when present) or per AGENCY
 *    (`agent_id IS NULL`). The `agency_id` on an agent row is bookkeeping,
 *    not balance identity.
 * 2. The ledger is APPEND-ONLY. An adjustment is a NEW row; it never edits
 *    an old one.
 * 3. `running_balance` is maintained by the database (migration 0078 +
 *    0087's statement-level re-stitch). The app never writes it.
 * 4. ONE GLOBAL LOCK ORDER on every money path:
 *       `agency-funds:<agency>` → AGENCY pot → AGENT pot
 *    A bulk import touches many pots, so it pre-acquires EVERY affected
 *    lock in that exact order before it writes anything. Two imports that
 *    touch the same pots can therefore never deadlock.
 * 5. A debit may never overdraw a pot. The balance is read UNDER the pot
 *    lock, so the check and the write are atomic.
 */

import crypto from "node:crypto";
import { query, queryOne, transaction } from "@/server/db";
import { walletEntries, type WalletEntryRow } from "@/server/repositories";
import type { PoolClient } from "pg";
import {
  assignRowKeys,
  fileBatchId,
  fingerprintRows,
  parseCreditCsv,
  type CreditKind,
  type ParsedCreditRow,
} from "@/domain/credit-csv";
import { AppError } from "@/server/errors";

/** The audit action every admin wallet adjustment writes. */
export const ADJUSTMENT_AUDIT_ACTION = "wallet_adjustment";

/**
 * The largest amount the admin-credit API may apply, in cents.
 *
 * `Number.MAX_SAFE_INTEGER` (9 007 199 254 740 991) is BELOW Postgres'
 * bigint ceiling (9 223 372 036 854 775 807), so every accepted amount is
 * exactly representable in JavaScript AND storable in the ledger. A larger
 * amount would either lose cents silently (a float rounded into a bigint)
 * or overflow the column — so it is refused at the boundary instead.
 */
export const MAX_ADJUSTMENT_CENTS = Number.MAX_SAFE_INTEGER;

/**
 * Reject an amount that the ledger cannot hold EXACTLY.
 *
 * `Number.isInteger` is not enough: 9007199254740993 is an integer, but it
 * is not a SAFE integer, so JavaScript cannot represent it and the cents
 * would silently change on the way to the database.
 */
function assertAmountIsStorable(amountCents: number, label: string): void {
  if (!Number.isSafeInteger(amountCents)) {
    throw new AppError(
      "The amount must be a whole number of cents no larger than " +
        `${MAX_ADJUSTMENT_CENTS.toLocaleString("en-US")}.`,
      400,
    );
  }
  if (Math.abs(amountCents) > MAX_ADJUSTMENT_CENTS) {
    throw new AppError(
      `The amount for ${label} is too large — the ledger can hold at most ` +
        `${MAX_ADJUSTMENT_CENTS.toLocaleString("en-US")} cents.`,
      400,
    );
  }
}

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------

export interface ResolvedCreditTarget {
  kind: CreditKind;
  /** The agency the movement is booked against (required by the ledger). */
  agencyId: string;
  /** The agent whose pot is being moved, or null for the agency pot. */
  agentId: string | null;
  /** `AG-0002` / `AC-0001` when the row has one. */
  displayCode: string | null;
  /** Human label for the UI and the audit trail. */
  label: string;
}

interface AgentLookupRow {
  id: string;
  agency_id: string | null;
  display_code: string | null;
  user_name: string;
  user_email: string;
}

interface AgencyLookupRow {
  id: string;
  name: string;
  slug: string;
  display_code: string | null;
}

const AGENT_JOIN = `
  FROM app.agents a
  LEFT JOIN app.memberships m ON m.id = a.membership_id
  LEFT JOIN "user" u ON u.id = m.user_id
  LEFT JOIN "user" u2 ON u2.id = a.user_id`;

const AGENT_SELECT = `
  SELECT a.id::text AS id,
         a.agency_id::text AS agency_id,
         a.display_code,
         COALESCE(u.name, u2.name, '') AS user_name,
         COALESCE(u.email, u2.email, '') AS user_email`;

/**
 * Resolve an agent from a display code, an email address, or a uuid.
 *
 * Names are deliberately NOT accepted: two agents can share a name, and
 * crediting the wrong wallet is not a mistake the platform can undo. The
 * error message tells the admin exactly what to use instead.
 */
async function lookupAgent(target: string, client?: PoolClient): Promise<AgentLookupRow[]> {
  const byIdOrCode = await query<AgentLookupRow>(
    `${AGENT_SELECT}
     ${AGENT_JOIN}
     WHERE a.deleted_at IS NULL
       AND (a.id::text = $1 OR upper(a.display_code) = upper($1))
     ORDER BY a.created_at
     LIMIT 2`,
    [target],
    client,
  );
  if (byIdOrCode.length > 0) return byIdOrCode;

  return query<AgentLookupRow>(
    `${AGENT_SELECT}
     ${AGENT_JOIN}
     WHERE a.deleted_at IS NULL
       AND lower(COALESCE(u.email, u2.email, '')) = lower($1)
     ORDER BY a.created_at
     LIMIT 2`,
    [target],
    client,
  );
}

/** Resolve an agency from a display code, a slug, a name, or a uuid. */
async function lookupAgency(target: string, client?: PoolClient): Promise<AgencyLookupRow[]> {
  return query<AgencyLookupRow>(
    `SELECT id::text AS id, name, slug, display_code
       FROM app.agencies
      WHERE deleted_at IS NULL
        AND (id::text = $1
             OR upper(display_code) = upper($1)
             OR lower(slug) = lower($1)
             OR lower(name) = lower($1))
      ORDER BY created_at
      LIMIT 2`,
    [target],
    client,
  );
}

/**
 * Resolve a CSV target (or a UI pick) into the pot it belongs to.
 *
 * Returns a human-readable message instead of throwing so the bulk import
 * can report EVERY bad line at once instead of stopping at the first.
 */
export async function resolveCreditTarget(
  kind: CreditKind,
  target: string,
  client?: PoolClient,
): Promise<{ ok: true; target: ResolvedCreditTarget } | { ok: false; message: string }> {
  const trimmed = target.trim();
  if (!trimmed) return { ok: false, message: "The target is empty." };

  if (kind === "agency") {
    const rows = await lookupAgency(trimmed, client);
    if (rows.length === 0) {
      return { ok: false, message: `No agency matches "${trimmed}".` };
    }
    if (rows.length > 1) {
      return {
        ok: false,
        message: `"${trimmed}" matches more than one agency — use the agency code (AC-0001) or the id.`,
      };
    }
    const row = rows[0];
    return {
      ok: true,
      target: {
        kind: "agency",
        agencyId: row.id,
        agentId: null,
        displayCode: row.display_code,
        label: row.display_code ? `${row.name} (${row.display_code})` : row.name,
      },
    };
  }

  const rows = await lookupAgent(trimmed, client);
  if (rows.length === 0) {
    return {
      ok: false,
      message: `No agent matches "${trimmed}" — use the agent code (AG-0002), their email, or their id.`,
    };
  }
  if (rows.length > 1) {
    return {
      ok: false,
      message: `"${trimmed}" matches more than one agent — use the agent code (AG-0002) or the id.`,
    };
  }
  const row = rows[0];
  if (!row.agency_id) {
    return {
      ok: false,
      message: `Agent ${row.display_code ?? row.id} has no agency yet — credit the agency instead.`,
    };
  }
  const who = row.user_name || row.user_email || row.display_code || row.id;
  return {
    ok: true,
    target: {
      kind: "agent",
      agencyId: row.agency_id,
      agentId: row.id,
      displayCode: row.display_code,
      label: row.display_code ? `${who} (${row.display_code})` : who,
    },
  };
}

// ---------------------------------------------------------------------------
// Locks
// ---------------------------------------------------------------------------

export type WalletLock =
  | { phase: 0; key: string; kind: "agency-funds"; agencyId: string; agentId: null }
  | { phase: 1; key: string; kind: "agency-pot"; agencyId: string; agentId: null }
  | { phase: 2; key: string; kind: "agent-pot"; agencyId: string; agentId: string };

/**
 * Build the ordered lock plan for a set of pots.
 *
 * The order is the ONE global money lock order:
 *
 *   phase 0  `agency-funds:<agency>`  — serialises the agency-money writers
 *   phase 1  AGENCY pot               — the agency's own ledger
 *   phase 2  AGENT pot                — the agent's wallet
 *
 * Within a phase the locks are sorted by id, so two imports that touch the
 * same pots ALWAYS take them in the same order — no deadlock is possible.
 *
 * Exported (and pure) so the order can be unit-tested without a database.
 */
export function buildLockPlan(
  targets: Array<{ agencyId: string; agentId: string | null }>,
): WalletLock[] {
  const agencyFunds = new Set<string>();
  const agencyPots = new Set<string>();
  const agentPots = new Map<string, string>();

  for (const t of targets) {
    agencyFunds.add(t.agencyId);
    if (t.agentId) {
      // The agent pot is keyed by the AGENT alone; the agency id is only
      // carried along because the shared helper takes both.
      if (!agentPots.has(t.agentId)) agentPots.set(t.agentId, t.agencyId);
    } else {
      agencyPots.add(t.agencyId);
    }
  }

  const plan: WalletLock[] = [];
  for (const id of [...agencyFunds].sort()) {
    plan.push({ phase: 0, key: `agency-funds:${id}`, kind: "agency-funds", agencyId: id, agentId: null });
  }
  for (const id of [...agencyPots].sort()) {
    plan.push({ phase: 1, key: `wallet-pot:agency:${id}`, kind: "agency-pot", agencyId: id, agentId: null });
  }
  for (const id of [...agentPots.keys()].sort()) {
    plan.push({
      phase: 2,
      key: `wallet-pot:agent:${id}`,
      kind: "agent-pot",
      agencyId: agentPots.get(id)!,
      agentId: id,
    });
  }
  return plan;
}

/** Take every lock in the plan, in order, on the given transaction. */
export async function acquireWalletLocks(plan: WalletLock[], client: PoolClient): Promise<void> {
  for (const lock of plan) {
    if (lock.kind === "agency-funds") {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [lock.key]);
    } else {
      await walletEntries.lockPot(lock.agencyId, lock.agentId, client);
    }
  }
}

// ---------------------------------------------------------------------------
// Applying money
// ---------------------------------------------------------------------------

/**
 * The ledger types an admin movement may carry.
 *
 * The admin Credits screen always writes `manual_adjustment`; the legacy
 * `POST /api/v1/wallet/entries` route carries the caller's own type. The
 * list is a whitelist so an unknown type is a clear 400 instead of a
 * database error.
 */
export const LEDGER_TYPES = [
  "top_up",
  "reserve",
  "release",
  "charge",
  "refund",
  "manual_adjustment",
  "payout",
  "disposition_payout",
  "transfer",
] as const;

export interface WalletAdjustment {
  kind: CreditKind;
  agencyId: string;
  agentId: string | null;
  displayCode: string | null;
  label: string;
  /** Signed cents — positive credits the pot, negative debits it. */
  amountCents: number;
  reason: string | null;
  idempotencyKey: string;
  providerReference: string;
  /** The ledger type. Defaults to `manual_adjustment`. */
  type?: (typeof LEDGER_TYPES)[number];
  /** ISO currency code. Defaults to `USD`. */
  currency?: string;
  /** The call this movement belongs to, when the caller supplied one. */
  callId?: string | null;
  /** Extra audit metadata (e.g. the import's batch id). */
  auditExtra?: Record<string, unknown>;
}

export interface AdjustmentActor {
  userId: string | null;
  name: string | null;
  /**
   * The request's proxy-derived IP — the D3 gate: every entry records an
   * IP attribution. It is only a real address when the deployment's
   * trusted-proxy contract selected and validated the source header;
   * otherwise it is `unknown`.
   */
  ip: string;
  userAgent: string | null;
  /**
   * Which header supplied (or attempted to supply) the IP. Recorded in the
   * trail so an auditor can see where the address came from.
   */
  ipSource?: "x-forwarded-for" | "x-real-ip" | "unknown";
  /**
   * Whether the source header was trusted by the deployment's proxy
   * contract.
   *
   * The CALLER decides this — it is resolved by `clientIpDetails` at the
   * edge, where the trusted-proxy contract is known. The service NEVER
   * guesses a trusted source from a known one: when the caller does not
   * say, the answer is `false` — the trail fails closed.
   */
  ipTrusted?: boolean;
}

/**
 * Did the edge actually resolve an address?
 *
 * `clientIpDetails` returns `unknown` when the proxy header was absent,
 * untrusted, or did not contain a valid IP. A configured-but-invalid
 * proxy header therefore resolves to NO address — and an address the trail
 * never resolved is not a trusted address, whatever the header said.
 * The trail fails closed: it says "trusted" only for an address it holds.
 */
function isResolvedIp(ip: string | null | undefined): boolean {
  return typeof ip === "string" && ip.length > 0 && ip !== "unknown";
}

export interface AdjustmentOutcome {
  idempotencyKey: string;
  status: "applied" | "skipped";
  entryId: string | null;
  amountCents: number;
  balanceAfter: number | null;
  reason: string | null;
  /** The stored ledger row (null when the movement was skipped). */
  entry: WalletEntryRow | null;
}

function potKey(agencyId: string, agentId: string | null): string {
  return agentId ? `agent:${agentId}` : `agency:${agencyId}`;
}

/**
 * Apply a batch of adjustments.
 *
 * ALL OR NOTHING: if any adjustment would overdraw its pot, or the write
 * fails, nothing is applied — the transaction rolls back and the audit
 * trail stays consistent with the ledger.
 *
 * The locks are taken BEFORE the balances are read, so the balance check
 * and the write are atomic against every other money path.
 *
 * `client` lets a caller supply its OWN transaction (the live-database
 * verification gate runs the whole flow inside a transaction it rolls
 * back). Without it the service opens and commits its own transaction.
 */
export async function applyWalletAdjustments(
  adjustments: WalletAdjustment[],
  actor: AdjustmentActor,
  source: "admin_credits" | "admin_credits_bulk" | "wallet_agent_topup",
  client?: PoolClient,
): Promise<AdjustmentOutcome[]> {
  if (adjustments.length === 0) return [];

  const run = async (c: PoolClient): Promise<AdjustmentOutcome[]> => {
    // 0. Every amount is checked BEFORE anything is written. The ledger's
    //    amount column is a bigint and the app counts in JavaScript
    //    numbers, so an amount that is not a SAFE integer would lose cents
    //    on the way in — or overflow the column.
    for (const adj of adjustments) {
      assertAmountIsStorable(adj.amountCents, adj.label);
    }

    // 1. EVERY affected pot lock, in the global order.
    await acquireWalletLocks(
      buildLockPlan(adjustments.map((a) => ({ agencyId: a.agencyId, agentId: a.agentId }))),
      c,
    );

    // 2. Which of these adjustments are already in the ledger? (Re-uploading
    //    the same file must never credit a wallet twice.) Checked UNDER the
    //    locks, so a concurrent import of the same file is seen too.
    const keys = adjustments.map((a) => a.idempotencyKey);
    const existing = await query<{ idempotency_key: string }>(
      "SELECT idempotency_key FROM app.wallet_entries WHERE idempotency_key = ANY($1::text[])",
      [keys],
      c,
    );
    const alreadyThere = new Set(existing.map((r) => r.idempotency_key));

    const pending = adjustments.filter((a) => !alreadyThere.has(a.idempotencyKey));
    const outcomes = new Map<string, AdjustmentOutcome>(
      adjustments.map((a) => [
        a.idempotencyKey,
        {
          idempotencyKey: a.idempotencyKey,
          status: "skipped" as const,
          entryId: null,
          amountCents: a.amountCents,
          balanceAfter: null,
          reason: a.reason,
          entry: null,
        },
      ]),
    );
    if (pending.length === 0) return [...outcomes.values()];

    // A batch must never carry the SAME idempotency key twice: the second
    // row would collide with the first inside the INSERT and the audit trail
    // would name one ledger row twice. Keep the first, skip the rest.
    const seenKeys = new Set<string>();
    const unique = pending.filter((a) => {
      if (seenKeys.has(a.idempotencyKey)) return false;
      seenKeys.add(a.idempotencyKey);
      return true;
    });

    // 3. Balances, read under the pot locks.
    const balances = new Map<string, number>();
    for (const adj of pending) {
      const key = potKey(adj.agencyId, adj.agentId);
      if (balances.has(key)) continue;
      const balance = adj.agentId
        ? await walletEntries.sumByAgent(adj.agentId, c)
        : await walletEntries.sumByAgency(adj.agencyId, c);
      balances.set(key, balance);
    }

    // 3a. The ids are assigned BY US, sorted, so that the pot order
    //     (`created_at`, `id`) matches the order of the file. Every row of
    //     one INSERT shares the transaction's `created_at`, so the id is the
    //     only tie-break — and a random id would scramble the order of the
    //     rows, making "balance after this line" meaningless.
    const ids = unique.map(() => crypto.randomUUID()).sort();
    const prepared = unique.map((adj, i) => ({ adj, id: ids[i] }));

    // 4. A debit may never overdraw the pot. A CREDIT is always allowed:
    //    a pot can legitimately be negative after a refund reversal, and a
    //    repayment moves that pot back toward zero even when it has not yet
    //    reached zero.
    const running = new Map(balances);
    for (const { adj } of prepared) {
      const key = potKey(adj.agencyId, adj.agentId);
      const current = running.get(key)!;
      const next = current + adj.amountCents;
      if (adj.amountCents < 0 && next < 0) {
        throw new AppError(
          `A debit of ${formatCentsForMessage(adj.amountCents)} would overdraw ${adj.label} ` +
            `(balance ${formatCentsForMessage(current)}).`,
          400,
        );
      }
      running.set(key, next);
    }

    // 5. The ledger rows — ONE statement for the whole batch. The
    //    statement-level re-stitch (migration 0087) keeps `running_balance`
    //    correct for a multi-row insert, which the BEFORE-row trigger alone
    //    does NOT.
    const inserted = await query<{ id: string; idempotency_key: string }>(
      `INSERT INTO app.wallet_entries
         (id, agency_id, agent_id, type, amount_cents, currency, call_id, provider_reference, idempotency_key)
       SELECT x.id::uuid,
              x.agency_id::uuid,
              x.agent_id::uuid,
              x.type::app.ledger_type,
              x.amount_cents::bigint,
              x.currency,
              x.call_id,
              x.provider_reference,
              x.idempotency_key
         FROM unnest($1::uuid[], $2::uuid[], $3::uuid[], $7::text[], $4::bigint[], $8::text[], $9::uuid[], $5::text[], $6::text[])
              AS x(id, agency_id, agent_id, type, amount_cents, currency, call_id, provider_reference, idempotency_key)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id::text, idempotency_key`,
      [
        prepared.map((p) => p.id),
        prepared.map((p) => p.adj.agencyId),
        prepared.map((p) => p.adj.agentId),
        prepared.map((p) => p.adj.amountCents),
        prepared.map((p) => p.adj.providerReference),
        prepared.map((p) => p.adj.idempotencyKey),
        prepared.map((p) => p.adj.type ?? "manual_adjustment"),
        prepared.map((p) => p.adj.currency?.trim().toUpperCase() || "USD"),
        prepared.map((p) => p.adj.callId ?? null),
      ],
      c,
    );
    const insertedByKey = new Map(inserted.map((r) => [r.idempotency_key, r]));

    // 6. The authoritative rows. `RETURNING` would show the BEFORE
    //    trigger's value (wrong for a multi-row insert — the re-stitch runs
    //    at the END of the statement), so the rows are read back now that
    //    the re-stitch has run.
    const insertedIds = inserted.map((r) => r.id);
    const balanceRows = insertedIds.length
      ? await query<{
          id: string;
          running_balance: string;
          agency_id: string;
          agent_id: string | null;
          type: string;
          amount_cents: string;
          currency: string;
          call_id: string | null;
          provider_reference: string | null;
          idempotency_key: string;
          created_at: string;
        }>(
          `SELECT id::text AS id,
                  running_balance::text AS running_balance,
                  agency_id::text AS agency_id,
                  agent_id::text AS agent_id,
                  type::text AS type,
                  amount_cents::text AS amount_cents,
                  currency,
                  call_id::text AS call_id,
                  provider_reference,
                  idempotency_key,
                  created_at
             FROM app.wallet_entries
            WHERE id = ANY($1::uuid[])`,
          [insertedIds],
          c,
        )
      : [];
    const rowById = new Map(balanceRows.map((r) => [r.id, r]));

    const applied: Array<{ adj: WalletAdjustment; entryId: string; balanceAfter: number }> = [];
    for (const { adj, id } of prepared) {
      const row = insertedByKey.get(adj.idempotencyKey);
      if (!row) continue; // lost a race with a concurrent identical import
      const stored = rowById.get(row.id);
      const balanceAfter = stored ? parseInt(stored.running_balance, 10) : 0;
      applied.push({ adj, entryId: row.id, balanceAfter });
      outcomes.set(adj.idempotencyKey, {
        idempotencyKey: adj.idempotencyKey,
        status: "applied",
        entryId: row.id,
        amountCents: adj.amountCents,
        balanceAfter,
        reason: adj.reason,
        entry: stored
          ? {
              id: stored.id,
              agency_id: stored.agency_id,
              agent_id: stored.agent_id,
              type: stored.type,
              amount_cents: parseInt(stored.amount_cents, 10),
              currency: stored.currency,
              call_id: stored.call_id,
              provider_reference: stored.provider_reference,
              idempotency_key: stored.idempotency_key,
              created_at: stored.created_at,
              running_balance: balanceAfter,
            }
          : null,
      });
    }

    // 7. The trail — one audit row per applied movement, in the SAME
    //    transaction. If this fails, the money does not move.
    if (applied.length > 0) {
      // The caller resolves the IP under the deployment's trusted-proxy
      // contract and says whether the source was trusted. The service never
      // infers it — a caller that does not say is treated as UNTRUSTED,
      // because an audit trail must never overstate what it can prove. An
      // address that was never resolved (`unknown`) is never trusted either.
      const ipTrusted = actor.ipTrusted === true && isResolvedIp(actor.ip);
      await query(
        `INSERT INTO app.audit_logs
           (agency_id, actor_user_id, action, target_type, target_id, ip_address, user_agent, metadata)
         SELECT x.agency_id::uuid,
                x.actor_user_id,
                $3,
                'wallet_entry',
                x.target_id,
                x.ip_address,
                x.user_agent,
                jsonb_build_object(
                  'amount_cents', x.amount_cents::bigint,
                  'reason', x.reason,
                  'kind', x.kind,
                  'entry_type', x.entry_type,
                  'agent_id', x.agent_id,
                  'display_code', x.display_code,
                  'label', x.label,
                  'balance_after', x.balance_after::bigint,
                  'source', $4::text,
                  'ip_source', x.ip_source,
                  'ip_trusted', x.ip_trusted
                ) || coalesce(x.extra::jsonb, '{}'::jsonb)
           FROM unnest($1::uuid[], $2::text[], $5::uuid[], $6::text[], $7::text[], $8::bigint[],
                       $9::text[], $10::text[], $11::text[], $12::text[], $13::text[], $14::text[],
                       $15::bigint[], $16::text[], $17::text[], $18::boolean[])
                AS x(agency_id, actor_user_id, target_id, ip_address, user_agent, amount_cents,
                     reason, kind, entry_type, agent_id, display_code, label, balance_after,
                     extra, ip_source, ip_trusted)`,
        [
          applied.map((a) => a.adj.agencyId),
          applied.map((a) => actor.userId),
          ADJUSTMENT_AUDIT_ACTION,
          source,
          applied.map((a) => a.entryId),
          applied.map((a) => actor.ip),
          applied.map((a) => actor.userAgent),
          applied.map((a) => a.adj.amountCents),
          applied.map((a) => a.adj.reason),
          applied.map((a) => a.adj.kind),
          applied.map((a) => a.adj.type ?? "manual_adjustment"),
          applied.map((a) => a.adj.agentId),
          applied.map((a) => a.adj.displayCode),
          applied.map((a) => a.adj.label),
          applied.map((a) => a.balanceAfter),
          applied.map((a) =>
            a.adj.auditExtra ? JSON.stringify(a.adj.auditExtra) : null,
          ),
          applied.map((a) => actor.ipSource ?? "unknown"),
          applied.map((a) => ipTrusted),
        ],
        c,
      );
    }

    return [...outcomes.values()];
  };

  return client ? run(client) : transaction(run);
}

function formatCentsForMessage(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toFixed(2)}`;
}

// ---------------------------------------------------------------------------
// Single adjustment
// ---------------------------------------------------------------------------

export interface SingleAdjustmentInput {
  kind: CreditKind;
  /** The agent code / email / id, or the agency code / slug / name / id. */
  target: string;
  /** Signed cents — the caller decides the sign (credit vs debit). */
  amountCents: number;
  reason: string | null;
  /** Optional client-supplied key, so a double-clicked button cannot
   *  credit a wallet twice. Defaults to a fresh `manual_<uuid>`. */
  idempotencyKey?: string;
}

export interface SingleAdjustmentResult {
  entryId: string;
  amountCents: number;
  balanceAfter: number;
  label: string;
  displayCode: string | null;
  idempotencyKey: string;
}

/** Apply ONE adjustment (the `+ Add credits` form). */
export async function applySingleAdjustment(
  input: SingleAdjustmentInput,
  actor: AdjustmentActor,
  client?: PoolClient,
): Promise<SingleAdjustmentResult> {
  if (!Number.isInteger(input.amountCents) || input.amountCents === 0) {
    throw new AppError("The amount must be a non-zero whole number of cents.", 400);
  }
  assertAmountIsStorable(input.amountCents, input.target);
  const resolved = await resolveCreditTarget(input.kind, input.target, client);
  if (!resolved.ok) throw new AppError(resolved.message, 400);

  const idempotencyKey = input.idempotencyKey?.trim() || `manual_${crypto.randomUUID()}`;
  const [outcome] = await applyWalletAdjustments(
    [
      {
        kind: resolved.target.kind,
        agencyId: resolved.target.agencyId,
        agentId: resolved.target.agentId,
        displayCode: resolved.target.displayCode,
        label: resolved.target.label,
        amountCents: input.amountCents,
        reason: input.reason,
        idempotencyKey,
        providerReference: "admin-credits",
      },
    ],
    actor,
    "admin_credits",
    client,
  );

  if (!outcome || outcome.status !== "applied" || !outcome.entryId) {
    throw new AppError("This adjustment was already applied — nothing was changed.", 409);
  }

  return {
    entryId: outcome.entryId,
    amountCents: outcome.amountCents,
    balanceAfter: outcome.balanceAfter ?? 0,
    label: resolved.target.label,
    displayCode: resolved.target.displayCode,
    idempotencyKey,
  };
}

// ---------------------------------------------------------------------------
// Bulk CSV import
// ---------------------------------------------------------------------------

export interface BulkImportLineResult {
  line: number;
  kind: CreditKind;
  target: string;
  label: string | null;
  amountCents: number;
  reason: string | null;
  status: "applied" | "skipped";
  entryId: string | null;
  balanceAfter: number | null;
  message: string | null;
}

export interface BulkImportResult {
  batchId: string;
  contentFingerprint: string;
  applied: number;
  skipped: number;
  lines: BulkImportLineResult[];
  errors: Array<{ line: number; message: string }>;
}

export interface BulkImportInput {
  csv: string;
  actor: AdjustmentActor;
  /** Set by the admin after the "these rows were already imported" warning. */
  confirmRepeat?: boolean;
  /** Optional caller-owned transaction (the live-database gate). */
  client?: PoolClient;
}

/**
 * Was this exact set of adjustments already imported?
 *
 * The check is on the CONTENT fingerprint (order-independent), so the
 * admin is warned even when they re-uploaded a slightly different file.
 * `same_batch` tells the caller whether it was literally THE SAME FILE
 * (the batch id is the hash of the file's bytes) — in that case there is
 * nothing to confirm: the idempotency keys make the second import a
 * no-op, and the honest answer is "already applied".
 */
export async function findPreviousImport(
  contentFingerprint: string,
  batchId?: string,
  client?: PoolClient,
): Promise<{
  created_at: string;
  count: number;
  batch_id: string | null;
  same_batch: boolean;
} | null> {
  const row = await queryOne<{
    created_at: string;
    count: string;
    batch_id: string | null;
    same_batch: boolean;
  }>(
    `SELECT min(al.created_at)::text AS created_at,
            count(*)::text AS count,
            max(al.metadata->>'batch_id') AS batch_id,
            bool_or(al.metadata->>'batch_id' = $3) AS same_batch
       FROM app.audit_logs al
      WHERE al.action = $1
        AND al.metadata->>'content_fingerprint' = $2`,
    [ADJUSTMENT_AUDIT_ACTION, contentFingerprint, batchId ?? null],
    client,
  );
  if (!row || !row.created_at) return null;
  return {
    created_at: row.created_at,
    count: parseInt(row.count, 10),
    batch_id: row.batch_id,
    same_batch: !!row.same_batch,
  };
}

/**
 * Import a CSV of adjustments.
 *
 * ALL OR NOTHING: every line is resolved and checked BEFORE anything is
 * written, so a typo on line 9 cannot leave lines 1-8 applied. The whole
 * batch lands in ONE transaction, in ONE multi-row INSERT.
 *
 * THE TARGETS ARE RESOLVED INSIDE THE TRANSACTION. Resolving them before
 * the transaction opened left a window in which an agent could change
 * agency: the row would then be booked against the OLD agency while the
 * agent already belonged to a new one. No money was ever misapplied — the
 * pot is keyed by the AGENT id, and the agency id on an agent row is
 * bookkeeping — but the bookkeeping was stale. Resolving inside the
 * transaction closes the window as far as it can be closed: an agent that
 * moves agency in the same instant still leaves the row booked against the
 * agency the agent had when the transaction read it, and the ledger's
 * per-agent pot identity is what makes that harmless.
 */
export async function importCreditCsv(input: BulkImportInput): Promise<BulkImportResult> {
  const parsed = parseCreditCsv(input.csv);
  const batchId = fileBatchId(input.csv);
  const contentFingerprint = fingerprintRows(parsed.rows);

  const errors = parsed.errors.map((e) => ({ line: e.line, message: e.message }));

  // The row keys are derived from the CONTENT, so they do not depend on the
  // database and can be computed before the transaction opens.
  const keyed = assignRowKeys(parsed.rows);

  const run = async (client: PoolClient): Promise<BulkImportResult> => {
    // Serialize the CHECK and the WRITE for one content fingerprint. The
    // lock is transaction-scoped, so it is held from this check through the
    // ledger + audit INSERTs until the transaction commits. A concurrent
    // import of the same content waits here and then sees the first import's
    // audit rows instead of racing past a stale "not imported yet" answer.
    await query(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      [`admin-credits-import:${contentFingerprint}`],
      client,
    );

    // Resolve every line INSIDE the transaction (see the note above).
    const resolved: Array<{
      row: ParsedCreditRow & { key: string };
      target: ResolvedCreditTarget;
    }> = [];
    for (const row of keyed) {
      const result = await resolveCreditTarget(row.kind, row.target, client);
      if (!result.ok) {
        errors.push({ line: row.line, message: result.message });
        continue;
      }
      resolved.push({ row, target: result.target });
    }

    if (errors.length > 0 || resolved.length === 0) {
      // Nothing was written: the caller turns these into a 422 and the
      // admin fixes the file.
      return {
        batchId,
        contentFingerprint,
        applied: 0,
        skipped: 0,
        lines: [],
        errors:
          errors.length > 0
            ? errors
            : [{ line: 1, message: "The file has no rows to import." }],
      };
    }

    const adjustments: WalletAdjustment[] = resolved.map(({ row, target }) => ({
      kind: target.kind,
      agencyId: target.agencyId,
      agentId: target.agentId,
      displayCode: target.displayCode,
      label: target.label,
      amountCents: row.amountCents,
      reason: row.reason,
      idempotencyKey: `manual_bulk_${batchId}_${row.key}`,
      providerReference: `admin-credits-bulk:${batchId}`,
      // The content fingerprint + batch id let a later import of the same
      // content be recognised (and warned about) before money moves again.
      auditExtra: { content_fingerprint: contentFingerprint, batch_id: batchId },
    }));

    // The same content was already imported (maybe from a slightly different
    // file). Warn before moving money again — the admin confirms explicitly.
    const previous = await findPreviousImport(contentFingerprint, batchId, client);
    if (previous && !previous.same_batch && !input.confirmRepeat) {
      throw new AppError(
        `These exact adjustments were already imported on ${previous.created_at.slice(0, 10)} ` +
          `(${previous.count} entries). Nothing was applied. Confirm to apply them again.`,
        409,
      );
    }

    // NOTE: an intentional re-application of the EXACT same bytes is not
    // possible: the batch id is the hash of those bytes, so every row keeps
    // the same idempotency key and is skipped as a no-op. Re-applying the
    // same adjustments intentionally therefore requires changed file bytes
    // (and, for a different file, confirm_repeat). This is deliberate.
    const outcomes = await applyWalletAdjustments(
      adjustments,
      input.actor,
      "admin_credits_bulk",
      client,
    );
    const outcomeByKey = new Map(outcomes.map((o) => [o.idempotencyKey, o]));

    const lines: BulkImportLineResult[] = resolved.map(({ row, target }) => {
      const outcome = outcomeByKey.get(`manual_bulk_${batchId}_${row.key}`);
      return {
        line: row.line,
        kind: row.kind,
        target: row.target,
        label: target.label,
        amountCents: row.amountCents,
        reason: row.reason,
        status: outcome?.status ?? "skipped",
        entryId: outcome?.entryId ?? null,
        balanceAfter: outcome?.balanceAfter ?? null,
        message:
          outcome?.status === "skipped"
            ? "Already applied — this exact file was imported before."
            : null,
      };
    });

    return {
      batchId,
      contentFingerprint,
      applied: lines.filter((l) => l.status === "applied").length,
      skipped: lines.filter((l) => l.status === "skipped").length,
      lines,
      errors: [],
    };
  };

  // The caller may own the transaction (the live-database gate does), or the
  // service opens one. Either way, the previous-import check and the money
  // write above use the SAME transaction client.
  return input.client ? run(input.client) : transaction(run);
}

// ---------------------------------------------------------------------------
// The trail
// ---------------------------------------------------------------------------

export interface AdjustmentAuditRow {
  id: string;
  created_at: string;
  agency_id: string;
  agency_name: string | null;
  agency_code: string | null;
  agent_id: string | null;
  agent_code: string | null;
  agent_name: string | null;
  amount_cents: number;
  reason: string | null;
  /** The ledger type of the movement (`manual_adjustment` for an admin). */
  entry_type: string | null;
  actor_user_id: string | null;
  actor_name: string | null;
  ip_address: string | null;
  /** Which header supplied (or attempted to supply) the IP. */
  ip_source: string | null;
  /** Whether the configured trusted-proxy contract backed the IP source. */
  ip_trusted: boolean | null;
  user_agent: string | null;
  wallet_entry_id: string | null;
  source: string | null;
  balance_after: number | null;
}

/** The recent-adjustments list behind the Credits tab. */
export async function listRecentAdjustments(params: {
  page?: number;
  limit?: number;
  agencyId?: string;
  agentId?: string;
  /** Optional caller-owned transaction (the live-database gate). */
  client?: PoolClient;
} = {}): Promise<{ rows: AdjustmentAuditRow[]; total: number }> {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(200, Math.max(1, params.limit ?? 50));
  const offset = (page - 1) * limit;

  const conditions = ["al.action = $1"];
  const args: unknown[] = [ADJUSTMENT_AUDIT_ACTION];
  if (params.agencyId) {
    args.push(params.agencyId);
    conditions.push(`al.agency_id = $${args.length}::uuid`);
  }
  if (params.agentId) {
    args.push(params.agentId);
    conditions.push(`al.metadata->>'agent_id' = $${args.length}`);
  }
  const where = `WHERE ${conditions.join(" AND ")}`;

  const totalRow = await queryOne<{ count: string }>(
    `SELECT count(*)::text AS count FROM app.audit_logs al ${where}`,
    args,
    params.client,
  );

  const rows = await query<AdjustmentAuditRow>(
    `SELECT al.id::text AS id,
            al.created_at,
            al.agency_id::text AS agency_id,
            ag.name AS agency_name,
            ag.display_code AS agency_code,
            al.metadata->>'agent_id' AS agent_id,
            a.display_code AS agent_code,
            COALESCE(au.name, au2.name, '') AS agent_name,
            CASE WHEN al.metadata->>'amount_cents' ~ '^-?[0-9]+$'
                 THEN (al.metadata->>'amount_cents')::bigint END AS amount_cents,
            al.metadata->>'reason' AS reason,
            al.metadata->>'entry_type' AS entry_type,
            al.actor_user_id,
            COALESCE(usr.name, usr.email, '') AS actor_name,
            al.ip_address,
            al.metadata->>'ip_source' AS ip_source,
            CASE WHEN al.metadata ? 'ip_trusted'
                 THEN (al.metadata->>'ip_trusted')::boolean
                 ELSE NULL END AS ip_trusted,
            al.user_agent,
            al.target_id AS wallet_entry_id,
            al.metadata->>'source' AS source,
            CASE WHEN al.metadata->>'balance_after' ~ '^-?[0-9]+$'
                 THEN (al.metadata->>'balance_after')::bigint END AS balance_after
       FROM app.audit_logs al
       LEFT JOIN app.agencies ag ON ag.id = al.agency_id
       LEFT JOIN app.agents a ON a.id::text = al.metadata->>'agent_id'
       LEFT JOIN app.memberships m ON m.id = a.membership_id
       LEFT JOIN "user" au ON au.id = m.user_id
       LEFT JOIN "user" au2 ON au2.id = a.user_id
       LEFT JOIN "user" usr ON usr.id = al.actor_user_id
       ${where}
      ORDER BY al.created_at DESC, al.id DESC
      LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
    [...args, limit, offset],
    params.client,
  );

  return { rows, total: parseInt(totalRow?.count ?? "0", 10) };
}
