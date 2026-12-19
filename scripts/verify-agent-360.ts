/**
 * verify:agent-360 — the binding live-database gate for Phase E4 (Agent 360).
 *
 * Binding contract: docs/plans/PLAN_E4_AGENT_360_2026-12-18.md §9.2.
 *
 * The mocked suites can prove the assembled strings, but only PostgreSQL can
 * prove:
 *
 *   1. THE LATERAL ACTOR RESOLUTION accepts the real row shapes — a row that
 *      records only a membership resolves to its agent, a LOGIN row that
 *      records only the owner user resolves through the membership-owned agent,
 *      a user who owns TWO agents stays UNATTRIBUTED (never guessed), and the
 *      resolved actor is what the agent filter, the IP filter and the type
 *      filter all compose with.
 *   2. THE TEXT/UUID JOINS accept the live types — `c.id::text = al.target_id`
 *      for caller-reveal evidence (a non-UUID target id is a non-match, never
 *      a cast error), and `"user" u ON u.id = al.actor_user_id` resolves the
 *      viewer identity.
 *   3. THE CONSENT SEQUENCE ORDERING is the total order — rows written in the
 *      same millisecond come back by `sequence DESC`, scoped to the agent.
 *   4. THE CALLER-REVEAL JOIN IS ISOLATION-SAFE — only the target agent's own
 *      calls match, another agent's call does not, an action/target-type
 *      mismatch does not, and no caller identifier is selected.
 *   5. THE CANONICAL TOTAL ORDERS carry their `id` tiebreaker on tied rows
 *      (access, calls, ledger, webhooks), not merely on sorted-once data.
 *   6. EACH RISK READER REALLY RETURNS ROWS — the readers are called DIRECTLY
 *      with the transaction client and their real output is fed to the pure
 *      rules, because `loadRiskSignals()` fails closed to five `unavailable`
 *      `risk_read_error` signals when a reader throws: without the direct read
 *      a broken SQL statement could silently disable the whole risk strip.
 *
 * Everything that writes runs inside ONE transaction that is ROLLED BACK, on
 * the SAME connection the fixtures were written on (an uncommitted fixture is
 * invisible to the pooled application readers). Read-only checks use the real
 * service entry points against committed data.
 *
 * THE ROLLBACK PROOF IS MARKER-BASED. Every fixture row carries a marker
 * derived from ONE random UUID for this run; after the rollback the gate asks
 * each written table for its marker rows and expects ZERO (never a racy table
 * count). The second rollback check compares the written tables' total row
 * counts before the transaction and after the rollback.
 *
 * The gate never commits a fixture: no sequence is consumed (every display
 * code is supplied explicitly and the consent `sequence` is written with
 * OVERRIDING SYSTEM VALUE), no worker runs, no provider is called, no webhook
 * is sent and no money moves.
 *
 * Expected: 44/44 PASS. Usage: npm run verify:agent-360
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { currentDatabaseTime, pool } from "../src/server/db";
import { NotFoundError } from "../src/server/errors";
import {
  Agent360QueryError,
  exportAgent360,
  getAgent360,
  loadRiskSignals,
  parseAgent360Query,
  resolveAgent360Subject,
} from "../src/server/services/agent-360";
import {
  ACCESS_LOG_RESOLVED_AGENT_SQL,
  buildAccessLogReadQuery,
  findFingerprintGroupsForAgent,
  findLoginFailuresForIps,
  findLoginSuccessesForAgent,
  findPriorLoginIpsForAgent,
} from "../src/server/repositories/access-logs";
import {
  buildWebhookEventCountQuery,
  buildWebhookEventReadQuery,
  findErrorGroupsForAgent,
} from "../src/server/repositories/webhook-events";
import { findHistoryForAgent } from "../src/server/repositories/fee-consents";
import {
  buildCallerRevealEvidenceQuery,
  findCallerRevealEvidenceForAgent,
} from "../src/server/repositories/audit-logs";
import { buildCallsListSql } from "../src/server/repositories/calls";
import {
  CALL_LOG_FORBIDDEN_FIELDS,
} from "../src/server/services/admin-logs";
import { buildFinanceReadQuery, EXPORT_COLUMNS } from "../src/server/services/admin-finance";
import {
  AGENT_360_RISK_LOOKBACK_DAYS,
  AUTH_BURST_WINDOW_MINUTES,
  REPEATED_WEBHOOK_FAILURE_WINDOW_HOURS,
  evaluateAuthenticationBurst,
  evaluateNewIp,
  evaluateRepeatedWebhookFailure,
  evaluateSharedDevice,
  type AccessLoginObservation,
} from "../src/domain/access-risk";
import { deviceFingerprintConfigured } from "../src/server/services/access-log";
import { WEBHOOK_SOURCES } from "../src/server/services/webhook-log";

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail = "") {
  if (ok) {
    passed++;
    console.log(`  [PASS] ${label}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.log(`  [FAIL] ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n=== ${title} ===`);
}

function iso(value: string | Date | null | undefined): string {
  if (value === null || value === undefined) return "";
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/* ------------------------------------------------------------------------- */
/* Fixture helpers — every row carries the run marker                         */
/* ------------------------------------------------------------------------- */

const FIXTURE_TABLES: Array<{ key: string; sql: string }> = [
  { key: "user", sql: `SELECT count(*)::int AS n FROM "user"` },
  { key: "memberships", sql: "SELECT count(*)::int AS n FROM app.memberships" },
  { key: "agents", sql: "SELECT count(*)::int AS n FROM app.agents" },
  { key: "agencies", sql: "SELECT count(*)::int AS n FROM app.agencies" },
  { key: "campaigns", sql: "SELECT count(*)::int AS n FROM app.campaigns" },
  { key: "calls", sql: "SELECT count(*)::int AS n FROM app.calls" },
  { key: "dispositions", sql: "SELECT count(*)::int AS n FROM app.dispositions" },
  { key: "wallet_entries", sql: "SELECT count(*)::int AS n FROM app.wallet_entries" },
  { key: "access_logs", sql: "SELECT count(*)::int AS n FROM app.access_logs" },
  { key: "webhook_events", sql: "SELECT count(*)::int AS n FROM app.webhook_events" },
  { key: "webhook_event_keys", sql: "SELECT count(*)::int AS n FROM app.webhook_event_keys" },
  { key: "fee_consent_events", sql: "SELECT count(*)::int AS n FROM app.fee_consent_events" },
  { key: "audit_logs", sql: "SELECT count(*)::int AS n FROM app.audit_logs" },
];

async function readTableCounts(client: PoolClient): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of FIXTURE_TABLES) {
    const result = await client.query(table.sql);
    counts[table.key] = Number(result.rows[0]?.n ?? 0);
  }
  return counts;
}

interface FixtureAgent {
  agentId: string;
  membershipId: string;
  userId: string;
  userName: string;
  displayCode: string;
}

async function createFixtureUser(
  client: PoolClient,
  marker: string,
  label: string,
): Promise<{ userId: string; userName: string }> {
  const userId = `${marker}:user:${label}`;
  const userName = `E4 Gate ${label}`;
  await client.query(
    `INSERT INTO "user" (id, name, email, role) VALUES ($1, $2, $3, 'agent')`,
    [userId, userName, `${marker}-${label}@example.test`],
  );
  return { userId, userName };
}

async function createFixtureAgent(
  client: PoolClient,
  marker: string,
  agencyId: string,
  label: string,
  agentLoginUserId: string | null = null,
): Promise<FixtureAgent> {
  const { userId, userName } = await createFixtureUser(client, marker, label);
  const membershipId = randomUUID();
  const agentId = randomUUID();
  const displayCode = `${marker}:AG:${label}`;
  await client.query(
    `INSERT INTO app.memberships (id, agency_id, user_id, role, status)
     VALUES ($1::uuid, $2::uuid, $3, 'agent', 'active')`,
    [membershipId, agencyId, userId],
  );
  await client.query(
    `INSERT INTO app.agents
       (id, agency_id, membership_id, user_id, display_code, approval_status, availability)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, 'approved', 'offline')`,
    [agentId, agencyId, membershipId, agentLoginUserId, displayCode],
  );
  return { agentId, membershipId, userId, userName, displayCode };
}

interface AccessFixture {
  id?: string;
  createdAt: string;
  event?: string;
  userId?: string | null;
  membershipId?: string | null;
  agentId?: string | null;
  agencyId?: string | null;
  ip?: string | null;
  requestId: string;
  deviceFingerprint?: string | null;
  sessionId?: string | null;
}

async function insertAccessLog(
  client: PoolClient,
  fixture: AccessFixture,
): Promise<string> {
  const result = await client.query(
    `INSERT INTO app.access_logs
       (id, created_at, user_id, membership_id, agent_id, agency_id, session_id,
        event, method, path, status, duration_ms, ip, ip_source, ip_trusted,
        device_fingerprint, request_id)
     VALUES (COALESCE($1::uuid, gen_random_uuid()), $2::timestamptz, $3, $4::uuid, $5::uuid,
             $6::uuid, $7, $8, 'GET', '/verify-agent-360', 200, 1, $9::inet,
             'x-forwarded-for', true, $10, $11)
     RETURNING id::text`,
    [
      fixture.id ?? null,
      fixture.createdAt,
      fixture.userId ?? null,
      fixture.membershipId ?? null,
      fixture.agentId ?? null,
      fixture.agencyId ?? null,
      fixture.sessionId ?? null,
      fixture.event ?? "request",
      fixture.ip ?? null,
      fixture.deviceFingerprint ?? null,
      fixture.requestId,
    ],
  );
  return result.rows[0].id as string;
}

interface WebhookFixture {
  id?: string;
  createdAt: string;
  source: string;
  eventType?: string | null;
  providerEventId?: string | null;
  status: string;
  requestIp?: string | null;
  payloadHash: string;
  agentId?: string | null;
  agencyId?: string | null;
  relatedType?: string | null;
  relatedId?: string | null;
}

async function insertWebhookEvent(
  client: PoolClient,
  fixture: WebhookFixture,
): Promise<string> {
  const result = await client.query(
    `INSERT INTO app.webhook_events
       (id, created_at, source, event_type, provider_event_id, status, request_ip,
        ip_source, ip_trusted, response_code, payload_hash, related_type, related_id,
        agent_id, agency_id)
     VALUES (COALESCE($1::uuid, gen_random_uuid()), $2::timestamptz, $3, $4, $5, $6,
             $7::inet, 'x-forwarded-for', true, 200, $8, $9, $10, $11::uuid, $12::uuid)
     RETURNING id::text`,
    [
      fixture.id ?? null,
      fixture.createdAt,
      fixture.source,
      fixture.eventType ?? null,
      fixture.providerEventId ?? null,
      fixture.status,
      fixture.requestIp ?? null,
      fixture.payloadHash,
      fixture.relatedType ?? null,
      fixture.relatedId ?? null,
      fixture.agentId ?? null,
      fixture.agencyId ?? null,
    ],
  );
  return result.rows[0].id as string;
}

interface CallFixture {
  id?: string;
  agencyId: string;
  campaignId: string;
  agentId: string;
  state: string;
  startedAt: string;
  connectedAt?: string | null;
  endedAt?: string | null;
  providerCallId: string;
  displayCode: string;
  callerNumberEncrypted?: string | null;
  callerNumberHash?: string | null;
  callerNumberLast4?: string | null;
  fromHash?: string | null;
  toNumber?: string | null;
  callerState?: string | null;
}

async function insertCall(client: PoolClient, fixture: CallFixture): Promise<string> {
  const result = await client.query(
    `INSERT INTO app.calls
       (id, agency_id, campaign_id, agent_id, provider, provider_call_id, state,
        started_at, connected_at, ended_at, display_code,
        caller_number_encrypted, caller_number_hash, caller_number_last4,
        from_hash, to_number, caller_state, routing_snapshot, qualification_snapshot)
     VALUES (COALESCE($1::uuid, gen_random_uuid()), $2::uuid, $3::uuid, $4::uuid,
             'verify-agent-360', $5, $6::app.call_state, $7::timestamptz, $8::timestamptz,
             $9::timestamptz, $10, $11, $12, $13, $14, $15, $16, '{}'::jsonb, '{}'::jsonb)
     RETURNING id::text`,
    [
      fixture.id ?? null,
      fixture.agencyId,
      fixture.campaignId,
      fixture.agentId,
      fixture.providerCallId,
      fixture.state,
      fixture.startedAt,
      fixture.connectedAt ?? null,
      fixture.endedAt ?? null,
      fixture.displayCode,
      fixture.callerNumberEncrypted ?? null,
      fixture.callerNumberHash ?? null,
      fixture.callerNumberLast4 ?? null,
      fixture.fromHash ?? null,
      fixture.toNumber ?? null,
      fixture.callerState ?? null,
    ],
  );
  return result.rows[0].id as string;
}

async function insertWalletEntry(
  client: PoolClient,
  entry: {
    id?: string;
    agencyId: string;
    agentId: string;
    type: string;
    amountCents: number;
    idempotencyKey: string;
    providerReference: string;
    createdAt: string;
  },
): Promise<{ id: string; runningBalance: string }> {
  const result = await client.query(
    `INSERT INTO app.wallet_entries
       (id, agency_id, agent_id, type, amount_cents, idempotency_key, provider_reference, created_at)
     VALUES (COALESCE($1::uuid, gen_random_uuid()), $2::uuid, $3::uuid, $4::app.ledger_type,
             $5::bigint, $6, $7, $8::timestamptz)
     RETURNING id::text, running_balance::text`,
    [
      entry.id ?? null,
      entry.agencyId,
      entry.agentId,
      entry.type,
      entry.amountCents,
      entry.idempotencyKey,
      entry.providerReference,
      entry.createdAt,
    ],
  );
  return {
    id: result.rows[0].id as string,
    runningBalance: result.rows[0].running_balance as string,
  };
}

async function insertConsentEvent(
  client: PoolClient,
  event: {
    id: string;
    sequence: number;
    agencyId: string;
    agentId: string;
    userId: string;
    consented: boolean;
    policyVersion: string;
    consentText: string;
    policyUrl: string;
    createdAt: string;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO app.fee_consent_events
       (id, "sequence", agency_id, agent_id, user_id, consented, policy_version,
        consent_text, policy_url, ip_address, ip_source, ip_trusted, user_agent,
        device_fingerprint, created_at)
     OVERRIDING SYSTEM VALUE
     VALUES ($1::uuid, $2::bigint, $3::uuid, $4::uuid, $5, $6, $7, $8, $9,
             '203.0.113.60', 'x-forwarded-for', true, 'E4 Gate UA/1.0', $10, $11::timestamptz)`,
    [
      event.id,
      event.sequence,
      event.agencyId,
      event.agentId,
      event.userId,
      event.consented,
      event.policyVersion,
      event.consentText,
      event.policyUrl,
      `${event.consentText}:fp`,
      event.createdAt,
    ],
  );
}

async function insertAuditReveal(
  client: PoolClient,
  row: {
    id: string;
    agencyId: string;
    actorUserId: string;
    action?: string;
    targetType?: string;
    targetId: string;
    viewerRole?: string;
    gateMarker: string;
    createdAt: string;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO app.audit_logs
       (id, agency_id, actor_user_id, action, target_type, target_id, metadata, created_at, ip_address)
     VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::jsonb, $8::timestamptz, '203.0.113.50')`,
    [
      row.id,
      row.agencyId,
      row.actorUserId,
      row.action ?? "caller_revealed",
      row.targetType ?? "call",
      row.targetId,
      JSON.stringify({ viewer_role: row.viewerRole ?? "admin", gate_marker: row.gateMarker }),
      row.createdAt,
    ],
  );
}

/* ------------------------------------------------------------------------- */
/* The gate                                                                   */
/* ------------------------------------------------------------------------- */

async function main(): Promise<void> {
  const marker = `verify-agent-360-${randomUUID()}`;
  const client = await pool.connect();

  try {
    const countsBefore = await readTableCounts(client);

    // A committed subject: a real agent with a membership, a resolvable owner
    // and an agency, preferring one whose committed calls actually carry the
    // forbidden caller fields so the Calls-projection checks cannot be vacuous.
    const subjectResult = await client.query<{
      id: string;
      agency_id: string;
      display_code: string | null;
      agency_name: string;
      agency_code: string | null;
      owner_id: string;
    }>(
      `SELECT a.id::text AS id, a.agency_id::text AS agency_id, a.display_code,
              ag.name AS agency_name, ag.display_code AS agency_code,
              COALESCE(m.user_id::text, a.user_id::text) AS owner_id
         FROM app.agents a
         JOIN app.memberships m ON m.id = a.membership_id
         JOIN app.agencies ag ON ag.id = a.agency_id
        WHERE a.deleted_at IS NULL
          AND a.agency_id IS NOT NULL
          AND COALESCE(m.user_id::text, a.user_id::text) IS NOT NULL
        ORDER BY (EXISTS (
                   SELECT 1 FROM app.calls c
                    WHERE c.agent_id = a.id
                      AND c.caller_number_encrypted IS NOT NULL
                      AND c.caller_number_hash IS NOT NULL
                      AND c.caller_number_last4 IS NOT NULL
                      AND c.from_hash IS NOT NULL
                      AND c.to_number IS NOT NULL
                      AND c.caller_state IS NOT NULL
                 )) DESC,
                 (SELECT count(*) FROM app.calls c WHERE c.agent_id = a.id) DESC,
                 a.created_at ASC NULLS LAST,
                 a.id ASC
        LIMIT 1`,
    );
    const subjectRow = subjectResult.rows[0] ?? null;

    // The committed agent with the most wallet-ledger rows (for the finance
    // read-only checks — the ledger is a committed-data check).
    const financeSubjectResult = await client.query<{ id: string; n: number }>(
      `SELECT a.id::text AS id, count(we.id)::int AS n
         FROM app.agents a
         JOIN app.wallet_entries we ON we.agent_id = a.id
        WHERE a.deleted_at IS NULL
          AND a.agency_id IS NOT NULL
        GROUP BY a.id
        ORDER BY n DESC, a.id ASC
        LIMIT 1`,
    );
    const financeSubjectId = financeSubjectResult.rows[0]?.id ?? null;

    const otherAgencyResult = await client.query<{ id: string }>(
      `SELECT id::text FROM app.agencies WHERE id <> $1::uuid ORDER BY created_at ASC, id ASC LIMIT 1`,
      [subjectRow?.agency_id ?? "00000000-0000-0000-0000-000000000000"],
    );
    const otherAgencyId = otherAgencyResult.rows[0]?.id ?? randomUUID();

    await client.query("BEGIN");

    try {
      // ---------------------------------------------------------------------
      section("1. Preconditions and subject (committed data)");
      // ---------------------------------------------------------------------
      check(
        "a real agent with a membership, an owner and an agency exists",
        Boolean(subjectRow && subjectRow.owner_id && subjectRow.agency_id),
        subjectRow
          ? `agent=${subjectRow.display_code ?? subjectRow.id} agency=${subjectRow.agency_code ?? subjectRow.agency_id}`
          : "none",
      );

      let subject: Awaited<ReturnType<typeof resolveAgent360Subject>> | null = null;
      let subjectError = "";
      if (subjectRow) {
        try {
          subject = await resolveAgent360Subject(subjectRow.id);
        } catch (error) {
          subjectError = error instanceof Error ? error.message : String(error);
        }
      }
      check(
        "the subject resolves through the canonical resolver (path id only)",
        Boolean(subjectRow && subject && subject.id === subjectRow.id),
        subjectError || `id=${subject?.id ?? "null"}`,
      );

      check(
        "the server-resolved agency matches the agent row",
        Boolean(
          subjectRow &&
            subject &&
            subject.agency_id === subjectRow.agency_id &&
            subject.agency_name === subjectRow.agency_name &&
            subject.agency_code === subjectRow.agency_code,
        ),
        `resolved=${subject?.agency_name ?? "null"}/${subject?.agency_code ?? "null"} expected=${subjectRow?.agency_name ?? "null"}/${subjectRow?.agency_code ?? "null"}`,
      );

      let unknownMissing = false;
      let unknownDetail = "";
      try {
        await resolveAgent360Subject(randomUUID());
        unknownDetail = "resolved (unexpected)";
      } catch (error) {
        unknownMissing = error instanceof NotFoundError;
        unknownDetail = error instanceof Error ? error.name : String(error);
      }
      check(
        "an unknown (valid UUID) agent is absent — NotFoundError / 404",
        unknownMissing,
        unknownDetail,
      );

      let agencyScopeRejected = false;
      let agentScopeRejected = false;
      let scopeDetail = "";
      if (subjectRow && subject) {
        try {
          await getAgent360(
            subjectRow.id,
            new URLSearchParams(`tab=calls&agency_id=${otherAgencyId}`),
          );
          scopeDetail = "agency_id accepted (unexpected)";
        } catch (error) {
          agencyScopeRejected =
            error instanceof Agent360QueryError && /agency_id is not accepted/.test(error.message);
          scopeDetail = error instanceof Error ? error.message.replace(/\s+/g, " ").slice(0, 80) : "";
        }
        try {
          parseAgent360Query(
            new URLSearchParams(`tab=calls&agent_id=${subjectRow.id}`),
            subjectRow.id,
          );
        } catch (error) {
          agentScopeRejected = error instanceof Agent360QueryError;
        }
      }
      check(
        "a supplied agency/agent scope cannot change the subject (rejected, not ignored)",
        agencyScopeRejected && agentScopeRejected && Boolean(subject && subject.id === subjectRow?.id),
        scopeDetail,
      );

      // ---------------------------------------------------------------------
      section("2. Access LATERAL resolution (fixtures, rolled back)");
      // ---------------------------------------------------------------------
      const baseNow = await currentDatabaseTime(client);
      const baseMs = baseNow.getTime();
      const HOUR_MS = 3_600_000;
      const MINUTE_MS = 60_000;
      const ago = (ms: number) => new Date(baseMs - ms).toISOString();
      const asOfIso = baseNow.toISOString();
      const lookbackStart = new Date(baseMs - AGENT_360_RISK_LOOKBACK_DAYS * 24 * HOUR_MS).toISOString();
      const failureWindowStart = new Date(
        baseMs - AGENT_360_RISK_LOOKBACK_DAYS * 24 * HOUR_MS - AUTH_BURST_WINDOW_MINUTES * MINUTE_MS,
      ).toISOString();
      const webhookWindowStart = new Date(
        baseMs - REPEATED_WEBHOOK_FAILURE_WINDOW_HOURS * HOUR_MS,
      ).toISOString();

      // Fixture agency (explicit display_code so no code sequence is consumed).
      const agencyId = randomUUID();
      await client.query(
        `INSERT INTO app.agencies (id, name, slug, display_code)
         VALUES ($1::uuid, $2, $3, $4)`,
        [agencyId, `${marker}:agency`, `${marker}:slug`, `${marker}:AC`],
      );

      const agentAA = await createFixtureAgent(client, marker, agencyId, "aa");
      const agentBB = await createFixtureAgent(client, marker, agencyId, "bb");
      // A user who owns TWO agents (agents.user_id = shared login user) — the
      // LATERAL login-user branch must leave the row UNATTRIBUTED.
      const { userId: sharedAmbUser } = await createFixtureUser(client, marker, "amblogin");
      const agentAMB1 = await createFixtureAgent(client, marker, agencyId, "amb1", sharedAmbUser);
      const agentAMB2 = await createFixtureAgent(client, marker, agencyId, "amb2", sharedAmbUser);

      const ipA1 = "198.51.100.101";
      const ipA2 = "198.51.100.102";
      const ipB = "198.51.100.104";
      const ipAmb = "198.51.100.105";

      // Rows exactly as the writer stores them: agent_id NULL, agency_id NULL.
      const accessA1 = await insertAccessLog(client, {
        createdAt: ago(10 * MINUTE_MS),
        event: "request",
        membershipId: agentAA.membershipId,
        ip: ipA1,
        requestId: `${marker}:access:aa1`,
      });
      await insertAccessLog(client, {
        createdAt: ago(11 * MINUTE_MS),
        event: "request",
        membershipId: agentAA.membershipId,
        ip: ipA2,
        requestId: `${marker}:access:aa2`,
      });
      const accessA3 = await insertAccessLog(client, {
        createdAt: ago(12 * MINUTE_MS),
        event: "login_success",
        membershipId: agentAA.membershipId,
        ip: ipA1,
        requestId: `${marker}:access:aa3`,
      });
      await insertAccessLog(client, {
        createdAt: ago(15 * MINUTE_MS),
        event: "login_success",
        userId: agentBB.userId,
        ip: ipB,
        requestId: `${marker}:access:bb`,
      });
      await insertAccessLog(client, {
        createdAt: ago(16 * MINUTE_MS),
        event: "login_success",
        userId: sharedAmbUser,
        ip: ipAmb,
        requestId: `${marker}:access:amb`,
      });

      // Four deliberate ties (same created_at, different ids, NOT in id order)
      // for the total-order proof.
      const tieIds = [
        "4a000000-0000-4000-8000-00000000000c",
        "4a000000-0000-4000-8000-00000000000a",
        "4a000000-0000-4000-8000-00000000000d",
        "4a000000-0000-4000-8000-00000000000b",
      ];
      const tieCreatedAt = ago(20 * MINUTE_MS);
      for (const [index, id] of tieIds.entries()) {
        await insertAccessLog(client, {
          id,
          createdAt: tieCreatedAt,
          event: "request",
          membershipId: agentAA.membershipId,
          ip: "198.51.100.103",
          requestId: `${marker}:access:tie:${index}`,
        });
      }

      const readAccess = async (filters: Parameters<typeof buildAccessLogReadQuery>[0], limit = 100) => {
        const built = buildAccessLogReadQuery(filters, { page: 1, limit });
        const result = await client.query(built.sql, built.params);
        return { built, rows: result.rows as Array<Record<string, unknown>> };
      };

      const aaRead = await readAccess({ agent_id: agentAA.agentId }, 100);
      const aa1Row = aaRead.rows.find((row) => row.request_id === `${marker}:access:aa1`);
      check(
        "a membership-only access row resolves to its agent (LATERAL am)",
        aa1Row?.agent_id === agentAA.agentId &&
          aa1Row?.agent_code === agentAA.displayCode &&
          aa1Row?.id === accessA1,
        `resolved=${aa1Row?.agent_id ?? "null"} expected=${agentAA.agentId}`,
      );

      const bbRead = await readAccess({ ip: ipB }, 10);
      const bbRow = bbRead.rows.find((row) => row.request_id === `${marker}:access:bb`);
      check(
        "a LOGIN row (user, no membership) resolves to the user's agent (LATERAL au)",
        bbRow?.agent_id === agentBB.agentId,
        `resolved=${bbRow?.agent_id ?? "null"} expected=${agentBB.agentId}`,
      );

      const ambRead = await readAccess({ ip: ipAmb }, 10);
      const ambRow = ambRead.rows.find((row) => row.request_id === `${marker}:access:amb`);
      const ambFiltered = await readAccess({ agent_id: agentAMB1.agentId }, 10);
      check(
        "an owner of two agents stays UNATTRIBUTED (never guessed)",
        Boolean(ambRow) &&
          ambRow?.agent_id === null &&
          ambRow?.agent_code === "" &&
          ambFiltered.rows.length === 0,
        `agent_id=${ambRow?.agent_id === null ? "null" : String(ambRow?.agent_id)} rows_for_amb1=${ambFiltered.rows.length}`,
      );

      const aaFiltered = await readAccess({ agent_id: agentAA.agentId }, 100);
      const aa1Filtered = aaFiltered.rows.find((row) => row.request_id === `${marker}:access:aa1`);
      const aa1Raw = await client.query<{ agent_id: string | null }>(
        `SELECT agent_id::text AS agent_id FROM app.access_logs WHERE id = $1::uuid`,
        [accessA1],
      );
      check(
        "the agent filter matches the RESOLVED actor (and the resolved expression is the canonical one)",
        Boolean(aa1Filtered) &&
          aa1Filtered?.agent_id === agentAA.agentId &&
          aa1Raw.rows[0]?.agent_id === null &&
          aaRead.built.sql.includes(ACCESS_LOG_RESOLVED_AGENT_SQL),
        `resolved=${aa1Filtered?.agent_id ?? "null"} recorded=${aa1Raw.rows[0]?.agent_id === null ? "null" : "value"}`,
      );

      const bbFiltered = await readAccess({ agent_id: agentBB.agentId }, 100);
      const aaMarkerIds = new Set(
        aaFiltered.rows.map((row) => String(row.request_id)).filter((id) => id.startsWith(`${marker}:access:`)),
      );
      const bbMarkerIds = bbFiltered.rows.map((row) => String(row.request_id));
      check(
        "every filtered row belongs to the target agent (and another agent's rows are excluded)",
        aaFiltered.rows.length >= 7 &&
          aaFiltered.rows.every((row) => row.agent_id === agentAA.agentId) &&
          bbFiltered.rows.length === 1 &&
          bbFiltered.rows.every((row) => row.agent_id === agentBB.agentId) &&
          !bbMarkerIds.includes(`${marker}:access:aa1`) &&
          aaMarkerIds.has(`${marker}:access:aa1`) &&
          aaMarkerIds.has(`${marker}:access:aa3`),
        `aa=${aaFiltered.rows.length} bb=${bbFiltered.rows.length}`,
      );

      const unrelatedRead = await readAccess({ agent_id: randomUUID() }, 10);
      check(
        "an unrelated agent filter returns no rows",
        unrelatedRead.rows.length === 0,
        `rows=${unrelatedRead.rows.length}`,
      );

      const tiedReadA = await readAccess({ agent_id: agentAA.agentId }, 100);
      const tiedReadB = await readAccess({ agent_id: agentAA.agentId }, 100);
      const tiedFrom = (rows: Array<Record<string, unknown>>) =>
        rows
          .filter((row) => String(row.request_id).startsWith(`${marker}:access:tie:`))
          .map((row) => String(row.id));
      const tiedFirst = tiedFrom(tiedReadA.rows);
      const tiedSecond = tiedFrom(tiedReadB.rows);
      const tiedExpected = [...tieIds].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
      check(
        "the access order is TOTAL (tied created_at rows ordered by the id tiebreaker, two runs agree)",
        tiedFirst.length === tieIds.length &&
          sameList(tiedFirst, tiedExpected) &&
          sameList(tiedSecond, tiedExpected) &&
          aaRead.built.sql.includes("ORDER BY l.created_at DESC, l.id DESC"),
        `order=${tiedFirst.map((id) => id.slice(-1)).join(",")}`,
      );

      const ipTypeRequest = await readAccess(
        { agent_id: agentAA.agentId, ip: ipA1, type: "request" },
        10,
      );
      const ipTypeLogin = await readAccess(
        { agent_id: agentAA.agentId, ip: ipA1, type: "login_success" },
        10,
      );
      check(
        "IP and type filters compose with the resolved-actor predicate",
        ipTypeRequest.rows.length === 1 &&
          ipTypeRequest.rows[0]?.request_id === `${marker}:access:aa1` &&
          ipTypeLogin.rows.length === 1 &&
          ipTypeLogin.rows[0]?.id === accessA3 &&
          ipTypeLogin.rows[0]?.agent_id === agentAA.agentId,
        `request=${ipTypeRequest.rows.length} login=${ipTypeLogin.rows.length}`,
      );

      // ---------------------------------------------------------------------
      section("3. Derived risk rules (real readers called directly, rolled back)");
      // ---------------------------------------------------------------------
      const agentNA = await createFixtureAgent(client, marker, agencyId, "na");
      const agentPA = await createFixtureAgent(client, marker, agencyId, "pa");
      const agentAB1 = await createFixtureAgent(client, marker, agencyId, "ab1");
      const agentAB2 = await createFixtureAgent(client, marker, agencyId, "ab2");
      const agentSD1 = await createFixtureAgent(client, marker, agencyId, "sd1");
      const agentSD2 = await createFixtureAgent(client, marker, agencyId, "sd2");
      const agentSD3 = await createFixtureAgent(client, marker, agencyId, "sd3");
      const agentWH = await createFixtureAgent(client, marker, agencyId, "wh");
      const agentOther = await createFixtureAgent(client, marker, agencyId, "other");

      const ipNew = "198.51.100.111";
      await insertAccessLog(client, {
        createdAt: ago(2 * HOUR_MS),
        event: "login_success",
        membershipId: agentNA.membershipId,
        ip: ipNew,
        requestId: `${marker}:access:na`,
      });
      const naSuccesses = await findLoginSuccessesForAgent(
        agentNA.agentId,
        { from: lookbackStart, to: asOfIso },
        client,
      );
      const naPrior = await findPriorLoginIpsForAgent(agentNA.agentId, lookbackStart, client);
      const naLoginObservations: AccessLoginObservation[] = naSuccesses.map((row) => ({
        id: row.id,
        occurred_at: iso(row.created_at),
        ip: row.ip,
      }));
      const naRule = evaluateNewIp({
        as_of: asOfIso,
        prior_ip_baseline: naPrior,
        login_successes: naLoginObservations,
      });
      check(
        "new-IP rule: the reader returns the fresh login row and the rule TRIGGERS",
        naSuccesses.length === 1 &&
          naPrior.length === 0 &&
          naRule.state === "triggered" &&
          naRule.count === 1 &&
          naRule.evidence[0]?.id === naSuccesses[0].id,
        `rows=${naSuccesses.length} state=${naRule.state} count=${naRule.count}`,
      );

      const ipPrior1 = "198.51.100.112";
      const ipPrior2 = "198.51.100.113";
      await insertAccessLog(client, {
        createdAt: ago(3 * HOUR_MS),
        event: "login_success",
        membershipId: agentPA.membershipId,
        ip: ipPrior1,
        requestId: `${marker}:access:pa1`,
      });
      await insertAccessLog(client, {
        createdAt: ago(30 * MINUTE_MS),
        event: "login_success",
        membershipId: agentPA.membershipId,
        ip: ipPrior2,
        requestId: `${marker}:access:pa2`,
      });
      const paPriorBoundary = await findPriorLoginIpsForAgent(
        agentPA.agentId,
        ago(HOUR_MS),
        client,
      );
      const paPriorAll = await findPriorLoginIpsForAgent(agentPA.agentId, asOfIso, client);
      const paSuccesses = await findLoginSuccessesForAgent(
        agentPA.agentId,
        { from: lookbackStart, to: asOfIso },
        client,
      );
      // The `inet::text` form is the canonical address PostgreSQL prints for
      // the stored value (IPv4 carries `/32`); the real service feeds the
      // reader's OWN success-row IP into the failure reader, so the gate does
      // the same instead of re-inventing a plain string.
      const ipCanonical = (value: string) => value.replace(/\/(32|128)$/, "");
      const paRule = evaluateNewIp({
        as_of: asOfIso,
        prior_ip_baseline: paPriorAll,
        login_successes: paSuccesses.map((row) => ({
          id: row.id,
          occurred_at: iso(row.created_at),
          ip: row.ip,
        })),
      });
      check(
        "prior-IP rule: the baseline reader excludes rows after its boundary and a baseline IP does NOT trigger",
        paPriorBoundary.length === 1 &&
          ipCanonical(paPriorBoundary[0]) === ipPrior1 &&
          paPriorAll.length === 2 &&
          paPriorAll.some((ip) => ipCanonical(ip) === ipPrior2) &&
          paSuccesses.length === 2 &&
          paRule.state === "not_triggered" &&
          paRule.count === 0,
        `boundary=${paPriorBoundary.length} all=${paPriorAll.length} state=${paRule.state} count=${paRule.count}`,
      );

      const ipBurst1 = "198.51.100.121";
      const successAtBurst = ago(2 * HOUR_MS);
      await insertAccessLog(client, {
        createdAt: successAtBurst,
        event: "login_success",
        membershipId: agentAB1.membershipId,
        ip: ipBurst1,
        requestId: `${marker}:access:ab1s`,
      });
      for (const [index, minutesLater] of [2, 5, 10].entries()) {
        await insertAccessLog(client, {
          createdAt: new Date(baseMs - 2 * HOUR_MS - minutesLater * MINUTE_MS).toISOString(),
          event: "login_failure",
          ip: ipBurst1,
          requestId: `${marker}:access:ab1f${index}`,
        });
      }
      const ab1Successes = await findLoginSuccessesForAgent(
        agentAB1.agentId,
        { from: lookbackStart, to: asOfIso },
        client,
      );
      // The service feeds the success rows' OWN recorded IP values into the
      // failure reader (same `l.ip::text` form on both sides).
      const ab1FailureIps = Array.from(new Set(ab1Successes.map((row) => row.ip).filter((ip): ip is string => Boolean(ip))));
      const ab1Failures = await findLoginFailuresForIps(
        ab1FailureIps,
        { from: failureWindowStart, to: asOfIso },
        client,
      );
      const ab1Rule = evaluateAuthenticationBurst({
        as_of: asOfIso,
        login_successes: ab1Successes.map((row) => ({
          id: row.id,
          occurred_at: iso(row.created_at),
          ip: row.ip,
        })),
        login_failures: ab1Failures.map((row) => ({
          id: row.id,
          occurred_at: iso(row.created_at),
          ip: row.ip,
        })),
      });
      check(
        "auth-burst threshold: three same-IP failures before a known-IP success TRIGGER",
        ab1Failures.length === 3 && ab1Rule.state === "triggered" && ab1Rule.count === 3,
        `failures=${ab1Failures.length} state=${ab1Rule.state} count=${ab1Rule.count}`,
      );

      const ipBurst2 = "198.51.100.122";
      await insertAccessLog(client, {
        createdAt: successAtBurst,
        event: "login_success",
        membershipId: agentAB2.membershipId,
        ip: ipBurst2,
        requestId: `${marker}:access:ab2s`,
      });
      for (const [index, minutesLater] of [2, 5, 16].entries()) {
        await insertAccessLog(client, {
          createdAt: new Date(baseMs - 2 * HOUR_MS - minutesLater * MINUTE_MS).toISOString(),
          event: "login_failure",
          ip: ipBurst2,
          requestId: `${marker}:access:ab2f${index}`,
        });
      }
      const ab2Successes = await findLoginSuccessesForAgent(
        agentAB2.agentId,
        { from: lookbackStart, to: asOfIso },
        client,
      );
      const ab2FailureIps = Array.from(new Set(ab2Successes.map((row) => row.ip).filter((ip): ip is string => Boolean(ip))));
      const ab2Failures = await findLoginFailuresForIps(
        ab2FailureIps,
        { from: failureWindowStart, to: asOfIso },
        client,
      );
      const ab2Rule = evaluateAuthenticationBurst({
        as_of: asOfIso,
        login_successes: ab2Successes.map((row) => ({
          id: row.id,
          occurred_at: iso(row.created_at),
          ip: row.ip,
        })),
        login_failures: ab2Failures.map((row) => ({
          id: row.id,
          occurred_at: iso(row.created_at),
          ip: row.ip,
        })),
      });
      check(
        "auth-burst window: a failure 16 minutes before the success is excluded (2 in-window → no trigger)",
        ab2Failures.length === 3 && ab2Rule.state === "not_triggered" && ab2Rule.count === 2,
        `failures=${ab2Failures.length} state=${ab2Rule.state} count=${ab2Rule.count}`,
      );

      const sharedFingerprint = `${marker}:fp:shared`;
      for (const [index, agent] of [agentSD1, agentSD2, agentSD3].entries()) {
        await insertAccessLog(client, {
          createdAt: ago((3 + index) * HOUR_MS),
          event: "request",
          membershipId: agent.membershipId,
          ip: `198.51.100.${130 + index}`,
          deviceFingerprint: sharedFingerprint,
          requestId: `${marker}:access:sd${index}`,
        });
      }
      const fingerprintGroups = await findFingerprintGroupsForAgent(
        agentSD1.agentId,
        { from: lookbackStart, to: asOfIso },
        client,
      );
      const sharedGroup = fingerprintGroups.find((group) => group.fingerprint === sharedFingerprint);
      const sharedExpectedIds = [agentSD1.agentId, agentSD2.agentId, agentSD3.agentId].sort();
      const sharedGroupsInput = fingerprintGroups.map((group) => ({
        fingerprint: group.fingerprint,
        agent_ids: Array.isArray(group.agent_ids) ? group.agent_ids : [],
        last_seen_at: group.last_seen_at ? iso(group.last_seen_at) : null,
      }));
      const sharedRule = evaluateSharedDevice({
        as_of: asOfIso,
        target_agent_id: agentSD1.agentId,
        fingerprint_secret_configured: true,
        groups: sharedGroupsInput,
      });
      check(
        "shared-device threshold: the reader returns the fingerprint group with 3 distinct resolved agents and the rule TRIGGERs",
        Boolean(sharedGroup) &&
          sameList([...(sharedGroup?.agent_ids ?? [])].sort(), sharedExpectedIds) &&
          sharedRule.state === "triggered" &&
          sharedRule.count === 3,
        `agents=${sharedGroup?.agent_ids.length ?? 0} state=${sharedRule.state} count=${sharedRule.count}`,
      );

      const sharedUnavailable = evaluateSharedDevice({
        as_of: asOfIso,
        target_agent_id: agentSD1.agentId,
        fingerprint_secret_configured: false,
        groups: sharedGroupsInput,
      });
      const liveRisk = await loadRiskSignals(subjectRow.id);
      const liveShared = liveRisk.find((signal) => signal.signal === "shared_device");
      const liveFingerprintConfigured = deviceFingerprintConfigured();
      const liveConsistent = liveFingerprintConfigured
        ? liveShared?.state === "triggered" || liveShared?.state === "not_triggered"
        : liveShared?.state === "unavailable" &&
          liveShared?.reason === "device_fingerprint_not_configured";
      check(
        "shared-device unavailable state: no fingerprint secret → unavailable (never safe) and the live risk read did not swallow an error",
        sharedUnavailable.state === "unavailable" &&
          sharedUnavailable.reason === "device_fingerprint_not_configured" &&
          sharedUnavailable.count === null &&
          liveRisk.length === 5 &&
          liveRisk.every((signal) => signal.reason !== "risk_read_error") &&
          liveConsistent,
        `rule=${sharedUnavailable.state}/${sharedUnavailable.reason} live=${liveShared?.state ?? "null"} configured=${liveFingerprintConfigured}`,
      );

      for (const [index, hoursAgo] of [1, 2, 3].entries()) {
        await insertWebhookEvent(client, {
          createdAt: ago(hoursAgo * HOUR_MS),
          source: "stripe",
          eventType: "invoice.payment_failed",
          providerEventId: `${marker}:evt:wh-error-${index}`,
          status: "error",
          requestIp: "198.51.100.140",
          payloadHash: `${marker}:wh:error:${index}`,
          agentId: agentWH.agentId,
          agencyId,
        });
      }
      await insertWebhookEvent(client, {
        createdAt: ago(HOUR_MS),
        source: "stripe",
        eventType: "invoice.paid",
        providerEventId: `${marker}:evt:wh-ok`,
        status: "ok",
        requestIp: "198.51.100.140",
        payloadHash: `${marker}:wh:ok`,
        agentId: agentWH.agentId,
        agencyId,
      });
      for (const [index, hoursAgo] of [1, 2].entries()) {
        await insertWebhookEvent(client, {
          createdAt: ago(hoursAgo * HOUR_MS),
          source: "retreaver",
          eventType: "ping",
          providerEventId: `${marker}:evt:wh-re-${index}`,
          status: "error",
          requestIp: "198.51.100.141",
          payloadHash: `${marker}:wh:re:${index}`,
          agentId: agentWH.agentId,
          agencyId,
        });
      }
      for (const [index, hoursAgo] of [1, 2, 3].entries()) {
        await insertWebhookEvent(client, {
          createdAt: ago(hoursAgo * HOUR_MS),
          source: "stripe",
          eventType: "invoice.payment_failed",
          providerEventId: `${marker}:evt:wh-other-${index}`,
          status: "error",
          requestIp: "198.51.100.142",
          payloadHash: `${marker}:wh:other:${index}`,
          agentId: agentOther.agentId,
          agencyId,
        });
      }
      const whGroups = await findErrorGroupsForAgent(
        agentWH.agentId,
        { from: webhookWindowStart, to: asOfIso },
        client,
      );
      const whDeliveries = whGroups.flatMap((group) =>
        (group.errors ?? []).map((error) => ({
          id: error.id,
          source: group.source,
          occurred_at: iso(error.occurred_at),
          status: "error",
        })),
      );
      const whRule = evaluateRepeatedWebhookFailure({
        as_of: asOfIso,
        deliveries: whDeliveries,
      });
      const whStripeGroup = whGroups.find((group) => group.source === "stripe");
      const whRetreaverGroup = whGroups.find((group) => group.source === "retreaver");
      check(
        "repeated webhook-error threshold: the reader returns agent-scoped per-source error groups and the rule TRIGGERs at 3 for one source",
        whStripeGroup?.error_count === 3 &&
          whRetreaverGroup?.error_count === 2 &&
          whGroups.length === 2 &&
          whRule.state === "triggered" &&
          whRule.count === 3 &&
          whRule.evidence.length === 3 &&
          whRule.evidence.every((entry) => entry.label === "Failed stripe delivery"),
        `groups=${whGroups.length} stripe=${whStripeGroup?.error_count ?? 0} state=${whRule.state} count=${whRule.count}`,
      );

      const impossible = liveRisk.find((signal) => signal.signal === "impossible_travel");
      check(
        "impossible travel is UNAVAILABLE without location evidence (never guessed) and the live risk read is real",
        impossible?.state === "unavailable" &&
          impossible?.reason === "location_evidence_not_configured" &&
          impossible?.count === null &&
          liveRisk.length === 5 &&
          liveRisk.every((signal) => signal.reason !== "risk_read_error") &&
          liveRisk.find((signal) => signal.signal === "repeated_webhook_failure")?.state ===
            "not_triggered",
        `state=${impossible?.state ?? "null"} reason=${impossible?.reason ?? "null"}`,
      );

      // ---------------------------------------------------------------------
      section("4. Calls projection and order");
      // ---------------------------------------------------------------------
      const callsRead = await getAgent360(
        subjectRow.id,
        new URLSearchParams("tab=calls&page=1&limit=200"),
      );
      if (callsRead.tab !== "calls") throw new Error("expected a calls response");
      const rawForbidden = await client.query<Record<string, number>>(
        `SELECT count(*)::int AS total,
                ${CALL_LOG_FORBIDDEN_FIELDS.map((field) => `count(${field})::int AS "${field}"`).join(", ")}
           FROM app.calls
          WHERE agent_id = $1::uuid`,
        [subjectRow.id],
      );
      const rawRow = rawForbidden.rows[0] ?? { total: 0 };
      for (const field of CALL_LOG_FORBIDDEN_FIELDS) {
        const rawCount = Number(rawRow[field] ?? 0);
        const absent = callsRead.rows.length > 0 && callsRead.rows.every((row) => !(field in row));
        check(
          `Calls projection drops ${field} (raw rows carry it: ${rawCount})`,
          absent && rawCount > 0 && Number(rawRow.total ?? 0) > 0,
          `rows=${callsRead.rows.length}`,
        );
      }

      const callsAgain = await getAgent360(
        subjectRow.id,
        new URLSearchParams("tab=calls&page=1&limit=50"),
      );
      if (callsAgain.tab !== "calls") throw new Error("expected a calls response");
      const firstIds = callsRead.rows.map((row) => String(row.id));
      const secondIds = callsAgain.rows.map((row) => String(row.id));
      const comparedLength = Math.min(firstIds.length, secondIds.length);
      check(
        "two identical Calls reads return the same rows in the same order",
        firstIds.length > 0 &&
          comparedLength > 0 &&
          firstIds.slice(0, comparedLength).every((id, index) => id === secondIds[index]),
        `rows=${firstIds.length}`,
      );

      const campaignId = randomUUID();
      await client.query(
        `INSERT INTO app.campaigns (id, agency_id, name, status, display_code, price_cents,
                                    min_connected_seconds, buffer_seconds)
         VALUES ($1::uuid, $2::uuid, $3, 'active', $4, 1600, 30, 30)`,
        [campaignId, agencyId, `${marker}:campaign`, `${marker}:CA`],
      );
      const agentCA = await createFixtureAgent(client, marker, agencyId, "ca");
      const tiedCallIds = [
        "4b000000-0000-4000-8000-00000000000c",
        "4b000000-0000-4000-8000-00000000000a",
        "4b000000-0000-4000-8000-00000000000d",
        "4b000000-0000-4000-8000-00000000000b",
      ];
      const tiedCallAt = ago(30 * MINUTE_MS);
      for (const [index, id] of tiedCallIds.entries()) {
        await insertCall(client, {
          id,
          agencyId,
          campaignId,
          agentId: agentCA.agentId,
          state: "ended",
          startedAt: tiedCallAt,
          providerCallId: `${marker}:call:tie:${index}`,
          displayCode: `${marker}:CL:tie:${index}`,
        });
      }
      const otherCallId = await insertCall(client, {
        agencyId,
        campaignId,
        agentId: agentOther.agentId,
        state: "ended",
        startedAt: ago(31 * MINUTE_MS),
        providerCallId: `${marker}:call:other`,
        displayCode: `${marker}:CL:other`,
      });
      await client.query(
        `INSERT INTO app.dispositions (call_id, agent_id, outcome, notes, annual_premium_cents)
         VALUES ($1::uuid, $2::uuid, 'sold', $3, 50000)`,
        [otherCallId, agentOther.agentId, `${marker}:disposition:other`],
      );

      const callsSql = buildCallsListSql({
        filters: { agentId: agentCA.agentId },
        scope: { viewer: "admin" },
        sortBy: "started_at",
        order: "desc",
        pagination: { page: 1, limit: 25 },
      });
      const callRunA = await client.query(callsSql.sql, callsSql.values);
      const callRunB = await client.query(callsSql.sql, callsSql.values);
      const callIdsFrom = (rows: Array<Record<string, unknown>>) => rows.map((row) => String(row.id));
      const tiedCallsA = callIdsFrom(callRunA.rows).filter((id) => tiedCallIds.includes(id));
      const tiedCallsB = callIdsFrom(callRunB.rows).filter((id) => tiedCallIds.includes(id));
      const tiedCallsExpected = [...tiedCallIds].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
      check(
        "the Calls order carries the id tiebreaker (shipping SQL inner + outer, and tied live rows)",
        /ORDER BY started_at DESC NULLS LAST, id DESC/i.test(callsSql.sql) &&
          /ORDER BY limited\.started_at DESC NULLS LAST, limited\.id DESC/i.test(callsSql.sql) &&
          tiedCallsA.length === tiedCallIds.length &&
          sameList(tiedCallsA, tiedCallsExpected) &&
          sameList(tiedCallsB, tiedCallsExpected),
        `tied=${tiedCallsA.map((id) => id.slice(-1)).join(",")}`,
      );

      const returnedIds = callsRead.rows.map((row) => String(row.id));
      const callOwners = await client.query<{ id: string; agent_id: string | null }>(
        `SELECT id::text AS id, agent_id::text AS agent_id
           FROM app.calls
          WHERE id::text = ANY($1::text[])`,
        [returnedIds],
      );
      const otherAgentCalls = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM app.calls WHERE agent_id IS NOT NULL AND agent_id <> $1::uuid`,
        [subjectRow.id],
      );
      const fixtureCallAgents = callRunA.rows.map((row) => ({
        agentId: String(row.agent_id ?? ""),
        id: String(row.id),
      }));
      check(
        "no other agent's call appears (committed service read + agent-filtered shipping SQL)",
        returnedIds.length > 0 &&
          callOwners.rows.length === returnedIds.length &&
          callOwners.rows.every((row) => row.agent_id === subjectRow.id) &&
          Number(otherAgentCalls.rows[0]?.n ?? 0) > 0 &&
          callsRead.rows.every((row) => row.agent_id === subjectRow.id) &&
          callRunA.rows.length === tiedCallIds.length &&
          fixtureCallAgents.every((row) => row.agentId === agentCA.agentId) &&
          !callIdsFrom(callRunA.rows).includes(otherCallId),
        `rows=${returnedIds.length} fixture_rows=${callRunA.rows.length}`,
      );

      // ---------------------------------------------------------------------
      section("5. Canonical finance (ledger)");
      // ---------------------------------------------------------------------
      const agentFA = await createFixtureAgent(client, marker, agencyId, "fa");
      const financeTieAt = ago(45 * MINUTE_MS);
      const financeTieIds = [
        "5b000000-0000-4000-8000-00000000000c",
        "5b000000-0000-4000-8000-00000000000a",
      ];
      await insertWalletEntry(client, {
        id: financeTieIds[0],
        agencyId,
        agentId: agentFA.agentId,
        type: "top_up",
        amountCents: 1000,
        idempotencyKey: `${marker}:wallet:fa1`,
        providerReference: `${marker}:ref:fa1`,
        createdAt: financeTieAt,
      });
      await insertWalletEntry(client, {
        id: financeTieIds[1],
        agencyId,
        agentId: agentFA.agentId,
        type: "charge",
        amountCents: -300,
        idempotencyKey: `${marker}:wallet:fa2`,
        providerReference: `${marker}:ref:fa2`,
        createdAt: financeTieAt,
      });
      const otherWallet = await insertWalletEntry(client, {
        agencyId,
        agentId: agentOther.agentId,
        type: "top_up",
        amountCents: 9999,
        idempotencyKey: `${marker}:wallet:other`,
        providerReference: `${marker}:ref:other`,
        createdAt: financeTieAt,
      });

      const financeFixtureQuery = buildFinanceReadQuery(
        "ledger",
        { view: "ledger", page: 1, limit: 25, agent_id: agentFA.agentId },
        { page: 1, limit: 25 },
      );
      const financeFixtureRows = (await client.query(financeFixtureQuery.sql, financeFixtureQuery.params))
        .rows as Array<Record<string, unknown>>;

      let paymentsRead: Extract<
        Awaited<ReturnType<typeof getAgent360>>,
        { tab: "payments" }
      > | null = null;
      if (financeSubjectId) {
        const read = await getAgent360(
          financeSubjectId,
          new URLSearchParams("tab=payments&page=1&limit=200"),
        );
        if (read.tab === "payments") paymentsRead = read;
      }
      const financeSubjectRows = financeSubjectId
        ? await client.query<{ id: string }>(
            `SELECT id::text AS id FROM app.wallet_entries WHERE agent_id = $1::uuid`,
            [financeSubjectId],
          )
        : { rows: [] as Array<{ id: string }> };
      const committedWalletIds = new Set(financeSubjectRows.rows.map((row) => row.id));
      const paymentsRows = paymentsRead ? paymentsRead.rows : [];
      check(
        "ledger scope is the resolved agent (shipping SQL + committed canonical read)",
        financeFixtureRows.length === 2 &&
          financeFixtureRows.every((row) => row.agent_id === agentFA.agentId) &&
          financeFixtureRows.every((row) => row.id !== otherWallet.id) &&
          paymentsRows.length > 0 &&
          paymentsRows.every((row) => committedWalletIds.has(String(row.id))) &&
          paymentsRead !== null &&
          paymentsRead.pagination.total === committedWalletIds.size,
        `fixture=${financeFixtureRows.length} committed=${paymentsRows.length}/${committedWalletIds.size}`,
      );

      const financeFixtureAgain = (
        await client.query(financeFixtureQuery.sql, financeFixtureQuery.params)
      ).rows as Array<Record<string, unknown>>;
      const financeTieOrder = financeFixtureRows
        .filter((row) => financeTieIds.includes(String(row.id)))
        .map((row) => String(row.id));
      const financeTieExpected = [...financeTieIds].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
      const committedOrder = paymentsRows.map((row) => String(row.id));
      const committedSorted = [...committedOrder].sort((a, b) => {
        const rowA = paymentsRows.find((row) => String(row.id) === a);
        const rowB = paymentsRows.find((row) => String(row.id) === b);
        const timeA = String(rowA?.created_at ?? "");
        const timeB = String(rowB?.created_at ?? "");
        if (timeA !== timeB) return timeA < timeB ? 1 : -1;
        return a < b ? 1 : a > b ? -1 : 0;
      });
      check(
        "the ledger order is TOTAL (created_at DESC, id DESC on tied rows; two reads agree)",
        financeFixtureQuery.sql.includes("ORDER BY we.created_at DESC, we.id DESC") &&
          financeTieOrder.length === financeTieIds.length &&
          sameList(financeTieOrder, financeTieExpected) &&
          sameList(
            financeFixtureAgain
              .filter((row) => financeTieIds.includes(String(row.id)))
              .map((row) => String(row.id)),
            financeTieExpected,
          ) &&
          committedOrder.length > 0 &&
          sameList(committedOrder, committedSorted),
        `tie=${financeTieOrder.map((id) => id.slice(-1)).join(",")} committed=${committedOrder.length}`,
      );

      const committedRawMoney = paymentsRows.length
        ? await client.query<{ id: string; amount_cents: string; running_balance: string }>(
            `SELECT id::text AS id, amount_cents::text AS amount_cents,
                    running_balance::text AS running_balance
               FROM app.wallet_entries
              WHERE id::text = ANY($1::text[])`,
            [paymentsRows.map((row) => String(row.id))],
          )
        : { rows: [] as Array<{ id: string; amount_cents: string; running_balance: string }> };
      const rawMoneyById = new Map(committedRawMoney.rows.map((row) => [row.id, row]));
      check(
        "ledger cents are normalised NUMBERS equal to the raw bigint values",
        paymentsRows.length > 0 &&
          paymentsRows.every((row) => {
            const raw = rawMoneyById.get(String(row.id));
            return (
              typeof row.amount_cents === "number" &&
              typeof row.running_balance === "number" &&
              raw !== undefined &&
              row.amount_cents === Number(raw.amount_cents) &&
              row.running_balance === Number(raw.running_balance)
            );
          }),
        `rows=${paymentsRows.length}`,
      );

      const financeExport = financeSubjectId
        ? await exportAgent360(financeSubjectId, new URLSearchParams("tab=payments"))
        : null;
      const ledgerColumnKeys = EXPORT_COLUMNS.ledger.map((column) => column.key);
      const exportRow = financeExport?.rows[0] ?? null;
      check(
        "the Payments export rows carry the canonical ledger fields",
        Boolean(financeExport) &&
          financeExport?.tab === "payments" &&
          (financeExport?.rows.length ?? 0) > 0 &&
          sameList(
            (financeExport?.columns ?? []).map((column) => column.key),
            ledgerColumnKeys,
          ) &&
          Boolean(exportRow) &&
          ledgerColumnKeys.every((key) => key in (exportRow ?? {})) &&
          typeof exportRow?.amount_cents === "number" &&
          typeof exportRow?.balance_after_cents === "number" &&
          paymentsRows.some((row) => String(row.id) === String(exportRow?.entry_id)),
        `rows=${financeExport?.rows.length ?? 0} columns=${ledgerColumnKeys.length}`,
      );

      // ---------------------------------------------------------------------
      section("6. Canonical webhook");
      // ---------------------------------------------------------------------
      const agentW = await createFixtureAgent(client, marker, agencyId, "w");
      const diditEventId = `${marker}:evt:didit`;
      await client.query(
        `INSERT INTO app.webhook_event_keys (source, provider_event_id, delivery_count)
         VALUES ('didit', $1, 2)`,
        [diditEventId],
      );
      const diditCreatedAt = ago(5 * MINUTE_MS);
      const diditWebhookId = await insertWebhookEvent(client, {
        createdAt: diditCreatedAt,
        source: "didit",
        eventType: "verification.approved",
        providerEventId: diditEventId,
        status: "ok",
        requestIp: "198.51.100.131",
        payloadHash: `${marker}:wh:didit`,
        agentId: agentW.agentId,
        agencyId,
        relatedType: "agent",
        relatedId: agentW.agentId,
      });
      await insertWebhookEvent(client, {
        createdAt: ago(6 * MINUTE_MS),
        source: "stripe",
        eventType: "checkout.session.completed",
        providerEventId: `${marker}:evt:w-stripe`,
        status: "ok",
        requestIp: "198.51.100.132",
        payloadHash: `${marker}:wh:w-stripe`,
        agentId: agentW.agentId,
        agencyId,
      });
      const webhookTieIds = [
        "6c000000-0000-4000-8000-00000000000c",
        "6c000000-0000-4000-8000-00000000000a",
      ];
      const webhookTieAt = ago(10 * MINUTE_MS);
      for (const [index, id] of webhookTieIds.entries()) {
        await insertWebhookEvent(client, {
          id,
          createdAt: webhookTieAt,
          source: "stripe",
          eventType: "customer.subscription.updated",
          providerEventId: `${marker}:evt:w-tie-${index}`,
          status: "ok",
          requestIp: "198.51.100.133",
          payloadHash: `${marker}:wh:w-tie-${index}`,
          agentId: agentW.agentId,
          agencyId,
        });
      }
      await insertWebhookEvent(client, {
        createdAt: ago(7 * MINUTE_MS),
        source: "stripe",
        eventType: "checkout.session.completed",
        providerEventId: `${marker}:evt:other-agent`,
        status: "ok",
        requestIp: "198.51.100.134",
        payloadHash: `${marker}:wh:other-agent`,
        agentId: agentOther.agentId,
        agencyId,
      });
      await insertWebhookEvent(client, {
        createdAt: ago(8 * MINUTE_MS),
        source: "stripe",
        eventType: "checkout.session.completed",
        providerEventId: `${marker}:evt:unscoped`,
        status: "ignored",
        requestIp: "198.51.100.135",
        payloadHash: `${marker}:wh:unscoped`,
        agentId: null,
        agencyId: null,
      });

      const webhookQuery = buildWebhookEventReadQuery(
        { agent_id: agentW.agentId },
        { page: 1, limit: 50 },
      );
      const webhookCount = buildWebhookEventCountQuery({ agent_id: agentW.agentId });
      const webhookRowsA = (await client.query(webhookQuery.sql, webhookQuery.params)).rows as Array<
        Record<string, unknown>
      >;
      const webhookRowsB = (await client.query(webhookQuery.sql, webhookQuery.params)).rows as Array<
        Record<string, unknown>
      >;
      const webhookCountRows = (await client.query(webhookCount.sql, webhookCount.params)).rows;
      check(
        "webhook scope is the resolved agent (other-agent and unscoped rows excluded)",
        webhookRowsA.length === 4 &&
          webhookRowsA.every((row) => row.agent_id === agentW.agentId) &&
          !webhookRowsA.some((row) => row.provider_event_id === `${marker}:evt:other-agent`) &&
          !webhookRowsA.some((row) => row.provider_event_id === `${marker}:evt:unscoped`) &&
          Number(webhookCountRows[0]?.count ?? -1) === 4,
        `rows=${webhookRowsA.length} count=${webhookCountRows[0]?.count ?? "null"}`,
      );

      const webhookTieOrderA = webhookRowsA
        .filter((row) => webhookTieIds.includes(String(row.id)))
        .map((row) => String(row.id));
      const webhookTieOrderB = webhookRowsB
        .filter((row) => webhookTieIds.includes(String(row.id)))
        .map((row) => String(row.id));
      const webhookTieExpected = [...webhookTieIds].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
      const webhookFullOrderA = webhookRowsA.map((row) => String(row.id));
      const webhookFullOrderB = webhookRowsB.map((row) => String(row.id));
      check(
        "the webhook order is TOTAL (tied created_at rows ordered by the id tiebreaker; two runs agree)",
        webhookQuery.sql.includes("ORDER BY w.created_at DESC, w.id DESC") &&
          webhookTieOrderA.length === webhookTieIds.length &&
          sameList(webhookTieOrderA, webhookTieExpected) &&
          sameList(webhookTieOrderB, webhookTieExpected) &&
          sameList(webhookFullOrderA, webhookFullOrderB),
        `tie=${webhookTieOrderA.map((id) => id.slice(-1)).join(",")}`,
      );

      const diditRow = webhookRowsA.find((row) => row.id === diditWebhookId);
      check(
        "a Didit fixture is visible through the existing source vocabulary (with its delivery count)",
        WEBHOOK_SOURCES.includes("didit") &&
          Boolean(diditRow) &&
          diditRow?.source === "didit" &&
          diditRow?.event_type === "verification.approved" &&
          diditRow?.provider_event_id === diditEventId &&
          Number(diditRow?.delivery_count) === 2,
        `source=${String(diditRow?.source ?? "null")} delivery_count=${String(diditRow?.delivery_count ?? "null")}`,
      );

      // ---------------------------------------------------------------------
      section("7. Compliance and identity");
      // ---------------------------------------------------------------------
      const agentCO = await createFixtureAgent(client, marker, agencyId, "co");
      const consentOldVersion = "2025-01-01";
      const consentNewVersion = "2026-12-15-draft";
      const consentSameTime = ago(2 * HOUR_MS);
      const consentIds = [randomUUID(), randomUUID(), randomUUID()];
      await insertConsentEvent(client, {
        id: consentIds[0],
        sequence: -1003,
        agencyId,
        agentId: agentCO.agentId,
        userId: agentCO.userId,
        consented: true,
        policyVersion: consentOldVersion,
        consentText: `${marker}:consent:1`,
        policyUrl: `https://example.test/${marker}`,
        createdAt: consentSameTime,
      });
      await insertConsentEvent(client, {
        id: consentIds[1],
        sequence: -1002,
        agencyId,
        agentId: agentCO.agentId,
        userId: agentCO.userId,
        consented: false,
        policyVersion: consentOldVersion,
        consentText: `${marker}:consent:2`,
        policyUrl: `https://example.test/${marker}`,
        createdAt: consentSameTime,
      });
      await insertConsentEvent(client, {
        id: consentIds[2],
        sequence: -1001,
        agencyId,
        agentId: agentCO.agentId,
        userId: agentCO.userId,
        consented: true,
        policyVersion: consentNewVersion,
        consentText: `${marker}:consent:3`,
        policyUrl: `https://example.test/${marker}`,
        createdAt: consentSameTime,
      });
      const otherConsentId = randomUUID();
      await insertConsentEvent(client, {
        id: otherConsentId,
        sequence: -1000,
        agencyId,
        agentId: agentOther.agentId,
        userId: agentOther.userId,
        consented: true,
        policyVersion: consentNewVersion,
        consentText: `${marker}:consent:other`,
        policyUrl: `https://example.test/${marker}`,
        createdAt: consentSameTime,
      });

      const coHistory = await findHistoryForAgent(agentCO.agentId, 10, client);
      const otherHistory = await findHistoryForAgent(agentOther.agentId, 10, client);
      const expectedConsentOrder = [consentIds[2], consentIds[1], consentIds[0]];
      const sequencesDescending = coHistory.every(
        (row, index) => index === 0 || BigInt(coHistory[index - 1].sequence) > BigInt(row.sequence),
      );
      check(
        "consent history is agent-scoped and SEQUENCE-ordered (same-millisecond rows ordered by sequence DESC)",
        sameList(coHistory.map((row) => row.id), expectedConsentOrder) &&
          sequencesDescending &&
          coHistory.every((row) => row.agent_id === agentCO.agentId) &&
          !coHistory.some((row) => row.id === otherConsentId) &&
          otherHistory.length === 1 &&
          otherHistory[0]?.id === otherConsentId,
        `history=${coHistory.length} other=${otherHistory.length} order=${coHistory.map((row) => row.sequence).join(">")}`,
      );

      const revealCallCo = await insertCall(client, {
        agencyId,
        campaignId,
        agentId: agentCO.agentId,
        state: "ended",
        startedAt: ago(HOUR_MS),
        connectedAt: ago(HOUR_MS - 10_000),
        endedAt: ago(HOUR_MS - 50_000),
        providerCallId: `${marker}:call:co`,
        displayCode: `${marker}:CL:co`,
        callerNumberEncrypted: "enc:v1:CALLER-SECRET-4242",
        callerNumberHash: "hmac-secret-caller",
        callerNumberLast4: "4242",
        fromHash: "from-hash-secret",
        toNumber: "+15551234567",
        callerState: "CA",
      });
      const revealCallOther = await insertCall(client, {
        agencyId,
        campaignId,
        agentId: agentOther.agentId,
        state: "ended",
        startedAt: ago(HOUR_MS),
        providerCallId: `${marker}:call:other-agent`,
        displayCode: `${marker}:CL:other-agent`,
        callerNumberEncrypted: "enc:v1:OTHER-CALLER-9999",
      });
      const revealMatchesId = randomUUID();
      await insertAuditReveal(client, {
        id: revealMatchesId,
        agencyId,
        actorUserId: agentCO.userId,
        targetId: revealCallCo,
        gateMarker: marker,
        createdAt: ago(15 * MINUTE_MS),
      });
      const revealOtherCallId = randomUUID();
      await insertAuditReveal(client, {
        id: revealOtherCallId,
        agencyId,
        actorUserId: agentCO.userId,
        targetId: revealCallOther,
        gateMarker: marker,
        createdAt: ago(16 * MINUTE_MS),
      });
      const revealNonCallId = randomUUID();
      await insertAuditReveal(client, {
        id: revealNonCallId,
        agencyId,
        actorUserId: agentCO.userId,
        targetId: "not-a-uuid-non-call-target",
        gateMarker: marker,
        createdAt: ago(17 * MINUTE_MS),
      });
      const revealWrongTypeId = randomUUID();
      await insertAuditReveal(client, {
        id: revealWrongTypeId,
        agencyId,
        actorUserId: agentCO.userId,
        targetType: "agent",
        targetId: revealCallCo,
        gateMarker: marker,
        createdAt: ago(18 * MINUTE_MS),
      });
      const revealWrongActionId = randomUUID();
      await insertAuditReveal(client, {
        id: revealWrongActionId,
        agencyId,
        actorUserId: agentCO.userId,
        action: "other_action",
        targetId: revealCallCo,
        gateMarker: marker,
        createdAt: ago(19 * MINUTE_MS),
      });

      const reveals = await findCallerRevealEvidenceForAgent(agentCO.agentId, 50, client);
      const revealSql = buildCallerRevealEvidenceQuery(agentCO.agentId, 50).sql;
      const revealsSerialised = JSON.stringify(reveals);
      check(
        "caller reveals match ONLY the agent's assigned call (text join + user join) and expose no caller number",
        reveals.length === 1 &&
          reveals[0]?.id === revealMatchesId &&
          reveals[0]?.call_id === revealCallCo &&
          reveals[0]?.call_code === `${marker}:CL:co` &&
          reveals[0]?.campaign_id === campaignId &&
          reveals[0]?.campaign_name === `${marker}:campaign` &&
          reveals[0]?.viewer_role === "admin" &&
          reveals[0]?.viewer_identity === agentCO.userName &&
          reveals[0]?.ip_address === "203.0.113.50" &&
          revealSql.includes("c.id::text = al.target_id") &&
          revealSql.includes(`"user" u ON u.id = al.actor_user_id`) &&
          !reveals.some((row) =>
            [revealOtherCallId, revealNonCallId, revealWrongTypeId, revealWrongActionId].includes(
              row.id,
            ),
          ) &&
          !revealsSerialised.includes("CALLER-SECRET-4242") &&
          !revealsSerialised.includes("4242") &&
          !revealsSerialised.includes("15551234567") &&
          !revealsSerialised.includes("from-hash-secret") &&
          !revealsSerialised.includes("hmac-secret-caller") &&
          !revealsSerialised.includes("caller_number") &&
          !revealsSerialised.includes("caller_state"),
        `reveals=${reveals.length} viewer=${reveals[0]?.viewer_identity ?? "null"}`,
      );

      const compliance = await getAgent360(
        subjectRow.id,
        new URLSearchParams("tab=compliance&limit=5"),
      );
      const overview = await getAgent360(subjectRow.id, new URLSearchParams("tab=overview"));
      const allowedStates = [
        "not_configured",
        "not_yet_verified",
        "pending",
        "review",
        "approved",
        "declined",
        "expired",
        "unavailable",
      ];
      const identitySerialised = JSON.stringify(
        compliance.tab === "compliance" ? compliance.identity : null,
      );
      check(
        "identity output is one allowed state with the three allowlisted fields only (same result on Overview and Compliance)",
        compliance.tab === "compliance" &&
          overview.tab === "overview" &&
          sameList(Object.keys(compliance.identity).sort(), ["decided_at", "reason", "state"]) &&
          sameList(Object.keys(overview.identity).sort(), ["decided_at", "reason", "state"]) &&
          allowedStates.includes(compliance.identity.state) &&
          compliance.identity.state === overview.identity.state &&
          compliance.identity.reason === overview.identity.reason &&
          compliance.identity.decided_at === overview.identity.decided_at &&
          !identitySerialised.includes("decision") &&
          !identitySerialised.includes("session") &&
          !identitySerialised.includes("workflow") &&
          !identitySerialised.includes("document"),
        `state=${compliance.tab === "compliance" ? compliance.identity.state : "null"}`,
      );
    } finally {
      await client.query("ROLLBACK");
    }

    // -------------------------------------------------------------------------
    section("8. Rollback proof");
    // -------------------------------------------------------------------------
    const markerRows = await client.query<Record<string, number>>(
      `SELECT
         (SELECT count(*)::int FROM "user" WHERE id LIKE $1) AS "user",
         (SELECT count(*)::int FROM app.memberships WHERE user_id LIKE $1) AS memberships,
         (SELECT count(*)::int FROM app.agents WHERE display_code LIKE $1) AS agents,
         (SELECT count(*)::int FROM app.agencies WHERE name LIKE $1) AS agencies,
         (SELECT count(*)::int FROM app.campaigns WHERE name LIKE $1) AS campaigns,
         (SELECT count(*)::int FROM app.calls WHERE provider_call_id LIKE $1) AS calls,
         (SELECT count(*)::int FROM app.dispositions WHERE notes LIKE $1) AS dispositions,
         (SELECT count(*)::int FROM app.wallet_entries WHERE idempotency_key LIKE $1) AS wallet_entries,
         (SELECT count(*)::int FROM app.access_logs WHERE request_id LIKE $1) AS access_logs,
         (SELECT count(*)::int FROM app.webhook_events WHERE payload_hash LIKE $1) AS webhook_events,
         (SELECT count(*)::int FROM app.webhook_event_keys WHERE provider_event_id LIKE $1) AS webhook_event_keys,
         (SELECT count(*)::int FROM app.fee_consent_events WHERE consent_text LIKE $1) AS fee_consent_events,
         (SELECT count(*)::int FROM app.audit_logs WHERE metadata->>'gate_marker' = $2) AS audit_logs`,
      [`${marker}%`, marker],
    );
    const markerCounts = markerRows.rows[0] ?? {};
    const markerResidue = Object.entries(markerCounts).filter(([, count]) => Number(count) !== 0);
    check(
      "marker-based rollback proof: every fixture row is absent after the rollback (zero marker rows)",
      markerResidue.length === 0,
      markerResidue.length === 0
        ? `tables=${Object.keys(markerCounts).length}`
        : markerResidue.map(([table, count]) => `${table}=${count}`).join(", "),
    );

    const countsAfter = await readTableCounts(client);
    const changedTables = FIXTURE_TABLES.filter(
      (table) => countsAfter[table.key] !== countsBefore[table.key],
    ).map((table) => `${table.key}:${countsBefore[table.key]}→${countsAfter[table.key]}`);
    check(
      "table counts are unchanged after the rollback (the live database is as it was)",
      changedTables.length === 0,
      changedTables.length === 0
        ? `tables=${FIXTURE_TABLES.length}`
        : changedTables.join(", "),
    );
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }

  await pool.end();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

void main();
