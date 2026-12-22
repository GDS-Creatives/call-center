import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.hoisted(() => vi.fn());
const queryOneMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: queryOneMock,
}));

import { buildAnnouncementFromRecord } from "@/domain/closed-sale";
import { createClosedSaleSchema, createShowcaseAgentSchema, createShowcaseSaleSchema } from "@/server/validate";
import {
  createShowcaseAgent,
  createShowcaseSale,
  listPublicSocialProof,
  noticeIdForSale,
  removeShowcaseSale,
  setAgentShowcaseOptIn,
} from "./closed-sales";

const SALE_ID = "33333333-3333-4333-8333-333333333333";
const AGENT_ID = "44444444-4444-4444-8444-444444444444";
const PERSONA_ID = "55555555-5555-4555-8555-555555555555";

beforeEach(() => {
  queryMock.mockReset();
  queryOneMock.mockReset();
});

describe("three-field formatter (F7 security boundary)", () => {
  it("ignores every other field: phone, full name, notes, premium and timestamp never appear", () => {
    const leadLike = {
      first_name: "John Smith",
      full_name: "John Smith",
      phone: "+1 555 123 4567",
      email: "john.smith@example.com",
      notes: "Call back after 5pm — lead at 123 Main Street",
      policy_type: "FE",
      carrier: "AP",
      annual_premium_cents: 1_200_000,
      sale_recorded_at: "2026-12-22T10:11:12.000Z",
      agency_name: "Secret Agency LLC",
    };
    const line = buildAnnouncementFromRecord(leadLike);
    expect(line).toBe("John closed an FE policy with AP");
    expect(line).not.toMatch(/Smith|555|4567|call back|Main Street|12000|2026|Secret/i);
  });

  it("returns null for invalid / missing fields", () => {
    expect(buildAnnouncementFromRecord({ first_name: "John", policy_type: "FE" })).toBeNull();
    expect(buildAnnouncementFromRecord({ first_name: "John", policy_type: "BOGUS", carrier: "AP" })).toBeNull();
    expect(buildAnnouncementFromRecord({ first_name: "   ", policy_type: "FE", carrier: "AP" })).toBeNull();
  });
});

describe("showcase input is structured — no free text", () => {
  it("rejects any extra free-text key on showcase sale, agent and closed sale payloads", () => {
    const base = { showcase_agent_id: PERSONA_ID, policy_type: "FE", carrier: "AP" };
    expect(createShowcaseSaleSchema.safeParse(base).success).toBe(true);
    expect(createShowcaseSaleSchema.safeParse({ ...base, announcement: "Buy now!!!" }).success).toBe(false);
    expect(createShowcaseSaleSchema.safeParse({ ...base, headline: "Free money" }).success).toBe(false);

    expect(createShowcaseAgentSchema.safeParse({ first_name: "Jordan" }).success).toBe(true);
    expect(createShowcaseAgentSchema.safeParse({ first_name: "Jordan", bio: "arbitrary text" }).success).toBe(false);

    const closed = { agent_id: AGENT_ID, policy_type: "FE", carrier: "AP" };
    expect(createClosedSaleSchema.safeParse(closed).success).toBe(true);
    expect(createClosedSaleSchema.safeParse({ ...closed, notes: "free text" }).success).toBe(false);
  });
});

describe("admin showcase sale", () => {
  it("is stored in showcase_sales (not closed_sales) and renders via the shared formatter", async () => {
    queryOneMock
      .mockResolvedValueOnce({ first_name: "Jordan Taylor" })
      .mockResolvedValueOnce({ id: SALE_ID, policy_type: "FE", carrier: "AP" });
    queryMock.mockResolvedValue([]);

    const result = await createShowcaseSale({
      showcaseAgentId: PERSONA_ID,
      policyType: "FE",
      carrier: "AP",
    });

    expect(result.announcement.announcement).toBe("Jordan closed an FE policy with AP");
    const insertSqls = queryOneMock.mock.calls.map(([sql]) => String(sql));
    expect(insertSqls.some((sql) => sql.includes("INSERT INTO app.showcase_sales"))).toBe(true);
    expect(insertSqls.every((sql) => !sql.includes("INSERT INTO app.closed_sales"))).toBe(true);
    expect(queryMock.mock.calls.every(([sql]) => !String(sql).includes("app.closed_sales"))).toBe(true);
  });

  it("requires exactly one structured agent", async () => {
    await expect(
      createShowcaseSale({ policyType: "FE", carrier: "AP" }),
    ).rejects.toThrow("Pick exactly one agent");
    await expect(
      createShowcaseSale({ agentId: AGENT_ID, showcaseAgentId: PERSONA_ID, policyType: "FE", carrier: "AP" }),
    ).rejects.toThrow("Pick exactly one agent");
  });

  it("does not project a real agent publicly unless they opted in", async () => {
    queryOneMock
      .mockResolvedValueOnce({ id: AGENT_ID, agency_id: "agency-1", name: "Alex Smith", showcase_opt_in: false })
      .mockResolvedValueOnce({ id: SALE_ID, policy_type: "TERM", carrier: "MOO" });
    queryMock.mockResolvedValue([]);

    await createShowcaseSale({ agentId: AGENT_ID, policyType: "TERM", carrier: "MOO" });
    expect(queryMock.mock.calls.some(([sql]) => String(sql).includes("app.showcase_social_proof"))).toBe(false);
  });

  it("projects a real agent who opted in", async () => {
    queryOneMock
      .mockResolvedValueOnce({ id: AGENT_ID, agency_id: "agency-1", name: "Alex Smith", showcase_opt_in: true })
      .mockResolvedValueOnce({ id: SALE_ID, policy_type: "TERM", carrier: "MOO" });
    queryMock.mockResolvedValue([]);

    await createShowcaseSale({ agentId: AGENT_ID, policyType: "TERM", carrier: "MOO" });
    const projection = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO app.showcase_social_proof"),
    );
    expect(projection).toBeTruthy();
    expect((projection as [string, unknown[]])[1]).toEqual([
      "showcase_sale",
      SALE_ID,
      "Alex",
      "TERM",
      "MOO",
      true,
    ]);
  });
});

describe("public projection", () => {
  it("reads ONLY active + opted-in rows and returns announcements only", async () => {
    queryMock.mockResolvedValueOnce([
      { first_name: "Jordan", policy_type: "FE", carrier: "AP", updated_at: "2026-12-22T10:00:00.000Z" },
      { first_name: "Bad", policy_type: "NOPE", carrier: "AP" },
    ]);
    const rows = await listPublicSocialProof();
    expect(rows).toEqual([{ announcement: "Jordan closed an FE policy with AP" }]);
    expect(Object.keys(rows[0])).toEqual(["announcement"]);
    expect(JSON.stringify(rows)).not.toMatch(/updated_at|2026/);
    const sql = String(queryMock.mock.calls[0][0]);
    expect(sql).toContain("active = true");
    expect(sql).toContain("opt_in = true");
    expect(sql).not.toContain("app.leads");
    expect(sql).not.toContain("app.wallet_entries");
  });

  it("opting out removes the agent's projection rows (public + agent portal)", async () => {
    queryMock
      .mockResolvedValueOnce([]) // UPDATE app.agents
      .mockResolvedValueOnce([]) // DELETE app.showcase_social_proof
      .mockResolvedValueOnce([{ id: SALE_ID }]); // SELECT sale ids
    queryMock.mockResolvedValue([]);

    await setAgentShowcaseOptIn(AGENT_ID, false);

    const sqls = queryMock.mock.calls.map(([sql]) => String(sql));
    expect(sqls.some((s) => s.includes("UPDATE app.agents") && s.includes("showcase_opt_in"))).toBe(true);
    expect(sqls.some((s) => s.includes("DELETE FROM app.showcase_social_proof p"))).toBe(true);
    const outboxDeletes = queryMock.mock.calls.filter(([sql]) => String(sql).includes("DELETE FROM app.outbox"));
    expect(outboxDeletes.some(([, params]) => (params as unknown[])[0] === noticeIdForSale(SALE_ID))).toBe(true);
  });

  it("removing a showcase sale stops it appearing immediately", async () => {
    queryMock.mockResolvedValue([]);
    await removeShowcaseSale(SALE_ID);
    const sqls = queryMock.mock.calls.map(([sql]) => String(sql));
    expect(sqls.some((s) => s.includes("UPDATE app.showcase_sales SET active = false"))).toBe(true);
    expect(sqls.some((s) => s.includes("DELETE FROM app.showcase_social_proof"))).toBe(true);
    const outboxDelete = queryMock.mock.calls.find(([sql]) => String(sql).includes("DELETE FROM app.outbox"));
    expect((outboxDelete as [string, unknown[]])[1][0]).toBe(noticeIdForSale(SALE_ID));
  });
});

describe("showcase agents", () => {
  it("sanitises the structured first/last name and rejects digit-only names", async () => {
    queryOneMock.mockResolvedValueOnce({ id: PERSONA_ID, first_name: "Jordan", last_name: "Taylor", active: true });
    await createShowcaseAgent({ firstName: "  Jordan  Taylor ", lastName: "Taylor!!", createdBy: null });
    expect(queryOneMock).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO app.showcase_agents"),
      ["Jordan", "Taylor", null],
    );
    await expect(createShowcaseAgent({ firstName: "12345" })).rejects.toThrow("First name is required");
  });
});
