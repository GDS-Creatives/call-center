import { describe, it, expect, vi, beforeEach } from "vitest";

const queryMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => [] as unknown[]),
);
const queryOneMock = vi.hoisted(() =>
  vi.fn(async (_sql: string, _params?: unknown[], _client?: unknown) => null as unknown),
);
const clientQueryMock = vi.hoisted(() => vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] })));
const transactionMock = vi.hoisted(() =>
  vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({ query: clientQueryMock })),
);
const lockPotMock = vi.hoisted(() =>
  vi.fn(async (_agencyId: string, _agentId: string | null, _client?: unknown) => undefined),
);
const sumByAgentMock = vi.hoisted(() => vi.fn(async (_agentId: string, _client?: unknown) => 0));
const sumByAgencyMock = vi.hoisted(() => vi.fn(async (_agencyId: string, _client?: unknown) => 0));

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: queryOneMock,
  transaction: transactionMock,
}));

vi.mock("@/server/repositories", () => ({
  walletEntries: {
    lockPot: lockPotMock,
    sumByAgent: sumByAgentMock,
    sumByAgency: sumByAgencyMock,
  },
}));

const {
  buildLockPlan,
  acquireWalletLocks,
  applyWalletAdjustments,
  applySingleAdjustment,
  importCreditCsv,
  resolveCreditTarget,
} = await import("./admin-credits");

const actor = {
  userId: "admin-1",
  name: "Admin",
  ip: "203.0.113.9",
  userAgent: "vitest",
  ipSource: "x-forwarded-for" as const,
  ipTrusted: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  transactionMock.mockImplementation(async (fn: (client: unknown) => Promise<unknown>) =>
    fn({ query: clientQueryMock }),
  );
  clientQueryMock.mockImplementation(async () => ({ rows: [] }));
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes("SELECT idempotency_key FROM app.wallet_entries")) return [];
    if (sql.includes("INSERT INTO app.wallet_entries")) {
      return [{ id: "entry-1", idempotency_key: "manual_bulk_b1_a#1" }];
    }
    if (sql.includes("running_balance::text AS running_balance")) {
      return [{ id: "entry-1", running_balance: "25000" }];
    }
    return [];
  });
  queryOneMock.mockImplementation(async () => null);
  sumByAgentMock.mockImplementation(async () => 0);
  sumByAgencyMock.mockImplementation(async () => 0);
});

// ---------------------------------------------------------------------------

describe("buildLockPlan", () => {
  it("follows the global order: agency-funds, then AGENCY pots, then AGENT pots", () => {
    const plan = buildLockPlan([
      { agencyId: "agency-1", agentId: "agent-1" },
      { agencyId: "agency-1", agentId: null },
    ]);
    expect(plan.map((l) => l.kind)).toEqual(["agency-funds", "agency-pot", "agent-pot"]);
    expect(plan.map((l) => l.phase)).toEqual([0, 1, 2]);
  });

  it("sorts the locks inside every phase so two imports can never deadlock", () => {
    const plan = buildLockPlan([
      { agencyId: "agency-2", agentId: "agent-9" },
      { agencyId: "agency-1", agentId: "agent-3" },
      { agencyId: "agency-2", agentId: null },
      { agencyId: "agency-1", agentId: null },
    ]);
    expect(plan.map((l) => l.key)).toEqual([
      "agency-funds:agency-1",
      "agency-funds:agency-2",
      "wallet-pot:agency:agency-1",
      "wallet-pot:agency:agency-2",
      "wallet-pot:agent:agent-3",
      "wallet-pot:agent:agent-9",
    ]);
  });

  it("takes each lock once, even when many rows touch the same pot", () => {
    const plan = buildLockPlan([
      { agencyId: "agency-1", agentId: "agent-1" },
      { agencyId: "agency-1", agentId: "agent-1" },
      { agencyId: "agency-1", agentId: "agent-2" },
    ]);
    expect(plan.filter((l) => l.kind === "agent-pot")).toHaveLength(2);
    expect(plan.filter((l) => l.kind === "agency-funds")).toHaveLength(1);
  });

  it("does not take an AGENCY pot lock when only agent pots are touched", () => {
    const plan = buildLockPlan([{ agencyId: "agency-1", agentId: "agent-1" }]);
    expect(plan.map((l) => l.kind)).toEqual(["agency-funds", "agent-pot"]);
  });
});

describe("acquireWalletLocks", () => {
  it("takes the agency-funds lock with the raw key and the pots through the helper", async () => {
    const plan = buildLockPlan([
      { agencyId: "agency-1", agentId: "agent-1" },
      { agencyId: "agency-1", agentId: null },
    ]);
    await acquireWalletLocks(plan, { query: clientQueryMock } as never);

    expect(clientQueryMock).toHaveBeenCalledWith(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      ["agency-funds:agency-1"],
    );
    expect(lockPotMock).toHaveBeenNthCalledWith(1, "agency-1", null, expect.anything());
    expect(lockPotMock).toHaveBeenNthCalledWith(2, "agency-1", "agent-1", expect.anything());
  });
});

// ---------------------------------------------------------------------------

describe("applyWalletAdjustments", () => {
  const adjustment = (over: Partial<Parameters<typeof applyWalletAdjustments>[0][number]> = {}) => ({
    kind: "agent" as const,
    agencyId: "agency-1",
    agentId: "agent-1",
    displayCode: "AG-0002",
    label: "Jane Doe (AG-0002)",
    amountCents: 25000,
    reason: "Goodwill",
    idempotencyKey: "manual_bulk_b1_a#1",
    providerReference: "admin-credits-bulk:b1",
    ...over,
  });

  it("locks every affected pot BEFORE it reads a balance", async () => {
    const order: string[] = [];
    clientQueryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("pg_advisory_xact_lock")) order.push("agency-funds");
      return { rows: [] };
    });
    lockPotMock.mockImplementation(async () => {
      order.push("pot-lock");
    });
    sumByAgentMock.mockImplementation(async () => {
      order.push("balance-read");
      return 0;
    });

    await applyWalletAdjustments([adjustment()], actor, "admin_credits_bulk");

    expect(order.indexOf("pot-lock")).toBeLessThan(order.indexOf("balance-read"));
  });

  it("writes the ledger row AND the audit row with the admin IP", async () => {
    await applyWalletAdjustments([adjustment()], actor, "admin_credits_bulk");

    const ledger = queryMock.mock.calls.filter((c) =>
      String(c[0]).includes("INSERT INTO app.wallet_entries"),
    );
    const audit = queryMock.mock.calls.filter((c) => String(c[0]).includes("INSERT INTO app.audit_logs"));

    expect(ledger).toHaveLength(1);
    expect(audit).toHaveLength(1);
    // The IP and the user agent travel with the audit row.
    const auditParams = audit[0][1] as unknown[];
    expect(auditParams[5]).toEqual(["203.0.113.9"]);
    expect(auditParams[6]).toEqual(["vitest"]);
  });

  it("records whether the IP source was trusted in the audit metadata", async () => {
    await applyWalletAdjustments([adjustment()], actor, "admin_credits_bulk");

    const audit = queryMock.mock.calls.find((c) => String(c[0]).includes("INSERT INTO app.audit_logs"));
    const params = audit![1] as unknown[];
    expect(params[16]).toEqual(["x-forwarded-for"]);
    expect(params[17]).toEqual([true]);
    expect(String(audit![0])).toContain("'ip_trusted', x.ip_trusted");
  });

  it("preserves the requested currency and call id in the batch INSERT", async () => {
    await applyWalletAdjustments(
      [adjustment({ currency: "EUR", callId: "11111111-1111-4111-8111-111111111111" })],
      actor,
      "admin_credits",
    );

    const ledger = queryMock.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO app.wallet_entries"),
    )!;
    const params = ledger[1] as unknown[];
    expect(params[7]).toEqual(["EUR"]);
    expect(params[8]).toEqual(["11111111-1111-4111-8111-111111111111"]);
    expect(String(ledger[0])).toContain(
      "unnest($1::uuid[], $2::uuid[], $3::uuid[], $7::text[], $4::bigint[], $8::text[], $9::uuid[], $5::text[], $6::text[])",
    );
    expect(String(ledger[0])).toContain(
      "AS x(id, agency_id, agent_id, type, amount_cents, currency, call_id, provider_reference, idempotency_key)",
    );
  });

  it("refuses a debit that would overdraw the pot", async () => {
    sumByAgentMock.mockImplementation(async () => 1000);
    await expect(
      applyWalletAdjustments([adjustment({ amountCents: -5000 })], actor, "admin_credits"),
    ).rejects.toThrow(/overdraw/);
  });

  it("allows a debit that leaves the pot at zero", async () => {
    sumByAgentMock.mockImplementation(async () => 5000);
    await expect(
      applyWalletAdjustments([adjustment({ amountCents: -5000 })], actor, "admin_credits"),
    ).resolves.toBeDefined();
  });

  it("allows a credit into a negative pot because it moves the balance toward zero", async () => {
    sumByAgentMock.mockImplementation(async () => -100);

    await expect(
      applyWalletAdjustments([adjustment({ amountCents: 50 })], actor, "admin_credits"),
    ).resolves.toBeDefined();
  });

  it("still refuses a debit that would leave a negative pot negative", async () => {
    sumByAgentMock.mockImplementation(async () => -100);

    await expect(
      applyWalletAdjustments([adjustment({ amountCents: -50 })], actor, "admin_credits"),
    ).rejects.toThrow(/overdraw/);
  });

  it("skips an adjustment whose idempotency key is already in the ledger", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT idempotency_key FROM app.wallet_entries")) {
        return [{ idempotency_key: "manual_bulk_b1_a#1" }];
      }
      return [];
    });

    const outcomes = await applyWalletAdjustments([adjustment()], actor, "admin_credits_bulk");

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].status).toBe("skipped");
    expect(
      queryMock.mock.calls.filter((c) => String(c[0]).includes("INSERT INTO app.wallet_entries")),
    ).toHaveLength(0);
  });

  it("keeps the FIRST of two adjustments that share an idempotency key", async () => {
    // A batch must never carry the same key twice: the second row would
    // collide with the first inside the INSERT, and the trail would name one
    // ledger row twice. The first row wins; the duplicate is dropped.
    const insertCalls: unknown[][] = [];
    queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("SELECT idempotency_key FROM app.wallet_entries")) return [];
      if (sql.includes("INSERT INTO app.wallet_entries")) {
        insertCalls.push(params ?? []);
        const keys = (params?.[5] as string[]) ?? [];
        return keys.map((key, i) => ({ id: `entry-${i}`, idempotency_key: key }));
      }
      if (sql.includes("running_balance::text")) {
        const ids = (params?.[0] as string[]) ?? [];
        return ids.map((id) => ({ id, running_balance: "1000" }));
      }
      return [];
    });

    const outcomes = await applyWalletAdjustments(
      [
        adjustment({ amountCents: 1000 }),
        adjustment({ amountCents: 2000 }),
      ],
      actor,
      "admin_credits_bulk",
    );

    expect(insertCalls).toHaveLength(1);
    expect(insertCalls[0][5]).toEqual(["manual_bulk_b1_a#1"]); // one row only
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].amountCents).toBe(1000);
    const audit = queryMock.mock.calls.filter((c) => String(c[0]).includes("INSERT INTO app.audit_logs"));
    expect(audit).toHaveLength(1);
    expect((audit[0][1] as unknown[])[4]).toEqual(["entry-0"]); // one ledger row named
  });

  it("writes the ledger type into the audit trail", async () => {
    await applyWalletAdjustments(
      [adjustment({ type: "top_up" })],
      actor,
      "admin_credits",
    );
    const audit = queryMock.mock.calls.find((c) => String(c[0]).includes("INSERT INTO app.audit_logs"));
    const params = audit![1] as unknown[];
    expect(params[10]).toEqual(["top_up"]); // entry_type
    expect(params[9]).toEqual(["agent"]); // kind
  });

  it("reads the AGENCY pot balance for an agency adjustment", async () => {
    await applyWalletAdjustments(
      [adjustment({ kind: "agency", agentId: null, agencyId: "agency-9" })],
      actor,
      "admin_credits",
    );
    expect(sumByAgencyMock).toHaveBeenCalledWith("agency-9", expect.anything());
    expect(sumByAgentMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------

describe("resolveCreditTarget", () => {
  it("resolves an agent by display code", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM app.agents")) {
        return [
          {
            id: "agent-1",
            agency_id: "agency-1",
            display_code: "AG-0002",
            user_name: "Jane Doe",
            user_email: "jane@example.com",
          },
        ];
      }
      return [];
    });

    const result = await resolveCreditTarget("agent", "AG-0002");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target.agentId).toBe("agent-1");
      expect(result.target.agencyId).toBe("agency-1");
      expect(result.target.label).toContain("AG-0002");
    }
  });

  it("reports an unknown agent", async () => {
    queryMock.mockImplementation(async () => []);
    const result = await resolveCreditTarget("agent", "AG-9999");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("No agent matches");
  });

  it("refuses an ambiguous agent instead of picking one", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM app.agents")) {
        return [
          { id: "agent-1", agency_id: "agency-1", display_code: null, user_name: "", user_email: "a@b.c" },
          { id: "agent-2", agency_id: "agency-2", display_code: null, user_name: "", user_email: "a@b.c" },
        ];
      }
      return [];
    });

    const result = await resolveCreditTarget("agent", "a@b.c");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("more than one agent");
  });

  it("refuses an agent with no agency — there is no pot to book the money against", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM app.agents")) {
        return [
          { id: "agent-1", agency_id: null, display_code: "AG-0002", user_name: "Jane", user_email: "" },
        ];
      }
      return [];
    });

    const result = await resolveCreditTarget("agent", "AG-0002");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("no agency");
  });
});

// ---------------------------------------------------------------------------

describe("applySingleAdjustment", () => {
  it("negates the amount for a debit and writes the trail", async () => {
    sumByAgentMock.mockImplementation(async () => 10000);
    queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM app.agents")) {
        return [
          {
            id: "agent-1",
            agency_id: "agency-1",
            display_code: "AG-0002",
            user_name: "Jane",
            user_email: "",
          },
        ];
      }
      if (sql.includes("INSERT INTO app.wallet_entries")) {
        const keys = (params?.[5] as string[]) ?? [];
        return keys.map((key, i) => ({ id: `entry-${i}`, idempotency_key: key }));
      }
      if (sql.includes("running_balance::text")) {
        const ids = (params?.[0] as string[]) ?? [];
        return ids.map((id) => ({ id, running_balance: "1000" }));
      }
      return [];
    });

    const result = await applySingleAdjustment(
      { kind: "agent", target: "AG-0002", amountCents: -5000, reason: "Correction" },
      actor,
    );

    expect(result.entryId).toBe("entry-0");
    expect(result.balanceAfter).toBe(1000);
    const ledger = queryMock.mock.calls.find((c) => String(c[0]).includes("INSERT INTO app.wallet_entries"));
    const params = ledger![1] as unknown[];
    // amount_cents is the 4th array of the unnest.
    expect(params[3]).toEqual([-5000]);
  });

  it("rejects a zero amount", async () => {
    await expect(
      applySingleAdjustment({ kind: "agent", target: "AG-0002", amountCents: 0, reason: null }, actor),
    ).rejects.toThrow(/non-zero/);
  });

  it("accepts a normal amount and writes it to the ledger", async () => {
    sumByAgentMock.mockImplementation(async () => 10000);
    queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM app.agents")) {
        return [
          {
            id: "agent-1",
            agency_id: "agency-1",
            display_code: "AG-0002",
            user_name: "Jane",
            user_email: "",
          },
        ];
      }
      if (sql.includes("INSERT INTO app.wallet_entries")) {
        const keys = (params?.[5] as string[]) ?? [];
        return keys.map((key, i) => ({ id: `entry-${i}`, idempotency_key: key }));
      }
      if (sql.includes("running_balance::text")) {
        const ids = (params?.[0] as string[]) ?? [];
        return ids.map((id) => ({ id, running_balance: "1000" }));
      }
      return [];
    });

    const result = await applySingleAdjustment(
      { kind: "agent", target: "AG-0002", amountCents: 5000, reason: "Goodwill" },
      actor,
    );

    expect(result.entryId).toBe("entry-0");
    const ledger = queryMock.mock.calls.find((c) => String(c[0]).includes("INSERT INTO app.wallet_entries"));
    const params = ledger![1] as unknown[];
    expect(params[3]).toEqual([5000]);
  });

  it("refuses an amount the ledger cannot hold EXACTLY", async () => {
    // 9007199254740993 is an integer but NOT a safe one: JavaScript cannot
    // represent it, so the cents would silently change on the way to the
    // ledger. The same is true one step further, and of a value beyond
    // Postgres' bigint ceiling.
    const unsafe = [
      9007199254740993,
      Number.MAX_SAFE_INTEGER + 1,
      9223372036854775808,
    ];
    for (const amountCents of unsafe) {
      await expect(
        applySingleAdjustment(
          { kind: "agent", target: "AG-0002", amountCents, reason: null },
          actor,
        ),
      ).rejects.toThrow(/whole number of cents/);
    }
    // Nothing was written: the amount is refused at the boundary.
    expect(
      queryMock.mock.calls.filter((c) => String(c[0]).includes("INSERT INTO app.wallet_entries")),
    ).toHaveLength(0);
  });

  it("records an UNRESOLVED address as untrusted", async () => {
    // A configured-but-invalid proxy header resolves to "unknown": there is
    // no address to attribute, so the trail must not claim a trusted one.
    sumByAgentMock.mockImplementation(async () => 10000);
    queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM app.agents")) {
        return [
          {
            id: "agent-1",
            agency_id: "agency-1",
            display_code: "AG-0002",
            user_name: "Jane",
            user_email: "",
          },
        ];
      }
      if (sql.includes("INSERT INTO app.wallet_entries")) {
        const keys = (params?.[5] as string[]) ?? [];
        return keys.map((key, i) => ({ id: `entry-${i}`, idempotency_key: key }));
      }
      if (sql.includes("running_balance::text")) {
        const ids = (params?.[0] as string[]) ?? [];
        return ids.map((id) => ({ id, running_balance: "1000" }));
      }
      return [];
    });

    await applySingleAdjustment(
      { kind: "agent", target: "AG-0002", amountCents: 5000, reason: "Goodwill" },
      { ...actor, ip: "unknown", ipSource: "x-forwarded-for", ipTrusted: true },
    );

    const audit = queryMock.mock.calls.find((c) => String(c[0]).includes("INSERT INTO app.audit_logs"));
    const params = audit![1] as unknown[];
    // ip_trusted is the 18th unnest array.
    expect(params[17]).toEqual([false]);
  });
});

// ---------------------------------------------------------------------------

describe("importCreditCsv", () => {
  const csv = ["kind,target,amount,direction,reason", "agent,AG-0002,250.00,credit,Goodwill"].join("\n");

  beforeEach(() => {
    queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM app.agents")) {
        return [
          {
            id: "agent-1",
            agency_id: "agency-1",
            display_code: "AG-0002",
            user_name: "Jane",
            user_email: "",
          },
        ];
      }
      if (sql.includes("SELECT idempotency_key FROM app.wallet_entries")) return [];
      if (sql.includes("INSERT INTO app.wallet_entries")) {
        const keys = (params?.[5] as string[]) ?? [];
        return keys.map((key, i) => ({ id: `entry-${i}`, idempotency_key: key }));
      }
      if (sql.includes("running_balance::text")) {
        const ids = (params?.[0] as string[]) ?? [];
        return ids.map((id) => ({ id, running_balance: "25000" }));
      }
      return [];
    });
  });

  it("applies every line and reports what happened", async () => {
    const result = await importCreditCsv({ csv, actor });
    expect(result.errors).toEqual([]);
    expect(result.applied).toBe(1);
    expect(result.lines[0]).toMatchObject({ line: 2, status: "applied", amountCents: 25000 });
  });

  it("applies NOTHING when one line cannot be resolved", async () => {
    const bad = ["target,amount", "AG-0002,10", "AG-9999,20"].join("\n");
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM app.agents")) return [];
      return [];
    });

    const result = await importCreditCsv({ csv: bad, actor });

    expect(result.applied).toBe(0);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(
      queryMock.mock.calls.filter((c) => String(c[0]).includes("INSERT INTO app.wallet_entries")),
    ).toHaveLength(0);
  });

  it("builds the idempotency key from the file's batch id, so the same file cannot apply twice", async () => {
    const first = await importCreditCsv({ csv, actor });
    const ledger = queryMock.mock.calls.find((c) => String(c[0]).includes("INSERT INTO app.wallet_entries"));
    const keys = (ledger![1] as unknown[])[5] as string[];
    expect(keys[0]).toContain(`manual_bulk_${first.batchId}_`);
  });

  it("warns (and applies nothing) when the same content was imported before", async () => {
    queryOneMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM app.audit_logs")) {
        return { created_at: "2026-12-01T10:00:00.000Z", count: "1", batch_id: "old" };
      }
      return null;
    });

    await expect(importCreditCsv({ csv, actor })).rejects.toThrow(/already imported/);
  });

  it("applies when the admin confirms the repeat", async () => {
    queryOneMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM app.audit_logs")) {
        return { created_at: "2026-12-01T10:00:00.000Z", count: "1", batch_id: "old" };
      }
      return null;
    });

    const result = await importCreditCsv({ csv, actor, confirmRepeat: true });
    expect(result.applied).toBe(1);
  });

  it("skips every row when the exact same file is imported twice", async () => {
    const writtenKeys = new Set<string>();
    queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM app.agents")) {
        return [
          {
            id: "agent-1",
            agency_id: "agency-1",
            display_code: "AG-0002",
            user_name: "Jane",
            user_email: "",
          },
        ];
      }
      if (sql.includes("SELECT idempotency_key FROM app.wallet_entries")) {
        return [...writtenKeys].map((idempotency_key) => ({ idempotency_key }));
      }
      if (sql.includes("INSERT INTO app.wallet_entries")) {
        const keys = (params?.[5] as string[]) ?? [];
        keys.forEach((key) => writtenKeys.add(key));
        return keys.map((key, i) => ({ id: `entry-${i}`, idempotency_key: key }));
      }
      if (sql.includes("running_balance::text")) {
        const ids = (params?.[0] as string[]) ?? [];
        return ids.map((id) => ({ id, running_balance: "25000" }));
      }
      return [];
    });

    const first = await importCreditCsv({ csv, actor });
    const second = await importCreditCsv({ csv, actor });

    expect(first.applied).toBe(1);
    expect(second.applied).toBe(0);
    expect(second.skipped).toBe(1);
  });

  it("serializes concurrent imports of the same content so the second cannot silently credit", async () => {
    const csvWithoutTrailingNewline = [
      "kind,target,amount,direction,reason",
      "agent,AG-0002,250.00,credit,Goodwill",
    ].join("\n");
    // Same parsed rows (same content fingerprint), different bytes (different
    // batch id). This is the race the reviewer found: both imports could see
    // "not imported yet" before either committed its audit rows.
    const csvWithTrailingNewline = `${csvWithoutTrailingNewline}\n`;

    let auditWritten = false;
    let ledgerInsertCount = 0;
    let releaseFirstWrite!: () => void;
    let signalFirstWrite!: () => void;
    const firstWriteGate = new Promise<void>((resolve) => {
      releaseFirstWrite = resolve;
    });
    const firstWriteReached = new Promise<void>((resolve) => {
      signalFirstWrite = resolve;
    });

    type FakeClient = { query: typeof clientQueryMock; releases: Array<() => void> };
    const lockTails = new Map<string, Promise<void>>();

    transactionMock.mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => {
      const releases: Array<() => void> = [];
      const client: FakeClient = { query: clientQueryMock, releases };
      try {
        return await fn(client);
      } finally {
        releases.forEach((release) => release());
      }
    });

    queryMock.mockImplementation(async (sql: string, params?: unknown[], client?: unknown) => {
      if (sql.includes("pg_advisory_xact_lock") && String((params as unknown[])[0]).startsWith("admin-credits-import:")) {
        const key = String((params as unknown[])[0]);
        const prior = lockTails.get(key) ?? Promise.resolve();
        let release!: () => void;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        lockTails.set(key, held);
        await prior;
        (client as FakeClient).releases.push(release);
        return [];
      }
      if (sql.includes("FROM app.agents")) {
        return [
          {
            id: "agent-1",
            agency_id: "agency-1",
            display_code: "AG-0002",
            user_name: "Jane",
            user_email: "",
          },
        ];
      }
      if (sql.includes("SELECT idempotency_key FROM app.wallet_entries")) return [];
      if (sql.includes("INSERT INTO app.wallet_entries")) {
        ledgerInsertCount += 1;
        if (ledgerInsertCount === 1) {
          signalFirstWrite();
          await firstWriteGate;
        }
        const keys = (params as unknown[])[5] as string[];
        return keys.map((key, i) => ({ id: `entry-${i}`, idempotency_key: key }));
      }
      if (sql.includes("running_balance::text")) {
        const ids = (params as unknown[])[0] as string[];
        return ids.map((id) => ({ id, running_balance: "25000" }));
      }
      if (sql.includes("INSERT INTO app.audit_logs")) {
        auditWritten = true;
        return [];
      }
      return [];
    });

    queryOneMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM app.audit_logs")) {
        if (!auditWritten) return null;
        return {
          created_at: "2026-12-14T10:00:00.000Z",
          count: "1",
          batch_id: "first-batch",
          same_batch: false,
        };
      }
      return null;
    });

    const first = importCreditCsv({ csv: csvWithoutTrailingNewline, actor });
    await firstWriteReached;

    const second = importCreditCsv({ csv: csvWithTrailingNewline, actor });
    const secondMustConflict = expect(second).rejects.toMatchObject({ status: 409 });

    // Give the second import time to reach the fingerprint lock. With the
    // fix it waits there; without the fix it passes the previous-import
    // check and applies the same rows while the first import is paused.
    await new Promise((resolve) => setTimeout(resolve, 50));
    releaseFirstWrite();

    const firstResult = await first;
    await secondMustConflict;

    expect(firstResult.applied).toBe(1);
  });
});
