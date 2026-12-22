import { queryOne } from "@/server/db";
import { walletEntries } from "@/server/repositories";
import {
  AGENT_EFFECTIVE_OWNER_SQL,
  type AgentRow,
} from "@/server/repositories/agents";
import type { IdentitySetupStatus } from "@/domain/identity-verification";
import { fundingStatus, onlineBlockers } from "@/server/services/agent-funding";
import { resolveIdentityGoLiveGate } from "@/server/services/identity-verification";

export interface SetupStatus {
  agent_id: string | null;
  /**
   * G1: resolved through the canonical identity reader. With identity
   * verification OFF this stays the literal "not_required" (today's
   * behaviour); with it ON it is the real verdict state and, when
   * `require_before_go_live` is on, a non-approved state is a go-live blocker.
   */
  identity_status: IdentitySetupStatus;
  approval_status: string | null;
  wallet_balance_cents: number;
  wallet_funded: boolean;
  /**
   * D8: the computed funding lock (14 days with no funding and a balance that
   * is not positive). Derived from the ledger — never a stored flag.
   */
  funding_locked: boolean;
  /** D8: whether the computed lock is applied (the environment flag). */
  funding_lock_enforced: boolean;
  /** D8: when the funding clock started (the last funding, else created_at). */
  funding_locked_since: string | null;
  /** D8: days since the funding clock started (null when unknown). */
  days_since_funding: number | null;
  /** D8: the day-10 warning — past the notice period without funding. */
  funding_warning: boolean;
  onboarding_booked: boolean;
  training_done: boolean;
  /** F2: whether the agency has at least one published tutorial. */
  training_published: boolean;
  can_go_live: boolean;
  blockers: string[];
  products: string[];
  licensed_states: string[];
}

interface SetupAggregates {
  onboarding_booked: boolean;
  tutorial_count: number;
  completed_tutorial_count: number;
}

/**
 * G1 identity verification is live behind `IDENTITY_VERIFICATION_ENABLED`
 * (default OFF). The identity state, the go-live blocker and the fail-open
 * behaviour are owned by `resolveIdentityGoLiveGate()` in
 * `src/server/services/identity-verification.ts` — this file only consumes
 * it. With the flag OFF the status stays the literal "not_required" and no
 * blocker is added (today's behaviour).
 */
const IDENTITY_NOT_REQUIRED = "not_required" as const;

/**
 * The agent-visible tutorial product is the published, non-deleted list
 * (matching tutorials.findPublished). `required` is badge-only and is
 * intentionally excluded from both the denominator and the go-live gate.
 */
async function getSetupAggregates(agent: AgentRow): Promise<SetupAggregates | null> {
  return queryOne<SetupAggregates>(
    `SELECT
       EXISTS (
         SELECT 1
         FROM app.onboarding_bookings b
         WHERE (b.agent_id = a.id OR b.user_id = ${AGENT_EFFECTIVE_OWNER_SQL})
           AND b.status IN ('pending', 'confirmed')
       ) AS onboarding_booked,
       (
         SELECT COUNT(*)::int
         FROM app.tutorials t
         WHERE t.agency_id = a.agency_id
           AND t.published = true
           AND t.deleted_at IS NULL
       ) AS tutorial_count,
       (
         SELECT COUNT(*)::int
         FROM app.tutorial_progress tp
         WHERE tp.user_id = ${AGENT_EFFECTIVE_OWNER_SQL}
           AND tp.completed = true
           AND EXISTS (
             SELECT 1
             FROM app.tutorials t
             WHERE t.id = tp.tutorial_id
               AND t.agency_id = a.agency_id
               AND t.published = true
               AND t.deleted_at IS NULL
           )
       ) AS completed_tutorial_count
     FROM app.agents a
     LEFT JOIN app.memberships m ON m.id = a.membership_id
     WHERE a.id = $1`,
    [agent.id],
  ).catch(() => null);
}

export async function getSetupStatus(agent: AgentRow | null): Promise<SetupStatus> {
  if (!agent) {
    return {
      agent_id: null,
      identity_status: IDENTITY_NOT_REQUIRED,
      approval_status: null,
      wallet_balance_cents: 0,
      wallet_funded: false,
      funding_locked: false,
      funding_lock_enforced: false,
      funding_locked_since: null,
      days_since_funding: null,
      funding_warning: false,
      onboarding_booked: false,
      training_done: false,
      training_published: false,
      can_go_live: false,
      blockers: ["agent profile not found"],
      products: [],
      licensed_states: [],
    };
  }

  const [walletBalanceCents, funding, baseBlockers, aggregates, identityGate] = await Promise.all([
    // The balance is always derived from the ledger. It is not a stored field.
    walletEntries.sumEffectiveByAgent(agent.id).catch(() => 0),
    fundingStatus(agent.id),
    onlineBlockers(agent.id),
    getSetupAggregates(agent),
    // G1: OFF → "not_required" with no blocker and no database read.
    resolveIdentityGoLiveGate(agent.id).catch((error) => {
      // A provider/read error FAILS OPEN (a provider outage is not fraud).
      console.warn(
        "[setup-status] identity gate failed open:",
        String(error).slice(0, 160),
      );
      return { status: "unavailable" as const, blocker: null };
    }),
  ]);

  // `onlineBlockers()` already carries the same identity blocker in a real
  // request; dedupe so a caller that mocks onlineBlockers (as the unit suite
  // does) still sees exactly one identity blocker.
  const blockers =
    identityGate.blocker && !baseBlockers.includes(identityGate.blocker)
      ? [...baseBlockers, identityGate.blocker]
      : baseBlockers;

  const tutorialCount = aggregates ? Number(aggregates.tutorial_count) : 0;
  const completedTutorialCount = aggregates
    ? Number(aggregates.completed_tutorial_count)
    : 0;
  // F2 — an agency with no published tutorials has NOT started training. Zero
  // tutorials used to count as "done", which ticked the setup step on its own.
  const trainingPublished = aggregates ? tutorialCount > 0 : false;
  const trainingDone =
    trainingPublished && completedTutorialCount >= tutorialCount;

  return {
    agent_id: agent.id,
    identity_status: identityGate.status,
    approval_status: agent.approval_status,
    wallet_balance_cents: walletBalanceCents,
    wallet_funded: funding.funded,
    funding_locked: funding.fundingLocked,
    funding_lock_enforced: funding.fundingLockEnforced,
    funding_locked_since: funding.fundingLockedSince,
    days_since_funding: funding.daysSinceFunding,
    funding_warning: funding.fundingWarning,
    onboarding_booked: aggregates?.onboarding_booked === true,
    training_done: trainingDone,
    training_published: trainingPublished,
    can_go_live: blockers.length === 0,
    blockers,
    products: agent.skills ?? [],
    licensed_states: agent.states ?? [],
  };
}
