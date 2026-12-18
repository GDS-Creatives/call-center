import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const queryOneMock = vi.fn<(sql: string, params?: unknown[]) => any>();
const queryMock = vi.fn<(sql: string, params?: unknown[]) => any>(async () => [
  { npa: "305", state: "FL" },
  { npa: "312", state: "IL" },
  { npa: "214", state: "TX" },
]);

vi.mock("@/server/db", () => ({
  queryOne: (sql: string, params?: unknown[]) => queryOneMock(sql, params),
  query: (sql: string, params?: unknown[]) => queryMock(sql, params),
}));

const findRoutableAgencyIdsMock = vi.hoisted(
  () => vi.fn(async (..._args: unknown[]): Promise<string[] | undefined> => undefined),
);

vi.mock("@/server/repositories/campaign-assignments", () => ({
  findRoutableAgencyIds: (...args: unknown[]) => findRoutableAgencyIdsMock(...args),
}));

const { evaluatePing, callerStateFromNumber, resolveNpaState } = await import("./ping-evaluator");

const activeCampaign = {
  campaign_id: "camp-1",
  agency_id: "agency-1",
  status: "active",
  target_states: ["IL", "TX"],
};

describe("callerStateFromNumber", () => {
  it("extracts NPA from US numbers", () => {
    expect(callerStateFromNumber("+13125551234")).toBe("312");
    expect(callerStateFromNumber("+12145551234")).toBe("214");
    expect(callerStateFromNumber("(847) 555-1234")).toBe("847");
  });

  it("returns null for unparseable / international numbers", () => {
    expect(callerStateFromNumber(null)).toBeNull();
    expect(callerStateFromNumber("+442071234567")).toBeNull();
    expect(callerStateFromNumber("anonymous")).toBeNull();
  });
});

describe("evaluatePing", () => {
  beforeEach(() => {
    queryOneMock.mockReset();
  });

  it("rejects unknown DID with unknown_campaign", async () => {
    queryOneMock.mockResolvedValueOnce(null);
    const result = await evaluatePing({ did: "+15550000000", caller: "+13125551234" });
    // The agency id is null only when the campaign itself was never
    // resolved — a rejection with a known campaign carries its agency, so
    // the evidence row is visible to an agency-scoped reader.
    expect(result).toEqual({
      decision: "reject",
      reason: "unknown_campaign",
      state: null,
      campaignId: null,
      agencyId: null,
    });
  });

  it("keeps the campaign's agency on a rejection", async () => {
    queryOneMock.mockResolvedValueOnce({ ...activeCampaign, status: "paused" });
    const result = await evaluatePing({ did: "+15550000000", caller: "+13125551234" });
    expect(result).toMatchObject({
      decision: "reject",
      reason: "campaign_paused",
      agencyId: "agency-1",
    });
  });

  it("rejects paused campaign with campaign_paused", async () => {
    queryOneMock.mockResolvedValueOnce({ ...activeCampaign, status: "paused" });
    const result = await evaluatePing({ did: "+15550000000", caller: "+13125551234" });
    expect(result.decision).toBe("reject");
    if (result.decision === "reject") expect(result.reason).toBe("campaign_paused");
  });

  it("rejects state mismatch with state_mismatch + caller state", async () => {
    queryOneMock.mockResolvedValueOnce(activeCampaign);
    const result = await evaluatePing({ did: "+15550000000", caller: "+13055551234" });
    expect(result).toMatchObject({ decision: "reject", reason: "state_mismatch", state: "FL" });
    expect(queryOneMock).toHaveBeenCalledTimes(1); // no agent query runs
  });

  it("rejects when caller state is unknowable and campaign restricts states", async () => {
    queryOneMock.mockResolvedValueOnce(activeCampaign);
    const result = await evaluatePing({ did: "+15550000000", caller: "anonymous" });
    expect(result.decision).toBe("reject");
    if (result.decision === "reject") expect(result.reason).toBe("state_mismatch");
  });

  it("rejects with no_agent_available when no matching agent", async () => {
    queryOneMock
      .mockResolvedValueOnce(activeCampaign)
      .mockResolvedValueOnce(null);
    const result = await evaluatePing({ did: "+15550000000", caller: "+13125551234" });
    expect(result).toMatchObject({ decision: "reject", reason: "no_agent_available", state: "IL" });
  });

  it("accepts when state matches and an agent is available", async () => {
    queryOneMock
      .mockResolvedValueOnce(activeCampaign)
      .mockResolvedValueOnce({ id: "agent-9" });
    const result = await evaluatePing({ did: "+15550000000", caller: "+13125551234" });
    expect(result).toEqual({
      decision: "accept",
      state: "IL",
      campaignId: "camp-1",
      agencyId: "agency-1",
      agentId: "agent-9",
    });
  });

  it("accepts any state when campaign has no state restriction", async () => {
    queryOneMock
      .mockResolvedValueOnce({ ...activeCampaign, campaign_id: "camp-2", target_states: [] })
      .mockResolvedValueOnce({ id: "agent-5" });
    const result = await evaluatePing({ did: "+15550000001", caller: "anonymous" });
    expect(result.decision).toBe("accept");
  });

  it("passes the campaign id to the agent query with an is_live gate (P1.2)", async () => {
    queryOneMock
      .mockResolvedValueOnce(activeCampaign)
      .mockResolvedValueOnce({ id: "agent-9" });
    await evaluatePing({ did: "+15550000000", caller: "+13125551234" });
    expect(queryOneMock).toHaveBeenCalledTimes(2);
    const [sql, params] = queryOneMock.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain("agent_campaign_selections");
    expect(sql).toContain("is_live = true");
    // legacy-open fallback: campaigns nobody selected stay open
    expect(sql).toContain("NOT EXISTS (SELECT 1 FROM app.agent_campaign_selections");
    expect(params).toContain("camp-1");
  });

  it("rejects with no_agent_available when no agent is live for that campaign", async () => {
    queryOneMock
      .mockResolvedValueOnce(activeCampaign)
      .mockResolvedValueOnce(null); // DB found no live+available agent
    const result = await evaluatePing({ did: "+15550000000", caller: "+13125551234" });
    expect(result).toMatchObject({ decision: "reject", reason: "no_agent_available", state: "IL" });
    const [sql, params] = queryOneMock.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain("agent_campaign_selections");
    expect(params).toContain("camp-1");
  });

  it("funds the wallet gate from the agent's single pot (Phase D2)", async () => {
    queryOneMock
      .mockResolvedValueOnce(activeCampaign)
      .mockResolvedValueOnce({ id: "agent-9" });
    await evaluatePing({ did: "+15550000000", caller: "+13125551234" });
    const [sql] = queryOneMock.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain("app.wallet_entries");
    // The retired pool tables must not come back in the funding gate.
    expect(sql).not.toContain("agency_wallet_allocations");
    expect(sql).not.toContain("agency_wallets");
  });

  it("includes the postpaid bypass so postpaid agents ping routable (routeCall parity)", async () => {
    queryOneMock
      .mockResolvedValueOnce(activeCampaign)
      .mockResolvedValueOnce({ id: "agent-9" });
    await evaluatePing({ did: "+15550000000", caller: "+13125551234" });
    const [sql] = queryOneMock.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain("postpaid_bypass");
  });

  it("widens the agent search to assigned agencies (agent-only assignments ping)", async () => {
    findRoutableAgencyIdsMock.mockResolvedValueOnce(["agency-1", "agency-9"]);
    queryOneMock
      .mockResolvedValueOnce({ ...activeCampaign, target_states: [] })
      .mockResolvedValueOnce({ id: "agent-9" });
    const result = await evaluatePing({ did: "+15550000000", caller: "anonymous" });
    expect(result).toMatchObject({ decision: "accept", agentId: "agent-9" });
    const [, params] = queryOneMock.mock.calls[1] as [string, unknown[]];
    expect(params[0]).toEqual(expect.arrayContaining(["agency-1", "agency-9"]));
  });

  it("searches platform-wide (NULL agency filter) for open campaigns", async () => {
    findRoutableAgencyIdsMock.mockResolvedValueOnce(undefined);
    queryOneMock
      .mockResolvedValueOnce({ ...activeCampaign, target_states: [] })
      .mockResolvedValueOnce({ id: "agent-9" });
    const result = await evaluatePing({ did: "+15550000000", caller: "anonymous" });
    expect(result).toMatchObject({ decision: "accept", agentId: "agent-9" });
    const [sql, params] = queryOneMock.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain("$1::uuid[] IS NULL");
    expect(params[0]).toBeNull();
  });

  describe("D8 funding-lock fail-open", () => {
    const originalFundingLockEnforcement = process.env.FUNDING_LOCK_ENFORCEMENT;
    let warnSpy: ReturnType<typeof vi.spyOn> | undefined;

    beforeEach(() => {
      process.env.FUNDING_LOCK_ENFORCEMENT = "false";
    });

    afterEach(() => {
      if (originalFundingLockEnforcement === undefined) {
        delete process.env.FUNDING_LOCK_ENFORCEMENT;
      } else {
        process.env.FUNDING_LOCK_ENFORCEMENT = originalFundingLockEnforcement;
      }
      warnSpy?.mockRestore();
      warnSpy = undefined;
    });

    it("does not build the D8 lock SQL when enforcement is off", async () => {
      queryOneMock
        .mockResolvedValueOnce(activeCampaign)
        .mockResolvedValueOnce({ id: "agent-9" });

      const result = await evaluatePing({ did: "+15550000000", caller: "+13125551234" });

      expect(result).toMatchObject({ decision: "accept", agentId: "agent-9" });
      const [sql] = queryOneMock.mock.calls[1] as [string, unknown[]];
      expect(sql).not.toContain("app.agent_last_funding_at");
    });

    it("retries without the lock after any non-migration D8 read error", async () => {
      process.env.FUNDING_LOCK_ENFORCEMENT = "true";
      queryOneMock.mockImplementation(async (sql: string) => {
        if (sql.includes("FROM app.phone_numbers")) return activeCampaign;
        if (sql.includes("app.agent_last_funding_at")) {
          const error = new Error("connection terminated");
          (error as { code?: string }).code = "08006";
          throw error;
        }
        return { id: "agent-9" };
      });
      warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

      const result = await evaluatePing({ did: "+15550000000", caller: "+13125551234" });

      expect(result).toMatchObject({ decision: "accept", agentId: "agent-9" });
      expect(queryOneMock).toHaveBeenCalledTimes(3);
      const lockedSql = queryOneMock.mock.calls[1][0] as string;
      const fallbackSql = queryOneMock.mock.calls[2][0] as string;
      expect(lockedSql).toContain("app.agent_last_funding_at");
      expect(fallbackSql).not.toContain("app.agent_last_funding_at");
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("funding lock"));
    });
  });
});

describe("resolveNpaState", () => {
  it("serves from the in-memory cache", async () => {
    expect(await resolveNpaState("312")).toBe("IL");
    expect(await resolveNpaState("305")).toBe("FL");
    expect(await resolveNpaState("000")).toBeNull();
  });
});
