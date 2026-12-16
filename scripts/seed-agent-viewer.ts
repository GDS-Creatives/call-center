/**
 * Temporary verification helper — creates a dedicated AGENT test account so
 * the agent console can be checked in a browser without touching existing
 * users or roles. Safe to re-run: it reuses the same account.
 *
 * Usage: npx tsx scripts/seed-agent-viewer.ts
 */
import 'dotenv/config';
import { auth } from '../src/server/auth';
import { pool, query, queryOne } from '../src/server/db';

const EMAIL = process.env.AGENT_VIEWER_EMAIL || 'agent.viewer@coveragecalls.com';
const PASSWORD = process.env.AGENT_VIEWER_PASSWORD || 'Agent@12345';
const NAME = 'Agent Viewer';

async function main() {
  let user = await queryOne<{ id: string; role: string }>(
    `SELECT id, role FROM "user" WHERE lower(email)=lower($1) LIMIT 1`,
    [EMAIL],
  );

  if (!user) {
    await (auth.api as any).signUpEmail({
      body: { email: EMAIL, password: PASSWORD, name: NAME },
      headers: new Headers(),
    });
    user = await queryOne<{ id: string; role: string }>(
      `SELECT id, role FROM "user" WHERE lower(email)=lower($1) LIMIT 1`,
      [EMAIL],
    );
    if (!user) throw new Error('signUp succeeded but user not found');
    await query(`UPDATE "user" SET "emailVerified"=true, "updatedAt"=now() WHERE id=$1`, [user.id]);
    console.log('Created agent viewer', user.id);
  } else {
    await query(`UPDATE "user" SET name=$1, "emailVerified"=true, "updatedAt"=now() WHERE id=$2`, [NAME, user.id]);
    let hash: string | null = null;
    try {
      const mod: any = await import('better-auth/crypto');
      const fn = mod.hashPassword || mod.default?.hashPassword;
      if (fn) hash = await fn(PASSWORD);
    } catch {}
    if (hash) {
      const acc = await query(`SELECT id FROM account WHERE "userId"=$1 AND "providerId"='credential'`, [user.id]);
      if (acc.length === 0) {
        await query(
          `INSERT INTO account (id, "accountId", "providerId", "userId", password) VALUES ($1,$2,'credential',$3,$4)`,
          [`agentviewer_${Date.now()}`, user.id, user.id, hash],
        );
      } else {
        await query(`UPDATE account SET password=$1, "updatedAt"=now() WHERE "userId"=$2 AND "providerId"='credential'`, [hash, user.id]);
      }
    }
    console.log('Reused agent viewer', user.id);
  }

  await query(`UPDATE "user" SET role='agent', "updatedAt"=now() WHERE id=$1`, [user!.id]);

  const check: any = await (auth.api as any).signInEmail({
    body: { email: EMAIL, password: PASSWORD },
    headers: new Headers(),
  });
  console.log(check?.user ? `OK login ${EMAIL}` : 'login returned no user');
  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
