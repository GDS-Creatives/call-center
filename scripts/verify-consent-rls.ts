/**
 * verify:consent-rls — the live-database gate for the D6 fee-consent boundary.
 *
 * WHY THIS GATE EXISTS
 * --------------------
 * The D6 consent event log is LEGAL EVIDENCE: an append-only record of the
 * moment an agent authorised an automatic charge, carrying the policy version
 * that was on screen at that moment. A forged consent row is not a bug — it is
 * a false legal record.
 *
 * The static migration test (`src/server/services/fee-consent-rls.test.ts`)
 * can only prove that the migration FILE contains the right statements. It
 * cannot prove that the LIVE database still has them, that the restrictive
 * policy is genuinely ANDed with the permissive one, or that the append-only
 * triggers actually fire. An independent review found exactly that gap: the
 * "RLS regression test" never touched PostgreSQL at all.
 *
 * This gate closes it. It connects to the REAL database inside ONE
 * transaction that is ROLLED BACK, and it proves the boundary three ways:
 *
 *   1. THE CATALOG — the live table still has RLS on, the permissive
 *      `agency_isolation` policy, the RESTRICTIVE `own_agent_consent_insert`
 *      policy, the SECURITY DEFINER helper, the row-level append-only
 *      trigger, the statement-level TRUNCATE trigger, and revoked INSERT
 *      grants for every non-bypass role.
 *
 *   2. THE BEHAVIOUR — the policy is evaluated as a REAL non-bypass role
 *      (`SET LOCAL ROLE authenticated`), not as the table owner. The owner's
 *      own agent may append; a SAME-AGENCY user may NOT forge another
 *      agent's consent; a CROSS-AGENCY row is refused; and with no caller
 *      scope at all the write fails CLOSED.
 *
 *   3. THE APPEND-ONLY GUARD — UPDATE, DELETE and TRUNCATE are rejected
 *      even for the application's OWN privileged connection (the table
 *      owner, which has BYPASSRLS). History is not editable by anyone.
 *
 * The role is switched to `authenticated` and the caller scope is carried in
 * the transaction-local `app.agency_id` / `app.agent_id` settings — exactly
 * the contract the live policies read.
 *
 * NOTHING IS LEFT BEHIND: the temporary grants (which exist only so the
 * POLICY can be reached independently of the GRANT) are rolled back with the
 * transaction, and the gate asserts that afterwards.
 *
 * Usage: npm run verify:consent-rls
 */
import "dotenv/config";
import { pool } from "../src/server/db";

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

/** A deterministic id that is deliberately NOT any real agent/agency. */
const SYNTHETIC_AGENCY = "00000000-0000-0000-0000-00000000c0de";
const SYNTHETIC_AGENT = "00000000-0000-0000-0000-00000000f00d";

interface DbError {
  code?: string;
  message: string;
}

async function main() {
  const client = await pool.connect();
  try {
    // SESSION GUARDS. `idle_in_transaction_session_timeout` makes the SERVER
    // kill the backend if this client goes idle mid-transaction — a crashed
    // or killed client would otherwise leave the transaction open on the
    // server, holding table locks and blocking the app's workers.
    await client.query("SET idle_in_transaction_session_timeout = '60s'");
    await client.query("SET statement_timeout = '10min'");
    await client.query("BEGIN");

    // -----------------------------------------------------------------------
    section("the live data the gate needs");
    // -----------------------------------------------------------------------
    // A REAL approved agent with a real agency: the gate must exercise the
    // ids the platform actually uses, not only synthetic ones.
    const agentRes = await client.query(
      `SELECT a.id::text AS agent_id, a.agency_id::text AS agency_id, a.display_code
         FROM app.agents a
        WHERE a.deleted_at IS NULL
          AND a.agency_id IS NOT NULL
          AND a.approval_status = 'approved'
        ORDER BY a.created_at
        LIMIT 1`,
    );
    const agent = agentRes.rows[0] as
      | { agent_id: string; agency_id: string; display_code: string | null }
      | undefined;

    check("the database has an approved agent with an agency", !!agent, agent?.display_code ?? "");
    if (!agent) {
      throw new Error("The live database has no approved agent to test the consent boundary with.");
    }

    // A SECOND agent in the SAME agency, for the forgery case. If the agency
    // has only one agent, a synthetic id is used instead: the policy compares
    // ids, not rows, so a forged id is exactly the attack shape either way.
    const siblingRes = await client.query(
      `SELECT id::text AS agent_id
         FROM app.agents
        WHERE agency_id = $1
          AND id <> $2
          AND deleted_at IS NULL
        ORDER BY created_at
        LIMIT 1`,
      [agent.agency_id, agent.agent_id],
    );
    const otherAgentId = (siblingRes.rows[0] as { agent_id: string } | undefined)?.agent_id
      ?? SYNTHETIC_AGENT;
    const otherAgencyId = SYNTHETIC_AGENCY;

    const before = await client.query(
      `SELECT count(*)::int AS n FROM app.fee_consent_events`,
    );
    check("the consent log starts empty (or at a known size)", true, `rows=${before.rows[0].n}`);

    // -----------------------------------------------------------------------
    section("the live catalog — the guards are actually installed");
    // -----------------------------------------------------------------------
    const rel = await client.query(
      `SELECT c.relrowsecurity, c.relforcerowsecurity,
              pg_get_userbyid(c.relowner) AS owner
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app' AND c.relname = 'fee_consent_events'`,
    );
    check("the table exists", rel.rows.length === 1);
    check("row-level security is ENABLED on the table", rel.rows[0]?.relrowsecurity === true);
    check(
      "the owner is the application's own connection (BYPASSRLS) — so the app's writes are not filtered",
      rel.rows[0]?.owner === "postgres",
      rel.rows[0]?.owner,
    );

    const policies = await client.query(
      `SELECT policyname, permissive, cmd, qual, with_check
         FROM pg_policies
        WHERE schemaname = 'app' AND tablename = 'fee_consent_events'`,
    );
    const isolation = policies.rows.find((p) => p.policyname === "agency_isolation");
    const ownAgent = policies.rows.find((p) => p.policyname === "own_agent_consent_insert");

    check("the permissive agency_isolation policy exists", !!isolation);
    check(
      "agency_isolation is PERMISSIVE (the agency boundary)",
      isolation?.permissive === "PERMISSIVE",
      isolation?.permissive,
    );
    check(
      "agency_isolation scopes rows to the caller's agency",
      String(isolation?.qual ?? "").includes("app.current_agency_id()"),
      String(isolation?.qual ?? ""),
    );
    check("the restrictive own_agent_consent_insert policy exists", !!ownAgent);
    check(
      "own_agent_consent_insert is RESTRICTIVE (ANDed with the permissive policy, not ORed)",
      ownAgent?.permissive === "RESTRICTIVE",
      ownAgent?.permissive,
    );
    check(
      "own_agent_consent_insert applies to INSERT",
      ownAgent?.cmd === "INSERT",
      ownAgent?.cmd,
    );
    check(
      "own_agent_consent_insert binds BOTH the agency and the agent",
      String(ownAgent?.with_check ?? "").includes("app.current_agency_id()") &&
        String(ownAgent?.with_check ?? "").includes("app.current_agent_id()"),
      String(ownAgent?.with_check ?? ""),
    );

    const fn = await client.query(
      `SELECT p.prosecdef, p.provolatile, pg_get_functiondef(p.oid) AS def
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'app' AND p.proname = 'current_agent_id'`,
    );
    check("the app.current_agent_id() helper exists", fn.rows.length === 1);
    check("the helper is SECURITY DEFINER", fn.rows[0]?.prosecdef === true);
    check(
      "the helper pins its search_path",
      String(fn.rows[0]?.def ?? "").includes("search_path"),
      String(fn.rows[0]?.def ?? "").replace(/\s+/g, " ").slice(0, 120),
    );
    check(
      "the helper reads the transaction-local app.agent_id setting",
      String(fn.rows[0]?.def ?? "").includes("current_setting('app.agent_id'"),
    );

    const triggers = await client.query(
      `SELECT t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS def
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app'
          AND c.relname = 'fee_consent_events'
          AND NOT t.tgisinternal`,
    );
    const appendOnly = triggers.rows.find((t) => t.tgname === "fee_consent_events_append_only_trg");
    const noTruncate = triggers.rows.find((t) => t.tgname === "fee_consent_events_no_truncate_trg");
    check("the append-only trigger exists", !!appendOnly);
    check("the append-only trigger is enabled", appendOnly?.tgenabled === "O");
    check(
      "the append-only trigger covers UPDATE and DELETE, row by row",
      /BEFORE DELETE OR UPDATE/i.test(String(appendOnly?.def ?? "")) &&
        /FOR EACH ROW/i.test(String(appendOnly?.def ?? "")),
      String(appendOnly?.def ?? ""),
    );
    check("the TRUNCATE trigger exists", !!noTruncate);
    check("the TRUNCATE trigger is enabled", noTruncate?.tgenabled === "O");
    check(
      "the TRUNCATE trigger is statement-level (row triggers do NOT fire for TRUNCATE)",
      /BEFORE TRUNCATE/i.test(String(noTruncate?.def ?? "")) &&
        /FOR EACH STATEMENT/i.test(String(noTruncate?.def ?? "")),
      String(noTruncate?.def ?? ""),
    );

    // Capture the live privilege state BEFORE this gate grants anything. The
    // final assertion is a before/after comparison: a rollback must restore
    // the EXACT state that existed before the gate, whatever that state was.
    const grantsBefore = await client.query(
      `SELECT
         has_schema_privilege('authenticated', 'app', 'USAGE') AS auth_app_usage,
         has_schema_privilege('anon', 'app', 'USAGE') AS anon_app_usage,
         has_table_privilege('anon', 'app.fee_consent_events', 'INSERT') AS anon_insert,
         has_table_privilege('authenticated', 'app.fee_consent_events', 'INSERT') AS auth_insert,
         has_table_privilege('public', 'app.fee_consent_events', 'INSERT') AS public_insert`,
    );
    check(
      "the anon role cannot append consent evidence",
      grantsBefore.rows[0]?.anon_insert === false,
    );
    check(
      "the authenticated role cannot append consent evidence",
      grantsBefore.rows[0]?.auth_insert === false,
    );
    check(
      "the PUBLIC role cannot append consent evidence",
      grantsBefore.rows[0]?.public_insert === false,
    );

    // -----------------------------------------------------------------------
    section("the boundary as a NON-BYPASS role — the grants as they really are");
    // -----------------------------------------------------------------------
    // Before any temporary grant: a non-bypass role cannot even reach the
    // table. This is the configuration the platform runs with.
    //
    // The expected failure aborts the transaction, so the attempt is wrapped
    // in a savepoint: the transaction stays alive and the gate can continue.
    await client.query("SAVEPOINT grant_attempt");
    let blockedByGrant = false;
    let grantMsg = "";
    try {
      await client.query("SET LOCAL ROLE authenticated");
      await client.query(
        `INSERT INTO app.fee_consent_events
           (agency_id, agent_id, user_id, consented, policy_version, consent_text, policy_url)
         VALUES ($1, $2, 'u1', true, 'v1', 'text', 'https://example.test/policy')`,
        [agent.agency_id, agent.agent_id],
      );
    } catch (e) {
      blockedByGrant = true;
      grantMsg = (e as DbError).message.slice(0, 110);
    }
    await client.query("ROLLBACK TO SAVEPOINT grant_attempt");
    await client.query("RESET ROLE");
    check(
      "a non-bypass role cannot append consent evidence at all",
      blockedByGrant,
      grantMsg,
    );

    // -----------------------------------------------------------------------
    section("the POLICY itself — reached independently of the GRANT");
    // -----------------------------------------------------------------------
    // The grants above are a belt. The policy is the braces. To prove the
    // policy independently, the table is made reachable TEMPORARILY inside
    // this transaction: the grants are rolled back with it, and the gate
    // asserts afterwards that the live database is exactly as it was.
    await client.query("GRANT USAGE ON SCHEMA app TO authenticated");
    await client.query("GRANT SELECT, INSERT ON app.fee_consent_events TO authenticated");

    const insertAsCaller = async (
      rowAgencyId: string,
      rowAgentId: string,
    ): Promise<{ allowed: boolean; error: string }> => {
      await client.query("SAVEPOINT consent_attempt");
      let allowed = false;
      let error = "";
      try {
        await client.query(
          `INSERT INTO app.fee_consent_events
             (agency_id, agent_id, user_id, consented, policy_version, consent_text, policy_url)
           VALUES ($1, $2, 'u1', true, 'v1', 'text', 'https://example.test/policy')`,
          [rowAgencyId, rowAgentId],
        );
        allowed = true;
      } catch (e) {
        error = (e as DbError).message.slice(0, 160);
      }
      await client.query("ROLLBACK TO SAVEPOINT consent_attempt");
      return { allowed, error };
    };

    // The caller's scope, exactly as the live policies read it.
    await client.query("SET LOCAL ROLE authenticated");
    await client.query("SELECT set_config('app.agency_id', $1, true)", [agent.agency_id]);
    await client.query("SELECT set_config('app.agent_id', $1, true)", [agent.agent_id]);

    const own = await insertAsCaller(agent.agency_id, agent.agent_id);
    check(
      "the caller's OWN agent may append its consent",
      own.allowed,
      own.error || "insert accepted",
    );

    const forged = await insertAsCaller(agent.agency_id, otherAgentId);
    check(
      "a SAME-AGENCY user may NOT forge another agent's consent",
      !forged.allowed,
      forged.error,
    );
    check(
      "the forgery is refused by the own-agent policy specifically",
      /own_agent_consent_insert/.test(forged.error),
      forged.error,
    );

    const crossAgency = await insertAsCaller(otherAgencyId, agent.agent_id);
    check(
      "a CROSS-AGENCY row is refused",
      !crossAgency.allowed,
      crossAgency.error,
    );
    check(
      "the cross-agency refusal is a ROW-LEVEL SECURITY refusal",
      /row-level security policy/i.test(crossAgency.error),
      crossAgency.error,
    );
    // PostgreSQL names the RESTRICTIVE policy in its message but leaves the
    // PERMISSIVE one unnamed ("new row violates row-level security policy for
    // table ..."). The agency boundary is proven by the CONTROL above: the
    // same row with the caller's OWN agency is accepted, and the ONLY
    // difference is the agency id — so `agency_isolation` is what refuses it.

    // No caller scope at all: the write must fail CLOSED, not open.
    await client.query("SELECT set_config('app.agency_id', '', true)");
    await client.query("SELECT set_config('app.agent_id', '', true)");
    const unscoped = await insertAsCaller(agent.agency_id, agent.agent_id);
    check(
      "with NO caller scope the write fails CLOSED",
      !unscoped.allowed,
      unscoped.error,
    );

    // And the read side is scoped too: a non-bypass role sees only its agency.
    await client.query("SELECT set_config('app.agency_id', $1, true)", [agent.agency_id]);
    await client.query("SELECT set_config('app.agent_id', $1, true)", [agent.agent_id]);
    const ownScopeVisible = await client.query(
      `SELECT count(*)::int AS n FROM app.fee_consent_events`,
    );
    check(
      "the non-bypass role sees only its own agency's rows",
      ownScopeVisible.rows[0]?.n === 0,
      `visible=${ownScopeVisible.rows[0]?.n} (the caller has appended none yet)`,
    );
    await client.query("SELECT set_config('app.agency_id', $1, true)", [otherAgencyId]);
    const otherScopeVisible = await client.query(
      `SELECT count(*)::int AS n FROM app.fee_consent_events`,
    );
    check(
      "another agency's scope sees nothing",
      otherScopeVisible.rows[0]?.n === 0,
      `visible=${otherScopeVisible.rows[0]?.n}`,
    );

    await client.query("RESET ROLE");

    // -----------------------------------------------------------------------
    section("the append-only guard — even for the app's own privileged connection");
    // -----------------------------------------------------------------------
    // A row trigger NEVER fires on an empty table, so the guard is only
    // meaningful once a real row exists. The application's connection is the
    // table OWNER (BYPASSRLS) — the most privileged writer there is — and it
    // still cannot rewrite history.
    const written = await client.query(
      `INSERT INTO app.fee_consent_events
         (agency_id, agent_id, user_id, consented, policy_version, consent_text, policy_url)
       VALUES ($1, $2, 'u1', true, 'v1', 'text', 'https://example.test/policy')
       RETURNING id::text`,
      [agent.agency_id, agent.agent_id],
    );
    check("the application's own connection may APPEND consent evidence", written.rows.length === 1);

    const rowId = written.rows[0]?.id as string;
    // Each mutation carries its OWN parameters. Passing a parameter to a
    // statement that takes none fails with "bind message supplies 1
    // parameters" — which would look like a rejection while proving nothing
    // about the append-only guard at all.
    const mutations: Array<{ label: string; sql: string; params?: unknown[] }> = [
      { label: "UPDATE", sql: `UPDATE app.fee_consent_events SET consented = false WHERE id = $1`, params: [rowId] },
      { label: "DELETE", sql: `DELETE FROM app.fee_consent_events WHERE id = $1`, params: [rowId] },
      { label: "UPDATE (all rows)", sql: `UPDATE app.fee_consent_events SET consented = false` },
      { label: "DELETE (all rows)", sql: `DELETE FROM app.fee_consent_events` },
      { label: "TRUNCATE", sql: `TRUNCATE app.fee_consent_events` },
      { label: "TRUNCATE CASCADE", sql: `TRUNCATE app.fee_consent_events CASCADE` },
    ];
    for (const { label, sql, params } of mutations) {
      await client.query("SAVEPOINT mutation");
      let blocked = false;
      let msg = "";
      try {
        await client.query(sql, params);
      } catch (e) {
        blocked = true;
        msg = (e as DbError).message.slice(0, 110);
      }
      await client.query("ROLLBACK TO SAVEPOINT mutation");
      check(`${label} is rejected (append-only)`, blocked, msg);
      // The rejection must come from the APPEND-ONLY guard, not from a
      // malformed statement: a parameter or syntax error would "reject" the
      // mutation while proving nothing about the guard.
      check(
        `${label} is rejected by the append-only guard itself`,
        /append-only/i.test(msg),
        msg,
      );
    }

    const survivor = await client.query(
      `SELECT consented, policy_version, agent_id::text FROM app.fee_consent_events WHERE id = $1`,
      [rowId],
    );
    check(
      "the row is UNCHANGED after every attempt",
      survivor.rows.length === 1 &&
        survivor.rows[0]?.consented === true &&
        survivor.rows[0]?.policy_version === "v1",
      JSON.stringify(survivor.rows[0]),
    );

    await client.query("ROLLBACK");

    // -----------------------------------------------------------------------
    section("the live database is exactly as it was");
    // -----------------------------------------------------------------------
    const after = await client.query(
      `SELECT count(*)::int AS n FROM app.fee_consent_events`,
    );
    check(
      "no consent row persisted (the transaction was rolled back)",
      after.rows[0]?.n === before.rows[0]?.n,
      `before=${before.rows[0]?.n} after=${after.rows[0]?.n}`,
    );

    const grantsAfter = await client.query(
      `SELECT
         has_schema_privilege('authenticated', 'app', 'USAGE') AS auth_app_usage,
         has_schema_privilege('anon', 'app', 'USAGE') AS anon_app_usage,
         has_table_privilege('authenticated', 'app.fee_consent_events', 'INSERT') AS auth_insert,
         has_table_privilege('anon', 'app.fee_consent_events', 'INSERT') AS anon_insert`,
    );
    check(
      "the authenticated schema privilege is exactly as it was before the gate",
      grantsAfter.rows[0]?.auth_app_usage === grantsBefore.rows[0]?.auth_app_usage,
      `before=${grantsBefore.rows[0]?.auth_app_usage} after=${grantsAfter.rows[0]?.auth_app_usage}`,
    );
    check(
      "the anon schema privilege is exactly as it was before the gate",
      grantsAfter.rows[0]?.anon_app_usage === grantsBefore.rows[0]?.anon_app_usage,
      `before=${grantsBefore.rows[0]?.anon_app_usage} after=${grantsAfter.rows[0]?.anon_app_usage}`,
    );
    check(
      "the temporary INSERT grant was rolled back",
      grantsAfter.rows[0]?.auth_insert === grantsBefore.rows[0]?.auth_insert,
      `before=${grantsBefore.rows[0]?.auth_insert} after=${grantsAfter.rows[0]?.auth_insert}`,
    );
    check(
      "the anon INSERT privilege is exactly as it was before the gate",
      grantsAfter.rows[0]?.anon_insert === grantsBefore.rows[0]?.anon_insert,
      `before=${grantsBefore.rows[0]?.anon_insert} after=${grantsAfter.rows[0]?.anon_insert}`,
    );
  } catch (e) {
    console.error("\nVERIFY ERROR:", (e as Error).message);
    failed++;
    try {
      await client.query("ROLLBACK");
    } catch {
      /* the session may already be gone */
    }
  } finally {
    try {
      client.release();
    } catch {
      /* already gone */
    }
    await pool.end();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error("VERIFY FAILED:", e);
  process.exitCode = 1;
});
