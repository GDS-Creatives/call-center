// One-off backfill for the Phase C caller-search columns.
//
//   npm run backfill:caller-search
//
// Migration 0080 adds app.calls.caller_number_hash (HMAC-SHA256 of the caller
// digits) and app.calls.caller_number_last4. The escrow payload is encrypted
// in Node with AES-256-GCM, so PostgreSQL cannot derive the values in SQL —
// this script decrypts each row and writes the derived search columns.
//
// It is idempotent: rows that already match are skipped, and rows whose
// escrow cannot be decrypted are left masked rather than guessed.
//
// Run it ONCE after `npm run migrate` applies 0080. It is intentionally not
// wired into any request path.
import "dotenv/config";
import { Pool } from "pg";
import { decryptSecret } from "@/server/crypto";
import { callerSearchFieldsFromPlain } from "@/server/services/calls-filters";

const BATCH = 500;
const MAX_ROUNDS = 200;

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set.");
    process.exit(1);
  }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  const counts = async () => {
    const r = await pool.query<{ total: number; escrow: number; hashed: number; last4: number }>(
      `SELECT
          count(*)::int AS total,
          count(caller_number_encrypted)::int AS escrow,
          count(caller_number_hash)::int AS hashed,
          count(caller_number_last4)::int AS last4
         FROM app.calls`,
    );
    return r.rows[0];
  };

  try {
    console.log("Before:", await counts());

    let updated = 0;
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const { rows } = await pool.query<{ id: string; caller_number_encrypted: string }>(
        `SELECT id, caller_number_encrypted
           FROM app.calls
          WHERE caller_number_encrypted IS NOT NULL
            AND (caller_number_hash IS NULL OR caller_number_last4 IS NULL)
          ORDER BY id
          LIMIT $1`,
        [BATCH],
      );
      if (rows.length === 0) break;

      const derived: Array<{ id: string; hash: string; last4: string }> = [];
      for (const row of rows) {
        try {
          const fields = callerSearchFieldsFromPlain(decryptSecret(row.caller_number_encrypted));
          derived.push({ id: row.id, hash: fields.hash, last4: fields.last4 });
        } catch {
          // A corrupt/old-key escrow stays unmasked. Never guess a hash.
        }
      }
      if (derived.length === 0) {
        console.warn("The next batch could not be decrypted — stopping.");
        break;
      }

      const changed = await pool.query<{ id: string }>(
        `UPDATE app.calls c
            SET caller_number_hash = x.hash,
                caller_number_last4 = x.last4
           FROM jsonb_to_recordset($1::jsonb) AS x(id text, hash text, last4 text)
          WHERE c.id::text = x.id
            AND (c.caller_number_hash IS DISTINCT FROM x.hash
                 OR c.caller_number_last4 IS DISTINCT FROM x.last4)
        RETURNING c.id`,
        [JSON.stringify(derived)],
      );
      updated += changed.rows.length;
      console.log(`Round ${round + 1}: ${changed.rows.length} row(s) updated.`);

      if (changed.rows.length < derived.length) break;
      if (rows.length < BATCH) break;
    }

    console.log(`Backfilled ${updated} call row(s).`);
    const after = await counts();
    console.log("After:", after);
    const remaining = after.escrow - after.hashed;
    if (remaining > 0) {
      console.warn(
        `${remaining} escrow row(s) still have no hash — their escrow payload could not be decrypted. ` +
          "They stay masked and are never guessed.",
      );
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Backfill failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
