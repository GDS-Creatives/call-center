import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * D6 slice 1 — the fee-consent boundary.
 *
 * WHAT THIS FILE PROVES
 * ---------------------
 * That migration 0093's FILE contains the right statements. That is a
 * necessary condition and nothing more: a migration file can say the right
 * thing while the live database says something else.
 *
 * An independent review found exactly that gap — this suite was previously
 * presented as the "RLS regression test" while never touching PostgreSQL.
 * The live proof now lives in `scripts/verify-consent-rls.ts`
 * (`npm run verify:consent-rls`), which:
 *
 *   - reads the live catalog (RLS on, the PERMISSIVE agency_isolation
 *     policy, the RESTRICTIVE own_agent_consent_insert policy, the SECURITY
 *     DEFINER helper, the row-level append-only trigger, the statement-level
 *     TRUNCATE trigger, the revoked INSERT grants);
 *   - evaluates the policy as a REAL non-bypass role (`SET LOCAL ROLE
 *     authenticated`): the caller's own agent may append, a SAME-AGENCY user
 *     may not forge another agent's consent, a CROSS-AGENCY row is refused,
 *     and with no caller scope the write fails CLOSED;
 *   - proves UPDATE / DELETE / TRUNCATE are rejected even for the
 *     application's own BYPASSRLS connection — with a real row present,
 *     because a row trigger never fires on an empty table.
 *
 * The checks below are the file-level half. The suite also asserts that the
 * live gate EXISTS and is wired into `package.json`, so the database half
 * cannot quietly go missing while the file half keeps passing.
 */

const migration = readFileSync(
  resolve("supabase/migrations/0093_d6_fee_consent_and_agency_default.sql"),
  "utf8",
);
const executableSql = migration.replace(/--[^\n]*/g, "");

const gate = readFileSync(resolve("scripts/verify-consent-rls.ts"), "utf8");
const packageJson = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as {
  scripts: Record<string, string>;
};

describe("migration 0093 fee-consent RLS correction", () => {
  it("records the after-apply correction while preserving the agency_isolation base policy", () => {
    expect(migration).toMatch(/FILE CORRECTION AFTER APPLY/i);
    expect(migration).toMatch(/ALREADY APPLIED to the live database/i);
    expect(executableSql).toMatch(
      /create policy agency_isolation on app\.fee_consent_events\s+using \(agency_id = app\.current_agency_id\(\)\)\s+with check \(agency_id = app\.current_agency_id\(\)\)/i,
    );
  });

  it("repairs the live policy idempotently with a restrictive own-agent INSERT policy", () => {
    expect(executableSql).toMatch(
      /drop policy if exists own_agent_consent_insert on app\.fee_consent_events\s*;/i,
    );
    expect(executableSql).toMatch(
      /create policy own_agent_consent_insert on app\.fee_consent_events\s+as restrictive\s+for insert\s+with check \(\s*agency_id = app\.current_agency_id\(\)\s+and agent_id = app\.current_agent_id\(\)\s*\)\s*;/i,
    );
  });

  it("creates the caller-agent helper with security definer and a fixed search_path", () => {
    expect(executableSql).toMatch(
      /create or replace function app\.current_agent_id\(\)\s+returns uuid\s+language sql\s+stable\s+security definer\s+set search_path = pg_catalog, pg_temp/i,
    );
    expect(executableSql).toMatch(
      /select nullif\(current_setting\('app\.agent_id', true\), ''\)::uuid/i,
    );
  });

  it("revokes INSERT from every non-bypass PostgREST role and grants it to none", () => {
    expect(executableSql).toMatch(
      /revoke insert on table app\.fee_consent_events from public, anon, authenticated\s*;/i,
    );
    expect(executableSql).not.toMatch(
      /grant\s+insert\s+on[^;]*\b(public|anon|authenticated)\b/i,
    );
  });

  it("guards the history against UPDATE and DELETE with a ROW trigger", () => {
    expect(executableSql).toMatch(
      /create trigger fee_consent_events_append_only_trg\s+before update or delete on app\.fee_consent_events\s+for each row/i,
    );
    expect(executableSql).toMatch(
      /create or replace function app\.fee_consent_events_append_only\(\)\s+returns trigger/i,
    );
  });

  it("guards the history against TRUNCATE with a STATEMENT trigger", () => {
    // PostgreSQL does NOT fire row triggers for TRUNCATE, so a statement-level
    // trigger is the only thing that closes this hole.
    expect(executableSql).toMatch(
      /create trigger fee_consent_events_no_truncate_trg\s+before truncate on app\.fee_consent_events\s+for each statement/i,
    );
  });
});

describe("the live consent-boundary gate", () => {
  it("exists and is wired into package.json", () => {
    expect(packageJson.scripts["verify:consent-rls"]).toBe(
      "tsx scripts/verify-consent-rls.ts",
    );
  });

  it("evaluates the policy as a REAL non-bypass role", () => {
    expect(gate).toMatch(/SET LOCAL ROLE authenticated/i);
    expect(gate).toMatch(/set_config\('app\.agency_id'/i);
    expect(gate).toMatch(/set_config\('app\.agent_id'/i);
  });

  it("proves the forgery hole is closed and the write fails closed with no scope", () => {
    expect(gate).toMatch(/SAME-AGENCY user may NOT forge another agent's consent/i);
    expect(gate).toMatch(/CROSS-AGENCY row is refused/i);
    expect(gate).toMatch(/NO caller scope the write fails CLOSED/i);
  });

  it("appends a REAL row before testing the append-only guards", () => {
    // A row trigger never fires on an EMPTY table — so a guard test that
    // only runs UPDATE/DELETE against a zero-row table proves nothing.
    expect(gate).toMatch(/RETURNING id::text/i);
    expect(gate).toMatch(/the application's own connection may APPEND consent evidence/i);
  });

  it("rolls back, so the gate leaves the live database untouched", () => {
    expect(gate).toMatch(/await client\.query\("ROLLBACK"\)/);
    expect(gate).toMatch(/no consent row persisted/i);
    expect(gate).toMatch(/the temporary INSERT grant was rolled back/i);
  });
});
