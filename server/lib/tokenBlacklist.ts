import {prepareSessions} from './deviceSessions.js';
import type { Pool } from 'pg';
let storage: Pool | undefined;
export async function restoreRevocations(pool: Pool) {
  await pool.query('CREATE TABLE IF NOT EXISTS worker_revocations(jti text PRIMARY KEY, expires bigint NOT NULL)');
  await pool.query('DELETE FROM worker_revocations WHERE expires <= $1',[Date.now()]);
  for (const row of (await pool.query('SELECT jti,expires FROM worker_revocations')).rows)
    blacklist.set(row.jti,Number(row.expires));
  await prepareSessions(pool);
  setInterval(()=>pool.query("DELETE FROM worker_sessions WHERE started < now()-interval '3 months'")
    .catch(()=>console.error('Pembersihan riwayat sesi gagal')),3600000).unref();
  storage=pool;
}
const blacklist = new Map<string, number>(); // jti -> expiry timestamp

export async function blacklistToken(jti: string, expiresIn = 8 * 60 * 60 * 1000) {
  const until=Date.now()+expiresIn;
  blacklist.set(jti,until);
  if(storage) await storage.query(`WITH closed AS (
    UPDATE worker_sessions SET ended=now() WHERE jti=$1 AND ended IS NULL)
    INSERT INTO worker_revocations VALUES($1,$2) ON CONFLICT DO NOTHING`,[jti,until]);
}

export async function isBlacklisted(jti: string): Promise<boolean> {
  if(storage)return !!(await storage.query('SELECT 1 FROM worker_revocations WHERE jti=$1 AND expires>$2',[jti,Date.now()])).rowCount;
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
