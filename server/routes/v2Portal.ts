// ============================================================
// GEMAS v2 — API portal jemaat (/api/v2/jemaat/...)
// ============================================================
// Dipakai PWA jemaat. Login lewat OTP ke alamat email yang tercatat di data
// anggota (server/lib/jemaatAuth.ts). Token disimpan di cookie httpOnly
// terpisah dari cookie pengurus, dan juga dikembalikan di body untuk klien
// yang memakai header Authorization.
//
// Data yang dikembalikan sengaja dibatasi (lihat PROFILE_FIELDS): jemaat hanya
// melihat data dirinya sendiri dan anggota keluarganya, tidak pernah daftar
// jemaat lain.
// ============================================================
import { Router, Request, Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { getPool, isUsingInMemoryStore } from '../lib/db.js';
import {
  requestOtp, verifyOtp, loadSession, switchMember, revokeSession,
  JemaatAuthError, JemaatSession, JEMAAT_COOKIE, SESSION_DAYS, OTP_TTL_MINUTES, OTP_RESEND_SECONDS,
} from '../lib/jemaatAuth.js';
import { maskEmail } from '../lib/emailAddress.js';
import { logger } from '../lib/logger.js';

const router = Router();

export interface PortalRequest extends Request { jemaat?: JemaatSession }

router.use((_req: Request, res: Response, next: NextFunction) => {
  if (isUsingInMemoryStore()) {
    res.status(503).json({ error: 'Portal jemaat membutuhkan PostgreSQL.' });
    return;
  }
  next();
});

function fail(res: Response, err: unknown, context: string) {
  if (err instanceof JemaatAuthError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  logger.error(`${context} gagal`, { error: (err as any)?.message });
  res.status(500).json({ error: 'Terjadi kesalahan. Coba lagi.' });
}

// Batas per IP, di atas batas per nomor HP yang ada di jemaatAuth.ts.
const isTest = process.env.NODE_ENV === 'test';
const otpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: isTest ? 1000 : 10, standardHeaders: true, legacyHeaders: false, validate: false,
  message: { error: 'Terlalu banyak permintaan kode dari jaringan ini. Coba lagi nanti.' },
});
const otpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: isTest ? 1000 : 20, standardHeaders: true, legacyHeaders: false, validate: false,
  message: { error: 'Terlalu banyak percobaan dari jaringan ini. Coba lagi nanti.' },
});

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict' as const,
    path: '/api/v2/jemaat',
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  };
}

function extractToken(req: Request): string | null {
  const c = (req as any).cookies?.[JEMAAT_COOKIE];
  if (c) return String(c);
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7);
  return null;
}

export async function requireJemaat(req: PortalRequest, res: Response, next: NextFunction) {
  const token = extractToken(req);
  if (!token) { res.status(401).json({ error: 'Silakan masuk terlebih dahulu.', code: 'SESSION_INVALID' }); return; }
  try {
    req.jemaat = await loadSession(getPool(), token);
    next();
  } catch (err) {
    fail(res, err, 'Sesi jemaat');
  }
}

// ── Login ─────────────────────────────────────────────────────────────────────
router.post('/auth/request-otp', otpRequestLimiter, async (req: Request, res: Response) => {
  try {
    const { email } = await requestOtp(getPool(), req.body?.email, req.ip);
    // Jawaban sama untuk email terdaftar maupun tidak.
    res.json({
      ok: true,
      message: 'Jika email ini terdaftar sebagai anggota aktif, kode masuk sudah dikirim.',
      email: maskEmail(email),
      expiresInMinutes: OTP_TTL_MINUTES,
      resendAfterSeconds: OTP_RESEND_SECONDS,
    });
  } catch (err) {
    fail(res, err, 'Permintaan OTP');
  }
});

router.post('/auth/verify-otp', otpVerifyLimiter, async (req: Request, res: Response) => {
  try {
    const { session, token } = await verifyOtp(getPool(), req.body?.email, req.body?.code, {
      ip: req.ip, userAgent: req.headers['user-agent'],
    });
    res.cookie(JEMAAT_COOKIE, token, cookieOptions());
    res.json({ ok: true, token, ...sessionSummary(session) });
  } catch (err) {
    fail(res, err, 'Verifikasi OTP');
  }
});

router.post('/auth/logout', requireJemaat, async (req: PortalRequest, res: Response) => {
  await revokeSession(getPool(), req.jemaat!.id);
  res.clearCookie(JEMAAT_COOKIE, { ...cookieOptions(), maxAge: undefined });
  res.json({ ok: true });
});

function sessionSummary(s: JemaatSession) {
  return {
    activeMemberId: s.activeMemberId,
    linkedMembers: s.members.map(m => ({ id: m.id, fullName: m.fullName })),
  };
}

// ── Profil ────────────────────────────────────────────────────────────────────
// Field yang boleh dilihat jemaat atas dirinya sendiri.
const PROFILE_FIELDS = [
  'id', 'memberNumber', 'familyCode', 'fullName', 'firstName', 'lastName', 'gender', 'familyRole',
  'birthPlace', 'birthDate', 'baptismStatus', 'baptismDate', 'baptismPlace', 'sidiStatus', 'sidiDate', 'sidiPlace',
  'maritalStatus', 'marriageDateChurch', 'address', 'phone', 'email', 'occupation', 'education',
  'membershipStatus', 'membershipType', 'pelkatStatus', 'photo',
];
// Yang terlihat untuk anggota keluarga lain.
const FAMILY_MEMBER_FIELDS = ['id', 'fullName', 'gender', 'familyRole', 'birthDate', 'membershipStatus'];

function pick(obj: any, fields: string[]) {
  const out: Record<string, unknown> = {};
  for (const f of fields) if (obj?.[f] !== undefined) out[f] = obj[f];
  return out;
}

router.get('/me', requireJemaat, async (req: PortalRequest, res: Response) => {
  try {
    const s = req.jemaat!;
    const pool = getPool();
    const r = await pool.query(
      `SELECT m.data, m.family_id, m.sector_id, s.name AS sector_name, f.head_name
         FROM jemaat.members m
         LEFT JOIN jemaat.sectors s ON s.id = m.sector_id
         LEFT JOIN jemaat.families f ON f.id = m.family_id
        WHERE m.id = $1`,
      [s.activeMemberId]
    );
    const row = r.rows[0];
    res.json({
      ...sessionSummary(s),
      profile: pick(row.data, PROFILE_FIELDS),
      sector: row.sector_id ? { id: row.sector_id, name: row.sector_name } : null,
      family: row.family_id ? { id: row.family_id, headName: row.head_name } : null,
    });
  } catch (err) {
    fail(res, err, 'GET /jemaat/me');
  }
});

router.get('/me/family', requireJemaat, async (req: PortalRequest, res: Response) => {
  try {
    const pool = getPool();
    const me = await pool.query(`SELECT family_id FROM jemaat.members WHERE id = $1`, [req.jemaat!.activeMemberId]);
    const familyId = me.rows[0]?.family_id;
    if (!familyId) { res.json({ family: null, members: [] }); return; }
    const [f, m] = await Promise.all([
      pool.query(`SELECT id, head_name, data->>'familyCode' AS family_code FROM jemaat.families WHERE id = $1`, [familyId]),
      pool.query(`SELECT data FROM jemaat.members WHERE family_id = $1 ORDER BY birth_date ASC NULLS LAST, id ASC`, [familyId]),
    ]);
    res.json({
      family: f.rows[0] ? { id: f.rows[0].id, headName: f.rows[0].head_name, familyCode: f.rows[0].family_code } : { id: familyId },
      members: m.rows.map((x: any) => pick(x.data, FAMILY_MEMBER_FIELDS)),
    });
  } catch (err) {
    fail(res, err, 'GET /jemaat/me/family');
  }
});

router.post('/me/switch', requireJemaat, async (req: PortalRequest, res: Response) => {
  try {
    const s = await switchMember(getPool(), req.jemaat!, String(req.body?.memberId ?? ''));
    res.json({ ok: true, ...sessionSummary(s) });
  } catch (err) {
    fail(res, err, 'POST /jemaat/me/switch');
  }
});

export default router;
