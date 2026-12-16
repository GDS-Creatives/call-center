import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const migration = readFileSync(
  resolve("supabase/migrations/0093_d6_fee_consent_and_agency_default.sql"),
  "utf8",
);
const executableSql = migration.replace(/--[^\n]*/g, "");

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
});
