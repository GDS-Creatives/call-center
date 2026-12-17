import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { AGENT_EFFECTIVE_OWNER_SQL } from "@/server/repositories/agents";

import {
  FUNDING_LOCK_DAYS,
  FUNDING_WARNING_DAYS,
  FUNDING_TYPES,
  daysSinceFunding,
  evaluateFundingLock,
  fundingLockSql,
  fundingNoticeId,
  isFundingLockEnforced,
  resolveFundingClockStart,
} from "./agent-funding-lock";

/**
 * D8 — the 14-day agent funding lock.
 *
 * The lock is a PREDICATE over the append-only ledger, so the tests are
 * about the predicate: the boundary, the "a pot that holds money is never
 * locked" rule, the clock, and the drift guard between the TypeScript
 * funding filter and the SQL one in migration 0092.
 */

const MIGRATION = join(
  process.cwd(),
  "supabase",
  "migrations",
  "0092_agent_funding_lock.sql",
);

describe("evaluateFundingLock — the lock predicate", () => {
  it("never locks an agent whose pot holds money, however old the funding is", () => {
    // "Skip if balance > 0" is a SEPARATE condition from the clock.
    const verdict = evaluateFundingLock({ balanceCents: 1, daysSinceFunding: 400 });
    expect(verdict.fundingLocked).toBe(false);
    expect(verdict.fundingWarning).toBe(false);
  });

  it("locks a zero-balance agent on exactly day 14", () => {
    expect(evaluateFundingLock({ balanceCents: 0, daysSinceFunding: 14 }).fundingLocked).toBe(true);
  });

  it("does not lock one second before day 14", () => {
    // The day count is a FRACTION, so the boundary is exact.
    const justBefore = 14 - 1 / 86_400;
    expect(evaluateFundingLock({ balanceCents: 0, daysSinceFunding: justBefore }).fundingLocked).toBe(false);
  });

  it("locks a negative-balance agent (a pot in debt is not funded)", () => {
    const verdict = evaluateFundingLock({ balanceCents: -7240, daysSinceFunding: 20 });
    expect(verdict.fundingLocked).toBe(true);
  });

  it("never locks an agent whose clock is unknown", () => {
    // An unreadable clock must not lock a live agent out of calls.
    const verdict = evaluateFundingLock({ balanceCents: 0, daysSinceFunding: null });
    expect(verdict.fundingLocked).toBe(false);
    expect(verdict.fundingWarning).toBe(false);
  });

  it("never locks an agent whose BALANCE is unknown", () => {
    // THE BUG an independent review caught: a failed balance read used to
    // degrade to 0, and 0 is a real, meaningful balance — an empty wallet.
    // So a transient database error looked exactly like "no money" and made
    // an agent lock-eligible. `null` means UNKNOWN, and unknown locks nobody
    // and warns nobody.
    const verdict = evaluateFundingLock({ balanceCents: null, daysSinceFunding: 400 });
    expect(verdict.fundingLocked).toBe(false);
    expect(verdict.fundingWarning).toBe(false);
  });

  it("never warns on an unknown balance either — no false alarms", () => {
    const verdict = evaluateFundingLock({ balanceCents: null, daysSinceFunding: 20 });
    expect(verdict.fundingWarning).toBe(false);
  });

  it("still locks a KNOWN zero balance", () => {
    // The unknown case must not weaken the real one.
    expect(evaluateFundingLock({ balanceCents: 0, daysSinceFunding: 20 }).fundingLocked).toBe(true);
  });

  it("warns from day 10 and keeps warning through the lock", () => {
    expect(evaluateFundingLock({ balanceCents: 0, daysSinceFunding: 10 }).fundingWarning).toBe(true);
    expect(evaluateFundingLock({ balanceCents: 0, daysSinceFunding: 9.9 }).fundingWarning).toBe(false);
    const locked = evaluateFundingLock({ balanceCents: 0, daysSinceFunding: 20 });
    expect(locked.fundingLocked).toBe(true);
    expect(locked.fundingWarning).toBe(true);
  });
});

describe("the funding clock", () => {
  it("starts at the last funding, and falls back to the agent's creation", () => {
    expect(resolveFundingClockStart("2026-10-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z")).toBe(
      "2026-10-01T00:00:00.000Z",
    );
    // Never funded: the clock starts when the agent was created.
    expect(resolveFundingClockStart(null, "2026-01-01T00:00:00.000Z")).toBe(
      "2026-01-01T00:00:00.000Z",
    );
    expect(resolveFundingClockStart(null, null)).toBeNull();
  });

  it("counts days as a fraction so the boundary is exact", () => {
    const start = new Date("2026-12-01T00:00:00.000Z");
    const now = new Date("2026-12-03T12:00:00.000Z");
    expect(daysSinceFunding(start.toISOString(), now)).toBeCloseTo(2.5, 6);
  });

  it("returns null for an unreadable clock instead of a wrong number", () => {
    expect(daysSinceFunding(null)).toBeNull();
    expect(daysSinceFunding("not-a-date")).toBeNull();
  });
});

describe("the enforcement flag", () => {
  const original = process.env.FUNDING_LOCK_ENFORCEMENT;

  beforeEach(() => {
    delete process.env.FUNDING_LOCK_ENFORCEMENT;
  });

  afterEach(() => {
    if (original === undefined) delete process.env.FUNDING_LOCK_ENFORCEMENT;
    else process.env.FUNDING_LOCK_ENFORCEMENT = original;
  });

  it("defaults to OFF, so the lock is computed but never applied", () => {
    // Measured on the live database, 2 of the 9 approved agents have NEVER
    // been funded — they would lock on day 1 with no warning ever reaching
    // them. The warning sweep runs regardless; this flag only decides whether
    // the lock is applied.
    expect(isFundingLockEnforced()).toBe(false);
  });

  it("is ON for the explicit truthy spellings", () => {
    for (const value of ["1", "true", "TRUE", " true "]) {
      process.env.FUNDING_LOCK_ENFORCEMENT = value;
      expect(isFundingLockEnforced()).toBe(true);
    }
  });

  it("is OFF for anything else", () => {
    for (const value of ["0", "false", "yes", ""]) {
      process.env.FUNDING_LOCK_ENFORCEMENT = value;
      expect(isFundingLockEnforced()).toBe(false);
    }
  });
});

describe("the notice id", () => {
  it("is deterministic for the same facts, so the sweep writes it once", () => {
    const a = fundingNoticeId("funding.warning", "agent-1", "2026-12-01T00:00:00.000Z");
    const b = fundingNoticeId("funding.warning", "agent-1", "2026-12-01T00:00:00.000Z");
    expect(a).toBe(b);
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("differs per topic, per agent and per funding cycle", () => {
    const base = fundingNoticeId("funding.warning", "agent-1", "cycle-1");
    expect(fundingNoticeId("funding.locked", "agent-1", "cycle-1")).not.toBe(base);
    expect(fundingNoticeId("funding.warning", "agent-2", "cycle-1")).not.toBe(base);
    expect(fundingNoticeId("funding.warning", "agent-1", "cycle-2")).not.toBe(base);
  });
});

describe("the SQL lock predicate", () => {
  it("is the same rule as the TypeScript one", () => {
    const sql = fundingLockSql("a");
    expect(sql).toContain("app.agent_last_funding_at(a.id)");
    expect(sql).toContain("a.created_at");
    expect(sql).toContain("make_interval(days => 14)");
    expect(sql).toContain("<= 0");
  });

  it("takes the threshold as an argument so it can be tested at the boundary", () => {
    expect(fundingLockSql("a", 7)).toContain("make_interval(days => 7)");
  });
});

describe("the drift guard — migration 0092 and the TypeScript agree", () => {
  const sql = readFileSync(MIGRATION, "utf8");

  /**
   * The EXACT set of ledger types a SQL fragment treats as funding.
   *
   * The old guard only asserted that each known funding type appeared
   * somewhere in the file, and that a few known debit types did not. That
   * cannot catch a fourth funding type added to one of the two predicates —
   * the function and the partial index could drift apart, or the SQL could
   * quietly grow a type the TypeScript does not know about. This extracts
   * the types from each predicate and compares the SETS.
   */
  function fundingTypesIn(fragment: string): string[] {
    return [...fragment.matchAll(/'([a-z_]+)'::app\.ledger_type/g)].map((m) => m[1]).sort();
  }

  function sqlBetween(start: RegExp, end: RegExp): string {
    const from = sql.search(start);
    expect(from, `no SQL fragment matched ${start}`).toBeGreaterThanOrEqual(0);
    const rest = sql.slice(from);
    const to = rest.search(end);
    expect(to, `no SQL fragment matched ${end}`).toBeGreaterThanOrEqual(0);
    return rest.slice(0, to);
  }

  const expectedTypes = [...FUNDING_TYPES].sort();

  it("the FUNCTION funds from EXACTLY the TypeScript funding types", () => {
    const fn = sqlBetween(
      /create or replace function app\.agent_last_funding_at/i,
      /\$\$;/,
    );
    expect(fundingTypesIn(fn)).toEqual(expectedTypes);
  });

  it("the PARTIAL INDEX funds from EXACTLY the same types as the function", () => {
    // The index predicate must match the function's filter exactly, or the
    // index and the query would disagree about which rows are funding rows.
    const index = sqlBetween(
      /create index if not exists idx_wallet_entries_agent_funding/i,
      /;/,
    );
    expect(fundingTypesIn(index)).toEqual(expectedTypes);
  });

  it("neither predicate funds from a debit type", () => {
    for (const fragment of [sqlBetween(/create or replace function app\.agent_last_funding_at/i, /\$\$;/), sqlBetween(/create index if not exists idx_wallet_entries_agent_funding/i, /;/)]) {
      for (const type of ["charge", "refund", "payout", "release", "reserve"]) {
        expect(fundingTypesIn(fragment)).not.toContain(type);
      }
    }
  });

  it("lists the same funding types in SQL as in TypeScript", () => {
    for (const type of FUNDING_TYPES) {
      expect(sql).toContain(`'${type}'::app.ledger_type`);
    }
    // The SQL must not fund the clock from a debit type.
    for (const type of ["charge", "refund", "payout", "release", "reserve"]) {
      expect(sql).not.toContain(`'${type}'::app.ledger_type`);
    }
  });

  it("funds only from a POSITIVE row", () => {
    expect(sql).toContain("w.amount_cents > 0");
  });

  it("reads the agent's own pot with NO agency filter", () => {
    // The pot key is the agent id alone: an agent's rows can span two
    // agencies and are still ONE balance.
    expect(sql).toContain("where w.agent_id = a.id");
    expect(sql).not.toContain("w.agency_id");
  });

  it("uses the same 14-day and 10-day thresholds as the app", () => {
    expect(sql).toContain(`interval '${FUNDING_LOCK_DAYS} days'`);
    expect(sql).toContain(`interval '${FUNDING_WARNING_DAYS} days'`);
  });

  it("exposes the state as a READ-ONLY view, never a writable table", () => {
    expect(sql).toContain("create or replace view app.agent_funding_state");
    expect(sql).not.toContain("create table app.agent_funding_state");
  });

  it("carries the canonical owner in the view, appended after the existing columns", () => {
    // The owner and the funding state now come from ONE database view. The
    // column is appended last so CREATE OR REPLACE VIEW can repair the
    // already-applied live view without changing an existing column.
    expect(sql.toLowerCase()).toContain(AGENT_EFFECTIVE_OWNER_SQL.toLowerCase());
    expect(sql).toMatch(/coalesce\(m\.user_id, a\.user_id\) as effective_user_id/i);
    expect(sql).toMatch(/left join app\.memberships m on m\.id = a\.membership_id/i);
    expect(sql.indexOf("as effective_user_id")).toBeGreaterThan(
      sql.indexOf("as funding_warning"),
    );
  });
});
