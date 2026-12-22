import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.hoisted(() => vi.fn());
const queryOneMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: queryOneMock,
}));

import { leadStatusForOutcome } from "@/server/constants";
import {
  LEADERBOARD_BASIS,
  buildClosedSaleAnnouncement,
  firstNameOnly,
  formatClosedSaleAnnouncement,
  isCarrier,
  isPolicyType,
  sortLeaderboard,
  type LeaderboardEntry,
} from "@/domain/closed-sale";
import {
  CLOSED_SALE_FEED_TOPIC,
  listClosedSaleFeed,
  listClosedSaleLeaderboard,
  noticeIdForSale,
  recordClosedSale,
} from "./closed-sales";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SALE_ID = "11111111-1111-4111-8111-111111111111";

function saleRow(overrides: Record<string, unknown> = {}) {
  return {
    id: SALE_ID,
    agency_id: "agency-1",
    agent_id: "agent-1",
    lead_id: null,
    call_id: null,
    disposition_id: null,
    source: "admin_entry",
    policy_type: "FE",
    carrier: "AP",
    sale_recorded_at: "2026-12-22T10:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  queryMock.mockReset();
  queryOneMock.mockReset();
});

describe("Closed Sale contract", () => {
  it("maps the existing sold disposition explicitly to converted", () => {
    expect(leadStatusForOutcome("sold")).toBe("converted");
  });

  it("renders exactly 'John closed an FE policy with AP'", () => {
    const built = buildClosedSaleAnnouncement("John Smith", "FE", "AP");
    expect(built.announcement).toBe("John closed an FE policy with AP");
    expect(built).toEqual({
      first_name: "John",
      policy_type: "FE",
      carrier: "AP",
      announcement: "John closed an FE policy with AP",
    });
    expect(
      formatClosedSaleAnnouncement({ first_name: "John", policy_type: "FE", carrier: "AP" }),
    ).toBe("John closed an FE policy with AP");
    expect(
      formatClosedSaleAnnouncement({ first_name: "Abdul", policy_type: "TERM", carrier: "MOO" }),
    ).toBe("Abdul closed a TERM policy with MOO");
    expect(
      formatClosedSaleAnnouncement({ first_name: "John", policy_type: "IUL", carrier: "ETHOS" }),
    ).toBe("John closed an IUL policy with ETHOS");
  });

  it("uses first name only and rejects unknown policy types / carriers", () => {
    expect(firstNameOnly("  John Q. Public ")).toBe("John");
    expect(firstNameOnly("O'Brien")).toBe("O'Brien");
    expect(isPolicyType("FE")).toBe(true);
    expect(isPolicyType("FINAL_EXPENSE")).toBe(false);
    expect(isCarrier("AP")).toBe(true);
    expect(isCarrier("Acme Insurance")).toBe(false);
  });
});

describe("recordClosedSale", () => {
  it("writes an exactly-once outbox notice carrying only the three fields", async () => {
    queryOneMock.mockResolvedValueOnce(saleRow());
    queryMock.mockResolvedValue([]);

    const result = await recordClosedSale({
      agencyId: "agency-1",
      agentId: "agent-1",
      agentName: "John Smith",
      showcaseOptIn: false,
      source: "admin_entry",
      policyType: "FE",
      carrier: "AP",
    });

    expect(result.announcement.announcement).toBe("John closed an FE policy with AP");

    const outboxCall = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO app.outbox"),
    );
    expect(outboxCall).toBeTruthy();
    const [sql, params] = outboxCall as [string, unknown[]];
    expect(sql).toContain("ON CONFLICT (id) DO NOTHING");
    expect(String(params[0])).toMatch(UUID_RE);
    expect(params[0]).toBe(noticeIdForSale(SALE_ID));
    expect(params[1]).toBe(CLOSED_SALE_FEED_TOPIC);
    const payload = JSON.parse(String(params[2])) as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(["carrier", "first_name", "policy_type"]);
    expect(payload).toEqual({ first_name: "John", policy_type: "FE", carrier: "AP" });
    expect(String(params[2])).not.toMatch(/recorded_at|premium|phone|note|agency/i);
  });

  it("never mirrors into the public projection unless the agent opted in", async () => {
    queryOneMock.mockResolvedValueOnce(saleRow());
    queryMock.mockResolvedValue([]);

    await recordClosedSale({
      agencyId: "agency-1",
      agentId: "agent-1",
      agentName: "John Smith",
      showcaseOptIn: false,
      source: "admin_entry",
      policyType: "FE",
      carrier: "AP",
    });

    expect(queryMock.mock.calls.some(([sql]) => String(sql).includes("app.showcase_social_proof"))).toBe(false);
  });

  it("is idempotent: the same sale produces the same deterministic notice id (valid UUID)", async () => {
    queryOneMock.mockResolvedValue(saleRow());
    queryMock.mockResolvedValue([]);
    const input = {
      agencyId: "agency-1",
      agentId: "agent-1",
      agentName: "John Smith",
      showcaseOptIn: false,
      source: "admin_entry" as const,
      policyType: "FE" as const,
      carrier: "AP" as const,
    };
    await recordClosedSale(input);
    await recordClosedSale(input);

    const ids = queryMock.mock.calls
      .filter(([sql]) => String(sql).includes("INSERT INTO app.outbox"))
      .map(([, params]) => (params as unknown[])[0]);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    expect(String(ids[0])).toMatch(UUID_RE);
    expect(noticeIdForSale(SALE_ID)).not.toBe(noticeIdForSale("22222222-2222-4222-8222-222222222222"));
  });

  it("rejects unknown policy type / carrier", async () => {
    await expect(
      recordClosedSale({
        agencyId: "agency-1",
        agentId: "agent-1",
        agentName: "John",
        showcaseOptIn: false,
        source: "admin_entry",
        policyType: "BOGUS",
        carrier: "AP",
      }),
    ).rejects.toThrow("Unknown policy type");
    expect(queryOneMock).not.toHaveBeenCalled();
  });
});

describe("leaderboard", () => {
  it("ranks by count, breaks ties by name, and never returns a timestamp", async () => {
    queryMock.mockResolvedValue([
      { agent_id: "id-b", name: "Zoe Smith", closed_count: 2 },
      { agent_id: "id-a", name: "Amy Jones", closed_count: 2 },
      { agent_id: "id-c", name: "Bob Lee", closed_count: 5 },
    ]);
    const first = await listClosedSaleLeaderboard();
    expect(first.map((r) => [r.name, r.closed_count])).toEqual([
      ["Bob", 5],
      ["Amy", 2],
      ["Zoe", 2],
    ]);
    for (const row of first) {
      expect(Object.keys(row).sort()).toEqual(["agent_id", "closed_count", "name"]);
    }
    expect(JSON.stringify(first)).not.toMatch(/recorded_at|occurred_at|created_at|timestamp|2026/);

    // Stable across reloads: same inputs → identical order.
    queryMock.mockResolvedValue([
      { agent_id: "id-b", name: "Zoe Smith", closed_count: 2 },
      { agent_id: "id-a", name: "Amy Jones", closed_count: 2 },
      { agent_id: "id-c", name: "Bob Lee", closed_count: 5 },
    ]);
    expect(await listClosedSaleLeaderboard()).toEqual(first);

    const sql = String(queryMock.mock.calls[0][0]);
    expect(sql).toContain("app.closed_sales");
    expect(sql).not.toContain("showcase_sales");
    expect(LEADERBOARD_BASIS.toLowerCase()).toContain("count");
  });

  it("pure comparer is deterministic including same-name agents", () => {
    const entries: LeaderboardEntry[] = [
      { agent_id: "b", name: "Sam", closed_count: 1 },
      { agent_id: "a", name: "Sam", closed_count: 1 },
      { agent_id: "c", name: "Alex", closed_count: 1 },
    ];
    expect(sortLeaderboard(entries).map((e) => e.agent_id)).toEqual(["c", "a", "b"]);
  });
});

describe("feed", () => {
  it("returns id + three-field announcement only (no timestamp)", async () => {
    queryMock.mockResolvedValueOnce([
      {
        id: "n-1",
        occurred_at: "2026-12-22T10:00:00.000Z",
        payload: { first_name: "John", policy_type: "FE", carrier: "AP" },
      },
      { id: "n-2", occurred_at: "2026-12-22T10:01:00.000Z", payload: { first_name: "Bad", policy_type: "NOPE", carrier: "AP" } },
    ]);
    const feed = await listClosedSaleFeed(10);
    expect(feed).toEqual([{ id: "n-1", announcement: "John closed an FE policy with AP" }]);
    expect(Object.keys(feed[0]).sort()).toEqual(["announcement", "id"]);
    expect(JSON.stringify(feed)).not.toContain("occurred_at");
  });
});
