import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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

  it("lists exactly the same funding types in SQL as in TypeScript", () => {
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
});
