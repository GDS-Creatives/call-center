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
 * THE ROLLBACK PROOF IS MARKER-BASED.
 *
 * The gate used to assert that `app.access_logs` was EMPTY after its
 * rollback. That was only ever true on a database that had never served a
 * request — and it broke the moment the real app wrote a single row of
 * evidence. `app.access_logs` is APPEND-ONLY evidence: a genuine request (a
 * login attempt, an API call, a browser navigation) legitimately leaves a row
 * behind forever, and it can never be deleted. Asserting "the table is empty"
 * therefore fails on a healthy, busy database and proves nothing.
 *
 * So the gate tags its own rows with a per-run marker and asserts that
 * **its** rows are gone after the rollback. The pre-existing evidence in the
 * table is left alone and reported informationally.
 *
 * Usage: npm run verify:admin-logs
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { pool } from "../src/server/db";
import { buildAccessLogReadQuery } from "../src/server/repositories/access-logs";
import { buildCallsListSql } from "../src/server/repositories/calls";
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
    membership_agency_id: string | null;
  }>(
    `SELECT a.id::text, a.membership_id::text,
            COALESCE(m.user_id::text, a.user_id::text) AS owner_id,
            a.display_code,
            m.agency_id::text AS membership_agency_id
       FROM app.agents a
       LEFT JOIN app.memberships m ON m.id = a.membership_id
      WHERE a.membership_id IS NOT NULL
        AND COALESCE(m.user_id::text, a.user_id::text) IS NOT NULL
      ORDER BY a.created_at ASC
      LIMIT 1`,
  );
  const row = agent.rows[0];
  check("the live database has an agent with a membership and an owner", Boolean(row));

  // Every row this gate writes carries the per-run marker, so the rollback
  // proof can find ITS OWN rows and only its own rows — and so the checks
  // below can identify the gate's rows even on a busy database.
  const marker = `verify-admin-logs-${randomUUID()}`;

  if (row) {
    const membershipId = row.membership_id;
    const ownerId = row.owner_id;

    // 1. A row that records the MEMBERSHIP and no agent id — exactly what
    //    the writer stores.
    await client.query(
      `INSERT INTO app.access_logs
         (id, created_at, user_id, membership_id, agent_id, agency_id, session_id,
          event, method, path, status, duration_ms, ip, ip_source, ip_trusted, request_id)
       VALUES (gen_random_uuid(), now(), $1, $2, NULL, NULL, NULL,
               'request', 'GET', '/api/v1/example', 200, 5, '203.0.113.9'::inet,
               'x-forwarded-for', true, $3)`,
      [ownerId, membershipId, marker],
    );

    // 2. A LOGIN row: a user, NO membership and NO agent id.
    await client.query(
      `INSERT INTO app.access_logs
         (id, created_at, user_id, membership_id, agent_id, agency_id, session_id,
          event, method, path, status, duration_ms, ip, ip_source, ip_trusted, request_id)
       VALUES (gen_random_uuid(), now(), $1, NULL, NULL, NULL, NULL,
               'login_success', 'POST', '/api/auth/sign-in/email', 200, 9,
               '203.0.113.10'::inet, 'x-forwarded-for', true, $2)`,
      [ownerId, marker],
    );

    const readAll = buildAccessLogReadQuery({}, { page: 1, limit: 50 });
    const all = await client.query(readAll.sql, readAll.params);
    const allRows = all.rows as Array<Record<string, unknown>>;
    check("the resolved read path runs against the live database", true, `rows=${allRows.length}`);

    const membershipRow = allRows.find((r) => r.request_id === marker && r.membership_id === membershipId);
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

    const loginRow = allRows.find((r) => r.request_id === marker && r.event === "login_success");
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

    // ── THE ACCOUNT (agency) DIMENSION ────────────────────────────────────
    // The gate's membership row records NO agency (`agency_id = NULL`) — which
    // is exactly what LOGIN evidence looks like. The account must still be
    // RESOLVED from the membership, and the shared Account filter must find
    // the row through that resolved account. A filter that compared only the
    // recorded `l.agency_id` would drop this row entirely.
    const membershipAgency = row.membership_agency_id;
    check(
      "the fixture membership belongs to an account to resolve",
      Boolean(membershipAgency),
      `agency=${membershipAgency ?? "null"}`,
    );

    if (membershipAgency) {
      const resolved = membershipRow?.agency_id;
      check(
        "a row with NO recorded agency resolves its account from the membership",
        resolved === membershipAgency,
        `resolved=${resolved ?? "null"} expected=${membershipAgency}`,
      );

      // The LOGIN row carries NO membership AND NO agency — its account can
      // only come from the `au` (login-user) branch. A regression that nulled
      // only `au.agency_id` would leave login evidence with no Account and
      // outside the Account filter, so it is asserted separately.
      check(
        "the LOGIN row resolves its account from the user",
        loginRow?.agency_id === membershipAgency,
        `resolved=${loginRow?.agency_id ?? "null"} expected=${membershipAgency}`,
      );

      const byAccount = buildAccessLogReadQuery(
        { agency_id: membershipAgency },
        { page: 1, limit: 50 },
      );
      const accountRows = await client.query(byAccount.sql, byAccount.params);
      const found = (accountRows.rows as Array<Record<string, unknown>>).some(
        (r) => r.request_id === marker,
      );
      check(
        "the Account filter FINDS a row whose account was resolved, not recorded",
        found,
        `account=${membershipAgency} rows=${accountRows.rows.length}`,
      );
    }
  }

  await client.query("ROLLBACK");
  // The MARKER-BASED rollback proof: the gate's own rows must be gone. The
  // table is APPEND-ONLY evidence — a real request legitimately leaves a row
  // behind forever — so asserting "the table is empty" would fail on a busy
  // database and prove nothing.
  const ownRows = await client.query(
    `SELECT count(*)::int AS n FROM app.access_logs WHERE request_id = $1`,
    [marker],
  );
  check(
    "the gate's OWN rows did not persist (the transaction was rolled back)",
    ownRows.rows[0]?.n === 0,
    `marker rows=${ownRows.rows[0]?.n}`,
  );

  // The pre-existing evidence in the table is NOT the gate's business: it is
  // append-only evidence of real requests and can never be deleted. It is
  // reported informationally, never asserted to be empty.
  const after = await client.query(`SELECT count(*)::int AS n FROM app.access_logs`);
  console.log(
    `  [info] app.access_logs holds ${after.rows[0]?.n} pre-existing evidence row(s) — untouched by this gate`,
  );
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
  // (1) THE SHIPPING SQL. The gate asserts the string the repository really
  //     sends — not a helper's output and not a re-implementation — because a
  //     helper assertion cannot detect the repository switching to a different
  //     ORDER BY. The tiebreaker must be present in BOTH the inner CTE (the
  //     page) and the outer query (the total order the export cut-off uses).
  const shipping = buildCallsListSql({
    filters: {},
    scope: { viewer: "admin" },
    sortBy: "started_at",
    order: "desc",
    pagination: { page: 1, limit: 25 },
  });
  check(
    "the SHIPPING Calls SQL carries the id tiebreaker in the inner page query",
    /ORDER BY started_at DESC NULLS LAST, id DESC/i.test(shipping.sql),
    shipping.sql.match(/ORDER BY [^)]+/i)?.[0] ?? "",
  );
  check(
    "the SHIPPING Calls SQL carries the id tiebreaker in the outer query",
    /ORDER BY limited\.started_at DESC NULLS LAST, limited\.id DESC/i.test(shipping.sql),
    shipping.sql.match(/ORDER BY limited\.[^)]+/i)?.[0] ?? "",
  );

  // (2) CONTROLLED TIED ROWS. On the live database there are currently NO
  //     rows that share a `started_at` (the gate proved it), so comparing two
  //     list runs proves nothing about the tiebreaker — a broken ORDER BY
  //     would pass. So the gate CREATES its own tie: four calls with the SAME
  //     `started_at` and DIFFERENT ids, inserted inside a rolled-back
  //     transaction. Only the `id` tiebreaker can order them.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const anchor = await client.query<{ agency_id: string; campaign_id: string }>(
      `SELECT agency_id::text, campaign_id::text
         FROM app.calls
        WHERE agency_id IS NOT NULL AND campaign_id IS NOT NULL
        LIMIT 1`,
    );
    const base = anchor.rows[0];

    if (!base) {
      check("the live database has a call to anchor the tiebreaker fixture", false, "no calls");
    } else {
      const marker = `verify-admin-logs-${randomUUID()}`;
      const tieAt = "2999-01-01T00:00:00.000Z";
      // Four deliberate ties with ids whose UUID order is NOT the insertion
      // order, so a broken ORDER BY cannot accidentally agree.
      const ids = [
        "3f6d2a10-0000-4000-8000-00000000000c",
        "3f6d2a10-0000-4000-8000-00000000000a",
        "3f6d2a10-0000-4000-8000-00000000000d",
        "3f6d2a10-0000-4000-8000-00000000000b",
      ];
      for (const [index, id] of ids.entries()) {
        await client.query(
          `INSERT INTO app.calls
             (id, agency_id, campaign_id, provider, provider_call_id, state,
              started_at, display_code, routing_snapshot, qualification_snapshot)
           VALUES ($1::uuid, $2::uuid, $3::uuid, 'verify-admin-logs', $4,
                   'received', $5::timestamptz, $6, '{}'::jsonb, '{}'::jsonb)`,
          [id, base.agency_id, base.campaign_id, `${marker}-${index}`, tieAt, `CL-${marker}-${index}`],
        );
      }

      const listRun = async () => {
        // The SAME shipping SQL, run on the SAME connection the fixture rows
        // were written on. The repository's own `findManyFiltered` borrows the
        // shared product pool, so it cannot see rows that are still inside an
        // uncommitted transaction — the fixture would be invisible to it.
        const built = buildCallsListSql({
          filters: {},
          scope: { viewer: "admin" },
          sortBy: "started_at",
          order: "desc",
          pagination: { page: 1, limit: 25 },
        });
        const result = await client.query(built.sql, built.values);
        return result.rows as Array<{ id: string }>;
      };

      const first = await listRun();
      const second = await listRun();

      const firstIds = first.map((r) => r.id);
      const secondIds = second.map((r) => r.id);
      check(
        "two identical list runs return the SAME rows in the SAME order",
        firstIds.length === secondIds.length
          && firstIds.every((id, index) => id === secondIds[index]),
        `rows=${firstIds.length}`,
      );

      const tiedRows = first
        .filter((r) => ids.includes(r.id))
        .map((r) => r.id);
      check(
        "the gate's TIED rows all appear in the list",
        tiedRows.length === ids.length,
        `found=${tiedRows.length} expected=${ids.length}`,
      );

      // The tied group must come back in strictly descending id order — the
      // order ONLY the tiebreaker can produce.
      const sortedDesc = [...tiedRows].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
      check(
        "the TIED rows are ordered by the id tiebreaker (descending)",
        tiedRows.length > 1
          && tiedRows.every((id, index) => id === sortedDesc[index]),
        `order=${tiedRows.join(",")}`,
      );

      await client.query("ROLLBACK");
      const own = await client.query(
        `SELECT count(*)::int AS n FROM app.calls WHERE provider_call_id LIKE $1`,
        [`${marker}-%`],
      );
      check(
        "the gate's OWN tied rows did not persist (the transaction was rolled back)",
        own.rows[0]?.n === 0,
        `marker rows=${own.rows[0]?.n}`,
      );
    }
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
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
  // No mode at all — the canonical default. It MUST behave exactly like the
  // explicit live mode, or a caller that omits the filter sees a different
  // set than one that asks for "live".
  const defaulted = await listAdminLogs({
    tab: "payments",
    page: 1,
    limit: 25,
  });

  // The checks below are only meaningful when BOTH datasets are populated:
  // `every()` over an empty array is vacuously true, and an empty mode would
  // let a broken implementation pass. So the dataset is asserted first.
  check(
    "the live dataset is populated (the mode checks are not vacuous)",
    live.pagination.total > 0 && live.rows.length > 0,
    `total=${live.pagination.total}`,
  );
  check(
    "the test dataset is populated (the mode checks are not vacuous)",
    test.pagination.total > 0 && test.rows.length > 0,
    `total=${test.pagination.total}`,
  );
  check(
    "the live mode returns only live-mode payments",
    live.rows.length > 0 && live.rows.every((r) => r.livemode === true),
    `rows=${live.rows.length}`,
  );
  check(
    "the test mode returns only test-mode payments",
    test.rows.length > 0 && test.rows.every((r) => r.livemode === false),
    `rows=${test.rows.length}`,
  );
  check(
    "the all mode returns EXACTLY the live and the test rows",
    all.pagination.total === live.pagination.total + test.pagination.total,
    `all=${all.pagination.total} live=${live.pagination.total} test=${test.pagination.total}`,
  );
  check(
    "the no-mode default behaves exactly like the live mode",
    defaulted.pagination.total === live.pagination.total
      && defaulted.rows.length === live.rows.length
      && defaulted.rows.every((r, index) => r.id === live.rows[index]?.id),
    `default=${defaulted.pagination.total} live=${live.pagination.total}`,
  );
  check(
    "the payments tab reads the CANONICAL finance query (it carries the money fields)",
    live.rows.length > 0 && live.rows.every((r) => "amount_cents" in r && "status" in r),
  );
}

await pool.end();

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
}

void main();
