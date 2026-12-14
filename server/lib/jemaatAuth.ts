// ============================================================
// GEMAS v2 — Login jemaat via OTP (fondasi PWA jemaat)
// ============================================================
// Alur:
//   1. Jemaat mengetik nomor HP -> requestOtp(). Kalau nomor itu milik
//      anggota AKTIF, kode 6 digit dikirim (lihat otpSender.ts). Jawaban API
//      selalu sama, terdaftar atau tidak, supaya daftar nomor jemaat tidak
//      bisa ditebak dari luar.
//   2. Jemaat mengetik kode -> verifyOtp(). Kalau cocok, dibuat satu sesi
//      untuk NOMOR HP itu. Satu nomor bisa dipakai beberapa anggota (HP
//      keluarga: data BK punya 15 nomor bersama, terbanyak 10 orang), jadi
//      sesi memegang daftar anggota dan satu "anggota aktif" yang bisa
//      diganti (switchMember).
//
// Keamanan:
//   - Kode disimpan sebagai HMAC, bukan teks asli; kedaluwarsa 5 menit;
//     maksimal 5 kali salah per kode; maksimal 3 permintaan per nomor per
//     15 menit, jeda 60 detik antar kirim.
//   - Token jemaat memakai audience 'gemas-jemaat'. verifyToken() milik
//     pengurus MENOLAK token ini, dan sebaliknya, jadi token jemaat tidak
//     pernah bisa membuka API pengurus.
//   - Setiap permintaan mengecek ulang sesi di database (bisa dicabut) DAN
//     data anggota saat itu: kalau nomor HP anggota diubah pengurus atau
//     statusnya bukan Aktif lagi, akses anggota itu langsung hilang.
// ============================================================
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { getJwtSecret } from './jwt.js';
import { normalizePhone } from './phone.js';
import { sendOtp, otpUnavailableReason } from './otpSender.js';
import { logger } from './logger.js';

type Queryable = { query: (sql: string, params?: any[]) => Promise<any> };

export const JEMAAT_AUDIENCE = 'gemas-jemaat';
export const JEMAAT_COOKIE = 'gemas_jemaat_token';

export const OTP_TTL_MINUTES = 5;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_PER_WINDOW = 3;
export const OTP_WINDOW_MINUTES = 15;
export const OTP_RESEND_SECONDS = 60;
export const SESSION_DAYS = 30;

export const JEMAAT_AUTH_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS jemaat.otp_requests (
  id           UUID PRIMARY KEY,
  phone_norm   TEXT NOT NULL,
  code_hash    TEXT NOT NULL,
  attempts     INT  NOT NULL DEFAULT 0,
  expires_at   TIMESTAMPTZ NOT NULL,
  consumed_at  TIMESTAMPTZ,
  ip           TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_jemaat_otp_phone_created ON jemaat.otp_requests (phone_norm, created_at DESC);

CREATE TABLE IF NOT EXISTS jemaat.portal_sessions (
  id                UUID PRIMARY KEY,
  phone_norm        TEXT NOT NULL,
  active_member_id  TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at        TIMESTAMPTZ NOT NULL,
  last_seen_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at        TIMESTAMPTZ,
  user_agent        TEXT,
  ip                TEXT
);
CREATE INDEX IF NOT EXISTS idx_jemaat_sessions_phone ON jemaat.portal_sessions (phone_norm);
`;

export class JemaatAuthError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

// ── Anggota yang boleh login ──────────────────────────────────────────────────
// Status 'Aktif' (data BK juga punya 'AKtif'), atau kosong (data lama).
const ACTIVE_SQL = `lower(coalesce(membership_status, 'aktif')) = 'aktif'`;

export interface LinkedMember { id: string; fullName: string | null; familyId: string | null }

export async function activeMembersByPhone(db: Queryable, phoneNorm: string): Promise<LinkedMember[]> {
  const r = await db.query(
    `SELECT id, full_name, family_id FROM jemaat.members
      WHERE phone_norm = $1 AND ${ACTIVE_SQL}
      ORDER BY birth_date ASC NULLS LAST, full_name ASC, id ASC`,
    [phoneNorm]
  );
  return r.rows.map((x: any) => ({ id: x.id, fullName: x.full_name, familyId: x.family_id }));
}

function hashCode(requestId: string, code: string): string {
  return crypto.createHmac('sha256', getJwtSecret() + ':jemaat-otp').update(`${requestId}:${code}`).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

// ── 1. Minta OTP ──────────────────────────────────────────────────────────────
export async function requestOtp(db: Queryable, rawPhone: unknown, ip?: string): Promise<{ phoneNorm: string; sent: boolean }> {
  const unavailable = otpUnavailableReason();
  if (unavailable) throw new JemaatAuthError(503, unavailable, 'OTP_DISABLED');

  const phoneNorm = normalizePhone(rawPhone);
  if (!phoneNorm) throw new JemaatAuthError(400, 'Nomor HP tidak valid. Contoh: 0812xxxxxxxx', 'INVALID_PHONE');

  // Batas kirim per nomor, berlaku sama untuk nomor terdaftar atau tidak.
  const recent = await db.query(
    `SELECT COUNT(*)::int AS n, MAX(created_at) AS last
       FROM jemaat.otp_requests
      WHERE phone_norm = $1 AND created_at > NOW() - ($2 || ' minutes')::interval`,
    [phoneNorm, String(OTP_WINDOW_MINUTES)]
  );
  const { n, last } = recent.rows[0];
  if (last && Date.now() - new Date(last).getTime() < OTP_RESEND_SECONDS * 1000) {
    throw new JemaatAuthError(429, `Tunggu ${OTP_RESEND_SECONDS} detik sebelum meminta kode baru.`, 'OTP_COOLDOWN');
  }
  if (n >= OTP_MAX_PER_WINDOW) {
    throw new JemaatAuthError(429, `Terlalu banyak permintaan kode. Coba lagi dalam ${OTP_WINDOW_MINUTES} menit.`, 'OTP_RATE_LIMIT');
  }

  const members = await activeMembersByPhone(db, phoneNorm);
  const id = crypto.randomUUID();
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

  // Kode lama untuk nomor ini tidak berlaku lagi.
  await db.query(
    `UPDATE jemaat.otp_requests SET consumed_at = NOW() WHERE phone_norm = $1 AND consumed_at IS NULL`,
    [phoneNorm]
  );
  // Dicatat juga untuk nomor tak terdaftar (dengan hash acak) supaya batas
  // kirim dan waktu jawab sama -> tidak bisa dipakai menebak nomor terdaftar.
  await db.query(
    `INSERT INTO jemaat.otp_requests (id, phone_norm, code_hash, expires_at, ip)
     VALUES ($1, $2, $3, NOW() + ($4 || ' minutes')::interval, $5)`,
    [id, phoneNorm, members.length ? hashCode(id, code) : crypto.randomBytes(32).toString('hex'), String(OTP_TTL_MINUTES), ip ?? null]
  );

  if (!members.length) return { phoneNorm, sent: false };

  try {
    await sendOtp(phoneNorm, code, OTP_TTL_MINUTES);
  } catch (err: any) {
    logger.error('Gagal mengirim OTP jemaat', { error: err?.message });
    await db.query(`UPDATE jemaat.otp_requests SET consumed_at = NOW() WHERE id = $1`, [id]);
    throw new JemaatAuthError(502, 'Kode gagal dikirim. Coba lagi beberapa saat lagi.', 'OTP_SEND_FAILED');
  }
  return { phoneNorm, sent: true };
}

// ── 2. Verifikasi OTP -> sesi ─────────────────────────────────────────────────
export interface JemaatSession {
  id: string;
  phoneNorm: string;
  activeMemberId: string;
  members: LinkedMember[];
}

export async function verifyOtp(
  db: Queryable, rawPhone: unknown, rawCode: unknown, meta: { ip?: string; userAgent?: string } = {}
): Promise<{ session: JemaatSession; token: string }> {
  const phoneNorm = normalizePhone(rawPhone);
  const code = String(rawCode ?? '').trim();
  const invalid = new JemaatAuthError(400, 'Kode salah atau sudah kedaluwarsa.', 'OTP_INVALID');
  if (!phoneNorm || !/^\d{6}$/.test(code)) throw invalid;

  const r = await db.query(
    `SELECT id, code_hash FROM jemaat.otp_requests
      WHERE phone_norm = $1 AND consumed_at IS NULL AND expires_at > NOW()
      ORDER BY created_at DESC LIMIT 1`,
    [phoneNorm]
  );
  const req = r.rows[0];
  if (!req) throw invalid;

  // Naikkan hitungan percobaan SEBELUM membandingkan, secara atomik: permintaan
  // paralel tidak bisa melewati batas OTP_MAX_ATTEMPTS.
  const slot = await db.query(
    `UPDATE jemaat.otp_requests SET attempts = attempts + 1
      WHERE id = $1 AND consumed_at IS NULL AND attempts < $2
      RETURNING attempts`,
    [req.id, OTP_MAX_ATTEMPTS]
  );
  if (!slot.rows.length) {
    await db.query(`UPDATE jemaat.otp_requests SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL`, [req.id]);
    throw new JemaatAuthError(429, 'Terlalu banyak percobaan. Minta kode baru.', 'OTP_LOCKED');
  }

  if (!safeEqualHex(hashCode(req.id, code), req.code_hash)) {
    if (slot.rows[0].attempts >= OTP_MAX_ATTEMPTS) {
      await db.query(`UPDATE jemaat.otp_requests SET consumed_at = NOW() WHERE id = $1`, [req.id]);
    }
    throw invalid;
  }

  // Sekali pakai: hanya satu permintaan yang bisa "memakan" kode ini.
  const consumed = await db.query(
    `UPDATE jemaat.otp_requests SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL RETURNING id`, [req.id]
  );
  if (!consumed.rows.length) throw invalid;

  const members = await activeMembersByPhone(db, phoneNorm);
  if (!members.length) throw invalid;

  const id = crypto.randomUUID();
  await db.query(
    `INSERT INTO jemaat.portal_sessions (id, phone_norm, active_member_id, expires_at, user_agent, ip)
     VALUES ($1, $2, $3, NOW() + ($4 || ' days')::interval, $5, $6)`,
    [id, phoneNorm, members[0].id, String(SESSION_DAYS), meta.userAgent?.slice(0, 300) ?? null, meta.ip ?? null]
  );
  const token = jwt.sign({ sid: id }, getJwtSecret(), {
    audience: JEMAAT_AUDIENCE, subject: id, expiresIn: `${SESSION_DAYS}d`,
  });
  return { session: { id, phoneNorm, activeMemberId: members[0].id, members }, token };
}

// ── 3. Memuat sesi dari token (setiap permintaan) ─────────────────────────────
export async function loadSession(db: Queryable, token: string): Promise<JemaatSession> {
  let sid: string;
  try {
    const p = jwt.verify(token, getJwtSecret(), { audience: JEMAAT_AUDIENCE }) as any;
    sid = String(p.sid);
  } catch {
    throw new JemaatAuthError(401, 'Sesi tidak valid atau kedaluwarsa. Silakan masuk lagi.', 'SESSION_INVALID');
  }
  const r = await db.query(
    `UPDATE jemaat.portal_sessions SET last_seen_at = NOW()
      WHERE id = $1 AND revoked_at IS NULL AND expires_at > NOW()
      RETURNING id, phone_norm, active_member_id`,
    [sid]
  );
  const s = r.rows[0];
  if (!s) throw new JemaatAuthError(401, 'Sesi sudah berakhir. Silakan masuk lagi.', 'SESSION_INVALID');

  const members = await activeMembersByPhone(db, s.phone_norm);
  if (!members.length) {
    await db.query(`UPDATE jemaat.portal_sessions SET revoked_at = NOW() WHERE id = $1`, [sid]);
    throw new JemaatAuthError(401, 'Nomor ini tidak lagi terhubung dengan anggota aktif.', 'SESSION_INVALID');
  }
  // Anggota aktif sesi bisa saja sudah tidak terhubung (HP diubah/status berubah).
  const activeMemberId = members.some(m => m.id === s.active_member_id) ? s.active_member_id : members[0].id;
  return { id: s.id, phoneNorm: s.phone_norm, activeMemberId, members };
}

export async function switchMember(db: Queryable, session: JemaatSession, memberId: string): Promise<JemaatSession> {
  if (!session.members.some(m => m.id === memberId)) {
    throw new JemaatAuthError(403, 'Anggota ini tidak terhubung dengan nomor HP Anda.', 'NOT_LINKED');
  }
  await db.query(`UPDATE jemaat.portal_sessions SET active_member_id = $2 WHERE id = $1`, [session.id, memberId]);
  return { ...session, activeMemberId: memberId };
}

export async function revokeSession(db: Queryable, sessionId: string): Promise<void> {
  await db.query(`UPDATE jemaat.portal_sessions SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL`, [sessionId]);
}

/** Untuk pengurus: cabut semua sesi jemaat yang memakai nomor ini (mis. HP hilang). */
export async function revokeSessionsByPhone(db: Queryable, rawPhone: unknown): Promise<number> {
  const phoneNorm = normalizePhone(rawPhone);
  if (!phoneNorm) return 0;
  const r = await db.query(
    `UPDATE jemaat.portal_sessions SET revoked_at = NOW() WHERE phone_norm = $1 AND revoked_at IS NULL`, [phoneNorm]
  );
  return r.rowCount ?? 0;
}

// ── Retensi data login jemaat (UU PDP: simpan seperlunya) ─────────────────────
// otp_requests menyimpan nomor HP + IP; hanya dibutuhkan untuk verifikasi
// (5 menit) dan batas kirim (15 menit). portal_sessions menyimpan IP + perangkat;
// sesi yang sudah berakhir/dicabut disimpan sebentar untuk penelusuran masalah,
// lalu dihapus. Sesi yang masih aktif tidak disentuh. Dijalankan harian oleh
// cron di server/index.ts; angka ini juga disebut di pemberitahuan privasi
// aplikasi jemaat (src/jemaat/components/PrivacyNotice.tsx).
export const OTP_RETENTION_HOURS = 24;
export const ENDED_SESSION_RETENTION_DAYS = 30;

export async function purgeJemaatAuthData(db: Queryable): Promise<{ otp: number; sessions: number }> {
  const otp = await db.query(
    `DELETE FROM jemaat.otp_requests WHERE created_at < NOW() - ($1 || ' hours')::interval`,
    [String(OTP_RETENTION_HOURS)]
  );
  const sessions = await db.query(
    `DELETE FROM jemaat.portal_sessions
      WHERE (revoked_at IS NOT NULL AND revoked_at < NOW() - ($1 || ' days')::interval)
         OR (expires_at < NOW() - ($1 || ' days')::interval)`,
    [String(ENDED_SESSION_RETENTION_DAYS)]
  );
  return { otp: otp.rowCount ?? 0, sessions: sessions.rowCount ?? 0 };
}
