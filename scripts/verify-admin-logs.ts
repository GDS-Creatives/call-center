/**
 * verify:admin-logs — the live-database gate for the Phase E3 log centre.
 *
 * The log centre is a READ-ONLY evidence surface, but two of its read paths
 * are not simple SELECTs:
 *
 *   1. THE ACCESS READ PATH RESOLVES THE ACTOR. The writer deliberately
 *      stores `agent_id = NULL` (the auth context does not expose an agent
 *      id), so the reader resolves the agent from the recorded membership,
 *      and — for LOGIN evidence, which records a user but no membership —
 *      from the recorded user. The resolution is ambiguity-safe: a user who
 *      owns more than one agent stays unattributed rather than guessed.
 *      The SQL uses LATERAL joins and casts between TEXT and UUID columns,
 *      and a mocked vitest suite can only prove the STRING was assembled —
 *      only PostgreSQL can prove it accepts it.
 *
 *   2. THE CALLS LIST PROJECTION. `app.calls` carries the caller-number
 *      escrow, the HMAC search key, the partial-search key, the UNKEYED
 *      caller hash, the dialled number and the routing/qualification
 *      snapshots. The log centre names the fields it may show; this gate
 *      proves the names it names never include those.
 *
 *   3. THE CALLS ORDER IS TOTAL. Without the `id` tiebreaker, rows that
 *      share the sort column (the many rows whose `started_at` is NULL)
 *      have no stable order, so offset pagination can repeat or drop a row
 *      and an export cut-off can move between two identical exports. Two
 *      live list runs must agree, row for row.
 *
 *   4. THE PAYMENTS MODE REACHES THE CANONICAL FINANCE QUERY. The log
 *      centre delegates to `admin-finance`; it must not filter the payments
 *      itself, and it must not silently widen the set.
 *
 * Everything that writes runs inside ONE transaction that is ROLLED BACK.
 * The read-only checks run against the committed data.
 *
 * Usage: npm run verify:admin-logs
 */
import "dotenv/config";
import { pool } from "../src/server/db";
import { buildAccessLogReadQuery } from "../src/server/repositories/access-logs";
import { calls } from "../src/server/repositories/calls";
import {
  CALL_LOG_FORBIDDEN_FIELDS,
  listAdminLogs,
  projectCallLogRow,
} from "../src/server/services/admin-logs";

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail = "") {
  if (ok) {
    passed++;
    console.log(`  [PASS] ${label}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.log(`  [FAIL] ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

async function main(): Promise<void> {
console.log("\n=== the Access read path — the actor is RESOLVED (rolled back) ===");

const client = await pool.connect();
try {
  await client.query("BEGIN");

  const agent = await client.query<{
    id: string;
    membership_id: string | null;
    owner_id: string | null;
    display_code: string | null;
  }>(
    `SELECT a.id::text, a.membership_id::text,
            COALESCE(m.user_id::text, a.user_id::text) AS owner_id,
            a.display_code
       FROM app.agents a
       LEFT JOIN app.memberships m ON m.id = a.membership_id
      WHERE a.membership_id IS NOT NULL
        AND COALESCE(m.user_id::text, a.user_id::text) IS NOT NULL
      ORDER BY a.created_at ASC
      LIMIT 1`,
  );
  const row = agent.rows[0];
  check("the live database has an agent with a membership and an owner", Boolean(row));

  if (row) {
    const membershipId = row.membership_id;
    const ownerId = row.owner_id;

    // 1. A row that records the MEMBERSHIP and no agent id — exactly what
    //    the writer stores.
    await client.query(
      `INSERT INTO app.access_logs
         (id, created_at, user_id, membership_id, agent_id, agency_id, session_id,
          event, method, path, status, duration_ms, ip, ip_source, ip_trusted)
       VALUES (gen_random_uuid(), now(), $1, $2, NULL, NULL, NULL,
               'request', 'GET', '/api/v1/example', 200, 5, '203.0.113.9'::inet,
               'x-forwarded-for', true)`,
      [ownerId, membershipId],
    );

    // 2. A LOGIN row: a user, NO membership and NO agent id.
    await client.query(
      `INSERT INTO app.access_logs
         (id, created_at, user_id, membership_id, agent_id, agency_id, session_id,
          event, method, path, status, duration_ms, ip, ip_source, ip_trusted)
       VALUES (gen_random_uuid(), now(), $1, NULL, NULL, NULL, NULL,
               'login_success', 'POST', '/api/auth/sign-in/email', 200, 9,
               '203.0.113.10'::inet, 'x-forwarded-for', true)`,
      [ownerId],
    );

    const readAll = buildAccessLogReadQuery({}, { page: 1, limit: 50 });
    const all = await client.query(readAll.sql, readAll.params);
    const allRows = all.rows as Array<Record<string, unknown>>;
    check("the resolved read path runs against the live database", true, `rows=${allRows.length}`);

    const membershipRow = allRows.find((r) => r.membership_id === membershipId);
    check(
      "a row that records only the membership resolves to its agent",
      membershipRow?.agent_id === row.id,
      `agent_id=${membershipRow?.agent_id ?? "null"} expected=${row.id}`,
    );
    check(
      "the resolved row carries the agent's display code",
      Boolean(membershipRow?.agent_code),
      `agent_code=${membershipRow?.agent_code ?? "null"}`,
    );

    const loginRow = allRows.find((r) => r.event === "login_success");
    check(
      "a LOGIN row (user, no membership) resolves to the user's agent",
      loginRow?.agent_id === row.id,
      `agent_id=${loginRow?.agent_id ?? "null"} expected=${row.id}`,
    );

    const readFiltered = buildAccessLogReadQuery(
      { agent_id: row.id },
      { page: 1, limit: 50 },
    );
    const filtered = await client.query(readFiltered.sql, readFiltered.params);
    check(
      "the agent filter matches the RESOLVED agent",
      filtered.rows.length >= 2,
      `rows=${filtered.rows.length}`,
    );
    check(
      "every filtered row really belongs to that agent",
      (filtered.rows as Array<Record<string, unknown>>).every(
        (r) => r.agent_id === row.id,
      ),
      `rows=${filtered.rows.length}`,
    );

    const readNone = buildAccessLogReadQuery(
      { agent_id: "00000000-0000-4000-8000-00000000dead" },
      { page: 1, limit: 50 },
    );
    const none = await client.query(readNone.sql, readNone.params);
    check(
      "an unrelated agent filter returns no rows",
      none.rows.length === 0,
      `rows=${none.rows.length}`,
    );
  }

  await client.query("ROLLBACK");
  const after = await client.query("SELECT count(*)::int AS n FROM app.access_logs");
  check("the gate left no rows behind", after.rows[0]?.n === 0, `rows=${after.rows[0]?.n}`);
} finally {
  await client.query("ROLLBACK").catch(() => undefined);
  client.release();
}

console.log("\n=== the Calls list never exposes the caller identifiers ===");
{
  const row = projectCallLogRow({
    id: "call-1",
    display_code: "CL-0001",
    state: "ended",
    caller_number_encrypted: "enc:v1:secret",
    caller_number_hash: "hmac:v1:secret",
    caller_number_last4: "4242",
    from_hash: "unkeyed-sha256",
    to_number: "+15551234567",
    caller_state: "CA",
    routing_snapshot: { carrier: "carrier-x" },
    qualification_snapshot: { qualified: true },
  });

  for (const field of CALL_LOG_FORBIDDEN_FIELDS) {
    check(`the projection drops ${field}`, !Object.hasOwn(row, field));
  }
  check("the projection keeps the evidence the tab shows", row.id === "call-1" && row.state === "ended");
}

console.log("\n=== the Calls order is TOTAL (live) ===");
{
  const first = await calls.findManyFiltered({
    filters: {},
    scope: { viewer: "admin" },
    sortBy: "started_at",
    order: "desc",
    pagination: { page: 1, limit: 25 },
  });
  const second = await calls.findManyFiltered({
    filters: {},
    scope: { viewer: "admin" },
    sortBy: "started_at",
    order: "desc",
    pagination: { page: 1, limit: 25 },
  });

  const firstIds = first.rows.map((r) => r.id);
  const secondIds = second.rows.map((r) => r.id);
  check(
    "two identical list runs return the SAME rows in the SAME order",
    firstIds.length === secondIds.length
      && firstIds.every((id, index) => id === secondIds[index]),
    `rows=${firstIds.length}`,
  );

  // The tiebreaker is what makes that true. Prove the SQL carries it.
  const { safeCallOrderBy } = await import("../src/server/services/calls-filters");
  const order = safeCallOrderBy("started_at", "desc");
  check("the order carries the id tiebreaker", order.includes("id DESC"), order);
}

console.log("\n=== the Payments mode reaches the CANONICAL finance query (live) ===");
{
  const live = await listAdminLogs({
    tab: "payments",
    page: 1,
    limit: 25,
    mode: "live",
  });
  const test = await listAdminLogs({
    tab: "payments",
    page: 1,
    limit: 25,
    mode: "test",
  });
  const all = await listAdminLogs({
    tab: "payments",
    page: 1,
    limit: 25,
    mode: "all",
  });

  check(
    "the live mode returns only live-mode payments",
    live.rows.every((r) => r.livemode === true),
    `rows=${live.rows.length}`,
  );
  check(
    "the test mode returns only test-mode payments",
    test.rows.every((r) => r.livemode === false),
    `rows=${test.rows.length}`,
  );
  check(
    "the all mode returns at least the live and the test rows",
    all.pagination.total >= live.pagination.total + test.pagination.total,
    `all=${all.pagination.total} live=${live.pagination.total} test=${test.pagination.total}`,
  );
  check(
    "the payments tab reads the CANONICAL finance query (it carries the money fields)",
    live.rows.every((r) => "amount_cents" in r && "status" in r),
  );
}

await pool.end();

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
}

void main();
