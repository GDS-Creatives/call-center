import { queryOne } from "@/server/db";
import { walletEntries } from "@/server/repositories";
import {
  AGENT_EFFECTIVE_OWNER_SQL,
  type AgentRow,
} from "@/server/repositories/agents";
import { fundingStatus, onlineBlockers } from "@/server/services/agent-funding";

export interface SetupStatus {
  agent_id: string | null;
  identity_status: "not_required";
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
 * Didit identity verification moved to Phase G. Until that phase ships there
 * is no identity check in the product, so this response must remain the
 * literal "not_required" value. Do not reintroduce a Didit enum, identity
 * column, or identity blocker here without the Phase G implementation.
 */
const IDENTITY_STATUS = "not_required" as const;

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
      identity_status: IDENTITY_STATUS,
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
      can_go_live: false,
      blockers: ["agent profile not found"],
      products: [],
      licensed_states: [],
    };
  }

  const [walletBalanceCents, funding, blockers, aggregates] = await Promise.all([
    // The balance is always derived from the ledger. It is not a stored field.
    walletEntries.sumEffectiveByAgent(agent.id).catch(() => 0),
    fundingStatus(agent.id),
    onlineBlockers(agent.id),
    getSetupAggregates(agent),
  ]);

  const tutorialCount = aggregates ? Number(aggregates.tutorial_count) : 0;
  const completedTutorialCount = aggregates
    ? Number(aggregates.completed_tutorial_count)
    : 0;
  const trainingDone = aggregates
    ? tutorialCount === 0 || completedTutorialCount >= tutorialCount
    : false;

  return {
    agent_id: agent.id,
    identity_status: IDENTITY_STATUS,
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
    can_go_live: blockers.length === 0,
    blockers,
    products: agent.skills ?? [],
    licensed_states: agent.states ?? [],
  };
}
