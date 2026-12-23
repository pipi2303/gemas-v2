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
import { hasConsented, recordConsent, savePushSubscription, deletePushSubscription, CONSENT_VERSION, createDeletionRequest, registerForEvent, getMyRegistrations, cancelRegistration } from '../lib/jemaatConsent.js';
import { getAll } from '../lib/db.js';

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
    res.set('Cache-Control','no-store').json({ ok: true, ...(process.env.GEMAS_LAB_SOCKET ? {} : {token}), ...sessionSummary(session) });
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
    const consented = await hasConsented(s.email).catch(() => true);
    res.json({
      ...sessionSummary(s),
      profile: pick(row.data, PROFILE_FIELDS),
      sector: row.sector_id ? { id: row.sector_id, name: row.sector_name } : null,
      family: row.family_id ? { id: row.family_id, headName: row.head_name } : null,
      hasConsented: consented,
      consentVersion: CONSENT_VERSION,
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

// ── UU PDP: consent ───────────────────────────────────────────────────────────
router.post('/consent', requireJemaat, async (req: PortalRequest, res: Response) => {
  try {
    const ip = req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress || '';
    await recordConsent(req.jemaat!.email, ip);
    res.json({ ok: true });
  } catch (err) {
    fail(res, err, 'POST /jemaat/consent');
  }
});

// ── UU PDP: data export ───────────────────────────────────────────────────────
router.get('/me/export', requireJemaat, async (req: PortalRequest, res: Response) => {
  try {
    const pool = getPool();
    const s = req.jemaat!;
    const [memberR, offeringsR, sessionsR] = await Promise.all([
      pool.query(
        `SELECT m.data, m.family_id, m.sector_id,
                s.name AS sector_name,
                f.head_name, f.data->>'familyCode' AS family_code,
                (SELECT json_agg(json_build_object(
                  'fullName', fm.data->>'fullName', 'familyRole', fm.data->>'familyRole',
                  'gender', fm.data->>'gender', 'birthDate', fm.data->>'birthDate'
                )) FROM jemaat.members fm WHERE fm.family_id = m.family_id) AS family_members
           FROM jemaat.members m
           LEFT JOIN jemaat.sectors s ON s.id = m.sector_id
           LEFT JOIN jemaat.families f ON f.id = m.family_id
          WHERE m.id = $1`, [s.activeMemberId]),
      pool.query(
        `SELECT jenis, nominal, catatan, status, created_at, verified_at
           FROM jemaat.offerings WHERE member_id=$1 ORDER BY created_at DESC`, [s.activeMemberId]),
      pool.query(
        `SELECT created_at, last_seen_at, revoked_at
           FROM jemaat.portal_sessions WHERE email=$1 ORDER BY created_at DESC LIMIT 20`, [s.email]),
    ]);
    const row = memberR.rows[0];
    res.setHeader('Content-Disposition', 'attachment; filename="data-saya-gemas.json"');
    res.json({
      exportedAt: new Date().toISOString(),
      profile: row ? pick(row.data, PROFILE_FIELDS) : {},
      sector: row?.sector_id ? { id: row.sector_id, name: row.sector_name } : null,
      family: row?.family_id ? { code: row.family_code, headName: row.head_name, members: row.family_members } : null,
      offerings: offeringsR.rows,
      sessions: sessionsR.rows,
    });
  } catch (err) {
    fail(res, err, 'GET /jemaat/me/export');
  }
});

// ── Web Push: subscribe / unsubscribe ─────────────────────────────────────────
router.post('/push/subscribe', requireJemaat, async (req: PortalRequest, res: Response) => {
  const { endpoint, keys } = req.body ?? {};
  if (!endpoint || !keys?.p256dh || !keys?.auth) { res.status(400).json({ error: 'Subscription tidak valid' }); return; }
  try {
    await savePushSubscription({
      memberId: req.jemaat!.activeMemberId,
      email: req.jemaat!.email,
      endpoint, p256dh: keys.p256dh, auth: keys.auth,
    });
    res.json({ ok: true });
  } catch (err) {
    fail(res, err, 'POST /jemaat/push/subscribe');
  }
});

router.delete('/push/unsubscribe', requireJemaat, async (req: PortalRequest, res: Response) => {
  const { endpoint } = req.body ?? {};
  if (!endpoint) { res.status(400).json({ error: 'Endpoint wajib diisi' }); return; }
  try {
    await deletePushSubscription(endpoint);
    res.json({ ok: true });
  } catch (err) {
    fail(res, err, 'DELETE /jemaat/push/unsubscribe');
  }
});

// ── Warta ─────────────────────────────────────────────────────────────────────
router.get('/wartas', async (_req: Request, res: Response) => {
  try {
    const all = await getAll<any>('wartas');
    const WARTA_FIELDS = ['id', 'title', 'date', 'week', 'month', 'year', 'sections', 'announcements'];
    const result = all
      .filter((w: any) => w.published)
      .sort((a: any, b: any) => (b.date ?? '').localeCompare(a.date ?? ''))
      .slice(0, 5)
      .map((w: any) => Object.fromEntries(WARTA_FIELDS.filter(f => w[f] !== undefined).map(f => [f, w[f]])));
    res.json(result);
  } catch (err) {
    fail(res, err, 'GET /jemaat/wartas');
  }
});

// ── Jadwal Ibadah ─────────────────────────────────────────────────────────────
router.get('/worship-schedules', async (_req: Request, res: Response) => {
  try {
    const all = await getAll<any>('worshipSchedules');
    const today = new Date().toISOString().slice(0, 10);
    const SCHEDULE_FIELDS = ['id', 'type', 'title', 'date', 'time', 'location', 'sermon_theme', 'bible_verse'];
    const result = all
      .filter((s: any) => (s.date ?? '') >= today)
      .sort((a: any, b: any) => (a.date ?? '').localeCompare(b.date ?? ''))
      .slice(0, 10)
      .map((s: any) => Object.fromEntries(SCHEDULE_FIELDS.filter(f => s[f] !== undefined).map(f => [f, s[f]])));
    res.json(result);
  } catch (err) {
    fail(res, err, 'GET /jemaat/worship-schedules');
  }
});

// ── Events ────────────────────────────────────────────────────────────────────
router.get('/events', async (_req: Request, res: Response) => {
  try {
    const all = await getAll<any>('events');
    const result = all
      .filter((e: any) => e.status === 'Akan Datang' || e.status === 'Berlangsung')
      .sort((a: any, b: any) => (a.date ?? '').localeCompare(b.date ?? ''))
      .slice(0, 20);
    res.json(result);
  } catch (err) {
    fail(res, err, 'GET /jemaat/events');
  }
});

router.get('/events/my-registrations', requireJemaat, async (req: PortalRequest, res: Response) => {
  try {
    const ids = await getMyRegistrations(req.jemaat!.activeMemberId);
    res.json(ids);
  } catch (err) {
    fail(res, err, 'GET /jemaat/events/my-registrations');
  }
});

router.post('/events/:id/register', requireJemaat, async (req: PortalRequest, res: Response) => {
  try {
    const s = req.jemaat!;
    // get member name from DB
    const pool = getPool();
    const r = await pool.query(`SELECT data->>'fullName' AS name FROM jemaat.members WHERE id=$1`, [s.activeMemberId]);
    const memberName = r.rows[0]?.name ?? undefined;
    await registerForEvent(String(req.params.id), s.activeMemberId, memberName);
    res.json({ ok: true });
  } catch (err) {
    fail(res, err, 'POST /jemaat/events/:id/register');
  }
});

router.delete('/events/:id/register', requireJemaat, async (req: PortalRequest, res: Response) => {
  try {
    await cancelRegistration(String(req.params.id), req.jemaat!.activeMemberId);
    res.json({ ok: true });
  } catch (err) {
    fail(res, err, 'DELETE /jemaat/events/:id/register');
  }
});

// ── UU PDP: Permintaan hapus akun ─────────────────────────────────────────────
router.post('/account-deletion-request', requireJemaat, async (req: PortalRequest, res: Response) => {
  try {
    const s = req.jemaat!;
    await createDeletionRequest(s.email, s.activeMemberId, req.body?.reason?.toString().trim() || undefined);
    res.json({ ok: true });
  } catch (err) {
    fail(res, err, 'POST /jemaat/account-deletion-request');
  }
});

export default router;
