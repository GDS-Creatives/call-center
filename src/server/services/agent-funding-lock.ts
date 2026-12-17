import { createHash } from "node:crypto";
import { query } from "@/server/db";
import { agents, walletEntries } from "@/server/repositories";
import { AGENT_EFFECTIVE_OWNER_SQL } from "@/server/repositories/agents";
import { notifications } from "@/server/repositories/notifications";
import { effectiveBalanceSql } from "@/server/repositories/wallet-entries";
import {
  sendFundingLockNotice,
  sendFundingUnlockNotice,
  sendFundingWarningNotice,
} from "@/server/services/action-emails";

/**
 * D8 — the 14-day agent funding lock.
 *
 * THE CONTRACT (client decision 2026-12-10, D-15): an agent with no funding
 * for 14 days is locked out of routing, with a day-10 warning first, and the
 * unlock is AUTOMATIC on funding — no admin step. "Skip if balance > 0": a
 * pot that holds money is never locked.
 *
 * WHY NOTHING IS STORED: the lock is a PREDICATE over the append-only ledger.
 * There is no `locked_at` column and no unlock writer — the predicate is
 * recomputed from the ledger on every read, so the funding row lifts the lock
 * on the next read. A mutable copy of "last funded at" would be a second
 * writable source of truth that could disagree with the money.
 */

/** The day the warning goes out (the notice period before the lock). */
export const FUNDING_WARNING_DAYS = 10;

/** The day the agent is locked out of routing. */
export const FUNDING_LOCK_DAYS = 14;

/**
 * The ledger types that COUNT as funding.
 *
 * ONLY money arriving moves the clock. Debits, charges, refunds, payouts and
 * releases never do — money LEAVING the pot is not funding. The same filter
 * lives in the database function `app.agent_last_funding_at()` (migration
 * 0092); this list is the TypeScript mirror of it and the drift guard in
 * `agent-funding-lock.test.ts` asserts the two agree.
 */
export const FUNDING_TYPES = ["top_up", "transfer", "manual_adjustment"] as const;

export type FundingType = (typeof FUNDING_TYPES)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

/** The outbox topics the funding notices use. */
export const FUNDING_NOTICE_TOPICS = {
  warning: "funding.warning",
  locked: "funding.locked",
  unlocked: "funding.unlocked",
} as const;

/**
 * Is the computed lock APPLIED?
 *
 * WHY THE FLAG DEFAULTS TO OFF: the lock would otherwise lock live agents out
 * the moment the feature switched on. Measured on the live database, 2 of the
 * 9 approved agents have NEVER been funded and hold a zero balance (they
 * would lock on day 1, with no warning ever having reached them). The
 * day-10 warning sweep runs regardless — this flag only decides whether the
 * computed lock is applied to routing and to the Go-Online gate.
 */
export function isFundingLockEnforced(): boolean {
  const raw = (process.env.FUNDING_LOCK_ENFORCEMENT ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true";
}

export interface FundingLockState {
  agentId: string;
  /**
   * The agent's own pot balance (never the agency pot).
   * `null` means UNKNOWN — the balance could not be read. An unknown balance
   * is never treated as zero: a failed read must not look like an empty
   * wallet, because an empty wallet is what makes an agent lock-eligible.
   */
  balanceCents: number | null;
  /** Whether the balance was actually read (`false` = the read failed). */
  balanceKnown: boolean;
  /** The newest funding row in the agent's pot — null when never funded. */
  lastFundingAt: string | null;
  /** When the funding clock started: the last funding, else `agents.created_at`. */
  clockStart: string | null;
  /** Days since the clock started — null when the clock could not be read. */
  daysSinceFunding: number | null;
  /** The computed lock (ledger-derived). */
  fundingLocked: boolean;
  /** The agent is past the day-10 warning (and not positively funded). */
  fundingWarning: boolean;
  /** Whether the computed lock is APPLIED (the environment flag). */
  enforcementEnabled: boolean;
}

/**
 * The clock start: the last funding, or `agents.created_at` for an agent who
 * was never funded. NEVER a mutable column — the ledger is the source.
 */
export function resolveFundingClockStart(
  lastFundingAt: string | null,
  createdAt: string | null,
): string | null {
  return lastFundingAt ?? createdAt ?? null;
}

/**
 * Days since the clock started, as a FRACTION (13.99 stays 13.99) so the
 * 14-day boundary is exact. Null when the clock is unknown.
 */
export function daysSinceFunding(
  clockStart: string | null,
  now: Date = new Date(),
): number | null {
  if (!clockStart) return null;
  const start = new Date(clockStart).getTime();
  if (Number.isNaN(start)) return null;
  return (now.getTime() - start) / DAY_MS;
}

/**
 * THE lock predicate, in one pure function:
 *
 *   locked iff balance <= 0 AND days_since_funding >= 14
 *
 * "Skip if balance > 0" is a SEPARATE condition from the clock — a pot that
 * holds money is never locked, however old the last funding was.
 *
 * AN UNKNOWN BALANCE LOCKS NOBODY. `balanceCents === null` means the balance
 * could not be read (a database error, a missing migration). Treating an
 * unknown balance as zero would make a healthy agent lock-eligible on a
 * transient error — which is exactly the "fail closed on a read error" defect
 * an independent review caught. So an unknown balance produces neither a lock
 * nor a warning: an unknown balance must never take a working agent out of
 * the rota, and must never cry wolf with a false warning either.
 */
export function evaluateFundingLock(input: {
  balanceCents: number | null;
  daysSinceFunding: number | null;
}): { fundingLocked: boolean; fundingWarning: boolean } {
  const { balanceCents, daysSinceFunding: days } = input;
  if (balanceCents == null) return { fundingLocked: false, fundingWarning: false };
  // A negative balance is not "funded" either — it is locked, not skipped.
  const positivelyFunded = balanceCents > 0;
  const fundingLocked = !positivelyFunded && days != null && days >= FUNDING_LOCK_DAYS;
  const fundingWarning = !positivelyFunded && days != null && days >= FUNDING_WARNING_DAYS;
  return { fundingLocked, fundingWarning };
}

/**
 * The lock predicate in SQL — ONE definition, used by the routing gate and
 * the Retreaver ping, so the two can never disagree.
 *
 * It reads the SAME database function the TypeScript reads
 * (`app.agent_last_funding_at()`), so the clock cannot drift either.
 */
export function fundingLockSql(agentAlias = "a", lockDays = FUNDING_LOCK_DAYS): string {
  return `(
    ${effectiveBalanceSql(agentAlias)} <= 0
    AND now() - COALESCE(app.agent_last_funding_at(${agentAlias}.id), ${agentAlias}.created_at)
        >= make_interval(days => ${lockDays})
  )`;
}

/**
 * The funding state of ONE agent, derived from the ledger.
 *
 * Fails OPEN on an unknown clock OR an unknown balance: if either read fails
 * (for example the migration has not been applied yet, or the database is
 * briefly unreachable), the agent is NOT locked — an unknown balance or an
 * unknown clock must never lock a live agent out of calls, and must never
 * produce a false warning.
 */
export async function fundingLockState(agentId: string): Promise<FundingLockState> {
  const enforcementEnabled = isFundingLockEnforced();
  const [balance, funding] = await Promise.all([
    // The balance read is NOT allowed to degrade to 0: 0 is a real, meaningful
    // balance (an empty wallet), and treating a FAILED read as 0 would make a
    // funded agent look empty — and therefore lock-eligible.
    walletEntries.fundingBalanceByAgent(agentId).then(
      (value) => ({ known: true as const, value }),
      () => ({ known: false as const, value: null as number | null }),
    ),
    walletEntries.lastFundingAt(agentId).then(
      (value) => ({ known: true as const, value }),
      () => ({ known: false as const, value: null as string | null }),
    ),
  ]);

  let clockStart: string | null = null;
  if (funding.known) {
    clockStart = funding.value;
    if (!clockStart) {
      // Never funded: the clock starts at the agent's creation.
      const agent = await agents.findById(agentId).catch(() => null);
      clockStart = resolveFundingClockStart(null, agent?.created_at ?? null);
    }
  }

  const days = funding.known ? daysSinceFunding(clockStart) : null;
  const verdict = evaluateFundingLock({
    balanceCents: balance.known ? balance.value : null,
    daysSinceFunding: days,
  });

  return {
    agentId,
    balanceCents: balance.known ? balance.value : null,
    balanceKnown: balance.known,
    lastFundingAt: funding.known ? funding.value : null,
    clockStart,
    daysSinceFunding: days,
    fundingLocked: verdict.fundingLocked,
    fundingWarning: verdict.fundingWarning,
    enforcementEnabled,
  };
}

/**
 * A deterministic UUID for a notice.
 *
 * The id is derived from the FACTS the notice is about (topic + agent + the
 * funding cycle), so the same facts always produce the same id and
 * `ON CONFLICT (id) DO NOTHING` makes the notice exactly-once: a second sweep
 * (or a retried job) can never write it twice.
 */
export function fundingNoticeId(topic: string, agentId: string, cycle: string): string {
  const hex = createHash("sha256")
    .update(`funding-lock:${topic}:${agentId}:${cycle}`)
    .digest("hex")
    .slice(0, 32)
    .split("");
  // RFC 4122 version 5 + variant bits, so the id is a well-formed UUID.
  hex[12] = "5";
  hex[16] = ["8", "9", "a", "b"][parseInt(hex[16], 16) % 4];
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

interface FundingStateRow {
  agent_id: string;
  agency_id: string | null;
  /**
   * The canonical owner id (`COALESCE(m.user_id, a.user_id)`) — the signed-in
   * user the agent row belongs to, and the notice addressee. **Not**
   * `agents.user_id`: on the live database that column is NULL for
   * membership-owned agents, so using it alone addressed their funding
   * notices to an id no user matches.
   */
  effective_user_id: string | null;
  balance_cents: string | number;
  last_funding_at: string | null;
  clock_start: string | null;
  days_since_funding: string | number | null;
  funding_locked: boolean;
  funding_warning?: boolean;
}

interface FundingNoticeRow {
  topic: string;
  payload: Record<string, unknown>;
}

export interface FundingLockSweepResult {
  /** Agents the sweep looked at (approved, not deleted). */
  scanned: number;
  /** Day-10 warnings written by this sweep. */
  warnings: number;
  /** Day-14 lock notices written by this sweep. */
  locks: number;
  /** Unlock notices written by this sweep. */
  unlocks: number;
}

/**
 * The daily funding sweep.
 *
 * It writes ONLY `app.outbox` notices — no ledger row, no pot lock, no
 * advisory lock. Each notice has a deterministic id, so the sweep is
 * exactly-once: a second run over the same facts writes nothing.
 *
 * The sweep NEVER writes money and NEVER unlocks anybody by itself: the
 * unlock notice is a REPORT that the ledger already lifted the lock.
 */
export async function sweepFundingLocks(): Promise<FundingLockSweepResult> {
  const result: FundingLockSweepResult = { scanned: 0, warnings: 0, locks: 0, unlocks: 0 };

  let states: FundingStateRow[];
  try {
    // The view computes the balance, the clock and the lock in the DATABASE,
    // from the same function the app reads — so the sweep and the app can
    // never disagree about who is locked.
    states = await query<FundingStateRow>(
      `SELECT f.agent_id, f.agency_id, ${AGENT_EFFECTIVE_OWNER_SQL} AS effective_user_id,
              f.balance_cents, f.last_funding_at,
              f.clock_start, f.days_since_funding, f.funding_locked
         FROM app.agent_funding_state f
         JOIN app.agents a ON a.id = f.agent_id
         LEFT JOIN app.memberships m ON m.id = a.membership_id
        WHERE a.approval_status = 'approved'`,
    );
  } catch (e) {
    // Migration 0092 has not been applied yet — nothing to sweep, and the
    // worker must keep running.
    console.warn("[funding-lock] sweep skipped — funding state unavailable:", String(e).slice(0, 200));
    return result;
  }

  let existing: FundingNoticeRow[] = [];
  try {
    existing = await query<FundingNoticeRow>(
      `SELECT topic, payload FROM app.outbox
        WHERE topic IN ($1, $2, $3)`,
      [FUNDING_NOTICE_TOPICS.warning, FUNDING_NOTICE_TOPICS.locked, FUNDING_NOTICE_TOPICS.unlocked],
    );
  } catch (e) {
    console.warn("[funding-lock] sweep could not read the notice history:", String(e).slice(0, 200));
  }

  // What has already been written, per agent and per funding cycle.
  const written = new Map<string, Map<string, Set<string>>>();
  for (const notice of existing) {
    const payload = notice.payload ?? {};
    const agentId = typeof payload.agent_id === "string" ? payload.agent_id : null;
    const cycle = typeof payload.cycle === "string" ? payload.cycle : null;
    if (!agentId || !cycle) continue;
    const cycles = written.get(agentId) ?? new Map<string, Set<string>>();
    written.set(agentId, cycles);
    const topics = cycles.get(cycle) ?? new Set<string>();
    topics.add(notice.topic);
    cycles.set(cycle, topics);
  }

  result.scanned = states.length;

  for (const state of states) {
    const agentId = state.agent_id;
    const cycle = state.clock_start ?? "";
    if (!cycle) continue;
    const balanceCents = Number(state.balance_cents ?? 0);
    const days = state.days_since_funding == null ? null : Number(state.days_since_funding);
    const locked = state.funding_locked === true;
    const cycles = written.get(agentId) ?? new Map<string, Set<string>>();
    const already = cycles.get(cycle) ?? new Set<string>();

    // The notice is addressed to the OWNING agent. A funding notice carries
    // per-agent money facts, so it must never be readable by every viewer in
    // the agency — `app.outbox` rows without a personal addressee are shown to
    // every agency viewer. When the agent row has no user (a profile with no
    // signed-in account), the agent id is used as the addressee token: no user
    // matches it, so only a platform admin ever sees the notice.
    const addressee = state.effective_user_id ?? agentId;

    // The day-10 warning: the notice period before the lock.
    const inWarningWindow =
      balanceCents <= 0 && days != null && days >= FUNDING_WARNING_DAYS && days < FUNDING_LOCK_DAYS;
    if (inWarningWindow && !already.has(FUNDING_NOTICE_TOPICS.warning)) {
      const created = await writeNotice({
        id: fundingNoticeId(FUNDING_NOTICE_TOPICS.warning, agentId, cycle),
        topic: FUNDING_NOTICE_TOPICS.warning,
        agencyId: state.agency_id,
        agentId,
        cycle,
        payload: {
          agent_id: agentId,
          userId: addressee,
          cycle,
          days_since_funding: days,
          message: `No funding for ${Math.floor(days)} days — add funds to keep taking calls.`,
          href: "/dashboard/wallet/agent",
        },
      });
      if (created) {
        result.warnings += 1;
        await sendFundingWarningNotice({ agencyId: state.agency_id, agentId, daysSinceFunding: days ?? 0 });
      }
    }

    // The day-14 lock notice.
    if (locked && !already.has(FUNDING_NOTICE_TOPICS.locked)) {
      const created = await writeNotice({
        id: fundingNoticeId(FUNDING_NOTICE_TOPICS.locked, agentId, cycle),
        topic: FUNDING_NOTICE_TOPICS.locked,
        agencyId: state.agency_id,
        agentId,
        cycle,
        payload: {
          agent_id: agentId,
          userId: addressee,
          cycle,
          days_since_funding: days,
          message: "Locked — add funds to unlock automatically.",
          href: "/dashboard/wallet/agent",
        },
      });
      if (created) {
        result.locks += 1;
        await sendFundingLockNotice({ agencyId: state.agency_id, agentId, daysSinceFunding: days ?? 0 });
      }
    }

    // The unlock notice: a lock from an EARLIER funding cycle whose clock has
    // moved on (a funding row landed), with no unlock notice written yet.
    for (const [oldCycle, topics] of cycles) {
      if (oldCycle === cycle) continue;
      if (!topics.has(FUNDING_NOTICE_TOPICS.locked)) continue;
      if (topics.has(FUNDING_NOTICE_TOPICS.unlocked)) continue;
      const created = await writeNotice({
        id: fundingNoticeId(FUNDING_NOTICE_TOPICS.unlocked, agentId, oldCycle),
        topic: FUNDING_NOTICE_TOPICS.unlocked,
        agencyId: state.agency_id,
        agentId,
        cycle: oldCycle,
        payload: {
          agent_id: agentId,
          userId: addressee,
          cycle: oldCycle,
          unlocked_by_cycle: cycle,
          message: "Funds received — your account is unlocked.",
          href: "/dashboard/take-calls",
        },
      });
      if (created) {
        result.unlocks += 1;
        await sendFundingUnlockNotice({ agencyId: state.agency_id, agentId });
      }
    }
  }

  return result;
}

/**
 * Write one notice, exactly once. Returns the NEW row, or null when the
 * notice already existed (the sweep is a no-op then).
 */
async function writeNotice(input: {
  id: string;
  topic: string;
  agencyId: string | null;
  agentId: string;
  cycle: string;
  payload: Record<string, unknown>;
}): Promise<boolean> {
  try {
    const row = await notifications.createOnce({
      id: input.id,
      topic: input.topic,
      payload: input.payload,
      agencyId: input.agencyId,
    });
    return row != null;
  } catch (e) {
    console.warn(`[funding-lock] notice ${input.topic} failed:`, String(e).slice(0, 200));
    return false;
  }
}

/**
 * The funding state of every agent — used by the admin roster. Reads the
 * read-only view, so the roster shows the SAME numbers the sweep and the
 * gate use.
 */
export async function listFundingStates(agentIds: string[]): Promise<Map<string, FundingStateRow>> {
  const out = new Map<string, FundingStateRow>();
  if (!agentIds.length) return out;
  try {
    const rows = await query<FundingStateRow>(
      `SELECT agent_id, agency_id, balance_cents, last_funding_at, clock_start, days_since_funding, funding_locked, funding_warning
         FROM app.agent_funding_state
        WHERE agent_id = ANY($1::uuid[])`,
      [agentIds],
    );
    for (const row of rows) out.set(row.agent_id, row);
  } catch (e) {
    console.warn("[funding-lock] funding states unavailable:", String(e).slice(0, 200));
  }
  return out;
}
