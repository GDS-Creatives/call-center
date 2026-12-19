import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";

const queryMock = vi.hoisted(() => vi.fn());
const queryOneMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/db", () => ({
  query: queryMock,
  queryOne: queryOneMock,
}));

import {
  ACCESS_LOG_RESOLVED_AGENT_SQL,
  findFingerprintGroupsForAgent,
  findLoginFailuresForIps,
  findLoginSuccessesForAgent,
  findPriorLoginIpsForAgent,
} from "./access-logs";
import {
  buildWebhookEventCountQuery,
  buildWebhookEventReadQuery,
  findErrorGroupsForAgent,
} from "./webhook-events";
import {
  FEE_CONSENT_HISTORY_MAX_LIMIT,
  countHistoryForAgent,
  findHistoryForAgent,
} from "./fee-consents";
import {
  buildCallerRevealEvidenceQuery,
  countCallerRevealEvidenceForAgent,
  findCallerRevealEvidenceForAgent,
} from "./audit-logs";

const client = { query: vi.fn() } as unknown as PoolClient;
const WINDOW = {
  from: "2026-11-19T12:00:00.000Z",
  to: "2026-12-19T12:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  queryMock.mockResolvedValue([]);
  queryOneMock.mockResolvedValue(null);
});

function lastCall(): { sql: string; params: unknown[]; client: unknown } {
  const [sql, params, passedClient] = queryMock.mock.calls[queryMock.mock.calls.length - 1] as [
    string,
    unknown[],
    unknown,
  ];
  return { sql, params, client: passedClient };
}

describe("the access-evidence Agent 360 aggregate projections", () => {
  it("reuses the canonical LATERAL actor resolution and where-builder for the prior-IP baseline", async () => {
    queryMock.mockResolvedValue([{ ip: "203.0.113.1" }, { ip: "203.0.113.2" }]);
    const ips = await findPriorLoginIpsForAgent("agent-1", WINDOW.from, client);

    const call = lastCall();
    expect(call.sql).toContain("SELECT DISTINCT l.ip::text AS ip");
    expect(call.sql).toContain("FROM app.access_logs l");
    expect(call.sql).toContain("LEFT JOIN LATERAL");
    expect(call.sql).toContain("a.membership_id = l.membership_id");
    expect(call.sql).toContain(`${ACCESS_LOG_RESOLVED_AGENT_SQL} = $1`);
    expect(call.sql).toContain("l.event = $2");
    // "prior-IP baseline excludes the current window": strictly before it.
    expect(call.sql).toContain("l.created_at < $3");
    expect(call.sql).toContain("l.ip IS NOT NULL");
    expect(call.params).toEqual(["agent-1", "login_success", WINDOW.from]);
    expect(call.client).toBe(client);
    expect(ips).toEqual(["203.0.113.1", "203.0.113.2"]);
  });

  it("reads lookback successful logins for the resolved agent in timestamp order", async () => {
    await findLoginSuccessesForAgent("agent-1", WINDOW, client);

    const call = lastCall();
    expect(call.sql).toContain("FROM app.access_logs l");
    expect(call.sql).toContain("LEFT JOIN LATERAL");
    expect(call.sql).toContain(`${ACCESS_LOG_RESOLVED_AGENT_SQL} = $1`);
    expect(call.sql).toContain("ORDER BY l.created_at ASC, l.id ASC");
    expect(call.params).toEqual(["agent-1", WINDOW.from, WINDOW.to, "login_success"]);
    expect(call.client).toBe(client);
  });

  it("reads same-IP login failures only for the supplied IPs and window", async () => {
    expect(await findLoginFailuresForIps([], WINDOW, client)).toEqual([]);
    expect(queryMock).not.toHaveBeenCalled();

    await findLoginFailuresForIps(["203.0.113.5"], WINDOW, client);
    const call = lastCall();
    expect(call.sql).toContain("l.event = 'login_failure'");
    expect(call.sql).toContain("l.ip IS NOT NULL");
    expect(call.sql).toContain("l.ip::text = ANY($1::text[])");
    expect(call.sql).toContain("l.created_at >= $2");
    expect(call.sql).toContain("l.created_at <= $3");
    expect(call.sql).toContain("ORDER BY l.created_at ASC, l.id ASC");
    expect(call.sql).not.toContain("a.user_id"); // failed rows are NOT identity-attributed
    expect(call.params).toEqual([["203.0.113.5"], WINDOW.from, WINDOW.to]);
    expect(call.client).toBe(client);
  });

  it("counts distinct resolved agents per fingerprint group in the lookback", async () => {
    await findFingerprintGroupsForAgent("agent-1", WINDOW, client);

    const call = lastCall();
    expect(call.sql).toContain("WITH target_fingerprints AS");
    expect(call.sql).toContain("FROM app.access_logs l");
    expect(call.sql).toContain("LEFT JOIN LATERAL");
    expect(call.sql).toContain(`${ACCESS_LOG_RESOLVED_AGENT_SQL} AS resolved_agent_id`);
    expect(call.sql).toContain("l.device_fingerprint IS NOT NULL");
    expect(call.sql).toContain("array_agg(DISTINCT m.resolved_agent_id ORDER BY m.resolved_agent_id) AS agent_ids");
    expect(call.sql).toContain("JOIN target_fingerprints tf ON tf.fingerprint = m.fingerprint");
    expect(call.sql).toContain("GROUP BY m.fingerprint");
    expect(call.sql).toContain("ORDER BY m.fingerprint ASC");
    expect(call.sql).toContain("AND l.created_at >= $4");
    expect(call.sql).toContain("AND l.created_at <= $5");
    expect(call.params).toEqual([
      "agent-1",
      WINDOW.from,
      WINDOW.to,
      WINDOW.from,
      WINDOW.to,
    ]);
    expect(call.client).toBe(client);
  });
});

describe("the webhook error-group projection", () => {
  it("is agent- and source-scoped and reuses the canonical FROM/where-builder", async () => {
    await findErrorGroupsForAgent("agent-1", { from: WINDOW.from, to: WINDOW.to }, client);

    const call = lastCall();
    expect(call.sql).toContain("FROM app.webhook_events w");
    expect(call.sql).toContain("w.agent_id = $1");
    expect(call.sql).toContain("w.created_at >= $2");
    expect(call.sql).toContain("w.created_at <= $3");
    expect(call.sql).toContain("w.status = $4");
    expect(call.sql).toContain("COUNT(*)::int AS error_count");
    expect(call.sql).toContain("jsonb_agg");
    expect(call.sql).toContain("GROUP BY w.source");
    expect(call.sql).toContain("ORDER BY w.source ASC");
    expect(call.params).toEqual(["agent-1", WINDOW.from, WINDOW.to, "error"]);
    expect(call.client).toBe(client);
  });
});

describe("the webhook list query builders (shared with the live gate)", () => {
  it("builds the agent-scoped list with the canonical total order and offset", () => {
    const read = buildWebhookEventReadQuery(
      { agent_id: "agent-1", type: "ok" },
      { page: 3, limit: 25 },
    );
    expect(read.sql).toContain("FROM app.webhook_events w");
    expect(read.sql).toContain("LEFT JOIN app.webhook_event_keys k");
    expect(read.sql).toContain("COALESCE(k.delivery_count, 1)::int AS delivery_count");
    expect(read.sql).toContain("w.agent_id = $1");
    expect(read.sql).toContain("w.status = $2");
    expect(read.sql).toContain("ORDER BY w.created_at DESC, w.id DESC");
    expect(read.sql).toContain("LIMIT $3 OFFSET $4");
    expect(read.params).toEqual(["agent-1", "ok", 25, 50]);
  });

  it("builds the matching count query", () => {
    const count = buildWebhookEventCountQuery({ agent_id: "agent-1" });
    expect(count.sql).toContain("SELECT COUNT(*)::int AS count");
    expect(count.sql).toContain("FROM app.webhook_events w");
    expect(count.sql).toContain("w.agent_id = $1");
    expect(count.params).toEqual(["agent-1"]);
  });
});

describe("the fee-consent history reader", () => {
  it("orders by the monotonic database sequence DESC and scopes to one agent", async () => {
    await findHistoryForAgent("agent-1", 25, client);

    const call = lastCall();
    expect(call.sql).toContain("WHERE agent_id = $1");
    expect(call.sql).toContain('ORDER BY "sequence" DESC, id DESC');
    expect(call.sql).toContain("LIMIT $2 OFFSET $3");
    expect(call.params).toEqual(["agent-1", 25, 0]);
    expect(call.client).toBe(client);
  });

  it("pages the history with a validated offset", async () => {
    await findHistoryForAgent("agent-1", 10, client, 40);
    const call = lastCall();
    expect(call.sql).toContain("LIMIT $2 OFFSET $3");
    expect(call.params).toEqual(["agent-1", 10, 40]);
    // A negative offset can never reach PostgreSQL.
    await findHistoryForAgent("agent-1", 10, client, -5);
    expect(lastCall().params).toEqual(["agent-1", 10, 0]);
  });

  it("counts the agent-scoped history for the pagination denominator", async () => {
    queryOneMock.mockResolvedValue({ count: "31" });
    const total = await countHistoryForAgent("agent-1", client);
    const [sql, params, passedClient] = queryOneMock.mock.calls[0] as [string, unknown[], unknown];
    expect(sql).toContain("SELECT COUNT(*)::int AS count FROM app.fee_consent_events");
    expect(sql).toContain("WHERE agent_id = $1");
    expect(params).toEqual(["agent-1"]);
    expect(passedClient).toBe(client);
    expect(total).toBe(31);
  });

  it("caps the history read so a caller can never load the whole table", async () => {
    await findHistoryForAgent("agent-1", 999_999);
    expect(lastCall().params[1]).toBe(FEE_CONSENT_HISTORY_MAX_LIMIT);
    await findHistoryForAgent("agent-1", 0);
    expect(lastCall().params[1]).toBe(1);
  });
});

describe("the caller-reveal evidence reader", () => {
  it("joins audit_logs to the assigned call and scopes through the call's current agent", () => {
    const built = buildCallerRevealEvidenceQuery("agent-1", 5000);

    expect(built.sql).toContain("FROM app.audit_logs al");
    expect(built.sql).toContain("JOIN app.calls c ON c.id::text = al.target_id");
    expect(built.sql).toContain("WHERE al.action = 'caller_revealed'");
    expect(built.sql).toContain("AND al.target_type = 'call'");
    expect(built.sql).toContain("AND c.agent_id::text = $1");
    expect(built.sql).toContain("ORDER BY al.created_at DESC, al.id DESC");
    expect(built.sql).toContain("LIMIT $2 OFFSET $3");
    expect(built.params).toEqual(["agent-1", 5000, 0]);
  });

  it("never selects a caller identifier, escrow, hash, last-four or snapshot", () => {
    const { sql } = buildCallerRevealEvidenceQuery("agent-1", 100);
    for (const forbidden of [
      "caller_number",
      "escrow",
      "last4",
      "last_four",
      "from_hash",
      "to_number",
      "caller_state",
      "routing_snapshot",
      "qualification_snapshot",
    ]) {
      expect(sql).not.toContain(forbidden);
    }
    // The exact visible projection: reveal time, call, campaign, viewer, IP.
    expect(sql).toContain("al.created_at");
    expect(sql).toContain("c.id::text AS call_id");
    expect(sql).toContain("c.campaign_id::text AS campaign_id");
    expect(sql).toContain("al.metadata->>'viewer_role' AS viewer_role");
    expect(sql).toContain("al.ip_address");
  });

  it("passes the optional transaction client straight through to the query", async () => {
    await findCallerRevealEvidenceForAgent("agent-1", 100, client);
    const call = lastCall();
    expect(call.params).toEqual(["agent-1", 100, 0]);
    expect(call.client).toBe(client);
  });

  it("pages the reveal evidence with a validated offset and counts the same join", async () => {
    const paged = buildCallerRevealEvidenceQuery("agent-1", 25, 50);
    expect(paged.params).toEqual(["agent-1", 25, 50]);
    expect(paged.sql).toContain("OFFSET $3");
    expect(buildCallerRevealEvidenceQuery("agent-1", 25, -9).params).toEqual(["agent-1", 25, 0]);

    queryOneMock.mockResolvedValue({ count: "7" });
    const total = await countCallerRevealEvidenceForAgent("agent-1", client);
    const [sql, params, passedClient] = queryOneMock.mock.calls[0] as [string, unknown[], unknown];
    expect(sql).toContain("FROM app.audit_logs al");
    expect(sql).toContain("JOIN app.calls c ON c.id::text = al.target_id");
    expect(sql).toContain("WHERE al.action = 'caller_revealed'");
    expect(sql).toContain("AND al.target_type = 'call'");
    expect(sql).toContain("AND c.agent_id::text = $1");
    expect(params).toEqual(["agent-1"]);
    expect(passedClient).toBe(client);
    expect(total).toBe(7);
  });

  it("treats a non-UUID target id as a non-match by comparing text, never casting it", () => {
    const { sql } = buildCallerRevealEvidenceQuery("agent-1", 100);
    // The join compares `c.id::text = al.target_id` — an arbitrary text target
    // id simply matches no call, it never raises a cast error or matches another row.
    expect(sql).toContain("c.id::text = al.target_id");
    expect(sql).not.toContain("al.target_id::uuid");
    expect(sql).not.toContain("c.id = al.target_id");
  });
});
