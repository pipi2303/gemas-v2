import type { Pool } from 'pg';
let storage: Pool | undefined;
export async function restoreRevocations(pool: Pool) {
  await pool.query('CREATE TABLE IF NOT EXISTS worker_revocations(jti text PRIMARY KEY, expires bigint NOT NULL)');
  await pool.query('DELETE FROM worker_revocations WHERE expires <= $1',[Date.now()]);
  for (const row of (await pool.query('SELECT jti,expires FROM worker_revocations')).rows)
    blacklist.set(row.jti,Number(row.expires));
  storage=pool;
}
const blacklist = new Map<string, number>(); // jti -> expiry timestamp

export async function blacklistToken(jti: string, expiresIn = 8 * 60 * 60 * 1000) {
  const until=Date.now()+expiresIn;
  blacklist.set(jti,until);
  if(storage) await storage.query('INSERT INTO worker_revocations VALUES($1,$2) ON CONFLICT DO NOTHING',[jti,until]);
}

export function isBlacklisted(jti: string): boolean {
  const exp = blacklist.get(jti);
  if (!exp) return false;
  if (Date.now() > exp) { blacklist.delete(jti); return false; }
  return true;
}

// Cleanup expired entries every hour
setInterval(() => {
  const now = Date.now();
  for (const [jti, exp] of blacklist) {
    if (now > exp) blacklist.delete(jti);
  }
}, 60 * 60 * 1000);
