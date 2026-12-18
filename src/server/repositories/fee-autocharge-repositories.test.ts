import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => [] as unknown[]),
);
const queryOneMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => null as unknown),
);

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: queryOneMock,
}));

const { walletEntries } = await import("./wallet-entries");
const { agentFees } = await import("./agent-fees");
const { cmsSections } = await import("./cms-sections");

function normalizeSql(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

beforeEach(() => {
  vi.clearAllMocks();
  queryMock.mockResolvedValue([]);
  queryOneMock.mockResolvedValue(null);
});

describe("the fee debit repository boundary", () => {
  it("writes the exact ledger fields, omits running_balance and keeps the idempotency guard", async () => {
    await walletEntries.insertFeeCharge({
      agencyId: "agency-1",
      agentId: "agent-1",
      amountCents: -5000,
      providerReference: "agent-fee:fee-1",
      idempotencyKey: "agent_fee_fee-1",
    });

    const [sql, params] = queryOneMock.mock.calls[0] as [string, unknown[]];
    expect(normalizeSql(sql)).toBe(
      "INSERT INTO app.wallet_entries (id, agency_id, agent_id, type, amount_cents, currency, call_id, provider_reference, idempotency_key) VALUES ($1::uuid, $2::uuid, $3::uuid, 'charge', $4::bigint, 'USD', NULL, $5, $6) ON CONFLICT (idempotency_key) DO NOTHING RETURNING *",
    );
    expect(sql).not.toMatch(/running_balance/i);
    expect(params.slice(1)).toEqual([
      "agency-1",
      "agent-1",
      -5000,
      "agent-fee:fee-1",
      "agent_fee_fee-1",
    ]);
  });

  it("takes the canonical app.wallet_pot_lock(agency_id, agent_id) lock", async () => {
    const client = { query: vi.fn() };
    await walletEntries.lockPot("agency-1", "agent-1", client as never);

    const [sql, params, emittedClient] = queryMock.mock.calls[0] as [
      string,
      unknown[],
      unknown,
    ];
    expect(normalizeSql(sql)).toBe("SELECT app.wallet_pot_lock($1, $2)");
    expect(params).toEqual(["agency-1", "agent-1"]);
    expect(emittedClient).toBe(client);
  });
});

describe("the fee discovery repository boundary", () => {
  it("uses the exact database UTC-date, keyset and existing-wallet-key exclusion query", async () => {
    await agentFees.findDueForAutocharge("fee-10", 500);

    const [sql, params] = queryMock.mock.calls[0] as [string, unknown[]];
    expect(normalizeSql(sql)).toBe(
      "SELECT f.id::text AS id, f.agent_id::text AS agent_id, f.amount_cents::text AS amount_cents FROM app.agent_fees f WHERE f.status = 'pending' AND f.due_date <= (now() AT TIME ZONE 'UTC')::date AND ($1::uuid IS NULL OR f.id > $1::uuid) AND NOT EXISTS ( SELECT 1 FROM app.wallet_entries we WHERE we.idempotency_key = 'agent_fee_' || f.id::text ) ORDER BY f.id ASC LIMIT $2",
    );
    expect(params).toEqual(["fee-10", 500]);
  });

  it("locks the fee row before the canonical writer re-reads it", async () => {
    await agentFees.lockById("fee-1");

    const [sql] = queryOneMock.mock.calls[0] as [string];
    expect(normalizeSql(sql)).toBe(
      "SELECT * FROM app.agent_fees WHERE id = $1 FOR UPDATE",
    );
  });

  it("never changes the fee invoice when the charged projection is updated", async () => {
    await agentFees.markCharged("fee-1");

    const [sql] = queryOneMock.mock.calls[0] as [string];
    expect(normalizeSql(sql)).toBe(
      "UPDATE app.agent_fees SET status = 'charged', charged_at = now(), updated_at = now() WHERE id = $1 AND status = 'pending' RETURNING *",
    );
  });
});

describe("the CMS publication repository boundary", () => {
  it("writes the privacy body and policy version together in one UPDATE", async () => {
    await cmsSections.updatePrivacyPolicy("privacy", {
      body: "Final approved policy",
      policyVersion: "2026-12-19",
    });

    expect(queryOneMock).toHaveBeenCalledTimes(1);
    const [sql, params] = queryOneMock.mock.calls[0] as [string, unknown[]];
    expect(normalizeSql(sql)).toBe(
      "UPDATE app.cms_sections SET content = jsonb_build_object('body', $2::text, 'policy_version', $3::text), updated_at = now() WHERE slug = $1 RETURNING *",
    );
    expect(params).toEqual([
      "privacy",
      "Final approved policy",
      "2026-12-19",
    ]);
  });
});
