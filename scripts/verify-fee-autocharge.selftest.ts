/**
 * verify:fee-autocharge:selftest — proof that the D6 live-gate HARNESS works
 * before client ask B1 is approved.
 *
 * This is deliberately NOT a money-behaviour test. It does not fabricate a
 * policy approval, does not publish a CMS policy, does not append a consent
 * grant, and does not claim that the 42-check binding gate passed.
 *
 * It proves:
 *
 *   1. the one-transaction wrapper opens and rolls back cleanly;
 *   2. the marker-based rollback proof finds its marker inside the transaction
 *      and finds that exact marker absent after rollback (never by comparing
 *      total table row counts);
 *   3. the check reporter counts PASS/FAIL correctly and returns the right
 *      exit code;
 *   4. the precondition evaluator reports today's CURRENT live B1 state as
 *      unmet and produces the exact expected refusal shape; and
 *   5. every parameterized SQL statement used by the 42-check gate is
 *      syntax-checked with EXPLAIN inside a rolled-back transaction.
 *
 * Usage: npm run verify:fee-autocharge:selftest
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { pool } from "@/server/db";
import {
  INSERT_SELFTEST_MARKER_AUDIT,
  READ_SELFTEST_MARKER_AUDIT,
  createGateReporter,
  evaluateGatePreconditions,
  formatPreconditionRefusal,
  gateSqlExplainCases,
  readLivePreconditionSnapshot,
  withRolledBackTransaction,
} from "./verify-fee-autocharge";

const EXPECTED_CURRENT_REFUSAL = `=== verify:fee-autocharge precondition refusal ===
  - [FEE_CONSENT_POLICY_APPROVED] FEE_CONSENT_POLICY_APPROVED is false. The client must approve the final Privacy Policy (B1), publish it in the active CMS "privacy" section, set FEE_CONSENT_POLICY_APPROVED to true, and set FEE_CONSENT_POLICY_VERSION to that same published version.
  - [CMS_POLICY_ACTIVE] The live CMS "privacy" section is not active. The client must publish the approved Privacy Policy in the active CMS "privacy" section.
  - [CMS_POLICY_VERSION_MATCH] The live CMS "privacy" section publishes no policy_version; it must exactly equal the server's FEE_CONSENT_POLICY_VERSION ("2026-12-15-draft").
Required action: resolve client ask B1 — approve the final Privacy Policy, publish that exact body and version in the active CMS "privacy" section, then set FEE_CONSENT_POLICY_APPROVED=true and FEE_CONSENT_POLICY_VERSION to that same published version.
No database transaction was opened and no data was written.
verify:fee-autocharge REFUSED: 3 precondition(s) unmet.`;

async function main(): Promise<void> {
  const reporter = createGateReporter();
  let exitCode = 0;

  try {
    reporter.section("The one-transaction wrapper and marker rollback proof", 2);
    const marker = randomUUID();
    let markerRowsInside = 0;
    let markerRowsAfterRollback: Array<{ id: string }> = [];
    const explainErrors: string[] = [];
    const explainCases = gateSqlExplainCases();

    await withRolledBackTransaction(
      async (client) => {
        const inserted = await client.query<{ id: string }>(
          INSERT_SELFTEST_MARKER_AUDIT,
          [
            "verify_fee_autocharge_selftest",
            "selftest",
            marker,
            marker,
          ],
        );
        markerRowsInside = inserted.rows.length;

        for (const explainCase of explainCases) {
          try {
            await client.query(`EXPLAIN ${explainCase.sql}`, explainCase.values);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            explainErrors.push(`${explainCase.name}: ${message}`);
          }
        }
      },
      async (client) => {
        const found = await client.query<{ id: string }>(
          READ_SELFTEST_MARKER_AUDIT,
          ["verify_fee_autocharge_selftest", "selftest", marker],
        );
        markerRowsAfterRollback = found.rows;
      },
    );

    reporter.check(
      "the transaction wrapper opens and writes its marker row successfully",
      markerRowsInside === 1,
      `marker rows inside=${markerRowsInside}`,
    );
    reporter.check(
      "the exact marker row is absent after rollback",
      markerRowsAfterRollback.length === 0,
      `marker rows after rollback=${markerRowsAfterRollback.length}`,
    );

    reporter.section("The check reporter's count and exit-code contract", 1);
    const captured: string[] = [];
    const reporterProof = createGateReporter((line) => captured.push(line));
    reporterProof.section("Reporter proof", 2);
    reporterProof.check("one expected pass", true);
    reporterProof.check("one expected fail", false);
    const mixedExitCode = reporterProof.summary(2);
    const passingProof = createGateReporter((line) => captured.push(line));
    passingProof.section("Reporter all-pass proof", 1);
    passingProof.check("one expected pass", true);
    const passingExitCode = passingProof.summary(1);
    reporter.check(
      "the reporter counts PASS/FAIL correctly and returns exit codes 1 and 0",
      reporterProof.passed === 1 &&
        reporterProof.failed === 1 &&
        mixedExitCode === 1 &&
        passingProof.passed === 1 &&
        passingProof.failed === 0 &&
        passingExitCode === 0,
      `mixed=${reporterProof.passed}/${reporterProof.failed} exit=${mixedExitCode} all-pass=${passingProof.passed}/${passingProof.failed} exit=${passingExitCode}`,
    );

    reporter.section("The current live precondition refusal", 1);
    const liveSnapshot = await readLivePreconditionSnapshot();
    const liveFailures = evaluateGatePreconditions(liveSnapshot);
    const liveRefusal = formatPreconditionRefusal(liveSnapshot, liveFailures);
    reporter.check(
      "the current live B1 preconditions are unmet with the exact expected refusal shape",
      liveFailures.length === 3 &&
        liveFailures.map((failure) => failure.code).join(",") ===
          "FEE_CONSENT_POLICY_APPROVED,CMS_POLICY_ACTIVE,CMS_POLICY_VERSION_MATCH" &&
        liveRefusal === EXPECTED_CURRENT_REFUSAL,
      `failures=${liveFailures.map((failure) => failure.code).join(",") || "none"}`,
    );

    reporter.section("Every gate SQL statement is syntax-checked with EXPLAIN", 1);
    reporter.check(
      "every parameterized gate statement passes EXPLAIN without executing it",
      explainErrors.length === 0,
      explainErrors.length === 0
        ? `statements=${explainCases.length}`
        : explainErrors.slice(0, 3).join(" | "),
    );

    exitCode = reporter.summary(5);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n=== verify:fee-autocharge:selftest ERROR ===\n  ${message}`);
    exitCode = 1;
  } finally {
    await pool.end();
  }

  if (exitCode !== 0) process.exitCode = exitCode;
  console.log(
    exitCode === 0
      ? "SELFTEST PASS — this proves the harness only; the 42-check live gate still awaits B1."
      : "SELFTEST FAIL — this proves the harness only; the 42-check live gate still awaits B1.",
  );
}

void main();
