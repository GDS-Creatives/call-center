import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const agenciesCreateMock = vi.hoisted(() => vi.fn());
const getBooleanMock = vi.hoisted(() => vi.fn(async () => true));
const findAgentMock = vi.hoisted(() => vi.fn());
const findUserAgentMock = vi.hoisted(() => vi.fn());
const clientQueryMock = vi.hoisted(() =>
  vi.fn<(sql: string, params?: unknown[]) => Promise<{ rows: Array<{ id?: string; one?: number }> }>>(
    async () => ({ rows: [] }),
  ),
);
const dbQueryMock = vi.hoisted(() =>
  vi.fn<(sql: string, params?: unknown[]) => Promise<Array<{ one?: number }>>>(async () => []),
);

vi.mock("@/server/repositories", () => ({
  agencies: { create: agenciesCreateMock },
  agents: { findByMembershipId: findAgentMock, findByUserId: findUserAgentMock },
  systemSettings: { getBoolean: getBooleanMock },
  recruitmentInvites: { create: vi.fn(async () => ({ id: "inv-1" })) },
}));

vi.mock("@/server/email", () => ({
  sendEmail: vi.fn(async () => ({})),
}));

vi.mock("@/server/db", () => ({
  transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) =>
    fn({ query: clientQueryMock }),
  ),
  query: dbQueryMock,
}));

let agentCtx: { user: { id: string; role: string }; agencyId: string | null; membership: { id: string } | undefined };

vi.mock("@/server/api-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/api-utils")>();
  return {
    ...actual,
    apiHandler: (handler: (req: Request, ctx: unknown) => Promise<Response>) => {
      return (req: Request, ctx: unknown) => handler(req, { ...(ctx as object), ...agentCtx });
    },
  };
});

const route = await import("./route");

function req(body: unknown) {
  return new Request("http://x/api/v1/agencies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
const ctx = { params: Promise.resolve({}) };

beforeEach(() => {
  vi.clearAllMocks();
  getBooleanMock.mockResolvedValue(true);
  findAgentMock.mockResolvedValue({ id: "agent-1", approval_status: "approved" });
  findUserAgentMock.mockResolvedValue(null);
  clientQueryMock.mockResolvedValue({ rows: [] });
  dbQueryMock.mockResolvedValue([]);
  agenciesCreateMock.mockResolvedValue({ id: "agency-2", name: "New Co", slug: "new-co" });
  agentCtx = {
    user: { id: "u-1", role: "agent" },
    agencyId: "agency-1",
    membership: { id: "m-1" },
  };
});

describe("POST /api/v1/agencies leave-and-create (Phase 3, point 6)", () => {
  it("blocks active members without explicit leave confirmation", async () => {
    const res = await route.POST(req({ name: "New Co", slug: "new-co" }), ctx);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message?: string };
    expect(body.message).toContain("LEAVE_REQUIRED");
    expect(agenciesCreateMock).not.toHaveBeenCalled();
  });

  it("moves the membership on explicit leave-and-create", async () => {
    const res = await route.POST(req({ name: "New Co", slug: "new-co", leaveAgency: true }), ctx);
    expect(res.status).toBe(201);
    expect(agenciesCreateMock).toHaveBeenCalledWith({ name: "New Co", slug: "new-co" }, expect.anything());
    const sqls = clientQueryMock.mock.calls.map((c) => c[0]);
    expect(sqls.some((s) => s.includes("UPDATE app.memberships SET agency_id"))).toBe(true);
    expect(sqls.some((s) => s.includes('UPDATE "user" SET role'))).toBe(true);
  });

  it("moves the agent row with the membership (no stale agency)", async () => {
    // Regression: the membership moved but agents.agency_id stayed behind,
    // so the agent's own detail 404d and take-calls stuck on Loading forever.
    const res = await route.POST(req({ name: "New Co", slug: "new-co", leaveAgency: true }), ctx);
    expect(res.status).toBe(201);
    const calls = clientQueryMock.mock.calls as unknown as [string, unknown[]][];
    const move = calls.find(([sql]) => sql.includes("UPDATE app.agents SET agency_id"));
    expect(move).toBeTruthy();
    expect(move![1]).toContain("agency-2");
  });

  it("refuses to strand an agency the user heads", async () => {
    dbQueryMock.mockResolvedValue([{ one: 1 }]);
    const res = await route.POST(req({ name: "New Co", slug: "new-co", leaveAgency: true }), ctx);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message?: string };
    expect(body.message).toContain("transfer headship");
    expect(agenciesCreateMock).not.toHaveBeenCalled();
  });

  it("creates a head membership for accounts with none", async () => {
    agentCtx = { user: { id: "u-9", role: "agent" }, agencyId: null, membership: undefined };
    findUserAgentMock.mockResolvedValue({ id: "agent-9", approval_status: "approved" });
    clientQueryMock.mockResolvedValue({ rows: [{ id: "m-new" }] });
    const res = await route.POST(req({ name: "Fresh Co", slug: "fresh-co" }), ctx);
    expect(res.status).toBe(201);
    const sqls = clientQueryMock.mock.calls.map((c) => c[0]);
    expect(sqls.some((s) => s.includes("INSERT INTO app.memberships"))).toBe(true);
  });

  it("403s pending agents (approval first, agency later)", async () => {
    findAgentMock.mockResolvedValue({ id: "agent-1", approval_status: "pending" });
    const res = await route.POST(req({ name: "New Co", slug: "new-co", leaveAgency: true }), ctx);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { message?: string };
    expect(body.message).toContain("pending approval");
    expect(agenciesCreateMock).not.toHaveBeenCalled();
  });

  it("403s membership-less signups without an approved pending row", async () => {
    agentCtx = { user: { id: "u-9", role: "agent" }, agencyId: null, membership: undefined };
    findUserAgentMock.mockResolvedValue(null);
    const res = await route.POST(req({ name: "Fresh Co", slug: "fresh-co" }), ctx);
    expect(res.status).toBe(403);
    expect(agenciesCreateMock).not.toHaveBeenCalled();
  });

  it("adopts a pending signup row instead of stranding a duplicate", async () => {
    agentCtx = { user: { id: "u-9", role: "agent" }, agencyId: null, membership: undefined };
    findUserAgentMock.mockResolvedValue({ id: "agent-9", approval_status: "approved" });
    clientQueryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM app.agents WHERE membership_id")) return { rows: [] };
      return { rows: [{ id: "m-new" }] };
    });
    const res = await route.POST(req({ name: "Fresh Co", slug: "fresh-co" }), ctx);
    expect(res.status).toBe(201);
    const sqls = clientQueryMock.mock.calls.map((c) => c[0]);
    expect(sqls.some((s) => s.includes("UPDATE app.agents SET agency_id"))).toBe(true);
    expect(sqls.some((s) => s.includes("INSERT INTO app.agents"))).toBe(false);
  });

  it("sends invites to teammates while creating (deduped)", async () => {
    const { recruitmentInvites } = await import("@/server/repositories");
    const { sendEmail } = await import("@/server/email");
    const res = await route.POST(
      req({ name: "New Co", slug: "new-co", leaveAgency: true, invites: [{ email: "a@x.com" }, { email: "A@x.com" }] }),
      ctx,
    );
    expect(res.status).toBe(201);
    expect(vi.mocked(recruitmentInvites.create)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(recruitmentInvites.create)).toHaveBeenCalledWith(
      expect.objectContaining({ invitee_email: "a@x.com", agency_id: "agency-2" }),
    );
    expect(vi.mocked(sendEmail)).toHaveBeenCalledTimes(1);
    const body = (await res.json()) as { data?: { invites?: { sent: number } } };
    expect(body.data?.invites?.sent).toBe(1);
  });

  it("creation succeeds even when invite email fails", async () => {
    const { sendEmail } = await import("@/server/email");
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error("smtp down"));
    const res = await route.POST(
      req({ name: "New Co", slug: "new-co", leaveAgency: true, invites: [{ email: "a@x.com" }] }),
      ctx,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { data?: { invites?: { sent: number; failed: string[] } } };
    expect(body.data?.invites?.sent).toBe(0);
    expect(body.data?.invites?.failed).toEqual(["a@x.com"]);
  });

  it("skips malformed emails without failing creation", async () => {
    const { recruitmentInvites } = await import("@/server/repositories");
    const res = await route.POST(
      req({ name: "New Co", slug: "new-co", leaveAgency: true, invites: [{ email: "not-an-email" }, { email: "ok@x.com" }] }),
      ctx,
    );
    expect(res.status).toBe(201);
    expect(vi.mocked(recruitmentInvites.create)).toHaveBeenCalledTimes(1);
    const body = (await res.json()) as { data?: { invites?: { sent: number; failed: string[] } } };
    expect(body.data?.invites?.sent).toBe(1);
    expect(body.data?.invites?.failed).toEqual(["not-an-email"]);
  });
});

/**
 * D6 slice 1 — the per-agency plan default.
 *
 * New agencies default to PAY-AS-YOU-GO (`require_subscription_for_online =
 * false`); existing agencies keep the setting they were created with. The
 * default lives in the COLUMN, so the create path must not pass the flag
 * (otherwise the code would be a second, driftable source of truth) and no
 * writer may rewrite existing rows.
 */
describe("POST /api/v1/agencies — the D6 plan default", () => {
  it("creates a new agency without an explicit plan default, so the column default decides", async () => {
    agenciesCreateMock.mockResolvedValue({
      id: "agency-2",
      name: "New Co",
      slug: "new-co",
      // What the column default (false = pay-as-you-go) produces.
      require_subscription_for_online: false,
    });

    const res = await route.POST(req({ name: "New Co", slug: "new-co", leaveAgency: true }), ctx);
    const body = (await res.json()) as { data?: { require_subscription_for_online?: boolean } };

    expect(res.status).toBe(201);
    expect(body.data?.require_subscription_for_online).toBe(false);

    const payload = agenciesCreateMock.mock.calls[0][0] as Record<string, unknown>;
    expect(payload).not.toHaveProperty("require_subscription_for_online");
  });

  it("never rewrites an existing agency's plan default while creating a new one", async () => {
    await route.POST(req({ name: "New Co", slug: "new-co", leaveAgency: true }), ctx);

    const sqls = clientQueryMock.mock.calls.map((c) => String(c[0]));
    for (const sql of sqls) {
      expect(sql).not.toMatch(/update\s+app\.agencies\s+set\s+require_subscription_for_online/i);
    }
  });

  it("changes only the column default in the D6 migration — no rewrite of existing agencies", () => {
    const sql = readFileSync(
      resolve("supabase/migrations/0093_d6_fee_consent_and_agency_default.sql"),
      "utf8",
    );

    expect(sql).toMatch(/alter column require_subscription_for_online set default false/i);
    // Comments may mention the rule; no STATEMENT may rewrite existing rows.
    const executable = sql.replace(/--[^\n]*/g, "");
    expect(executable).not.toMatch(/update\s+app\.agencies/i);
  });

  it("keeps the consent table on the money/PII RLS pattern, never allow_all", () => {
    const sql = readFileSync(
      resolve("supabase/migrations/0093_d6_fee_consent_and_agency_default.sql"),
      "utf8",
    );

    // The table holds IP + device data and is legal evidence, so it follows
    // the agency_isolation pattern (audit_logs / wallet_entries), not the
    // public-CMS allow_all pattern.
    expect(sql).toMatch(
      /create policy agency_isolation on app\.fee_consent_events\s+using \(agency_id = app\.current_agency_id\(\)\)\s+with check \(agency_id = app\.current_agency_id\(\)\)/i,
    );
    expect(sql).not.toMatch(/create policy allow_all/i);
    // A consent event always belongs to an agency (the column is NOT NULL).
    expect(sql).toMatch(/agency_id uuid not null/i);
  });
});
