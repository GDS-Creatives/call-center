/**
 * verify:credits — the live-database gate for Phase D3 (Admin › Credits).
 *
 * It runs the REAL service code (`src/server/services/admin-credits.ts`)
 * against the REAL database inside ONE transaction that is ROLLED BACK, so
 * the gate proves the money path without leaving a single row behind.
 *
 * What it proves:
 *   1. A bulk CSV import credits the right pots with the right amounts.
 *   2. The ledger rows carry the right type, the right sign and a unique
 *      idempotency key.
 *   3. `running_balance` on every new row equals the authoritative
 *      `SUM(amount_cents)` window — the multi-row insert is stitched
 *      correctly (migration 0087's statement-level re-stitch).
 *   4. EVERY movement is logged with the admin's IP, the reason and the
 *      actor — the D3 gate itself.
 *   5. Re-importing the SAME file changes nothing (idempotency).
 *   6. A debit that would overdraw a pot is refused, and NOTHING is
 *      written when it is.
 *   7. A file with one bad line applies NOTHING (all-or-nothing).
 *   8. The money is conserved: the ledger total moved by exactly the sum
 *      of the applied amounts.
 *
 * Usage: npm run verify:credits
 */
import "dotenv/config";
import { pool } from "../src/server/db";
import {
  importCreditCsv,
  applySingleAdjustment,
  applyWalletAdjustments,
  listRecentAdjustments,
} from "../src/server/services/admin-credits";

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

const ACTOR = {
  userId: null,
  name: "Verify Gate",
  ip: "198.51.100.42",
  userAgent: "verify-credits/1.0",
  ipSource: "x-forwarded-for" as const,
};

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
  const agentRes = await client.query(
    `SELECT a.id::text AS id, a.display_code, a.agency_id::text AS agency_id
       FROM app.agents a
      WHERE a.deleted_at IS NULL
        AND a.agency_id IS NOT NULL
        AND a.display_code IS NOT NULL
      ORDER BY a.created_at
      LIMIT 1`,
  );
  const agent = agentRes.rows[0] as
    | { id: string; display_code: string; agency_id: string }
    | undefined;

  const agencyRes = await client.query(
    `SELECT id::text AS id, display_code
       FROM app.agencies
      WHERE deleted_at IS NULL
        AND display_code IS NOT NULL
      ORDER BY created_at
      LIMIT 1`,
  );
  const agency = agencyRes.rows[0] as { id: string; display_code: string } | undefined;

  check("the database has an agent to credit", !!agent, agent?.display_code);
  check("the database has an agency to credit", !!agency, agency?.display_code);
  if (!agent || !agency) {
    throw new Error("The live database has no agent/agency to test with.");
  }

  const before = await client.query(
    `SELECT
       (SELECT COALESCE(sum(amount_cents), 0) FROM app.wallet_entries) AS total,
       (SELECT COALESCE(sum(amount_cents), 0) FROM app.wallet_entries WHERE agent_id = $1) AS agent_total,
       (SELECT COALESCE(sum(amount_cents), 0) FROM app.wallet_entries WHERE agency_id = $2 AND agent_id IS NULL) AS agency_total`,
    [agent.id, agency.id],
  );
  const totalBefore = Number(before.rows[0].total);
  const agentTotalBefore = Number(before.rows[0].agent_total);
  const agencyTotalBefore = Number(before.rows[0].agency_total);

  // -----------------------------------------------------------------------
  section("the bulk CSV import");
  // -----------------------------------------------------------------------
  const csv = [
    "kind,target,amount,direction,reason",
    `agent,${agent.display_code},250.00,credit,Verify gate credit`,
    `agent,${agent.display_code},50.50,credit,Verify gate second row`,
    `agency,${agency.display_code},100.00,credit,Verify gate agency credit`,
  ].join("\n");

  const imported = await importCreditCsv({ csv, actor: ACTOR, client });

  check("the import applied every line", imported.applied === 3, `applied=${imported.applied}`);
  check("the import reported no errors", imported.errors.length === 0, JSON.stringify(imported.errors));
  check(
    "the file lines are reported in file order with the right amounts",
    imported.lines[0]?.amountCents === 25000 &&
      imported.lines[1]?.amountCents === 5050 &&
      imported.lines[2]?.amountCents === 10000,
  );
  check(
    "every applied line has an entry id and a balance after",
    imported.lines.every((l) => !!l.entryId && l.balanceAfter !== null),
  );

  // -----------------------------------------------------------------------
  section("the ledger");
  // -----------------------------------------------------------------------
  const rows = await client.query(
    `SELECT id::text, agency_id::text, agent_id::text, type::text, amount_cents::bigint,
            provider_reference, idempotency_key, running_balance::bigint
       FROM app.wallet_entries
      WHERE idempotency_key LIKE 'manual_bulk_%'
      ORDER BY created_at, id`,
  );
  check("three ledger rows were written", rows.rows.length === 3, `rows=${rows.rows.length}`);
  check(
    "every row is a manual adjustment",
    rows.rows.every((r) => r.type === "manual_adjustment"),
  );
  check(
    "the agent rows are booked against the agent's pot",
    rows.rows.filter((r) => r.agent_id !== null).length === 2,
  );
  check(
    "the agency row is booked against the agency's pot",
    rows.rows.filter((r) => r.agent_id === null).length === 1,
  );
  check(
    "the amounts are exactly 25000, 5050 and 10000",
    [25000, 5050, 10000].every((amount) =>
      rows.rows.some((r) => Number(r.amount_cents) === amount),
    ),
  );
  check(
    "every idempotency key is unique",
    new Set(rows.rows.map((r) => r.idempotency_key)).size === rows.rows.length,
  );
  check(
    "the ledger rows carry the import's provider reference",
    rows.rows.every((r) => String(r.provider_reference).startsWith("admin-credits-bulk:")),
  );

  // -----------------------------------------------------------------------
  section("the running balance (the multi-row insert must be stitched right)");
  // -----------------------------------------------------------------------
  const mismatch = await client.query(
    `SELECT count(*)::int AS n
       FROM app.wallet_entries w
       JOIN (
         SELECT id,
                sum(amount_cents) over (
                  partition by case
                    when agent_id is not null then 'agent:' || agent_id::text
                    else 'agency:' || agency_id::text
                  end
                  order by created_at, id
                  rows unbounded preceding
                ) AS cum
           FROM app.wallet_entries
       ) s ON s.id = w.id
      WHERE w.running_balance IS DISTINCT FROM s.cum`,
  );
  check(
    "every row's running_balance equals the authoritative window sum",
    Number(mismatch.rows[0].n) === 0,
    `mismatches=${mismatch.rows[0].n}`,
  );

  const agentRows = rows.rows.filter((r) => r.agent_id !== null);
  // ORDER-SENSITIVE: the row that carries 25000 must carry the SMALLER
  // balance (the pot's balance + 25000) and the row that carries 5050 must
  // carry the bigger one (pot + 30050). Sorting the rows before the check
  // would hide a reversed order — and the order is what makes "balance
  // after this line" mean anything.
  const first = agentRows.find((r) => Number(r.amount_cents) === 25000);
  const second = agentRows.find((r) => Number(r.amount_cents) === 5050);
  check(
    "the two agent rows are in file order: +25000 first, then +5050",
    !!first &&
      !!second &&
      Number(first.running_balance) === agentTotalBefore + 25000 &&
      Number(second.running_balance) === agentTotalBefore + 30050,
    `${first?.running_balance} / ${second?.running_balance}`,
  );
  check(
    "the first row's balance is strictly smaller than the second's",
    !!first && !!second && Number(first.running_balance) < Number(second.running_balance),
  );

  // -----------------------------------------------------------------------
  section("the trail — every entry logged with the admin IP");
  // -----------------------------------------------------------------------
  const audit = await client.query(
    `SELECT al.id::text, al.action, al.ip_address, al.user_agent, al.metadata,
            al.target_id
       FROM app.audit_logs al
      WHERE al.action = 'wallet_adjustment'
        AND al.target_id = ANY($1::text[])`,
    [rows.rows.map((r) => r.id)],
  );
  check("one audit row per movement", audit.rows.length === 3, `audit rows=${audit.rows.length}`);
  check(
    "every audit row carries the admin IP",
    audit.rows.every((r) => r.ip_address === ACTOR.ip),
  );
  check(
    "every audit row carries the user agent",
    audit.rows.every((r) => r.user_agent === ACTOR.userAgent),
  );
  check(
    "every audit row carries the amount and the reason",
    audit.rows.every(
      (r) =>
        r.metadata &&
        typeof r.metadata.amount_cents === "number" &&
        typeof r.metadata.reason === "string" &&
        r.metadata.reason.startsWith("Verify gate"),
    ),
  );
  check(
    "every audit row points at its ledger row",
    audit.rows.every((r) => rows.rows.some((w) => w.id === r.target_id)),
  );
  check(
    "the audit rows carry the import's batch id and content fingerprint",
    audit.rows.every(
      (r) => r.metadata.batch_id === imported.batchId && r.metadata.content_fingerprint === imported.contentFingerprint,
    ),
  );

  const listed = await listRecentAdjustments({ limit: 200, client });
  check(
    "the trail lists the three movements with their IP",
    listed.rows.filter((r) => r.ip_address === ACTOR.ip).length === 3,
    `listed=${listed.rows.filter((r) => r.ip_address === ACTOR.ip).length}`,
  );

  // -----------------------------------------------------------------------
  section("money conservation");
  // -----------------------------------------------------------------------
  const after = await client.query(
    `SELECT
       (SELECT COALESCE(sum(amount_cents), 0) FROM app.wallet_entries) AS total,
       (SELECT COALESCE(sum(amount_cents), 0) FROM app.wallet_entries WHERE agent_id = $1) AS agent_total,
       (SELECT COALESCE(sum(amount_cents), 0) FROM app.wallet_entries WHERE agency_id = $2 AND agent_id IS NULL) AS agency_total`,
    [agent.id, agency.id],
  );
  check(
    "the agent's pot grew by exactly 30050",
    Number(after.rows[0].agent_total) - agentTotalBefore === 30050,
    `${agentTotalBefore} -> ${after.rows[0].agent_total}`,
  );
  check(
    "the agency's pot grew by exactly 10000",
    Number(after.rows[0].agency_total) - agencyTotalBefore === 10000,
    `${agencyTotalBefore} -> ${after.rows[0].agency_total}`,
  );
  check(
    "the ledger total grew by exactly 40050",
    Number(after.rows[0].total) - totalBefore === 40050,
    `${totalBefore} -> ${after.rows[0].total}`,
  );

  // -----------------------------------------------------------------------
  section("idempotency — the same file twice");
  // -----------------------------------------------------------------------
  const again = await importCreditCsv({ csv, actor: ACTOR, client });
  check("the second import applied nothing", again.applied === 0, `applied=${again.applied}`);
  check("the second import skipped every line", again.skipped === 3, `skipped=${again.skipped}`);  const afterAgain = await client.query(
    `SELECT COALESCE(sum(amount_cents), 0) AS total FROM app.wallet_entries`,
  );
  check(
    "the ledger total did not move",
    Number(afterAgain.rows[0].total) === Number(after.rows[0].total),
  );

  // -----------------------------------------------------------------------
  section("a debit may never overdraw a pot");
  // -----------------------------------------------------------------------
  let overdrawn = false;
  try {
    await applySingleAdjustment(
      {
        kind: "agent",
        target: agent.display_code,
        amountCents: -(agentTotalBefore + 30050 + 1),
        reason: "Verify gate overdraft attempt",
      },
      ACTOR,
      client,
    );
  } catch (e) {
    overdrawn = /overdraw/i.test((e as Error).message);
  }
  check("the overdraft was refused", overdrawn);
  const afterOverdraw = await client.query(
    `SELECT COALESCE(sum(amount_cents), 0) AS total FROM app.wallet_entries`,
  );
  check(
    "the refused debit wrote nothing",
    Number(afterOverdraw.rows[0].total) === Number(after.rows[0].total),
  );

  // -----------------------------------------------------------------------
  section("a bad line applies NOTHING");
  // -----------------------------------------------------------------------
  const badCsv = [
    "kind,target,amount,direction,reason",
    `agent,${agent.display_code},10.00,credit,Verify gate good line`,
    "agent,AG-DOES-NOT-EXIST,20.00,credit,Verify gate bad line",
  ].join("\n");
  const badImport = await importCreditCsv({ csv: badCsv, actor: ACTOR, client });
  check("the bad file reported an error", badImport.errors.length > 0);
  check("the bad file applied nothing", badImport.applied === 0);
  const afterBad = await client.query(
    `SELECT COALESCE(sum(amount_cents), 0) AS total FROM app.wallet_entries`,
  );
  check(
    "the bad file wrote nothing to the ledger",
    Number(afterBad.rows[0].total) === Number(after.rows[0].total),
  );

  // -----------------------------------------------------------------------
  section("the single form");
  // -----------------------------------------------------------------------
  const single = await applySingleAdjustment(
    {
      kind: "agent",
      target: agent.display_code,
      amountCents: 1234,
      reason: "Verify gate single",
      idempotencyKey: "manual_verify_single_1",
    },
    ACTOR,
    client,
  );
  check("the single adjustment was applied", !!single.entryId);
  check("the single adjustment's balance after is right", single.balanceAfter >= 1234);
  const singleAudit = await client.query(
    `SELECT ip_address, metadata FROM app.audit_logs WHERE target_id = $1`,
    [single.entryId],
  );
  check("the single adjustment is logged with the IP", singleAudit.rows[0]?.ip_address === ACTOR.ip);
  check(
    "the audit row records WHERE the IP came from (the proxy header)",
    singleAudit.rows[0]?.metadata?.ip_source === "x-forwarded-for",
    singleAudit.rows[0]?.metadata?.ip_source,
  );
  check(
    "the audit row names the ledger type",
    singleAudit.rows[0]?.metadata?.entry_type === "manual_adjustment",
  );

  // -----------------------------------------------------------------------
  section("the legacy ledger route's contract still works — and is audited too");
  // -----------------------------------------------------------------------
  const legacy = await applyWalletAdjustments(
    [
      {
        kind: "agency",
        agencyId: agency.id,
        agentId: null,
        displayCode: null,
        label: "legacy route",
        amountCents: 1000,
        reason: null,
        idempotencyKey: "manual_verify_legacy_1",
        providerReference: "wallet-entries-api",
        type: "top_up",
      },
    ],
    ACTOR,
    "admin_credits",
    client,
  );
  check("the typed movement was applied", legacy[0]?.status === "applied");
  check("the ledger row carries the requested type", legacy[0]?.entry?.type === "top_up");
  const legacyAudit = await client.query(
    `SELECT ip_address, metadata FROM app.audit_logs WHERE target_id = $1`,
    [legacy[0]?.entryId],
  );
  check("the typed movement is logged with the IP", legacyAudit.rows[0]?.ip_address === ACTOR.ip);
  check(
    "the audit row names the requested type",
    legacyAudit.rows[0]?.metadata?.entry_type === "top_up",
  );

  await client.query("ROLLBACK");
  console.log("\n(transaction rolled back — the live database is untouched)");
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
