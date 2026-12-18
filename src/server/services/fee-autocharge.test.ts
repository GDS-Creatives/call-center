import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FEE_AGENT_WALLET_DEBIT_ENV,
  FEE_AUTOCHARGE_SWEEP_ENV,
} from "@/domain/fee-autocharge";

const queryMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => [] as unknown[]),
);
const clientQueryMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] })),
);
const transactionRuntime = vi.hoisted(() => ({
  last: null as null | {
    pendingWallet: boolean;
    pendingProjection: boolean;
    committedWallet: boolean;
    committedProjection: boolean;
    committed: boolean;
    rolledBack: boolean;
  },
}));
const transactionMock = vi.hoisted(() =>
  vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({ query: clientQueryMock })),
);

const findByIdMock = vi.hoisted(() =>
  vi.fn(async (_id: string, _client?: unknown) => null as unknown),
);
const lockByIdMock = vi.hoisted(() =>
  vi.fn(async (_id: string, _client?: unknown) => null as unknown),
);
const findAgentForChargeMock = vi.hoisted(() =>
  vi.fn(async (_agentId: string, _client?: unknown) => null as unknown),
);
const markChargedMock = vi.hoisted(() =>
  vi.fn(async (_id: string, _client?: unknown) => null as unknown),
);

const findByIdempotencyKeyMock = vi.hoisted(() =>
  vi.fn(async (_key: string, _client?: unknown) => null as unknown),
);
const lockPotMock = vi.hoisted(() =>
  vi.fn(async (_agencyId: string, _agentId: string | null, _client?: unknown) => undefined),
);
const sumByAgentMock = vi.hoisted(() =>
  vi.fn(async (_agentId: string, _client?: unknown) => 0),
);
const insertFeeChargeMock = vi.hoisted(() =>
  vi.fn(async (_data: Record<string, unknown>, _client?: unknown) => null as unknown),
);

const policyStateMock = vi.hoisted(() => vi.fn(async () => null as unknown));
const resolveConsentMock = vi.hoisted(() => vi.fn(async () => null as unknown));

vi.mock("@/server/db", () => ({
  query: queryMock,
  transaction: transactionMock,
}));

vi.mock("@/server/repositories/agent-fees", () => ({
  agentFees: {
    findById: findByIdMock,
    lockById: lockByIdMock,
    findAgentForCharge: findAgentForChargeMock,
    markCharged: markChargedMock,
  },
}));

vi.mock("@/server/repositories/wallet-entries", () => ({
  walletEntries: {
    findByIdempotencyKey: findByIdempotencyKeyMock,
    lockPot: lockPotMock,
    sumByAgent: sumByAgentMock,
    insertFeeCharge: insertFeeChargeMock,
  },
}));

vi.mock("@/server/services/fee-consent", () => ({
  feeConsentPolicyState: policyStateMock,
  resolveCurrentFeeConsent: resolveConsentMock,
}));

const { chargeAgentFee } = await import("./fee-autocharge");

const actor = {
  userId: "admin-1",
  ip: "203.0.113.9",
  ipSource: "x-forwarded-for" as const,
  ipTrusted: true,
  userAgent: "vitest",
};

const fee = {
  id: "fee-1",
  agent_id: "agent-1",
  agency_id: "agency-1",
  kind: "software" as const,
  amount_cents: 5000,
  status: "pending" as const,
  due_date: "2026-12-18",
  invoice_id: "invoice-1",
  charged_at: null,
  created_at: "2026-12-01T00:00:00.000Z",
};

const agent = {
  id: "agent-1",
  agency_id: "agency-1",
  deleted_at: null,
};

const policy = {
  active: true,
  version: "2026-12-15",
  text: "consent text",
  url: "/privacy",
  published_version: "2026-12-15",
  reason: null,
};

const consentEvent = {
  id: "event-1",
  sequence: "1",
  agency_id: "agency-1",
  agent_id: "agent-1",
  user_id: "user-1",
  consented: true,
  policy_version: "2026-12-15",
  consent_text: "consent text",
  policy_url: "/privacy",
  ip_address: null,
  ip_source: null,
  ip_trusted: false,
  user_agent: null,
  device_fingerprint: null,
  created_at: "2026-12-18T00:00:00.000Z",
};

afterEach(() => {
  delete process.env[FEE_AGENT_WALLET_DEBIT_ENV];
  delete process.env[FEE_AUTOCHARGE_SWEEP_ENV];
});

beforeEach(() => {
  vi.clearAllMocks();
  process.env[FEE_AGENT_WALLET_DEBIT_ENV] = "true";
  delete process.env[FEE_AUTOCHARGE_SWEEP_ENV];

  findByIdMock.mockResolvedValue(fee);
  lockByIdMock.mockResolvedValue(fee);
  findAgentForChargeMock.mockResolvedValue(agent);
  markChargedMock.mockResolvedValue({ ...fee, status: "charged" });
  findByIdempotencyKeyMock.mockResolvedValue(null);
  sumByAgentMock.mockResolvedValue(10000);
  insertFeeChargeMock.mockResolvedValue({
    id: "entry-1",
    agency_id: "agency-1",
    agent_id: "agent-1",
    type: "charge",
    amount_cents: -5000,
    currency: "USD",
    call_id: null,
    provider_reference: "agent-fee:fee-1",
    idempotency_key: "agent_fee_fee-1",
    created_at: "2026-12-18T00:00:00.000Z",
    running_balance: 5000,
  });
  policyStateMock.mockResolvedValue(policy);
  resolveConsentMock.mockResolvedValue({
    event: consentEvent,
    mayCharge: true,
    consented: true,
    policyVersion: policy.version,
    policy,
    reason: "granted",
  });
  queryMock.mockResolvedValue([]);
  clientQueryMock.mockResolvedValue({ rows: [] });
  transactionRuntime.last = null;
  transactionMock.mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => {
    const state = {
      pendingWallet: false,
      pendingProjection: false,
      committedWallet: false,
      committedProjection: false,
      committed: false,
      rolledBack: false,
    };
    transactionRuntime.last = state;
    try {
      const result = await fn({ query: clientQueryMock });
      state.committedWallet = state.pendingWallet;
      state.committedProjection = state.pendingProjection;
      state.committed = true;
      state.pendingWallet = false;
      state.pendingProjection = false;
      return result;
    } catch (error) {
      state.pendingWallet = false;
      state.pendingProjection = false;
      state.rolledBack = true;
      throw error;
    }
  });
});

describe("chargeAgentFee transaction and lock order", () => {
  it("takes agency-funds, the AGENCY pot, then the AGENT pot before the fee row and balance", async () => {
    const order: string[] = [];
    clientQueryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("pg_advisory_xact_lock")) order.push("agency-funds");
      return { rows: [] };
    });
    lockPotMock.mockImplementation(async (_agencyId: string, agentId: string | null) => {
      order.push(agentId ? "agent-pot" : "agency-pot");
    });
    lockByIdMock.mockImplementation(async () => {
      order.push("fee-row-lock");
      return fee;
    });
    sumByAgentMock.mockImplementation(async () => {
      order.push("balance-read");
      return 10000;
    });

    await chargeAgentFee({ feeId: fee.id, source: "manual", actor });

    expect(order).toEqual([
      "agency-funds",
      "agency-pot",
      "agent-pot",
      "fee-row-lock",
      "balance-read",
    ]);
    expect(clientQueryMock).toHaveBeenCalledWith(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      ["agency-funds:agency-1"],
    );
    expect(lockPotMock).toHaveBeenNthCalledWith(1, "agency-1", null, expect.anything());
    expect(lockPotMock).toHaveBeenNthCalledWith(2, "agency-1", "agent-1", expect.anything());
    expect(lockPotMock.mock.invocationCallOrder[1]).toBeLessThan(
      sumByAgentMock.mock.invocationCallOrder[0],
    );
  });

  it("accepts a caller-owned transaction and never commits or rolls it back", async () => {
    const client = { query: clientQueryMock };
    await chargeAgentFee({ feeId: fee.id, source: "sweep", actor: { ...actor, userId: null } }, client as never);
    expect(transactionMock).not.toHaveBeenCalled();
    for (const call of clientQueryMock.mock.calls) {
      const statement = String(call[0]).trim().toUpperCase();
      expect(statement).not.toBe("COMMIT");
      expect(statement).not.toBe("ROLLBACK");
    }
  });

  it("uses the transaction helper and inherits its commit behaviour on success", async () => {
    const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });

    expect(outcome.outcome).toBe("charged");
    expect(transactionMock).toHaveBeenCalledTimes(1);
    expect(transactionRuntime.last?.committed).toBe(true);
    expect(transactionRuntime.last?.rolledBack).toBe(false);
  });
});

describe("chargeAgentFee money movement", () => {
  it("writes exactly one full negative ledger row with the deterministic key", async () => {
    const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });

    expect(outcome).toMatchObject({
      outcome: "charged",
      amountCents: 5000,
      balanceBeforeCents: 10000,
      balanceAfterCents: 5000,
      walletEntryId: "entry-1",
    });
    expect(insertFeeChargeMock).toHaveBeenCalledTimes(1);
    expect(insertFeeChargeMock).toHaveBeenCalledWith(
      {
        agencyId: "agency-1",
        agentId: "agent-1",
        amountCents: -5000,
        providerReference: "agent-fee:fee-1",
        idempotencyKey: "agent_fee_fee-1",
      },
      expect.anything(),
    );
    expect(markChargedMock).toHaveBeenCalledWith("fee-1", expect.anything());
  });

  it("debits the full amount when the balance is exactly the fee", async () => {
    sumByAgentMock.mockResolvedValue(5000);
    const outcome = await chargeAgentFee({ feeId: fee.id, source: "sweep", actor });

    expect(outcome).toMatchObject({
      outcome: "charged",
      balanceBeforeCents: 5000,
      balanceAfterCents: 0,
    });
    expect(insertFeeChargeMock).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: -5000 }),
      expect.anything(),
    );
  });

  it("never overdraws and never makes a partial debit", async () => {
    sumByAgentMock.mockResolvedValue(4999);
    const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });

    expect(outcome).toMatchObject({
      outcome: "insufficient_funds",
      requiredCents: 5000,
      availableCents: 4999,
    });
    expect(insertFeeChargeMock).not.toHaveBeenCalled();
    expect(markChargedMock).not.toHaveBeenCalled();
  });

  it("writes the insufficient-funds audit with both balances but leaves the fee pending", async () => {
    sumByAgentMock.mockResolvedValue(100);
    await chargeAgentFee({ feeId: fee.id, source: "manual", actor });

    const audit = queryMock.mock.calls.find((call) =>
      String(call[0]).includes("INSERT INTO app.audit_logs"),
    );
    expect(audit).toBeTruthy();
    const params = audit![1] as unknown[];
    expect(params[7]).toBe("insufficient_funds");
    expect(params[9]).toBe(5000);
    expect(params[10]).toBe(100);
    expect(params[16]).toBe(5000);
    expect(params[17]).toBe(100);
    expect(insertFeeChargeMock).not.toHaveBeenCalled();
    expect(markChargedMock).not.toHaveBeenCalled();
  });

  it("writes the successful audit metadata in the same transaction", async () => {
    await chargeAgentFee({ feeId: fee.id, source: "manual", actor });

    const audit = queryMock.mock.calls.find((call) =>
      String(call[0]).includes("INSERT INTO app.audit_logs"),
    );
    const params = audit![1] as unknown[];
    expect(params[2]).toBe("agent_fee_charge");
    expect(params[6]).toBe("manual");
    expect(params[7]).toBe("charged");
    expect(params[9]).toBe(5000);
    expect(params[10]).toBe(10000);
    expect(params[11]).toBe(5000);
    expect(params[12]).toBe("entry-1");
    expect(params[13]).toBe("agent-1");
    expect(params[14]).toBe("event-1");
    expect(params[15]).toBe("2026-12-15");
  });

  it("rolls back the owned transaction when the deterministic ledger insert conflicts", async () => {
    insertFeeChargeMock.mockResolvedValue(null);

    await expect(
      chargeAgentFee({ feeId: fee.id, source: "manual", actor }),
    ).rejects.toThrow("Fee debit conflicted with an existing wallet entry");

    expect(markChargedMock).not.toHaveBeenCalled();
    expect(
      queryMock.mock.calls.some(
        (call) =>
          String(call[0]).includes("INSERT INTO app.audit_logs") &&
          (call[1] as unknown[])[7] === "charged",
      ),
    ).toBe(false);
    expect(transactionRuntime.last?.rolledBack).toBe(true);
    expect(transactionRuntime.last?.committed).toBe(false);
    expect(transactionRuntime.last?.committedWallet).toBe(false);
    expect(transactionRuntime.last?.committedProjection).toBe(false);
  });

  it("never treats an actor-supplied non-IP string as authoritative evidence", async () => {
    await chargeAgentFee({
      feeId: fee.id,
      source: "manual",
      actor: { ...actor, ip: "not-an-ip", ipTrusted: true },
    });

    const audit = queryMock.mock.calls.find((call) =>
      String(call[0]).includes("INSERT INTO app.audit_logs"),
    );
    const params = audit![1] as unknown[];
    expect(params[4]).toBeNull();
    expect(params[19]).toBe(false);
  });

  it("never mutates an invoice", async () => {
    await chargeAgentFee({ feeId: fee.id, source: "manual", actor });
    expect(queryMock.mock.calls.some((call) => String(call[0]).includes("app.invoices"))).toBe(false);
    expect(markChargedMock.mock.calls[0][0]).toBe("fee-1");
  });
});

describe("chargeAgentFee idempotency and projections", () => {
  it("returns already_charged for a duplicate request and writes no second debit", async () => {
    findByIdempotencyKeyMock.mockResolvedValue({
      id: "entry-1",
      agency_id: "agency-1",
      agent_id: "agent-1",
      type: "charge",
      amount_cents: -5000,
      currency: "USD",
      call_id: null,
      provider_reference: "agent-fee:fee-1",
      idempotency_key: "agent_fee_fee-1",
      created_at: "2026-12-18T00:00:00.000Z",
      running_balance: 5000,
    });

    const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });

    expect(outcome.outcome).toBe("already_charged");
    expect(insertFeeChargeMock).not.toHaveBeenCalled();
    expect(queryMock.mock.calls.some((call) => String(call[0]).includes("app.audit_logs"))).toBe(false);
  });

  it.each([
    ["agency", { agency_id: "agency-2" }],
    ["agent", { agent_id: "agent-2" }],
    ["amount", { amount_cents: -4999 }],
    ["type", { type: "refund" }],
    ["currency", { currency: "EUR" }],
    ["call", { call_id: "call-1" }],
    ["provider reference", { provider_reference: "agent-fee:fee-2" }],
    ["idempotency key", { idempotency_key: "agent_fee_fee-2" }],
  ])("refuses a malformed existing ledger key with the wrong %s", async (_field, override) => {
    findByIdempotencyKeyMock.mockResolvedValue({
      id: "entry-1",
      agency_id: "agency-1",
      agent_id: "agent-1",
      type: "charge",
      amount_cents: -5000,
      currency: "USD",
      call_id: null,
      provider_reference: "agent-fee:fee-1",
      idempotency_key: "agent_fee_fee-1",
      created_at: "2026-12-18T00:00:00.000Z",
      running_balance: 5000,
      ...override,
    });

    const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });

    expect(outcome.outcome).toBe("inconsistent_state");
    expect(insertFeeChargeMock).not.toHaveBeenCalled();
    expect(markChargedMock).not.toHaveBeenCalled();
    expect(queryMock.mock.calls.some((call) => String(call[0]).includes("app.audit_logs"))).toBe(false);
  });

  it("repairs a missing fee projection without a second debit", async () => {
    findByIdempotencyKeyMock.mockResolvedValue({
      id: "entry-1",
      agency_id: "agency-1",
      agent_id: "agent-1",
      type: "charge",
      amount_cents: -5000,
      currency: "USD",
      call_id: null,
      provider_reference: "agent-fee:fee-1",
      idempotency_key: "agent_fee_fee-1",
      created_at: "2026-12-18T00:00:00.000Z",
      running_balance: 5000,
    });

    const outcome = await chargeAgentFee({ feeId: fee.id, source: "sweep", actor });

    expect(outcome.outcome).toBe("already_charged");
    expect(markChargedMock).toHaveBeenCalledTimes(1);
    expect(insertFeeChargeMock).not.toHaveBeenCalled();
  });

  it("refuses a charged fee with no ledger row as inconsistent_state", async () => {
    lockByIdMock.mockResolvedValue({ ...fee, status: "charged" });
    const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });

    expect(outcome.outcome).toBe("inconsistent_state");
    expect(insertFeeChargeMock).not.toHaveBeenCalled();
    expect(markChargedMock).not.toHaveBeenCalled();
  });

  it.each(["waived", "failed"] as const)(
    "returns not_pending for a %s fee without ledger proof",
    async (status) => {
      lockByIdMock.mockResolvedValue({ ...fee, status });
      const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });

      expect(outcome.outcome).toBe("not_pending");
      expect(insertFeeChargeMock).not.toHaveBeenCalled();
      expect(markChargedMock).not.toHaveBeenCalled();
    },
  );
});

describe("chargeAgentFee fail-closed consent", () => {
  it.each([
    "the revised Privacy Policy has not been approved yet",
    "the Privacy Policy page is not published",
    "the Privacy Policy page is empty",
    "the Privacy Policy page does not publish a policy version",
    "the published Privacy Policy version does not match the server's approved version",
  ])("writes no ledger row when the live policy is inactive: %s", async (reason) => {
    policyStateMock.mockResolvedValue({ ...policy, active: false, reason });
    const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });
    expect(outcome.outcome).toBe("policy_not_active");
    expect(insertFeeChargeMock).not.toHaveBeenCalled();
  });

  it.each([
    ["no_event", "consent_required"],
    ["revoked", "revoked"],
  ])("writes no ledger row for consent reason %s", async (reason, expected) => {
    resolveConsentMock.mockResolvedValue({
      event: reason === "revoked" ? { ...consentEvent, consented: false } : null,
      mayCharge: false,
      consented: false,
      policyVersion: policy.version,
      policy,
      reason,
    });
    const outcome = await chargeAgentFee({ feeId: fee.id, source: "sweep", actor });
    expect(outcome.outcome).toBe(expected);
    expect(insertFeeChargeMock).not.toHaveBeenCalled();
  });
});

describe("chargeAgentFee refusals", () => {
  it("writes nothing when the rollout flag is OFF", async () => {
    process.env[FEE_AGENT_WALLET_DEBIT_ENV] = "false";
    const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });

    expect(outcome.outcome).toBe("fee_charging_disabled");
    expect(findByIdMock).not.toHaveBeenCalled();
    expect(queryMock).not.toHaveBeenCalled();
    expect(insertFeeChargeMock).not.toHaveBeenCalled();
  });

  it("refuses a missing fee", async () => {
    findByIdMock.mockResolvedValue(null);
    const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });
    expect(outcome.outcome).toBe("not_found");
    expect(lockPotMock).not.toHaveBeenCalled();
  });

  it("refuses a non-positive amount", async () => {
    lockByIdMock.mockResolvedValue({ ...fee, amount_cents: 0 });
    const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });
    expect(outcome.outcome).toBe("inconsistent_state");
    expect(insertFeeChargeMock).not.toHaveBeenCalled();
  });

  it("refuses a soft-deleted agent", async () => {
    findAgentForChargeMock.mockResolvedValue({ ...agent, deleted_at: "2026-12-18T00:00:00.000Z" });
    const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });
    expect(outcome.outcome).toBe("inconsistent_state");
    expect(insertFeeChargeMock).not.toHaveBeenCalled();
  });

  it("refuses a fee whose agent moved agency", async () => {
    findAgentForChargeMock.mockResolvedValue({ ...agent, agency_id: "agency-2" });
    const outcome = await chargeAgentFee({ feeId: fee.id, source: "manual", actor });
    expect(outcome.outcome).toBe("agency_changed");
    expect(insertFeeChargeMock).not.toHaveBeenCalled();
  });
});

describe("chargeAgentFee audit atomicity", () => {
  it("uses the same transaction client for the debit, projection and audit", async () => {
    await chargeAgentFee({ feeId: fee.id, source: "manual", actor });

    const audit = queryMock.mock.calls.find((call) =>
      String(call[0]).includes("INSERT INTO app.audit_logs"),
    );
    expect(audit?.[2]).toBeDefined();
    expect(insertFeeChargeMock.mock.calls[0][1]).toBe(audit?.[2]);
    expect(markChargedMock.mock.calls[0][1]).toBe(audit?.[2]);
    expect(audit?.[1]).toEqual(expect.arrayContaining(["fee-1", "agency-1", "agent-1"]));
  });

  it("discards the wallet write and fee projection when the audit row cannot be written", async () => {
    insertFeeChargeMock.mockImplementation(async () => {
      if (transactionRuntime.last) transactionRuntime.last.pendingWallet = true;
      return {
        id: "entry-1",
        agency_id: "agency-1",
        agent_id: "agent-1",
        type: "charge",
        amount_cents: -5000,
        currency: "USD",
        call_id: null,
        provider_reference: "agent-fee:fee-1",
        idempotency_key: "agent_fee_fee-1",
        created_at: "2026-12-18T00:00:00.000Z",
        running_balance: 5000,
      };
    });
    markChargedMock.mockImplementation(async () => {
      if (transactionRuntime.last) transactionRuntime.last.pendingProjection = true;
      return { ...fee, status: "charged" as const };
    });
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO app.audit_logs")) throw new Error("audit unavailable");
      return [];
    });

    await expect(
      chargeAgentFee({ feeId: fee.id, source: "manual", actor }),
    ).rejects.toThrow("audit unavailable");

    expect(transactionRuntime.last?.pendingWallet).toBe(false);
    expect(transactionRuntime.last?.pendingProjection).toBe(false);
    expect(transactionRuntime.last?.committedWallet).toBe(false);
    expect(transactionRuntime.last?.committedProjection).toBe(false);
    expect(transactionRuntime.last?.rolledBack).toBe(true);
    expect(transactionRuntime.last?.committed).toBe(false);
  });
});
