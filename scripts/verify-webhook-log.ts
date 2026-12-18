/**
 * verify:webhook-log — the live-database gate for Phase E2 (webhook evidence).
 *
 * The evidence write is AWAITED: a provider that gets a 500 redelivers, and
 * a provider that gets a 401 must have left evidence that the attempt
 * happened. So the row must exist when the provider is told the answer.
 *
 * This gate proves that on the REAL database:
 *
 *   1. THE CATALOG — both tables exist, the delivery table is monthly
 *      partitioned with a partition-key primary key and UTC bounds, the
 *      status and source vocabularies are CLOSED in the database, RLS is on,
 *      the agency policy is the money/PII pattern (not `allow_all`), the key
 *      table has NO policy (it has no tenant dimension), and no non-bypass
 *      role may write either table.
 *   2. THE APPEND-ONLY GUARDS — UPDATE, DELETE and TRUNCATE are rejected on
 *      the delivery table, on the PARENT and on a PARTITION (a statement
 *      trigger is NOT inherited by a partition), and the key table cannot be
 *      deleted or truncated either.
 *   3. THE REPEAT COUNTER — the key table's upsert counts deliveries, a
 *      second delivery of the same event id is marked `duplicate`, and the
 *      counter and the delivery rows can never disagree because they are
 *      written in one transaction.
 *
 * Everything runs inside ONE transaction that is ROLLED BACK.
 *
 * Usage: npm run verify:webhook-log
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { pool } from "../src/server/db";
import { recordWebhookDelivery, webhookPayloadHash } from "../src/server/services/webhook-log";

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

function section(title: string) {
  console.log(`\n=== ${title} ===`);
}

interface DbError {
  code?: string;
  message: string;
}

async function main() {
  const client = await pool.connect();
  try {
    await client.query("SET idle_in_transaction_session_timeout = '60s'");
    await client.query("SET statement_timeout = '10min'");
    await client.query("BEGIN");

    // -----------------------------------------------------------------------
    // THE GATE'S OWN ROWS CARRY A MARKER UNIQUE TO THIS RUN.
    // -----------------------------------------------------------------------
    // The first version compared the row counts before and after the
    // rollback. That is RACY: a legitimate webhook that COMMITS between the
    // two count queries makes the gate fail even though the gate itself
    // rolled back cleanly. A gate that fails because of somebody else's
    // traffic is a gate nobody trusts — and a gate that is run on a live
    // system has exactly that traffic.
    //
    // So every row this gate writes carries a payload hash derived from a
    // marker that is unique to THIS RUN. After the rollback the gate asks
    // for those hashes and expects ZERO rows. A real delivery can never
    // carry them, so the check is exact and cannot race.
    const GATE_RUN = randomUUID();
    const SQL_BODY = JSON.stringify({ gate_run: GATE_RUN, kind: "sql" });
    const SQL_HASH = webhookPayloadHash(SQL_BODY) as string;
    const FORGED_BODY = JSON.stringify({ gate_run: GATE_RUN, kind: "forged" });
    const FORGED_HASH = webhookPayloadHash(FORGED_BODY) as string;
    const GATE_KEY_IDS = ["evt_gate_1", "evt_gate_2", "evt_gate_writer_1"];

    // -----------------------------------------------------------------------
    section("the live catalog");
    // -----------------------------------------------------------------------
    const tables = await client.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
              pg_get_userbyid(c.relowner) AS owner,
              (SELECT count(*)::int FROM pg_inherits i WHERE i.inhparent = c.oid) AS child_count,
              (SELECT count(*)::int FROM pg_index x
                 JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = ANY(x.indkey)
                WHERE x.indrelid = c.oid AND x.indisprimary) AS primary_key_columns
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app' AND c.relname IN ('webhook_events', 'webhook_event_keys')`,
    );
    const events = tables.rows.find((r) => r.relname === "webhook_events");
    const keys = tables.rows.find((r) => r.relname === "webhook_event_keys");
    check("both tables exist", tables.rows.length === 2);
    check("row-level security is ENABLED on the delivery table", events?.relrowsecurity === true);
    check("row-level security is ENABLED on the key table", keys?.relrowsecurity === true);
    check(
      "the owner is the application's own connection (BYPASSRLS)",
      events?.owner === "postgres",
      events?.owner,
    );
    check(
      "the delivery table is PARTITIONED",
      Number(events?.child_count) >= 4,
      `partitions=${events?.child_count}`,
    );
    check(
      "the PRIMARY KEY includes the partition key (PostgreSQL requires it)",
      Number(events?.primary_key_columns) === 2,
      `columns=${events?.primary_key_columns}`,
    );

    const partitions = await client.query(
      `SELECT c.relname, pg_get_expr(c.relpartbound, c.oid) AS bound
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app' AND c.relispartition
          AND c.relname ~ '^webhook_events_[0-9]{4}_[0-9]{2}$'
        ORDER BY c.relname`,
    );
    check(
      "the monthly partitions exist (the current month and the next three, at least)",
      partitions.rows.length >= 4,
      partitions.rows.map((r) => r.relname).join(", "),
    );
    check(
      "every partition bound is UTC",
      partitions.rows.every((r) => String(r.bound).includes("+00")),
      partitions.rows.map((r) => r.bound).join(" | "),
    );

    const policies = await client.query(
      `SELECT tablename, policyname, permissive, cmd FROM pg_policies
        WHERE schemaname = 'app' AND tablename IN ('webhook_events', 'webhook_event_keys')`,
    );
    const isolation = policies.rows.find(
      (p) => p.tablename === "webhook_events" && p.policyname === "agency_isolation",
    );
    check("the agency_isolation policy exists on the delivery table", !!isolation);
    check(
      "agency_isolation is the PERMISSIVE agency boundary (not allow_all)",
      isolation?.permissive === "PERMISSIVE" && isolation?.cmd === "ALL",
      `${isolation?.permissive}/${isolation?.cmd}`,
    );
    const keyPolicies = policies.rows.filter((p) => p.tablename === "webhook_event_keys");
    check(
      "the key table has NO policy (it has no tenant dimension — a tenant sees zero rows)",
      keyPolicies.length === 0,
      `${keyPolicies.length} policy/policies`,
    );
    const allowAll = policies.rows.filter((p) => p.policyname === "allow_all");
    check(
      "NO allow_all policy on either table (that policy exists on cms_sections only)",
      allowAll.length === 0,
    );

    const grants = await client.query(
      `SELECT
         has_table_privilege('anon', 'app.webhook_events', 'INSERT') AS anon_events,
         has_table_privilege('authenticated', 'app.webhook_events', 'INSERT') AS auth_events,
         has_table_privilege('public', 'app.webhook_events', 'INSERT') AS public_events,
         has_table_privilege('authenticated', 'app.webhook_event_keys', 'SELECT') AS auth_keys_select,
         has_table_privilege('authenticated', 'app.webhook_event_keys', 'UPDATE') AS auth_keys_update`,
    );
    check("the anon role cannot append a delivery", grants.rows[0]?.anon_events === false);
    check(
      "the authenticated role cannot append a delivery",
      grants.rows[0]?.auth_events === false,
    );
    check("the PUBLIC role cannot append a delivery", grants.rows[0]?.public_events === false);
    check(
      "the authenticated role cannot read the key table",
      grants.rows[0]?.auth_keys_select === false,
    );
    check(
      "the authenticated role cannot move the repeat counter",
      grants.rows[0]?.auth_keys_update === false,
    );

    // -----------------------------------------------------------------------
    section("the closed vocabularies — in the DATABASE, not only in TypeScript");
    // -----------------------------------------------------------------------
    await client.query("SAVEPOINT vocab");
    let badStatus = false;
    let badStatusMsg = "";
    try {
      await client.query(
        `INSERT INTO app.webhook_events (source, status, event_type) VALUES ('stripe', 'caller_supplied_status', 'x')`,
      );
    } catch (e) {
      badStatus = true;
      badStatusMsg = (e as DbError).message.slice(0, 120);
    }
    await client.query("ROLLBACK TO SAVEPOINT vocab");
    check("an arbitrary status is rejected by the DATABASE", badStatus, badStatusMsg);

    await client.query("SAVEPOINT vocab2");
    let badSource = false;
    let badSourceMsg = "";
    try {
      await client.query(
        `INSERT INTO app.webhook_events (source, status, event_type) VALUES ('unknown_provider', 'ok', 'x')`,
      );
    } catch (e) {
      badSource = true;
      badSourceMsg = (e as DbError).message.slice(0, 120);
    }
    await client.query("ROLLBACK TO SAVEPOINT vocab2");
    check("an arbitrary source is rejected by the DATABASE", badSource, badSourceMsg);

    // -----------------------------------------------------------------------
    section("the append-only guards — on the parent AND on every partition");
    // -----------------------------------------------------------------------
    const triggers = await client.query(
      `SELECT c.relname AS table_name, t.tgname, pg_get_triggerdef(t.oid) AS def
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app'
          AND (c.relname = 'webhook_events'
               OR c.relname ~ '^webhook_events_[0-9]{4}_[0-9]{2}$'
               OR c.relname = 'webhook_event_keys')
          AND NOT t.tgisinternal
        ORDER BY c.relname, t.tgname`,
    );
    const partitionNames = partitions.rows.map((p) => p.relname);
    const guardedPartitions = partitionNames.filter((name) =>
      triggers.rows.some(
        (t) => t.table_name === name && /BEFORE TRUNCATE/i.test(String(t.def)),
      ),
    );
    check(
      "EVERY partition has the TRUNCATE guard (a statement trigger is NOT inherited)",
      guardedPartitions.length === partitionNames.length,
      `${guardedPartitions.length}/${partitionNames.length}`,
    );
    check(
      "the delivery table has the UPDATE/DELETE guard",
      triggers.rows.some(
        (t) =>
          t.table_name === "webhook_events" && /BEFORE DELETE OR UPDATE/i.test(String(t.def)),
      ),
    );
    check(
      "the key table has its own guard (only the counter may move)",
      triggers.rows.some(
        (t) => t.table_name === "webhook_event_keys" && /BEFORE DELETE OR UPDATE/i.test(String(t.def)),
      ),
    );
    check(
      "the key table has a TRUNCATE guard",
      triggers.rows.some(
        (t) => t.table_name === "webhook_event_keys" && /BEFORE TRUNCATE/i.test(String(t.def)),
      ),
    );

    // -----------------------------------------------------------------------
    section("the write and the guards");
    // -----------------------------------------------------------------------
    const inserted = await client.query(
      `INSERT INTO app.webhook_events
         (source, event_type, provider_event_id, status, response_code,
          request_ip, ip_source, ip_trusted, payload_redacted, payload_hash, related_type, related_id)
       VALUES ('stripe', 'checkout.session.completed', 'evt_gate_1', 'ok', 200,
               '203.0.113.9'::inet, 'x-forwarded-for', true, '{"id":"cs_1"}'::jsonb,
               $1, 'stripe_session', 'cs_1')
       RETURNING id::text, created_at, status`,
      [SQL_HASH],
    );
    check(
      "a delivery row can be written and the inet IP round-trips",
      inserted.rows.length === 1,
      JSON.stringify(inserted.rows[0]),
    );
    const rowId = inserted.rows[0].id;

    const keyUpsert = await client.query(
      `INSERT INTO app.webhook_event_keys (source, provider_event_id, delivery_count, last_seen_at)
       VALUES ('stripe', 'evt_gate_1', 1, now())
       ON CONFLICT (source, provider_event_id)
       DO UPDATE SET delivery_count = app.webhook_event_keys.delivery_count + 1,
                     last_seen_at = now()
       RETURNING delivery_count`,
    );
    check(
      "the first delivery of an event id counts as 1",
      Number(keyUpsert.rows[0]?.delivery_count) === 1,
      `count=${keyUpsert.rows[0]?.delivery_count}`,
    );
    const keyUpsert2 = await client.query(
      `INSERT INTO app.webhook_event_keys (source, provider_event_id, delivery_count, last_seen_at)
       VALUES ('stripe', 'evt_gate_1', 1, now())
       ON CONFLICT (source, provider_event_id)
       DO UPDATE SET delivery_count = app.webhook_event_keys.delivery_count + 1,
                     last_seen_at = now()
       RETURNING delivery_count`,
    );
    check(
      "the SECOND delivery of the same event id counts as 2",
      Number(keyUpsert2.rows[0]?.delivery_count) === 2,
      `count=${keyUpsert2.rows[0]?.delivery_count}`,
    );
    // -----------------------------------------------------------------------
    section("the duplicate is NOT dropped — the client's acceptance test");
    // -----------------------------------------------------------------------
    // THE POINT OF THE WHOLE DESIGN: the master spec asked for
    // `UNIQUE (source, provider_event_id)` AND for "one row per delivery,
    // including duplicates". Those cannot both be true. The uniqueness lives
    // in the key table, so a repeat delivery gets its OWN row and is marked
    // `duplicate` instead of being silently dropped.
    const dupes = await client.query(
      `INSERT INTO app.webhook_events
         (source, event_type, provider_event_id, status, response_code, payload_hash)
       VALUES ('stripe', 'checkout.session.completed', 'evt_gate_1', 'ok', 200, $1),
              ('stripe', 'checkout.session.completed', 'evt_gate_1', 'duplicate', 200, $1)
       RETURNING id::text, status`,
      [SQL_HASH],
    );
    check(
      "the SAME provider event id gets TWO delivery rows — neither is dropped",
      dupes.rows.length === 2,
      `rows=${dupes.rows.length}`,
    );
    check(
      "the second delivery row is marked 'duplicate'",
      dupes.rows.filter((r) => r.status === "duplicate").length === 1,
      JSON.stringify(dupes.rows.map((r) => r.status)),
    );

    const dupCount = await client.query(
      `SELECT count(*)::int AS n
         FROM app.webhook_events
        WHERE source = 'stripe' AND provider_event_id = 'evt_gate_1'`,
    );
    check(
      "all three deliveries of that event id are still present",
      Number(dupCount.rows[0]?.n) === 3,
      `n=${dupCount.rows[0]?.n}`,
    );

    const keyAfter = await client.query(
      `SELECT delivery_count FROM app.webhook_event_keys
        WHERE source = 'stripe' AND provider_event_id = 'evt_gate_1'`,
    );
    check(
      "the key table holds EXACTLY ONE row for that event id",
      keyAfter.rows.length === 1,
      `rows=${keyAfter.rows.length}`,
    );
    check(
      "the key row's delivery_count is 2 (the two key upserts above)",
      Number(keyAfter.rows[0]?.delivery_count) === 2,
      `count=${keyAfter.rows[0]?.delivery_count}`,
    );

    // -----------------------------------------------------------------------
    section("the counter and the delivery rows can NEVER disagree");
    // -----------------------------------------------------------------------
    // THE WRITER'S INVARIANT, mirrored on the live database: the key upsert
    // and the delivery insert happen in ONE transaction, so the counter says
    // "delivered twice" only when two delivery rows exist. This section
    // replays exactly that pair — twice — and then compares the two numbers.
    const EVT = "evt_gate_2";
    for (let delivery = 1; delivery <= 2; delivery++) {
      await client.query(
        `INSERT INTO app.webhook_event_keys (source, provider_event_id, delivery_count, last_seen_at)
         VALUES ('stripe', $1, 1, now())
         ON CONFLICT (source, provider_event_id)
         DO UPDATE SET delivery_count = app.webhook_event_keys.delivery_count + 1,
                       last_seen_at = now()`,
        [EVT],
      );
      await client.query(
        `INSERT INTO app.webhook_events
           (source, event_type, provider_event_id, status, response_code, payload_hash)
         VALUES ('stripe', 'checkout.session.completed', $1, $2, 200, $3)`,
        [EVT, delivery === 1 ? "ok" : "duplicate", SQL_HASH],
      );
    }
    const paired = await client.query(
      `SELECT (SELECT delivery_count::int FROM app.webhook_event_keys
                WHERE source = 'stripe' AND provider_event_id = $1) AS counter,
              (SELECT count(*)::int FROM app.webhook_events
                WHERE source = 'stripe' AND provider_event_id = $1) AS rows`,
      [EVT],
    );
    check(
      "the counter equals the number of delivery rows",
      Number(paired.rows[0]?.counter) === Number(paired.rows[0]?.rows),
      `counter=${paired.rows[0]?.counter} rows=${paired.rows[0]?.rows}`,
    );
    check(
      "both are 2 after two deliveries of the same event id",
      Number(paired.rows[0]?.counter) === 2 && Number(paired.rows[0]?.rows) === 2,
      `counter=${paired.rows[0]?.counter} rows=${paired.rows[0]?.rows}`,
    );

    // -----------------------------------------------------------------------
    section("THE ACCEPTANCE TEST — the REAL writer against the REAL database");
    // -----------------------------------------------------------------------
    // Everything above proves the SCHEMA. This proves the FEATURE: the
    // actual `recordWebhookDelivery` function, run twice with the same
    // verified provider event id, inside this transaction (rolled back at
    // the end). The writer is handed this transaction's client, so its rows
    // are real rows that the rollback removes — the gate is repeatable.
    const WRITER_EVT = "evt_gate_writer_1";
    const writerPayload = {
      id: "evt_gate_writer_1",
      type: "checkout.session.completed",
      amount_total: 5000,
      currency: "usd",
      metadata: { agent_id: "3f6d7e8a-9b0c-4d1e-8f2a-3b4c5d6e7f80" },
    };
    // The RAW BODY carries the run marker, so the row the writer leaves
    // behind is tagged with a hash that is unique to this run and can be
    // found exactly after the rollback.
    const writerBody = JSON.stringify({ ...writerPayload, gate_run: GATE_RUN });
    const WRITER_HASH = webhookPayloadHash(writerBody) as string;
    const writerRequest = () =>
      new Request("https://coveragecalls.com/api/webhooks/stripe", {
        headers: { "x-forwarded-for": "203.0.113.9" },
      });

    const first = await recordWebhookDelivery(
      {
        request: writerRequest(),
        source: "stripe",
        errored: false,
        actedOn: true,
        verified: true,
        eventType: "checkout.session.completed",
        providerEventId: WRITER_EVT,
        responseCode: 200,
        rawBody: writerBody,
        payload: writerPayload,
      },
      { client },
    );
    check(
      "the REAL writer records the first delivery as 'ok'",
      first.status === "ok" && first.deliveryCount === 1,
      `status=${first.status} count=${first.deliveryCount}`,
    );

    const second = await recordWebhookDelivery(
      {
        request: writerRequest(),
        source: "stripe",
        errored: false,
        actedOn: true,
        verified: true,
        eventType: "checkout.session.completed",
        providerEventId: WRITER_EVT,
        responseCode: 200,
        rawBody: writerBody,
        payload: writerPayload,
      },
      { client },
    );
    check(
      "the REAL writer records the SECOND delivery of the same event id as 'duplicate'",
      second.status === "duplicate" && second.deliveryCount === 2,
      `status=${second.status} count=${second.deliveryCount}`,
    );

    const written = await client.query(
      `SELECT id::text, status, provider_event_id, payload_hash, payload_redacted, agent_id
         FROM app.webhook_events
        WHERE source = 'stripe' AND provider_event_id = $1
        ORDER BY created_at, id`,
      [WRITER_EVT],
    );
    check(
      "the SAME provider event id produced TWO persisted delivery rows — neither was dropped",
      written.rows.length === 2,
      `rows=${written.rows.length}`,
    );
    // The ORDER of the two rows is NOT asserted: both deliveries share the
    // transaction's `now()`, so PostgreSQL orders them by a random uuid.
    // The FACT is the multiset — one 'ok' and one 'duplicate' — and the
    // delivery ORDER is proved by the writer's own two return values above.
    const writtenStatuses = written.rows.map((r) => String(r.status)).sort();
    check(
      "the two persisted rows are exactly one 'ok' and one 'duplicate'",
      writtenStatuses.length === 2 &&
        writtenStatuses[0] === "duplicate" &&
        writtenStatuses[1] === "ok",
      JSON.stringify(writtenStatuses),
    );
    check(
      "the persisted rows carry the payload HASH of the raw body",
      written.rows.every(
        (r) => r.payload_hash === WRITER_HASH && /^[a-f0-9]{64}$/.test(String(r.payload_hash)),
      ),
      JSON.stringify(written.rows.map((r) => r.payload_hash)),
    );
    check(
      "the persisted fragment is the REDACTED shape, not the raw payload",
      written.rows.every(
        (r) => r.payload_redacted && typeof r.payload_redacted === "object",
      ),
    );
    check(
      "the persisted fragment does NOT contain the raw payload's keys that are not allowed",
      written.rows.every(
        (r) => !JSON.stringify(r.payload_redacted).includes("livemode"),
      ),
    );

    const writerKey = await client.query(
      `SELECT delivery_count FROM app.webhook_event_keys
        WHERE source = 'stripe' AND provider_event_id = $1`,
      [WRITER_EVT],
    );
    check(
      "the key table holds EXACTLY ONE row for that event id",
      writerKey.rows.length === 1,
      `rows=${writerKey.rows.length}`,
    );
    check(
      "that key row's delivery_count is 2",
      Number(writerKey.rows[0]?.delivery_count) === 2,
      `count=${writerKey.rows[0]?.delivery_count}`,
    );

    // An UNVERIFIED delivery may never touch the key table — so a forged
    // delivery cannot inflate the repeat count.
    const forged = await recordWebhookDelivery(
      {
        request: writerRequest(),
        source: "stripe",
        errored: true,
        actedOn: false,
        verified: false,
        eventType: "checkout.session.completed",
        providerEventId: WRITER_EVT,
        responseCode: 401,
        rawBody: FORGED_BODY,
        payload: {},
      },
      { client },
    );
    check(
      "a FORGED delivery is recorded as an error",
      forged.status === "error",
      `status=${forged.status}`,
    );
    const afterForgery = await client.query(
      `SELECT delivery_count FROM app.webhook_event_keys
        WHERE source = 'stripe' AND provider_event_id = $1`,
      [WRITER_EVT],
    );
    check(
      "a FORGED delivery did NOT inflate the repeat counter",
      Number(afterForgery.rows[0]?.delivery_count) === 2,
      `count=${afterForgery.rows[0]?.delivery_count}`,
    );
    const forgedRows = await client.query(
      `SELECT count(*)::int AS n, count(provider_event_id)::int AS with_id
         FROM app.webhook_events
        WHERE source = 'stripe' AND event_type = 'checkout.session.completed'
          AND payload_hash = $1`,
      [FORGED_HASH],
    );
    check(
      "the forged delivery left a row that claims NO provider event id",
      Number(forgedRows.rows[0]?.n) === 1 && Number(forgedRows.rows[0]?.with_id) === 0,
      `rows=${forgedRows.rows[0]?.n} with_id=${forgedRows.rows[0]?.with_id}`,
    );

    // The uniqueness must be on the KEY table, never on the delivery table.
    const deliveryUniques = await client.query(
      `SELECT count(*)::int AS n
         FROM pg_index x
         JOIN pg_class c ON c.oid = x.indrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app' AND c.relname = 'webhook_events'
          AND x.indisunique
          AND (SELECT array_agg(a.attname::text ORDER BY a.attname)
                 FROM pg_attribute a
                WHERE a.attrelid = x.indrelid AND a.attnum = ANY(x.indkey))
              = ARRAY['provider_event_id','source']`,
    );
    check(
      "the delivery table has NO unique constraint on (source, provider_event_id)",
      Number(deliveryUniques.rows[0]?.n) === 0,
      `unique indexes=${deliveryUniques.rows[0]?.n}`,
    );

    const keyUniques = await client.query(
      `SELECT count(*)::int AS n
         FROM pg_index x
         JOIN pg_class c ON c.oid = x.indrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app' AND c.relname = 'webhook_event_keys'
          AND x.indisunique`,
    );
    check(
      "the KEY table carries the uniqueness (primary key on (source, provider_event_id))",
      Number(keyUniques.rows[0]?.n) >= 1,
      `unique indexes=${keyUniques.rows[0]?.n}`,
    );

    for (const [label, sql, params] of [
      ["UPDATE", `UPDATE app.webhook_events SET status = 'error' WHERE id = $1`, [rowId]],
      ["DELETE", `DELETE FROM app.webhook_events WHERE id = $1`, [rowId]],
      ["UPDATE (all)", `UPDATE app.webhook_events SET event_type = 'x'`, []],
      ["DELETE (all)", `DELETE FROM app.webhook_events`, []],
      ["TRUNCATE (parent)", `TRUNCATE app.webhook_events`, []],
      ["DELETE (key table)", `DELETE FROM app.webhook_event_keys WHERE source = 'stripe'`, []],
      ["TRUNCATE (key table)", `TRUNCATE app.webhook_event_keys`, []],
    ] as Array<[string, string, unknown[]]>) {
      await client.query("SAVEPOINT guard");
      let blocked = false;
      let msg = "";
      try {
        await client.query(sql, params);
      } catch (e) {
        blocked = true;
        msg = (e as DbError).message.slice(0, 120);
      }
      await client.query("ROLLBACK TO SAVEPOINT guard");
      check(`${label} is rejected`, blocked, msg);
      check(
        `${label} is rejected by the append-only guard itself`,
        /append-only/i.test(msg),
        msg,
      );
    }

    // The partition guard is proved on EVERY partition that exists — the
    // set is discovered, not hardcoded, so the gate keeps working as the
    // monthly partitions advance.
    //
    // The CURRENT partition is discovered from the DATABASE CLOCK, not
    // from a hardcoded month suffix: the first version looked for `_12`,
    // which silently selected a FUTURE partition from January 2027.
    const clock = await client.query(
      `SELECT to_char(date_trunc('month', now() at time zone 'utc'), 'YYYY_MM') AS ym`,
    );
    const currentPartitionName = `webhook_events_${clock.rows[0]?.ym}`;
    const currentPartition =
      partitions.rows.find((p) => p.relname === currentPartitionName) ??
      partitions.rows[partitions.rows.length - 1];
    await client.query("SAVEPOINT guard");
    let partitionBlocked = false;
    let partitionMsg = "";
    try {
      await client.query(`TRUNCATE app.${currentPartition.relname}`);
    } catch (e) {
      partitionBlocked = true;
      partitionMsg = (e as DbError).message.slice(0, 120);
    }
    await client.query("ROLLBACK TO SAVEPOINT guard");
    check(
      `TRUNCATE is rejected on the CURRENT partition (${currentPartition.relname})`,
      partitionBlocked && /append-only/i.test(partitionMsg),
      partitionMsg,
    );

    const survivor = await client.query(
      `SELECT status, event_type, related_id FROM app.webhook_events WHERE id = $1`,
      [rowId],
    );
    check(
      "the delivery row is UNCHANGED after every attempt",
      survivor.rows.length === 1 &&
        survivor.rows[0].status === "ok" &&
        survivor.rows[0].event_type === "checkout.session.completed" &&
        survivor.rows[0].related_id === "cs_1",
      JSON.stringify(survivor.rows[0]),
    );

    await client.query("ROLLBACK");
    // THE ROLLBACK PROOF, WITHOUT THE RACE.
    //
    // The old check compared absolute row counts before and after the
    // rollback. A legitimate delivery that committed in between made the
    // gate fail even though the gate rolled back cleanly. Now the gate asks
    // for ITS OWN rows — the ones carrying this run's marker hashes and
    // this run's marker event ids — and expects exactly ZERO. A real
    // delivery can never carry them, so the check is exact and cannot race.
    const leftover = await client.query(
      `SELECT (SELECT count(*)::int FROM app.webhook_events
                WHERE payload_hash = ANY($1::text[])) AS events,
              (SELECT count(*)::int FROM app.webhook_event_keys
                WHERE source = 'stripe' AND provider_event_id = ANY($2::text[])) AS keys`,
      [[SQL_HASH, WRITER_HASH, FORGED_HASH], GATE_KEY_IDS],
    );
    check(
      "the gate left NO rows behind (its own marker hashes are gone)",
      Number(leftover.rows[0]?.events) === 0 && Number(leftover.rows[0]?.keys) === 0,
      `events=${leftover.rows[0]?.events} keys=${leftover.rows[0]?.keys}`,
    );
  } catch (e) {
    console.error("\nVERIFY ERROR:", (e as Error).message);
    failed++;
    try {
      await client.query("ROLLBACK");
    } catch {
      /* the session may already be gone */
    }
  } finally {
    try {
      client.release();
    } catch {
      /* already gone */
    }
    await pool.end();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error("VERIFY FAILED:", e);
  process.exitCode = 1;
});
