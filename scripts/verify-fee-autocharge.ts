/**
 * verify:fee-autocharge — the binding live-database gate for Phase D6
 * slice 2 (monthly fee debit + automatic-charge sweep).
 *
 * WHAT THIS GATE PROVES
 *
 *   1. The canonical `chargeAgentFee()` service moves exactly one full,
 *      negative, deterministic wallet row for one fee.
 *   2. The fee projection, the audit evidence and the money row agree.
 *   3. A repeated request cannot move the money twice.
 *   4. Consent fails closed for missing, revoked, old-version and
 *      unpublished-policy cases.
 *   5. A short wallet produces no partial debit and no invoice mutation.
 *   6. One failing fee cannot block or alter the next fee.
 *
 * The live policy is NOT mocked and consent is NOT bypassed. The gate
 * refuses before opening a transaction until the client has approved B1,
 * the final Privacy Policy is active in the live CMS, its body is not
 * empty, and its published version exactly matches the server version. Once
 * those legal preconditions pass, the gate requires the existing agent-wallet
 * rollout to be enabled and never changes either rollout flag itself.
 *
 * EVERY WRITE RUNS IN ONE TRANSACTION THAT IS ROLLED BACK.
 *
 * Every fixture row is tagged with a marker derived from one random UUID.
 * After the rollback the gate asks for those exact markers. It never uses a
 * racy before/after total-row count. The service receives the gate's own
 * `PoolClient`, so it neither commits nor rolls back the transaction.
 *
 * Usage: npm run verify:fee-autocharge
 */
import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  agentFeeIdempotencyKey,
  feeAutochargeConfig,
} from "@/domain/fee-autocharge";
import {
  FEE_CONSENT_POLICY_APPROVED,
  FEE_CONSENT_TEXT as FEE_CONSENT_POLICY_TEXT,
  FEE_CONSENT_POLICY_URL,
  FEE_CONSENT_POLICY_VERSION,
} from "@/domain/fee-consent";
import { pool } from "@/server/db";
import { chargeAgentFee } from "@/server/services/fee-autocharge";

export const EXPECTED_GATE_CHECKS = 42;

export interface GateReporter {
  check(label: string, ok: boolean, detail?: string): void;
  section(title: string, expectedChecks?: number): void;
  summary(expectedChecks?: number): number;
  readonly passed: number;
  readonly failed: number;
}

/**
 * House-style reporter with an explicit expected-count guard. A gate that
 * silently runs 41 checks must not be able to print a green summary.
 */
export function createGateReporter(
  write: (line: string) => void = (line) => console.log(line),
): GateReporter {
  let passed = 0;
  let failed = 0;
  const groups: Array<{ title: string; expected: number; actual: number }> = [];

  return {
    check(label: string, ok: boolean, detail = ""): void {
      if (ok) {
        passed++;
        write(`  [PASS] ${label}${detail ? ` — ${detail}` : ""}`);
      } else {
        failed++;
        write(`  [FAIL] ${label}${detail ? ` — ${detail}` : ""}`);
      }
      const group = groups[groups.length - 1];
      if (group) group.actual++;
    },
    section(title: string, expectedChecks = 0): void {
      groups.push({ title, expected: expectedChecks, actual: 0 });
      write(`\n=== ${title} ===`);
    },
    summary(expectedChecks = EXPECTED_GATE_CHECKS): number {
      const ran = passed + failed;
      const groupMismatch = groups.find(
        (group) => group.expected > 0 && group.expected !== group.actual,
      );
      const ok =
        failed === 0 &&
        ran === expectedChecks &&
        !groupMismatch;
      if (ok) {
        write(`\n=== verify:fee-autocharge: ${expectedChecks}/${expectedChecks} PASS ===`);
      } else {
        const mismatch = groupMismatch
          ? `; group "${groupMismatch.title}" ran ${groupMismatch.actual}, expected ${groupMismatch.expected}`
          : "";
        write(
          `\n=== verify:fee-autocharge: ${passed}/${expectedChecks} PASS — ${failed} FAILED${mismatch} ===`,
        );
      }
      return ok ? 0 : 1;
    },
    get passed(): number {
      return passed;
    },
    get failed(): number {
      return failed;
    },
  };
}

/**
 * Run work in ONE transaction and always roll it back. The optional callback
 * runs after that rollback on the same connection, which is where the
 * marker-based absence proof belongs.
 */
export async function withRolledBackTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
  afterRollback?: (client: PoolClient) => Promise<void>,
): Promise<T> {
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    const result = await work(client);
    await client.query("ROLLBACK");
    transactionOpen = false;
    if (afterRollback) await afterRollback(client);
    return result;
  } catch (error) {
    if (transactionOpen) {
      await client.query("ROLLBACK").catch(() => undefined);
    }
    throw error;
  } finally {
    client.release();
  }
}

export interface GatePreconditionSnapshot {
  policyApproved: boolean;
  serverPolicyVersion: string;
  publication: {
    active: boolean;
    body: string;
    publishedVersion: string | null;
  } | null;
  fundedApprovedAgentAvailable: boolean;
}

export interface GatePreconditionFailure {
  code: string;
  message: string;
}

/**
 * Evaluate the gate's live preconditions as a pure function so the selftest
 * can prove today's refusal without creating policy or consent evidence.
 */
export function evaluateGatePreconditions(
  snapshot: GatePreconditionSnapshot,
): GatePreconditionFailure[] {
  const failures: GatePreconditionFailure[] = [];

  if (!snapshot.policyApproved) {
    failures.push({
      code: "FEE_CONSENT_POLICY_APPROVED",
      message:
        "FEE_CONSENT_POLICY_APPROVED is false. The client must approve the final Privacy Policy (B1), publish it in the active CMS \"privacy\" section, set FEE_CONSENT_POLICY_APPROVED to true, and set FEE_CONSENT_POLICY_VERSION to that same published version.",
    });
  }

  if (!snapshot.publication?.active) {
    failures.push({
      code: "CMS_POLICY_ACTIVE",
      message:
        "The live CMS \"privacy\" section is not active. The client must publish the approved Privacy Policy in the active CMS \"privacy\" section.",
    });
  }

  if (!snapshot.publication?.body.trim()) {
    failures.push({
      code: "CMS_POLICY_BODY_NON_EMPTY",
      message:
        "The live CMS \"privacy\" section has an empty body. The client must publish the approved Privacy Policy body in the active CMS \"privacy\" section.",
    });
  }

  if (!snapshot.publication?.publishedVersion) {
    failures.push({
      code: "CMS_POLICY_VERSION_MATCH",
      message:
        `The live CMS "privacy" section publishes no policy_version; it must exactly equal the server's FEE_CONSENT_POLICY_VERSION ("${snapshot.serverPolicyVersion}").`,
    });
  } else if (snapshot.publication.publishedVersion !== snapshot.serverPolicyVersion) {
    failures.push({
      code: "CMS_POLICY_VERSION_MATCH",
      message:
        `The live CMS "privacy" section publishes policy_version "${snapshot.publication.publishedVersion}"; it must exactly equal the server's FEE_CONSENT_POLICY_VERSION ("${snapshot.serverPolicyVersion}").`,
    });
  }

  if (!snapshot.fundedApprovedAgentAvailable) {
    failures.push({
      code: "LIVE_FUNDED_APPROVED_AGENT",
      message:
        "The live database has no approved, non-deleted agent in an active agency with at least 300 cents of wallet balance. The gate's fixtures charge 100 + 200 cents, so a smaller balance would starve them for reasons that are not a money bug. Seed or verify one real funded agent before running this gate.",
    });
  }

  return failures;
}

/** The exact, stable refusal shape printed before any transaction opens. */
export function formatPreconditionRefusal(
  snapshot: GatePreconditionSnapshot,
  failures: GatePreconditionFailure[],
): string {
  const lines = ["=== verify:fee-autocharge precondition refusal ==="];
  for (const failure of failures) {
    lines.push(`  - [${failure.code}] ${failure.message}`);
  }
  const needsB1 = failures.some((failure) =>
    [
      "FEE_CONSENT_POLICY_APPROVED",
      "CMS_POLICY_ACTIVE",
      "CMS_POLICY_BODY_NON_EMPTY",
      "CMS_POLICY_VERSION_MATCH",
    ].includes(failure.code),
  );
  lines.push(
    needsB1
      ? "Required action: resolve client ask B1 — approve the final Privacy Policy, publish that exact body and version in the active CMS \"privacy\" section, then set FEE_CONSENT_POLICY_APPROVED=true and FEE_CONSENT_POLICY_VERSION to that same published version."
      : "Required action: verify the live database has an approved, funded agent in an active agency, then run the gate again.",
  );
  lines.push("No database transaction was opened and no data was written.");
  lines.push(
    `verify:fee-autocharge REFUSED: ${failures.length} precondition(s) unmet.`,
  );
  return lines.join("\n");
}

/**
 * The canonical writer is deliberately default-off. Once the legal B1
 * preconditions pass, the gate still refuses unless operations has enabled
 * the agent-wallet rollout after client ask B6. The gate never changes that
 * flag itself.
 */
export function formatRuntimePrerequisiteRefusal(): string {
  return [
    "=== verify:fee-autocharge precondition refusal ===",
    "  - [FEE_AGENT_WALLET_DEBIT_ENABLED] The canonical agent-wallet debit rollout flag is off. Client ask B6 must select the agent wallet, and operations must enable FEE_AGENT_WALLET_DEBIT_ENABLED before this money gate can run.",
    "Required action: resolve client ask B6, then enable the agent-wallet rollout explicitly and run the gate again. The gate never changes this flag itself.",
    "No database transaction was opened and no data was written.",
    "verify:fee-autocharge REFUSED: 1 precondition(s) unmet.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// The gate's SQL. The selftest EXPLAINs every parameterized statement below
// inside a rolled-back transaction, so a typo is caught before B1 without
// executing the statement or changing data.
// ---------------------------------------------------------------------------

export const READ_CMS_POLICY = `
  SELECT active,
         content,
         content->>'body' AS body,
         content->>'policy_version' AS published_version
    FROM app.cms_sections
   WHERE slug = $1`;

export const READ_FUNDED_APPROVED_AGENT = `
  SELECT a.id::text AS agent_id,
         a.agency_id::text AS agency_id,
         COALESCE(m.user_id::text, a.user_id::text) AS owner_user_id,
         COALESCE(SUM(w.amount_cents), 0)::text AS balance_cents
    FROM app.agents a
    JOIN app.agencies ag ON ag.id = a.agency_id
    LEFT JOIN app.memberships m ON m.id = a.membership_id
    LEFT JOIN app.wallet_entries w ON w.agent_id = a.id
   WHERE a.approval_status = 'approved'
     AND a.deleted_at IS NULL
     AND ag.status = 'active'
     AND ag.deleted_at IS NULL
   GROUP BY a.id, a.agency_id, m.user_id, a.user_id
  HAVING COALESCE(SUM(w.amount_cents), 0) >= 300
   ORDER BY COALESCE(SUM(w.amount_cents), 0) DESC, a.created_at ASC
   LIMIT 1`;

export const READ_AGENT_WITHOUT_CURRENT_CONSENT = `
  SELECT a.id::text AS agent_id,
         a.agency_id::text AS agency_id
    FROM app.agents a
    JOIN app.agencies ag ON ag.id = a.agency_id
   WHERE a.approval_status = 'approved'
     AND a.deleted_at IS NULL
     AND ag.status = 'active'
     AND ag.deleted_at IS NULL
     AND a.id <> $1::uuid
     AND NOT EXISTS (
           SELECT 1
             FROM app.fee_consent_events e
            WHERE e.agent_id = a.id
              AND e.policy_version = $2
         )
   ORDER BY a.created_at ASC
   LIMIT 1`;

export const READ_OTHER_ACTIVE_AGENCY = `
  SELECT id::text AS agency_id
    FROM app.agencies
   WHERE status = 'active'
     AND deleted_at IS NULL
     AND id <> $1::uuid
   ORDER BY created_at ASC
   LIMIT 1`;

export const INSERT_MEMBERSHIP = `
  INSERT INTO app.memberships (id, agency_id, user_id, role, status)
  VALUES ($1::uuid, $2::uuid, $3, $4::app.role_name, 'active')
  RETURNING id::text`;

export const INSERT_AGENT = `
  INSERT INTO app.agents
    (id, agency_id, membership_id, approval_status, availability)
  VALUES ($1::uuid, $2::uuid, $3::uuid, 'approved', 'offline')
  RETURNING id::text`;

export const INSERT_AGENCY = `
  INSERT INTO app.agencies (id, name, slug, status)
  VALUES ($1::uuid, $2, $3, 'active')
  RETURNING id::text`;

export const INSERT_FEE = `
  INSERT INTO app.agent_fees
    (id, agent_id, agency_id, kind, amount_cents, due_date, invoice_id)
  VALUES ($1::uuid, $2::uuid, $3::uuid, 'dialer', $4::int, $5::date, $6::uuid)
  RETURNING id::text, agent_id::text, agency_id::text, amount_cents::int,
            status, charged_at::text`;

export const INSERT_INVOICE = `
  INSERT INTO app.invoices (id, agency_id, total_cents, currency, status)
  VALUES ($1::uuid, $2::uuid, $3::bigint, 'USD', 'pending')
  RETURNING id::text, status`;

export const INSERT_CONSENT_EVENT = `
  INSERT INTO app.fee_consent_events
    (id, agency_id, agent_id, user_id, consented, policy_version,
     consent_text, policy_url, ip_address, ip_source, ip_trusted,
     user_agent, device_fingerprint)
  VALUES (
    $1::uuid, $2::uuid, $3::uuid, NULL, $4::boolean, $5,
    $6, $7, NULL, NULL, FALSE, $8, $9
  )
  RETURNING id::text, policy_version, consented`;

export const UPDATE_CMS_VERSION = `
  UPDATE app.cms_sections
     SET content = jsonb_set(content, '{policy_version}', to_jsonb($2::text))
   WHERE slug = $1
  RETURNING content`;

export const UPDATE_CMS_PUBLICATION = `
  UPDATE app.cms_sections
     SET active = $2::boolean,
         content = $3::jsonb
   WHERE slug = $1
  RETURNING active, content`;

export const READ_FEE = `
  SELECT id::text, agent_id::text, agency_id::text, amount_cents::int,
         status, invoice_id::text, charged_at::text
    FROM app.agent_fees
   WHERE id = $1::uuid`;

export const READ_PENDING_FEES_BY_IDS = `
  SELECT id::text, status
    FROM app.agent_fees
   WHERE id = ANY($1::uuid[])
     AND status = 'pending'`;

export const READ_WALLET_BY_KEY = `
  SELECT id::text, agency_id::text, agent_id::text, type,
         amount_cents::text, currency, call_id::text,
         provider_reference, idempotency_key, running_balance::text
    FROM app.wallet_entries
   WHERE idempotency_key = $1`;

export const READ_WALLET_ROWS_BY_KEYS = `
  SELECT id::text, idempotency_key
    FROM app.wallet_entries
   WHERE idempotency_key = ANY($1::text[])`;

export const READ_AGENT_BALANCE = `
  SELECT COALESCE(SUM(amount_cents), 0)::text AS balance_cents
    FROM app.wallet_entries
   WHERE agent_id = $1::uuid`;

export const READ_AUDIT_BY_FEE = `
  SELECT id::text, metadata
    FROM app.audit_logs
   WHERE action = $1
     AND target_type = 'agent_fee'
     AND target_id = $2
   ORDER BY created_at ASC, id ASC`;

export const READ_SUCCESS_AUDIT_BY_FEE = `
  SELECT id::text
    FROM app.audit_logs
   WHERE action = $1
     AND target_type = 'agent_fee'
     AND target_id = $2
     AND metadata->>'outcome' = 'charged'`;

export const READ_INVOICE_STATUS = `
  SELECT id::text, status
    FROM app.invoices
   WHERE id = $1::uuid`;

export const READ_MARKER_FIXTURE_ROWS = `
  SELECT 'fee' AS kind, id::text AS id
    FROM app.agent_fees
   WHERE id = ANY($1::uuid[])
  UNION ALL
  SELECT 'consent' AS kind, id::text AS id
    FROM app.fee_consent_events
   WHERE id = ANY($2::uuid[])
  UNION ALL
  SELECT 'audit' AS kind, id::text AS id
    FROM app.audit_logs
   WHERE action = $3
     AND target_type = 'agent_fee'
     AND target_id = ANY($4::text[])
  UNION ALL
  SELECT 'invoice' AS kind, id::text AS id
    FROM app.invoices
   WHERE id = ANY($5::uuid[])
  UNION ALL
  SELECT 'membership' AS kind, id::text AS id
    FROM app.memberships
   WHERE id = ANY($6::uuid[])
  UNION ALL
  SELECT 'agent' AS kind, id::text AS id
    FROM app.agents
   WHERE id = ANY($7::uuid[])
  UNION ALL
  SELECT 'agency' AS kind, id::text AS id
    FROM app.agencies
   WHERE id = ANY($8::uuid[])`;

export const INSERT_SELFTEST_MARKER_AUDIT = `
  INSERT INTO app.audit_logs
    (action, target_type, target_id, metadata)
  VALUES ($1, $2, $3, jsonb_build_object('gate_run', $4::text))
  RETURNING id::text`;

export const READ_SELFTEST_MARKER_AUDIT = `
  SELECT id::text
    FROM app.audit_logs
   WHERE action = $1
     AND target_type = $2
     AND metadata->>'gate_run' = $3`;

export interface SqlExplainCase {
  name: string;
  sql: string;
  values: unknown[];
}

/** Every parameterized statement used by the gate, plus the selftest marker. */
export function gateSqlExplainCases(): SqlExplainCase[] {
  const uuid = "00000000-0000-4000-8000-000000000001";
  const uuid2 = "00000000-0000-4000-8000-000000000002";
  return [
    { name: "read CMS policy", sql: READ_CMS_POLICY, values: ["privacy"] },
    { name: "read funded approved agent", sql: READ_FUNDED_APPROVED_AGENT, values: [] },
    {
      name: "read agent without current consent",
      sql: READ_AGENT_WITHOUT_CURRENT_CONSENT,
      values: [uuid, FEE_CONSENT_POLICY_VERSION],
    },
    { name: "read other active agency", sql: READ_OTHER_ACTIVE_AGENCY, values: [uuid] },
    {
      name: "insert membership fixture",
      sql: INSERT_MEMBERSHIP,
      values: [uuid, uuid2, "verify-fee-autocharge:selftest", "agent"],
    },
    {
      name: "insert agent fixture",
      sql: INSERT_AGENT,
      values: [uuid, uuid2, uuid],
    },
    {
      name: "insert agency fixture",
      sql: INSERT_AGENCY,
      values: [uuid, "Verify Fee Autocharge Selftest", "verify-fee-autocharge-selftest"],
    },
    {
      name: "insert fee fixture",
      sql: INSERT_FEE,
      values: [uuid, uuid2, uuid, 100, "2099-01-01", null],
    },
    {
      name: "insert invoice fixture",
      sql: INSERT_INVOICE,
      values: [uuid, uuid2, 100],
    },
    {
      name: "insert consent fixture",
      sql: INSERT_CONSENT_EVENT,
      values: [
        uuid,
        uuid2,
        uuid,
        true,
        FEE_CONSENT_POLICY_VERSION,
        FEE_CONSENT_POLICY_TEXT,
        FEE_CONSENT_POLICY_URL,
        "verify-fee-autocharge:selftest",
        "verify-fee-autocharge:selftest",
      ],
    },
    {
      name: "update CMS version",
      sql: UPDATE_CMS_VERSION,
      values: ["privacy", "selftest-mismatch"],
    },
    {
      name: "update CMS publication",
      sql: UPDATE_CMS_PUBLICATION,
      values: ["privacy", true, JSON.stringify({ body: "body", policy_version: "version" })],
    },
    { name: "read fee", sql: READ_FEE, values: [uuid] },
    {
      name: "read pending fees by ids",
      sql: READ_PENDING_FEES_BY_IDS,
      values: [[uuid]],
    },
    {
      name: "read wallet by idempotency key",
      sql: READ_WALLET_BY_KEY,
      values: ["agent_fee_fixture"],
    },
    {
      name: "read wallet rows by idempotency keys",
      sql: READ_WALLET_ROWS_BY_KEYS,
      values: [["agent_fee_fixture"]],
    },
    {
      name: "read agent balance",
      sql: READ_AGENT_BALANCE,
      values: [uuid],
    },
    {
      name: "read fee audit",
      sql: READ_AUDIT_BY_FEE,
      values: ["agent_fee_charge", uuid],
    },
    {
      name: "read successful fee audit",
      sql: READ_SUCCESS_AUDIT_BY_FEE,
      values: ["agent_fee_charge", uuid],
    },
    {
      name: "read invoice status",
      sql: READ_INVOICE_STATUS,
      values: [uuid],
    },
    {
      name: "read marker fixture rows",
      sql: READ_MARKER_FIXTURE_ROWS,
      values: [
        [uuid],
        [uuid],
        "agent_fee_charge",
        [uuid],
        [uuid],
        [uuid],
        [uuid],
        [uuid],
      ],
    },
    {
      name: "insert selftest marker audit",
      sql: INSERT_SELFTEST_MARKER_AUDIT,
      values: ["verify_fee_autocharge_selftest", "selftest", uuid, uuid],
    },
    {
      name: "read selftest marker audit",
      sql: READ_SELFTEST_MARKER_AUDIT,
      values: ["verify_fee_autocharge_selftest", "selftest", uuid],
    },
  ];
}

function deriveUuid(runMarker: string, label: string): string {
  const bytes = createHash("sha256")
    .update(`${runMarker}:${label}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function feeDueDate(index: number): string {
  return new Date(Date.UTC(2099, 0, 1 + index)).toISOString().slice(0, 10);
}

export async function readLivePreconditionSnapshot(): Promise<GatePreconditionSnapshot> {
  const [cms, agent] = await Promise.all([
    pool.query<{
      active: boolean;
      content: Record<string, unknown>;
      body: string | null;
      published_version: string | null;
    }>(READ_CMS_POLICY, ["privacy"]),
    pool.query<{ agent_id: string }>(READ_FUNDED_APPROVED_AGENT),
  ]);
  const publication = cms.rows[0];
  return {
    policyApproved: FEE_CONSENT_POLICY_APPROVED,
    serverPolicyVersion: FEE_CONSENT_POLICY_VERSION,
    publication: publication
      ? {
          active: publication.active === true,
          body: publication.body ?? "",
          publishedVersion: publication.published_version,
        }
      : null,
    fundedApprovedAgentAvailable: agent.rows.length === 1,
  };
}

interface FixtureIds {
  feeIds: string[];
  consentIds: string[];
  walletKeys: string[];
  invoiceIds: string[];
  membershipIds: string[];
  agentIds: string[];
  agencyIds: string[];
}

async function runBindingGate(reporter: GateReporter): Promise<number> {
  const snapshot = await readLivePreconditionSnapshot();
  const failures = evaluateGatePreconditions(snapshot);
  if (failures.length > 0) {
    console.log(formatPreconditionRefusal(snapshot, failures));
    return 1;
  }
  if (!feeAutochargeConfig().walletDebitEnabled) {
    console.log(formatRuntimePrerequisiteRefusal());
    return 1;
  }

  const runMarker = randomUUID();
  const ids: FixtureIds = {
    feeIds: [],
    consentIds: [],
    walletKeys: [],
    invoiceIds: [],
    membershipIds: [],
    agentIds: [],
    agencyIds: [],
  };
  let feeIndex = 0;

  const nextFeeId = (label: string): string => {
    const id = deriveUuid(runMarker, `fee:${label}`);
    ids.feeIds.push(id);
    ids.walletKeys.push(agentFeeIdempotencyKey(id));
    return id;
  };

  const createFee = async (
    client: PoolClient,
    label: string,
    agentId: string,
    agencyId: string,
    amountCents: number,
    invoiceId: string | null = null,
  ) => {
    const id = nextFeeId(label);
    const result = await client.query<{
      id: string;
      agent_id: string;
      agency_id: string;
      amount_cents: number;
      status: string;
      charged_at: string | null;
    }>(INSERT_FEE, [
      id,
      agentId,
      agencyId,
      amountCents,
      feeDueDate(feeIndex++),
      invoiceId,
    ]);
    if (result.rows.length !== 1) {
      throw new Error(`Synthetic fee fixture ${label} was not written`);
    }
    return result.rows[0];
  };

  const appendConsent = async (
    client: PoolClient,
    label: string,
    agencyId: string,
    agentId: string,
    consented: boolean,
    policyVersion: string,
  ) => {
    const id = deriveUuid(runMarker, `consent:${label}`);
    const marker = `verify-fee-autocharge:${runMarker}:${label}`;
    const result = await client.query<{
      id: string;
      policy_version: string;
      consented: boolean;
    }>(INSERT_CONSENT_EVENT, [
      id,
      agencyId,
      agentId,
      consented,
      policyVersion,
      FEE_CONSENT_POLICY_TEXT,
      FEE_CONSENT_POLICY_URL,
      marker,
      marker,
    ]);
    ids.consentIds.push(id);
    if (result.rows.length !== 1) {
      throw new Error(`Synthetic consent fixture ${label} was not written`);
    }
    return result.rows[0];
  };

  return await withRolledBackTransaction(
    async (client) => {
        const actor = {
          userId: null,
          ip: "203.0.113.9",
          ipSource: "x-forwarded-for" as const,
          ipTrusted: true,
          userAgent: `verify-fee-autocharge:${runMarker}`,
        };

        reporter.section("Preconditions and fixture", 8);
        const primary = await client.query<{
          agent_id: string;
          agency_id: string;
          owner_user_id: string | null;
          balance_cents: string;
        }>(READ_FUNDED_APPROVED_AGENT);
        const primaryAgent = primary.rows[0];
        reporter.check(
          "a real approved agent in an active agency exists",
          Boolean(primaryAgent),
          primaryAgent
            ? `agent=${primaryAgent.agent_id} agency=${primaryAgent.agency_id}`
            : "no approved funded agent",
        );
        reporter.check(
          "FEE_CONSENT_POLICY_APPROVED is true",
          snapshot.policyApproved === true,
        );

        const cms = await client.query<{
          active: boolean;
          content: Record<string, unknown>;
          body: string | null;
          published_version: string | null;
        }>(READ_CMS_POLICY, ["privacy"]);
        const livePublication = cms.rows[0];
        reporter.check(
          "the live CMS Privacy Policy is active",
          livePublication?.active === true,
        );
        reporter.check(
          "the live CMS Privacy Policy body is non-empty",
          Boolean(livePublication?.body?.trim()),
        );
        reporter.check(
          "the live CMS published policy version exactly matches the server version",
          livePublication?.published_version === FEE_CONSENT_POLICY_VERSION,
          `cms=${livePublication?.published_version ?? "null"} server=${FEE_CONSENT_POLICY_VERSION}`,
        );

        if (!primaryAgent) {
          throw new Error("The funded approved agent disappeared after the precondition read");
        }

        const primaryGrant = await appendConsent(
          client,
          "primary-current-grant",
          primaryAgent.agency_id,
          primaryAgent.agent_id,
          true,
          FEE_CONSENT_POLICY_VERSION,
        );
        reporter.check(
          "a current-version consent grant is appended inside the transaction",
          primaryGrant.consented === true &&
            primaryGrant.policy_version === FEE_CONSENT_POLICY_VERSION,
          `consent_event=${primaryGrant.id}`,
        );

        const successFee = await createFee(
          client,
          "successful-debit",
          primaryAgent.agent_id,
          primaryAgent.agency_id,
          100,
        );
        reporter.check(
          "a synthetic pending fee is created inside the transaction",
          successFee.status === "pending" && successFee.amount_cents === 100,
          `fee=${successFee.id}`,
        );
        const successKey = agentFeeIdempotencyKey(successFee.id);
        const absentBefore = await client.query<{ id: string }>(
          READ_WALLET_BY_KEY,
          [successKey],
        );
        reporter.check(
          "the synthetic fee's deterministic wallet key is absent before the test",
          absentBefore.rows.length === 0,
          `key=${successKey}`,
        );

        reporter.section("Manual successful debit", 12);
        const balanceBefore = Number(
          (
            await client.query<{ balance_cents: string }>(READ_AGENT_BALANCE, [
              primaryAgent.agent_id,
            ])
          ).rows[0]?.balance_cents ?? "0",
        );
        const firstCharge = await chargeAgentFee(
          { feeId: successFee.id, source: "manual", actor },
          client,
        );
        reporter.check(
          "the manual charge outcome is charged",
          firstCharge.outcome === "charged",
          `outcome=${firstCharge.outcome}`,
        );

        const ledgerRows = await client.query<{
          id: string;
          agency_id: string;
          agent_id: string;
          type: string;
          amount_cents: string;
          currency: string;
          call_id: string | null;
          provider_reference: string | null;
          idempotency_key: string;
          running_balance: string;
        }>(READ_WALLET_BY_KEY, [successKey]);
        const ledger = ledgerRows.rows[0];
        reporter.check(
          "exactly one ledger row exists for the successful fee",
          ledgerRows.rows.length === 1,
          `rows=${ledgerRows.rows.length}`,
        );
        reporter.check(
          "the ledger idempotency key is exact",
          ledger?.idempotency_key === successKey,
          `key=${ledger?.idempotency_key ?? "null"}`,
        );
        reporter.check(
          "the ledger type is charge",
          ledger?.type === "charge",
          `type=${ledger?.type ?? "null"}`,
        );
        reporter.check(
          "the ledger sign and amount are exactly negative",
          Number(ledger?.amount_cents) === -successFee.amount_cents,
          `amount=${ledger?.amount_cents ?? "null"} expected=-${successFee.amount_cents}`,
        );
        reporter.check(
          "the ledger agent id is exact",
          ledger?.agent_id === primaryAgent.agent_id,
          `agent=${ledger?.agent_id ?? "null"}`,
        );
        reporter.check(
          "the ledger agency id is exact",
          ledger?.agency_id === primaryAgent.agency_id,
          `agency=${ledger?.agency_id ?? "null"}`,
        );
        reporter.check(
          "the ledger currency is USD",
          ledger?.currency === "USD",
          `currency=${ledger?.currency ?? "null"}`,
        );
        reporter.check(
          "the ledger provider reference is exact",
          ledger?.provider_reference === `agent-fee:${successFee.id}`,
          `provider_reference=${ledger?.provider_reference ?? "null"}`,
        );
        const chargedFee = await client.query<{
          status: string;
          charged_at: string | null;
        }>(READ_FEE, [successFee.id]);
        reporter.check(
          "the fee is charged with a charged_at timestamp",
          chargedFee.rows[0]?.status === "charged" &&
            Boolean(chargedFee.rows[0]?.charged_at),
          `status=${chargedFee.rows[0]?.status ?? "null"} charged_at=${chargedFee.rows[0]?.charged_at ?? "null"}`,
        );
        reporter.check(
          "the ledger running balance is the balance before minus the fee amount",
          Number(ledger?.running_balance) ===
            balanceBefore - successFee.amount_cents,
          `running_balance=${ledger?.running_balance ?? "null"} expected=${balanceBefore - successFee.amount_cents}`,
        );
        const successAudit = await client.query<{
          id: string;
          metadata: Record<string, unknown>;
        }>(READ_AUDIT_BY_FEE, ["agent_fee_charge", successFee.id]);
        const auditMetadata = successAudit.rows[0]?.metadata ?? {};
        reporter.check(
          "the audit names the wallet entry, consent event, policy version, source and balances",
          successAudit.rows.length === 1 &&
            auditMetadata.wallet_entry_id === ledger?.id &&
            auditMetadata.consent_event_id === primaryGrant.id &&
            auditMetadata.policy_version === FEE_CONSENT_POLICY_VERSION &&
            auditMetadata.source === "manual" &&
            Number(auditMetadata.balance_before_cents) === balanceBefore &&
            Number(auditMetadata.balance_after_cents) ===
              balanceBefore - successFee.amount_cents,
          `audit=${successAudit.rows[0]?.id ?? "null"}`,
        );

        reporter.section("Idempotency", 5);
        const secondCharge = await chargeAgentFee(
          { feeId: successFee.id, source: "manual", actor },
          client,
        );
        reporter.check(
          "the second manual call reports already_charged",
          secondCharge.outcome === "already_charged",
          `outcome=${secondCharge.outcome}`,
        );
        const ledgerAfterRepeat = await client.query<{ id: string }>(
          READ_WALLET_BY_KEY,
          [successKey],
        );
        reporter.check(
          "the ledger count stays at one after the repeated call",
          ledgerAfterRepeat.rows.length === 1,
          `rows=${ledgerAfterRepeat.rows.length}`,
        );
        const balanceAfterRepeat = Number(
          (
            await client.query<{ balance_cents: string }>(READ_AGENT_BALANCE, [
              primaryAgent.agent_id,
            ])
          ).rows[0]?.balance_cents ?? "0",
        );
        reporter.check(
          "the agent balance does not move again after the repeated call",
          balanceAfterRepeat === balanceBefore - successFee.amount_cents,
          `balance=${balanceAfterRepeat}`,
        );
        const repeatedFee = await client.query<{ status: string }>(READ_FEE, [
          successFee.id,
        ]);
        reporter.check(
          "the fee stays charged after the repeated call",
          repeatedFee.rows[0]?.status === "charged",
          `status=${repeatedFee.rows[0]?.status ?? "null"}`,
        );
        const successAuditCount = await client.query<{ id: string }>(
          READ_SUCCESS_AUDIT_BY_FEE,
          ["agent_fee_charge", successFee.id],
        );
        reporter.check(
          "the successful-charge audit count stays at one",
          successAuditCount.rows.length === 1,
          `rows=${successAuditCount.rows.length}`,
        );

        reporter.section("Consent fail-closed", 6);
        const consentCandidate = await client.query<{
          agent_id: string;
          agency_id: string;
        }>(READ_AGENT_WITHOUT_CURRENT_CONSENT, [
          primaryAgent.agent_id,
          FEE_CONSENT_POLICY_VERSION,
        ]);
        let consentAgent = consentCandidate.rows[0];
        if (!consentAgent) {
          const membershipId = deriveUuid(runMarker, "membership:no-current-consent");
          const syntheticAgentId = deriveUuid(runMarker, "agent:no-current-consent");
          ids.membershipIds.push(membershipId);
          ids.agentIds.push(syntheticAgentId);
          await client.query(INSERT_MEMBERSHIP, [
            membershipId,
            primaryAgent.agency_id,
            `verify-fee-autocharge:${runMarker}:no-current-consent`,
            "agent",
          ]);
          await client.query(INSERT_AGENT, [
            syntheticAgentId,
            primaryAgent.agency_id,
            membershipId,
          ]);
          consentAgent = {
            agent_id: syntheticAgentId,
            agency_id: primaryAgent.agency_id,
          };
        }

        const noEventFee = await createFee(
          client,
          "consent-no-event",
          consentAgent.agent_id,
          consentAgent.agency_id,
          100,
        );
        const noEventOutcome = await chargeAgentFee(
          { feeId: noEventFee.id, source: "manual", actor },
          client,
        );
        const noEventLedger = await client.query<{ id: string }>(
          READ_WALLET_BY_KEY,
          [agentFeeIdempotencyKey(noEventFee.id)],
        );
        reporter.check(
          "no current-version consent event creates no ledger row",
          noEventOutcome.outcome === "consent_required" &&
            noEventLedger.rows.length === 0,
          `outcome=${noEventOutcome.outcome} rows=${noEventLedger.rows.length}`,
        );

        const olderVersion = `${FEE_CONSENT_POLICY_VERSION}-older-${runMarker}`;
        await appendConsent(
          client,
          "older-version-grant",
          consentAgent.agency_id,
          consentAgent.agent_id,
          true,
          olderVersion,
        );
        const olderVersionFee = await createFee(
          client,
          "consent-older-version",
          consentAgent.agent_id,
          consentAgent.agency_id,
          100,
        );
        const olderVersionOutcome = await chargeAgentFee(
          { feeId: olderVersionFee.id, source: "manual", actor },
          client,
        );
        const olderVersionLedger = await client.query<{ id: string }>(
          READ_WALLET_BY_KEY,
          [agentFeeIdempotencyKey(olderVersionFee.id)],
        );
        reporter.check(
          "an older-version grant creates no ledger row",
          olderVersionOutcome.outcome === "consent_required" &&
            olderVersionLedger.rows.length === 0,
          `outcome=${olderVersionOutcome.outcome} rows=${olderVersionLedger.rows.length}`,
        );

        await appendConsent(
          client,
          "primary-current-revocation",
          primaryAgent.agency_id,
          primaryAgent.agent_id,
          false,
          FEE_CONSENT_POLICY_VERSION,
        );
        const revokedFee = await createFee(
          client,
          "consent-revoked",
          primaryAgent.agent_id,
          primaryAgent.agency_id,
          100,
        );
        const revokedOutcome = await chargeAgentFee(
          { feeId: revokedFee.id, source: "manual", actor },
          client,
        );
        const revokedLedger = await client.query<{ id: string }>(
          READ_WALLET_BY_KEY,
          [agentFeeIdempotencyKey(revokedFee.id)],
        );
        reporter.check(
          "a revoked current-version consent event creates no ledger row",
          revokedOutcome.outcome === "revoked" &&
            revokedLedger.rows.length === 0,
          `outcome=${revokedOutcome.outcome} rows=${revokedLedger.rows.length}`,
        );

        await appendConsent(
          client,
          "primary-current-regrant",
          primaryAgent.agency_id,
          primaryAgent.agent_id,
          true,
          FEE_CONSENT_POLICY_VERSION,
        );

        const originalPublication = cms.rows[0];
        if (!originalPublication) {
          throw new Error("The Privacy Policy publication disappeared inside the transaction");
        }
        await client.query(UPDATE_CMS_VERSION, [
          "privacy",
          `${FEE_CONSENT_POLICY_VERSION}-mismatch-${runMarker}`,
        ]);
        const mismatchFee = await createFee(
          client,
          "consent-cms-version-mismatch",
          primaryAgent.agent_id,
          primaryAgent.agency_id,
          100,
        );
        const mismatchOutcome = await chargeAgentFee(
          { feeId: mismatchFee.id, source: "manual", actor },
          client,
        );
        const mismatchLedger = await client.query<{ id: string }>(
          READ_WALLET_BY_KEY,
          [agentFeeIdempotencyKey(mismatchFee.id)],
        );
        reporter.check(
          "a CMS policy-version mismatch creates no ledger row",
          mismatchOutcome.outcome === "policy_not_active" &&
            mismatchLedger.rows.length === 0,
          `outcome=${mismatchOutcome.outcome} rows=${mismatchLedger.rows.length}`,
        );
        await client.query(UPDATE_CMS_PUBLICATION, [
          "privacy",
          originalPublication.active,
          JSON.stringify(originalPublication.content),
        ]);

        await client.query(UPDATE_CMS_PUBLICATION, [
          "privacy",
          false,
          JSON.stringify({
            body: "",
            policy_version: FEE_CONSENT_POLICY_VERSION,
          }),
        ]);
        const inactiveFee = await createFee(
          client,
          "consent-cms-inactive-empty",
          primaryAgent.agent_id,
          primaryAgent.agency_id,
          100,
        );
        const inactiveOutcome = await chargeAgentFee(
          { feeId: inactiveFee.id, source: "manual", actor },
          client,
        );
        const inactiveLedger = await client.query<{ id: string }>(
          READ_WALLET_BY_KEY,
          [agentFeeIdempotencyKey(inactiveFee.id)],
        );
        reporter.check(
          "an inactive or empty CMS publication creates no ledger row",
          inactiveOutcome.outcome === "policy_not_active" &&
            inactiveLedger.rows.length === 0,
          `outcome=${inactiveOutcome.outcome} rows=${inactiveLedger.rows.length}`,
        );
        await client.query(UPDATE_CMS_PUBLICATION, [
          "privacy",
          originalPublication.active,
          JSON.stringify(originalPublication.content),
        ]);

        const consentFeeIds = [
          noEventFee.id,
          olderVersionFee.id,
          revokedFee.id,
          mismatchFee.id,
          inactiveFee.id,
        ];
        const pendingConsentFees = await client.query<{ id: string }>(
          READ_PENDING_FEES_BY_IDS,
          [consentFeeIds],
        );
        reporter.check(
          "every consent-refused fee stays pending",
          pendingConsentFees.rows.length === consentFeeIds.length,
          `pending=${pendingConsentFees.rows.length} expected=${consentFeeIds.length}`,
        );

        reporter.section("No overdraft and no partial debit", 6);
        const shortBalanceBefore = Number(
          (
            await client.query<{ balance_cents: string }>(READ_AGENT_BALANCE, [
              primaryAgent.agent_id,
            ])
          ).rows[0]?.balance_cents ?? "0",
        );
        const invoiceId = deriveUuid(runMarker, "invoice:insufficient-funds");
        ids.invoiceIds.push(invoiceId);
        await client.query(INSERT_INVOICE, [
          invoiceId,
          primaryAgent.agency_id,
          shortBalanceBefore + 1,
        ]);
        const shortFee = await createFee(
          client,
          "insufficient-funds",
          primaryAgent.agent_id,
          primaryAgent.agency_id,
          shortBalanceBefore + 1,
          invoiceId,
        );
        const shortOutcome = await chargeAgentFee(
          { feeId: shortFee.id, source: "manual", actor },
          client,
        );
        reporter.check(
          "a wallet one cent short returns insufficient_funds",
          shortOutcome.outcome === "insufficient_funds",
          `outcome=${shortOutcome.outcome}`,
        );
        const shortLedger = await client.query<{ id: string }>(
          READ_WALLET_BY_KEY,
          [agentFeeIdempotencyKey(shortFee.id)],
        );
        reporter.check(
          "the short wallet creates no wallet row",
          shortLedger.rows.length === 0,
          `rows=${shortLedger.rows.length}`,
        );
        const shortBalanceAfter = Number(
          (
            await client.query<{ balance_cents: string }>(READ_AGENT_BALANCE, [
              primaryAgent.agent_id,
            ])
          ).rows[0]?.balance_cents ?? "0",
        );
        reporter.check(
          "the short wallet balance is unchanged",
          shortBalanceAfter === shortBalanceBefore,
          `before=${shortBalanceBefore} after=${shortBalanceAfter}`,
        );
        const shortFeeRow = await client.query<{ status: string }>(READ_FEE, [
          shortFee.id,
        ]);
        reporter.check(
          "the short-wallet fee stays pending",
          shortFeeRow.rows[0]?.status === "pending",
          `status=${shortFeeRow.rows[0]?.status ?? "null"}`,
        );
        const shortAudit = await client.query<{
          id: string;
          metadata: Record<string, unknown>;
        }>(READ_AUDIT_BY_FEE, ["agent_fee_charge", shortFee.id]);
        const shortMetadata = shortAudit.rows[0]?.metadata ?? {};
        reporter.check(
          "the insufficient-funds audit records required and available cents",
          shortAudit.rows.length === 1 &&
            Number(shortMetadata.required_cents) === shortFee.amount_cents &&
            Number(shortMetadata.available_cents) === shortBalanceBefore,
          `required=${shortMetadata.required_cents ?? "null"} available=${shortMetadata.available_cents ?? "null"}`,
        );
        const invoice = await client.query<{ status: string }>(
          READ_INVOICE_STATUS,
          [invoiceId],
        );
        reporter.check(
          "the linked agency invoice is not marked paid",
          invoice.rows[0]?.status === "pending",
          `invoice_status=${invoice.rows[0]?.status ?? "null"}`,
        );

        reporter.section("Per-fee isolation", 3);
        const otherAgencyCandidate = await client.query<{ agency_id: string }>(
          READ_OTHER_ACTIVE_AGENCY,
          [primaryAgent.agency_id],
        );
        let otherAgencyId = otherAgencyCandidate.rows[0]?.agency_id;
        if (!otherAgencyId) {
          otherAgencyId = deriveUuid(runMarker, "agency:isolation");
          ids.agencyIds.push(otherAgencyId);
          await client.query(INSERT_AGENCY, [
            otherAgencyId,
            `Verify Fee Autocharge ${runMarker}`,
            `verify-fee-autocharge-${runMarker}`,
          ]);
        }
        const failingFee = await createFee(
          client,
          "deliberate-failure",
          primaryAgent.agent_id,
          otherAgencyId,
          100,
        );
        const failingOutcome = await chargeAgentFee(
          { feeId: failingFee.id, source: "manual", actor },
          client,
        );
        const failingLedger = await client.query<{ id: string }>(
          READ_WALLET_BY_KEY,
          [agentFeeIdempotencyKey(failingFee.id)],
        );
        reporter.check(
          "the deliberately failing fee writes no ledger row",
          failingOutcome.outcome === "agency_changed" &&
            failingLedger.rows.length === 0,
          `outcome=${failingOutcome.outcome} rows=${failingLedger.rows.length}`,
        );

        const nextFee = await createFee(
          client,
          "isolation-next-fee",
          primaryAgent.agent_id,
          primaryAgent.agency_id,
          200,
        );
        const nextOutcome = await chargeAgentFee(
          { feeId: nextFee.id, source: "manual", actor },
          client,
        );
        const nextLedger = await client.query<{ id: string }>(
          READ_WALLET_BY_KEY,
          [agentFeeIdempotencyKey(nextFee.id)],
        );
        reporter.check(
          "the next fee still charges exactly once after the failing fee",
          nextOutcome.outcome === "charged" && nextLedger.rows.length === 1,
          `outcome=${nextOutcome.outcome} rows=${nextLedger.rows.length}`,
        );
        const nextLedgerRow = await client.query<{ amount_cents: string }>(
          READ_WALLET_BY_KEY,
          [agentFeeIdempotencyKey(nextFee.id)],
        );
        reporter.check(
          "the failing fee does not change the next fee's amount or outcome",
          nextOutcome.outcome === "charged" &&
            Number(nextLedgerRow.rows[0]?.amount_cents) === -nextFee.amount_cents,
          `outcome=${nextOutcome.outcome} amount=${nextLedgerRow.rows[0]?.amount_cents ?? "null"} expected=-${nextFee.amount_cents}`,
        );
      },
      async (client) => {
        reporter.section("Rollback proof", 2);
        const walletRows = await client.query<{
          id: string;
          idempotency_key: string;
        }>(READ_WALLET_ROWS_BY_KEYS, [ids.walletKeys]);
        reporter.check(
          "the gate's marker-based wallet rows are absent after rollback",
          walletRows.rows.length === 0,
          `marker rows=${walletRows.rows.length}`,
        );
        const fixtureRows = await client.query<{ kind: string; id: string }>(
          READ_MARKER_FIXTURE_ROWS,
          [
            ids.feeIds,
            ids.consentIds,
            "agent_fee_charge",
            ids.feeIds,
            ids.invoiceIds,
            ids.membershipIds,
            ids.agentIds,
            ids.agencyIds,
          ],
        );
        reporter.check(
          "the gate's marker-based fee, consent and audit rows are absent after rollback",
          fixtureRows.rows.length === 0,
          `marker rows=${fixtureRows.rows.length}`,
        );

        // Explicit success value: the gate's exit code must never rely on
        // `undefined` happening to be falsy.
        return 0;
    },
  );
}

export async function main(): Promise<void> {
  const reporter = createGateReporter();
  let exitCode = 1;
  try {
    exitCode = await runBindingGate(reporter);
    if (reporter.passed + reporter.failed > 0) {
      exitCode = reporter.summary(EXPECTED_GATE_CHECKS) || exitCode;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n=== verify:fee-autocharge: ERROR ===\n  ${message}`);
    exitCode = 1;
  } finally {
    await pool.end();
  }
  if (exitCode !== 0) process.exitCode = exitCode;
}

if (require.main === module) {
  void main();
}
