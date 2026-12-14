// GEMAS v2 — retensi data login jemaat (OTP & sesi) sesuai prinsip simpan seperlunya.
import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'crypto';
import { getTestApp } from './helpers.js';
import { getPool } from '../lib/db.js';
import { purgeJemaatAuthData } from '../lib/jemaatAuth.js';

describe('GEMAS v2 — retensi data login jemaat', () => {
  beforeAll(async () => { await getTestApp(); });

  it('menghapus OTP > 24 jam dan sesi yang berakhir > 30 hari; sesi aktif & data baru tetap', async () => {
    const pool = getPool();
    const phone = '62899' + Date.now().toString().slice(-8);
    const id = () => crypto.randomUUID();
    const otpOld = id(), otpNew = id();
    await pool.query(
      `INSERT INTO jemaat.otp_requests (id, phone_norm, code_hash, expires_at, created_at) VALUES
        ($1, $3, 'x', NOW() - interval '25 hours', NOW() - interval '25 hours'),
        ($2, $3, 'x', NOW() + interval '5 minutes', NOW())`,
      [otpOld, otpNew, phone]);
    const [active, expiredOld, expiredRecent, revokedOld, revokedRecent] = [id(), id(), id(), id(), id()];
    await pool.query(
      `INSERT INTO jemaat.portal_sessions (id, phone_norm, active_member_id, expires_at, revoked_at) VALUES
        ($1, $6, 'm', NOW() + interval '10 days', NULL),
        ($2, $6, 'm', NOW() - interval '31 days', NULL),
        ($3, $6, 'm', NOW() - interval '2 days',  NULL),
        ($4, $6, 'm', NOW() + interval '5 days',  NOW() - interval '31 days'),
        ($5, $6, 'm', NOW() + interval '5 days',  NOW() - interval '1 day')`,
      [active, expiredOld, expiredRecent, revokedOld, revokedRecent, phone]);

    const r = await purgeJemaatAuthData(pool);
    expect(r.otp).toBeGreaterThanOrEqual(1);
    expect(r.sessions).toBeGreaterThanOrEqual(2);

    const otps = (await pool.query(`SELECT id FROM jemaat.otp_requests WHERE phone_norm = $1`, [phone])).rows.map(x => x.id);
    expect(otps).toEqual([otpNew]);
    const sessions = (await pool.query(`SELECT id FROM jemaat.portal_sessions WHERE phone_norm = $1 ORDER BY id`, [phone])).rows.map(x => x.id);
    expect(sessions.sort()).toEqual([active, expiredRecent, revokedRecent].sort());
  });
});
