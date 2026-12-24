import { describe, it, expect, vi, beforeEach } from "vitest";

const queryMock = vi.fn<(sql: string, params?: unknown[]) => Promise<unknown[]>>();

vi.mock("@/server/db", () => ({
  query: (sql: string, params?: unknown[]) => queryMock(sql, params),
  queryOne: vi.fn(),
}));

const { campaigns } = await import("./campaigns");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("CampaignRepository.findManyWithBid visibleTo", () => {
  it("filters hidden exclusives in SQL before LIMIT/OFFSET so pagination totals match", async () => {
    queryMock.mockResolvedValueOnce([{ count: "8" }]); // count query
    queryMock.mockResolvedValueOnce([]); // rows query

    const result = await campaigns.findManyWithBid({
      status: "active",
      limit: 10,
      offset: 10,
      visibleTo: { agencyId: "agency-1", agentId: "agent-1" },
    });

    expect(result.total).toBe(8);
    expect(queryMock).toHaveBeenCalledTimes(2);

    const [countSql, countParams] = queryMock.mock.calls[0] as [string, unknown[]];
    const [rowsSql, rowsParams] = queryMock.mock.calls[1] as [string, unknown[]];

    for (const sql of [countSql, rowsSql]) {
      expect(sql).toContain("NOT (c.is_exclusive = true OR c.visibility = 'exclusive')");
      expect(sql).toContain("FROM app.campaign_assignments ca");
      expect(sql).toContain("ca.agency_id =");
      expect(sql).toContain("ca.agent_id =");
      // c.status = $1, visibleTo agency = $2, agent = $3
      expect(sql).toContain("$1");
      expect(sql).toContain("$2::uuid");
      expect(sql).toContain("$3::uuid");
    }
    expect(countSql).not.toContain("LIMIT");
    expect(rowsSql).toContain("LIMIT $4 OFFSET $5");
    expect(countParams).toEqual(["active", "agency-1", "agent-1"]);
    expect(rowsParams).toEqual(["active", "agency-1", "agent-1", 10, 10]);
  });

  it("passes NULLs when the viewer has no agency/agent context (only unassigned-safe rows return)", async () => {
    queryMock.mockResolvedValueOnce([{ count: "0" }]);
    queryMock.mockResolvedValueOnce([]);

    await campaigns.findManyWithBid({
      status: "active",
      limit: 10,
      offset: 0,
      visibleTo: { agencyId: null, agentId: null },
    });

    const [, params] = queryMock.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual(["active", null, null]);
  });

  it("leaves the SQL unchanged when no visibility rule is requested (admin lists)", async () => {
    queryMock.mockResolvedValueOnce([{ count: "0" }]);
    queryMock.mockResolvedValueOnce([]);

    await campaigns.findManyWithBid({ status: "active", limit: 10, offset: 0 });

    const [countSql] = queryMock.mock.calls[0] as [string, unknown[]];
    expect(countSql).not.toContain("is_exclusive");
    expect(countSql).not.toContain("campaign_assignments");
  });
});
