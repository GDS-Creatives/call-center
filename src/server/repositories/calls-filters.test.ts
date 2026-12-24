import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.hoisted(() => vi.fn(async () => []));

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: vi.fn(async () => null),
}));

import {
  buildCallFilterSql,
  callerSearchQuery,
  parseCallFilters,
  safeCallOrderBy,
  safeCallSortBy,
  type CallAccessScope,
} from "@/server/services/calls-filters";
import { calls } from "./calls";
import { encryptSecret } from "@/server/crypto";

const adminScope: CallAccessScope = { viewer: "admin" };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ENCRYPTION_KEY = "test-only-caller-search-key";
  queryMock.mockResolvedValue([]);
});

function sqlFor(params: URLSearchParams, scope: CallAccessScope = adminScope) {
  return buildCallFilterSql(parseCallFilters(params), scope);
}

describe("Calls Hub canonical filter contract", () => {
  it("parses the nine canonical filters and existing compatibility params", () => {
    const filters = parseCallFilters(new URLSearchParams(
      "from=2026-12-01T00:00:00.000Z&to=2026-12-10T23:59:59.000Z" +
      "&caller=%2B15551234567&campaign=CA-0001&agent=AG-0007&account=Acme" +
      "&publisher=Ring%20Health&converted=true&buffer=crossed&state=ended,missed" +
      "&q=search-text&agent_id=agent-legacy&provider_agent_call_id=leg-1",
    ));

    expect(filters).toMatchObject({
      from: "2026-12-01T00:00:00.000Z",
      to: "2026-12-10T23:59:59.000Z",
      caller: "+15551234567",
      campaign: "CA-0001",
      agent: "AG-0007",
      account: "Acme",
      publisher: "Ring Health",
      converted: true,
      buffer: "crossed",
      state: ["ended", "missed"],
      search: "search-text",
      agentId: "agent-legacy",
      providerAgentCallId: "leg-1",
    });
  });

  it("builds inclusive UTC calendar-day lower and upper bounds", () => {
    const lower = sqlFor(new URLSearchParams("from=2026-12-01"));
    expect(lower.clauses).toContain("c.started_at >= $1");
    expect(lower.values).toEqual(["2026-12-01T00:00:00.000Z"]);

    const upper = sqlFor(new URLSearchParams("to=2026-12-31"));
    expect(upper.clauses).toContain("c.started_at <= $1");
    expect(upper.values).toEqual(["2026-12-31T23:59:59.999Z"]);
  });

  it("uses the caller HMAC for an exact number and last four for a partial number", () => {
    const exact = sqlFor(new URLSearchParams("caller=%2B15551234567"));
    expect(exact.clauses).toContain("c.caller_number_hash = $1");
    expect(exact.values[0]).toMatch(/^[a-f0-9]{64}$/);
    expect(exact.values[0]).not.toContain("5551234567");

    const partial = sqlFor(new URLSearchParams("caller=4567"));
    expect(partial.clauses).toContain("c.caller_number_last4 = $1");
    expect(partial.values).toEqual(["4567"]);
  });

  it("matches campaign by uuid, case-insensitive name, or display code", () => {
    const built = sqlFor(new URLSearchParams("campaign=final%20expense"));
    expect(built.clauses.join(" ")).toContain("camp.id::text = $1");
    expect(built.clauses.join(" ")).toContain("LOWER(camp.name) = LOWER($1)");
    expect(built.clauses.join(" ")).toContain("camp.display_code");
    expect(built.values).toEqual(["final expense"]);
  });

  it("matches agent by uuid, name, or agents.display_code", () => {
    const built = sqlFor(new URLSearchParams("agent=ag-0007"));
    expect(built.clauses.join(" ")).toContain("a.id::text = $1");
    expect(built.clauses.join(" ")).toContain("LOWER(COALESCE(u.name, u2.name, ''))");
    expect(built.clauses.join(" ")).toContain("a.display_code");
    expect(built.values).toEqual(["ag-0007"]);
  });

  it("matches account through calls.agency_id and agencies.name", () => {
    const built = sqlFor(new URLSearchParams("account=Acme%20Agency"));
    expect(built.clauses.join(" ")).toContain("c.agency_id::text = $1");
    expect(built.clauses.join(" ")).toContain("LOWER(agency.name) = LOWER($1)");
    expect(built.values).toEqual(["Acme Agency"]);
  });

  it("matches publisher from the coalesced Retreaver/campaign publisher id", () => {
    const built = sqlFor(new URLSearchParams("publisher=Ring%20Health"));
    expect(built.clauses.join(" ")).toContain("COALESCE(rc.publisher_id, camp.publisher_id)::text = $1");
    expect(built.clauses.join(" ")).toContain("LOWER(COALESCE(pub.name, ''))");
    expect(built.values).toEqual(["Ring Health"]);
  });

  it("uses a qualified disposition or a lead row for converted", () => {
    const converted = sqlFor(new URLSearchParams("converted=true"));
    const clause = converted.clauses.join(" ");
    expect(clause).toContain("app.dispositions qualified_d");
    expect(clause).toContain("qualified_d.outcome = ANY($1::text[])");
    expect(clause).toContain("app.leads converted_l");
    expect(converted.values).toEqual([["sold", "follow_up"]]);

    const notConverted = sqlFor(new URLSearchParams("converted=false"));
    expect(notConverted.clauses.join(" ")).toContain("NOT (");
  });

  it("computes buffer crossing from connected time and the campaign buffer", () => {
    const crossed = sqlFor(new URLSearchParams("buffer=crossed"));
    const crossedClause = crossed.clauses.join(" ");
    expect(crossedClause).toContain("EXTRACT(EPOCH FROM (COALESCE(c.ended_at, NOW()) - c.connected_at))");
    expect(crossedClause).toContain(">= COALESCE(camp.buffer_seconds, 30)");

    const notCrossed = sqlFor(new URLSearchParams("buffer=not_crossed"));
    expect(notCrossed.clauses.join(" ")).toContain("NOT (");
    expect(notCrossed.clauses.join(" ")).toContain(">= COALESCE(camp.buffer_seconds, 30)");
  });

  it("keeps the existing comma-separated state filter", () => {
    const built = sqlFor(new URLSearchParams("state=ended,missed"));
    expect(built.clauses).toContain("c.state::text = ANY($1::text[])");
    expect(built.values).toEqual([["ended", "missed"]]);
  });

  it("never interpolates a filter value into SQL", () => {
    const malicious = "x'); DROP TABLE app.calls; --";
    const built = sqlFor(new URLSearchParams(
      `campaign=${encodeURIComponent(malicious)}&agent=${encodeURIComponent(malicious)}` +
      `&account=${encodeURIComponent(malicious)}&publisher=${encodeURIComponent(malicious)}`,
    ));
    expect(built.clauses.join(" ")).not.toContain(malicious);
    expect(built.values).toEqual([malicious, malicious, malicious, malicious]);
  });
});

describe("Calls Hub tenant scope and sorting", () => {
  it("lets platform admins see all agencies", () => {
    const built = buildCallFilterSql({}, { viewer: "admin" });
    expect(built.clauses.join(" ")).not.toContain("c.agency_id =");
    expect(built.clauses.join(" ")).not.toContain("c.agent_id =");
  });

  it("scopes heads to their agency", () => {
    const built = buildCallFilterSql({}, { viewer: "head", agencyId: "agency-head" });
    expect(built.clauses).toContain("c.agency_id = $1");
    expect(built.values).toEqual(["agency-head"]);
  });

  it("forces plain agents to their own agent and ignores a forged agent_id", () => {
    const built = buildCallFilterSql(
      { agentId: "agent-victim" },
      { viewer: "agent", agentId: "agent-own" },
    );
    expect(built.clauses).toContain("c.agent_id = $1");
    expect(built.clauses.join(" ")).not.toContain("agent-victim");
    expect(built.values).toEqual(["agent-own"]);
  });

  it("fails closed when a scoped viewer has no required scope id", () => {
    expect(buildCallFilterSql({}, { viewer: "agent" }).clauses).toContain("1=0");
    expect(buildCallFilterSql({}, { viewer: "head" }).clauses).toContain("1=0");
  });

  it("allowlists sortBy to real calls columns", () => {
    expect(safeCallSortBy("started_at")).toBe("started_at");
    expect(safeCallSortBy("ended_at")).toBe("ended_at");
    expect(safeCallSortBy("started_at; DROP TABLE app.calls")).toBe("started_at");
    expect(safeCallOrderBy("state", "asc")).toBe("state ASC NULLS LAST, id ASC");
    expect(safeCallOrderBy("state", "asc", "limited")).toBe(
      "limited.state ASC NULLS LAST, limited.id ASC",
    );
    // The tiebreaker is mandatory: without it, rows that share the sort
    // column have no stable order and offset pagination can repeat a row.
    expect(safeCallOrderBy("started_at", "desc")).toBe(
      "started_at DESC NULLS LAST, id DESC",
    );
  });
});

describe("CallRepository.findManyFiltered", () => {
  it("uses one parameterised statement and never interpolates a malicious sort", async () => {
    await calls.findManyFiltered({
      filters: {
        campaign: "campaign-injection'); DROP TABLE app.calls; --",
        agent: "agent-injection'); DROP TABLE app.calls; --",
      },
      scope: { viewer: "admin" },
      sortBy: "started_at); DROP TABLE app.calls; --",
      order: "desc",
      pagination: { page: 2, limit: 10 },
    });

    expect(queryMock).toHaveBeenCalledTimes(1);
    const [sql, params] = queryMock.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).not.toContain("campaign-injection");
    expect(sql).not.toContain("agent-injection");
    expect(sql).not.toContain("DROP TABLE app.calls; --");
    expect(sql).toContain("ORDER BY started_at DESC NULLS LAST, id DESC");
    expect(sql).toContain("ORDER BY limited.started_at DESC NULLS LAST, limited.id DESC");
    expect(sql).toContain("LIMIT $3 OFFSET $4");
    expect(sql).toContain("campaign_name");
    expect(sql).toContain("agent_name");
    expect(sql).toContain("account_name");
    expect(sql).toContain("publisher_name");
    expect(sql).toContain("AS converted");
    expect(sql).toContain("AS buffer_crossed");
    expect(sql).toContain("AS connected_seconds");
    expect(params).toEqual([
      "campaign-injection'); DROP TABLE app.calls; --",
      "agent-injection'); DROP TABLE app.calls; --",
      10,
      10,
    ]);
  });

  it("normalizes a ten-digit caller search to the same E.164 digits as stored escrow", () => {
    const tenDigit = callerSearchQuery("555-123-4567");
    const e164 = callerSearchQuery("+1 (555) 123-4567");
    expect(tenDigit).toEqual(e164);
    expect(tenDigit?.mode).toBe("exact");
  });
});

describe("caller search backfill", () => {
  it("decrypts escrow once, writes HMAC/last4 in one batch, and is safe to re-run", async () => {
    const encrypted = encryptSecret("+15551234567");
    queryMock
      .mockResolvedValueOnce([{ id: "call-1", caller_number_encrypted: encrypted }] as never)
      .mockResolvedValueOnce([{ id: "call-1" }] as never);

    await expect(calls.backfillCallerSearchColumns(10)).resolves.toBe(1);
    const updateCall = queryMock.mock.calls[1] as unknown as [string, unknown[]];
    expect(updateCall[0]).toContain("caller_number_hash = x.hash");
    expect(updateCall[0]).toContain("caller_number_last4 = x.last4");
    const payload = JSON.parse(updateCall[1][0] as string) as Array<{ id: string; hash: string; last4: string }>;
    expect(payload).toHaveLength(1);
    expect(payload[0].hash).toMatch(/^[a-f0-9]{64}$/);
    expect(payload[0].last4).toBe("4567");
    expect(JSON.stringify(updateCall[1])).not.toContain("+15551234567");

    queryMock.mockResolvedValueOnce([]);
    await expect(calls.backfillCallerSearchColumns(10)).resolves.toBe(0);
  });

  it("never runs the backfill on the request path", async () => {
    queryMock.mockResolvedValue([]);
    await calls.findManyFiltered({ scope: { viewer: "admin" }, pagination: { page: 1, limit: 10 } });
    const sql = (queryMock.mock.calls[0] as unknown as [string, unknown[]])[0];
    expect(sql).not.toContain("caller_number_encrypted IS NOT NULL");
  });
});
