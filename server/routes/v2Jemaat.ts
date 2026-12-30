// ============================================================
// GEMAS v2 — API data jemaat untuk pengurus (/api/v2/...)
// ============================================================
// Berbeda dengan /api/data/members (v1) yang mengirim SELURUH anggota sekaligus
// lalu disaring di browser, endpoint di sini menyaring, mencari, mengurutkan
// dan memotong per halaman di PostgreSQL memakai kolom terketik dari
// server/lib/jemaatStore.ts. Bentuk tiap item tetap objek yang sama dengan v1
// (kolom `data`), jadi komponen frontend lama bisa memakainya.
//
// Bentuk jawaban daftar: { data: [...], meta: { total, page, pageSize, totalPages } }
// Hak akses: sama dengan v1 (requirePermission per koleksi).
// ============================================================
import { Router, Response, NextFunction } from 'express';
import { getPool, getOne, getAll, isUsingInMemoryStore } from '../lib/db.js';
import { requireAuth, requireRole, AuthRequest } from '../middleware/auth.js';
import { requirePermission } from '../middleware/checkPermission.js';
import { parsePagination, paginationMeta } from '../lib/pagination.js';
import { revokeSessionsByEmail, revokeSession } from '../lib/jemaatAuth.js';
import { maskEmail } from '../lib/emailAddress.js';
import { recordAuditEntry } from '../lib/auditLog.js';
import { logger } from '../lib/logger.js';
import { otpProvider, otpUnavailableReason, sendEmail } from '../lib/otpSender.js';

const router = Router();

router.use(requireAuth);
router.use((_req: AuthRequest, res: Response, next: NextFunction) => {
  if (isUsingInMemoryStore()) {
    res.status(503).json({ error: 'API v2 membutuhkan PostgreSQL (server sedang berjalan di mode in-memory).' });
    return;
  }
  next();
});

/**
 * Pembatasan sektor, sama dengan scopeBySectorForKetuaSektor() di
 * server/routes/data.ts (v1): peran 'Ketua Sektor' hanya melihat anggota dan
 * keluarga di sektor yang ditugaskan (users.assignedSectorId). Tanpa sektor
 * tugas -> tidak melihat apa pun.
 *   undefined = tidak dibatasi; null = tidak boleh melihat apa pun; string = sektor.
 */
async function sectorScope(req: AuthRequest): Promise<string | null | undefined> {
  const role = req.user?.role;
  if (!role) return undefined;
  const isScoped = role === 'Ketua Sektor' || (
    !['Admin', 'Majelis', 'Operator'].includes(role) &&
    await getAll<any>('customRoles').then((rs: any[]) => !!rs.find((r: any) => r.name === role && r.isSectorScoped)).catch(() => false)
  );
  if (!isScoped) return undefined;
  const account = req.user!.userId ? await getOne<any>('users', req.user!.userId).catch(() => null) : null;
  return account?.assignedSectorId ? String(account.assignedSectorId) : null;
}

/** Tambahkan syarat sektor ke WHERE. false = jawab daftar kosong. */
function applyScope(w: Where, scope: string | null | undefined, column: string): boolean {
  if (scope === undefined) return true;
  if (scope === null) return false;
  w.add(`${column} = ?`, scope);
  return true;
}

function emptyPage(res: Response, page: number, pageSize: number) {
  res.json({ data: [], meta: paginationMeta(0, page, pageSize) });
}

function q(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  const s = String(Array.isArray(v) ? v[0] : v).trim();
  return s === '' ? null : s;
}

/** Penyusun WHERE sederhana dengan parameter bernomor. */
class Where {
  parts: string[] = [];
  params: any[] = [];
  add(sqlWithQ: string, ...values: any[]) {
    let s = sqlWithQ;
    for (const v of values) {
      this.params.push(v);
      s = s.replace('?', `$${this.params.length}`);
    }
    this.parts.push(s);
  }
  sql() { return this.parts.length ? 'WHERE ' + this.parts.join(' AND ') : ''; }
}

function escapeLike(s: string) { return s.replace(/[\\%_]/g, m => '\\' + m); }

function order(req: AuthRequest, allowed: Record<string, string>, fallback: string): string {
  const key = q(req.query.sort);
  const col = (key && allowed[key]) || allowed[fallback];
  const dir = String(req.query.order ?? '').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  return `${col} ${dir} NULLS LAST, id ASC`;
}

// ── Anggota ───────────────────────────────────────────────────────────────────
// Usia "hidup" dari tanggal lahir (sama dengan liveAge() di klien); tanpa tanggal
// lahir pakai snapshot data.age.
const AGE_SQL = `(CASE WHEN birth_date IS NOT NULL THEN date_part('year', age(current_date, birth_date))::int
  WHEN data->>'age' ~ '^[0-9]{1,3}$' THEN (data->>'age')::int ELSE 0 END)`;
// Sama dengan normPelkat() di src/app/utils/pelkatUtils.ts.
const PELKAT_SQL = `regexp_replace(replace(upper(coalesce(data->>'pelkatStatus', '')), 'PELKAT', ''), '[^A-Z0-9]', '', 'g')`;
export function normPelkat(v: unknown): string {
  return String(v || '').toUpperCase().replace(/PELKAT/g, '').replace(/[^A-Z0-9]/g, '');
}
const AGE_GROUP: Record<string, string> = {
  anak: `${AGE_SQL} < 13`,
  pemuda: `${AGE_SQL} >= 13 AND ${AGE_SQL} < 25`,
  dewasa: `${AGE_SQL} >= 25 AND ${AGE_SQL} < 60`,
  lansia: `${AGE_SQL} >= 60`,
};
const PERIOD_FIELD = new Set(['joinDate', 'baptismDate', 'sidiDate', 'birthDate']);

const MEMBER_SORT: Record<string, string> = {
  name: 'lower(full_name)',
  fullName: 'lower(full_name)',
  memberNumber: 'member_number',
  birthDate: 'birth_date',
  updatedAt: 'updated_at',
  gender: 'gender',
  age: AGE_SQL,
  sectorId: 'sector_id',
  position: `lower(data->>'position')`,
  pelkatStatus: PELKAT_SQL,
  membershipStatus: 'membership_status',
};

router.get('/members', requirePermission('members'), async (req: AuthRequest, res: Response) => {
  try {
    const { page, pageSize, offset } = parsePagination(req, 25, 1000);
    const w = new Where();
    if (!applyScope(w, await sectorScope(req), 'sector_id')) { emptyPage(res, page, pageSize); return; }
    const search = q(req.query.q);
    if (search) {
      const like = `%${escapeLike(search.toLowerCase())}%`;
      w.add(`(lower(full_name) LIKE ? OR lower(coalesce(member_number, '')) LIKE ? OR lower(coalesce(family_code, '')) LIKE ? OR coalesce(phone, '') LIKE ?)`,
        like, like, like, `%${escapeLike(search)}%`);
    }
    const sectorId = q(req.query.sectorId); if (sectorId) w.add('sector_id = ?', sectorId);
    const familyId = q(req.query.familyId); if (familyId) w.add('family_id = ?', familyId);
    const status = q(req.query.status); if (status) w.add('lower(membership_status) = lower(?)', status);
    const gender = q(req.query.gender); if (gender) w.add('gender = ?', gender);
    const month = Number(q(req.query.birthMonth));
    if (Number.isInteger(month) && month >= 1 && month <= 12) w.add('EXTRACT(MONTH FROM birth_date) = ?', month);
    const pelkat = q(req.query.pelkat); if (pelkat) w.add(`${PELKAT_SQL} = ?`, normPelkat(pelkat));
    const ageGroup = q(req.query.ageGroup); if (ageGroup && AGE_GROUP[ageGroup]) w.add(AGE_GROUP[ageGroup]);
    const periodField = q(req.query.periodField);
    const from = q(req.query.periodFrom), to = q(req.query.periodTo);
    if (periodField && PERIOD_FIELD.has(periodField) && (from || to)) {
      const col = `jemaat.try_date(data->>'${periodField}')`;
      w.add(`${col} IS NOT NULL`);
      if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) w.add(`${col} >= ?::date`, from);
      if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) w.add(`${col} <= ?::date`, to);
    }

    const pool = getPool();
    // Substring search scans several columns. Count its matches in the same
    // scan. For browsing, keep the index-backed LIMIT and a narrow count.
    const countSql = `SELECT COUNT(*)::int AS n FROM jemaat.members ${w.sql()}`;
    const totalColumn = search ? '(COUNT(*) OVER ())::int' : `(${countSql})`;
    const { rows } = await pool.query(
      `SELECT data, ${totalColumn} AS total FROM jemaat.members ${w.sql()}
       ORDER BY ${order(req, MEMBER_SORT, 'name')} LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    // An out-of-range page has no row carrying the total. Preserve its metadata.
    const total = rows.length ? rows[0].total : offset ? (await pool.query(countSql, w.params)).rows[0].n : 0;
    res.json({ data: rows.map((r: any) => r.data), meta: paginationMeta(total, page, pageSize) });
  } catch (err: any) {
    logger.error('GET /api/v2/members gagal', { error: err?.message });
    res.status(500).json({ error: 'Gagal memuat data anggota' });
  }
});

/** Ulang tahun dalam N hari ke depan (default 7, maks 60), termasuk hari ini. */
router.get('/members/birthdays', requirePermission('members'), async (req: AuthRequest, res: Response) => {
  try {
    const days = Math.min(Math.max(parseInt(String(req.query.days ?? '7'), 10) || 7, 1), 60);
    const fromRaw = q(req.query.from);
    const from = fromRaw && /^\d{4}-\d{2}-\d{2}$/.test(fromRaw) ? new Date(fromRaw + 'T00:00:00Z') : new Date();
    const start = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
    // [bulan, tanggal, hari ke-]. Yang lahir 29 Februari dirayakan 28 Februari
    // di tahun bukan kabisat (sama dengan aplikasi jemaat, src/jemaat/lib.ts).
    const pairs: [number, number, number][] = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(start + i * 86_400_000);
      const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, day = d.getUTCDate();
      pairs.push([m, day, i]);
      const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
      if (m === 2 && day === 28 && !leap) pairs.push([2, 29, i]);
    }
    const w = new Where();
    if (!applyScope(w, await sectorScope(req), 'sector_id')) {
      res.json({ data: [], meta: { days, from: new Date(start).toISOString().slice(0, 10), total: 0 } });
      return;
    }
    w.add(`lower(coalesce(membership_status, 'aktif')) = 'aktif'`);
    const tuples = pairs.map(([m, d]) => {
      w.params.push(m, d);
      return `($${w.params.length - 1}, $${w.params.length})`;
    }).join(', ');
    w.parts.push(`(EXTRACT(MONTH FROM birth_date)::int, EXTRACT(DAY FROM birth_date)::int) IN (${tuples})`);
    const sectorId = q(req.query.sectorId); if (sectorId) w.add('sector_id = ?', sectorId);

    const r = await getPool().query(`SELECT data, EXTRACT(MONTH FROM birth_date)::int AS bm, EXTRACT(DAY FROM birth_date)::int AS bd
         FROM jemaat.members ${w.sql()}`, w.params);
    const index = new Map(pairs.map(([m, d, i]) => [`${m}-${d}`, i]));
    const data = r.rows
      .map((row: any) => {
        return { member: row.data, inDays: index.get(`${row.bm}-${row.bd}`) ?? 0 };
      })
      .sort((a: any, b: any) => a.inDays - b.inDays || String(a.member.fullName).localeCompare(String(b.member.fullName)));
    res.json({ data, meta: { days, from: new Date(start).toISOString().slice(0, 10), total: data.length } });
  } catch (err: any) {
    logger.error('GET /api/v2/members/birthdays gagal', { error: err?.message });
    res.status(500).json({ error: 'Gagal memuat ulang tahun' });
  }
});

router.get('/members/:id', requirePermission('members'), async (req: AuthRequest, res: Response) => {
  const r = await getPool().query(`SELECT data, sector_id FROM jemaat.members WHERE id = $1`, [String(req.params.id)]);
  const scope = await sectorScope(req);
  if (r.rows.length && scope !== undefined && r.rows[0].sector_id !== scope) r.rows = [];
  if (!r.rows.length) { res.status(404).json({ error: 'Anggota tidak ditemukan' }); return; }
  res.json({ data: r.rows[0].data });
});

// ── Keluarga ──────────────────────────────────────────────────────────────────
const FAMILY_SORT: Record<string, string> = {
  headName: 'lower(f.head_name)',
  headOfFamily: 'lower(f.head_name)',
  sectorId: 'f.sector_id',
  address: `lower(f.data->>'address')`,
  updatedAt: 'f.updated_at',
  memberCount: 'member_count',
};
const MEMBER_COUNT_SQL = '(SELECT COUNT(*)::int FROM jemaat.members m WHERE m.family_id = f.id)';
// Sama dengan filter "Jumlah anggota" di FamilyDatabase.tsx.
const FAMILY_SIZE: Record<string, string> = {
  single: `${MEMBER_COUNT_SQL} = 1`,
  small: `${MEMBER_COUNT_SQL} BETWEEN 2 AND 3`,
  medium: `${MEMBER_COUNT_SQL} BETWEEN 4 AND 5`,
  large: `${MEMBER_COUNT_SQL} >= 6`,
};

router.get('/families', requirePermission('families'), async (req: AuthRequest, res: Response) => {
  try {
    const { page, pageSize, offset } = parsePagination(req, 25, 1000);
    const w = new Where();
    if (!applyScope(w, await sectorScope(req), 'f.sector_id')) { emptyPage(res, page, pageSize); return; }
    const search = q(req.query.q);
    if (search) {
      // Nama kepala keluarga, kode KK, alamat, atau nama salah satu anggotanya.
      const like = `%${escapeLike(search.toLowerCase())}%`;
      w.add(`(lower(coalesce(f.head_name, '')) LIKE ? OR lower(coalesce(f.data->>'familyCode', '')) LIKE ?
              OR lower(coalesce(f.data->>'address', '')) LIKE ?
              OR EXISTS (SELECT 1 FROM jemaat.members m WHERE m.family_id = f.id AND lower(m.full_name) LIKE ?))`, like, like, like, like);
    }
    const sectorId = q(req.query.sectorId); if (sectorId) w.add('f.sector_id = ?', sectorId);
    const size = q(req.query.size); if (size && FAMILY_SIZE[size]) w.add(FAMILY_SIZE[size]);
    const pool = getPool();
    const orderSql = order(req, FAMILY_SORT, 'headName').replace('id ASC', 'f.id ASC');
    const [rows, count] = await Promise.all([
      pool.query(
        `SELECT f.data, ${MEMBER_COUNT_SQL} AS member_count
           FROM jemaat.families f ${w.sql()} ORDER BY ${orderSql}
          LIMIT ${pageSize} OFFSET ${offset}`, w.params),
      pool.query(`SELECT COUNT(*)::int AS n FROM jemaat.families f ${w.sql()}`, w.params),
    ]);
    res.json({
      data: rows.rows.map((r: any) => ({ ...r.data, memberCount: r.member_count })),
      meta: paginationMeta(count.rows[0].n, page, pageSize),
    });
  } catch (err: any) {
    logger.error('GET /api/v2/families gagal', { error: err?.message });
    res.status(500).json({ error: 'Gagal memuat data keluarga' });
  }
});

router.get('/families/:id', requirePermission('families'), async (req: AuthRequest, res: Response) => {
  const pool = getPool();
  const id = String(req.params.id);
  const f = await pool.query(`SELECT data, sector_id FROM jemaat.families WHERE id = $1`, [id]);
  const scope = await sectorScope(req);
  if (f.rows.length && scope !== undefined && f.rows[0].sector_id !== scope) f.rows = [];
  if (!f.rows.length) { res.status(404).json({ error: 'Keluarga tidak ditemukan' }); return; }
  const m = scope === undefined
    ? await pool.query(`SELECT data FROM jemaat.members WHERE family_id = $1 ORDER BY birth_date ASC NULLS LAST, id ASC`, [id])
    : await pool.query(`SELECT data FROM jemaat.members WHERE family_id = $1 AND sector_id = $2 ORDER BY birth_date ASC NULLS LAST, id ASC`, [id, scope]);
  res.json({ data: { ...f.rows[0].data, members: m.rows.map((r: any) => r.data) } });
});

// ── Sektor (sedikit, tidak dipaginasi) ────────────────────────────────────────
router.get('/sectors', requirePermission('sectors'), async (_req: AuthRequest, res: Response) => {
  try {
    const r = await getPool().query(
      `SELECT s.data,
              (SELECT COUNT(*)::int FROM jemaat.families f WHERE f.sector_id = s.id) AS family_count,
              (SELECT COUNT(*)::int FROM jemaat.members m WHERE m.sector_id = s.id) AS member_count,
              (SELECT COUNT(*)::int FROM jemaat.members m WHERE m.sector_id = s.id
                 AND lower(coalesce(m.membership_status, 'aktif')) = 'aktif') AS active_member_count
         FROM jemaat.sectors s ORDER BY lower(s.name) ASC NULLS LAST, s.id ASC`
    );
    res.json({
      data: r.rows.map((x: any) => ({
        ...x.data, familyCount: x.family_count, memberCount: x.member_count, activeMemberCount: x.active_member_count,
      })),
    });
  } catch (err: any) {
    logger.error('GET /api/v2/sectors gagal', { error: err?.message });
    res.status(500).json({ error: 'Gagal memuat data sektor' });
  }
});

// ── Admin: login jemaat (sesi aktif portal jemaat) ───────────────────────────
// Hanya Admin: berisi informasi perangkat. IP sengaja tidak ditampilkan.
const ACTIVE_MEMBER_SQL = `lower(coalesce(m.membership_status, 'aktif')) = 'aktif'`;

router.get('/jemaat-sessions', requireRole('Admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { page, pageSize, offset } = parsePagination(req, 25, 100);
    const pool = getPool();
    const search = q(req.query.q);
    const params: any[] = [];
    let filter = '';
    if (search) {
      params.push(`%${escapeLike(search.toLowerCase())}%`);
      filter = `AND (s.email LIKE $1 OR EXISTS (SELECT 1 FROM jemaat.members m WHERE m.email_norm = s.email AND lower(m.full_name) LIKE $1))`;
    }
    const base = `FROM jemaat.portal_sessions s WHERE s.revoked_at IS NULL AND s.expires_at > NOW() ${filter}`;
    const [rows, count, stats] = await Promise.all([
      pool.query(
        `SELECT s.id, s.email, s.created_at, s.last_seen_at, s.expires_at, s.user_agent,
                (SELECT m.full_name FROM jemaat.members m WHERE m.id = s.active_member_id) AS active_member,
                (SELECT array_agg(m.full_name ORDER BY m.birth_date NULLS LAST) FROM jemaat.members m
                  WHERE m.email_norm = s.email AND ${ACTIVE_MEMBER_SQL}) AS linked
           ${base} ORDER BY s.last_seen_at DESC, s.id LIMIT ${pageSize} OFFSET ${offset}`, params),
      pool.query(`SELECT COUNT(*)::int AS n ${base}`, params),
      pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM jemaat.portal_sessions WHERE revoked_at IS NULL AND expires_at > NOW()) AS active_sessions,
           (SELECT COUNT(DISTINCT email)::int FROM jemaat.portal_sessions) AS emails_logged_in,
           (SELECT COUNT(DISTINCT m.email_norm)::int FROM jemaat.members m WHERE m.email_norm IS NOT NULL AND ${ACTIVE_MEMBER_SQL}) AS emails_eligible,
           (SELECT COUNT(*)::int FROM jemaat.members m WHERE ${ACTIVE_MEMBER_SQL}) AS active_members,
           (SELECT COUNT(*)::int FROM jemaat.members m WHERE m.email_norm IS NOT NULL AND ${ACTIVE_MEMBER_SQL}) AS active_members_with_email`
      ),
    ]);
    res.json({
      data: rows.rows.map((r: any) => ({
        id: r.id, email: maskEmail(r.email), activeMember: r.active_member, linkedMembers: r.linked ?? [],
        createdAt: r.created_at, lastSeenAt: r.last_seen_at, expiresAt: r.expires_at, userAgent: r.user_agent,
      })),
      meta: paginationMeta(count.rows[0].n, page, pageSize),
      stats: stats.rows[0],
    });
  } catch (err: any) {
    logger.error('GET /api/v2/jemaat-sessions gagal', { error: err?.message });
    res.status(500).json({ error: 'Gagal memuat login jemaat' });
  }
});

router.post('/jemaat-sessions/:id/revoke', requireRole('Admin'), async (req: AuthRequest, res: Response) => {
  const id = String(req.params.id);
  if (!/^[0-9a-f-]{36}$/i.test(id)) { res.status(400).json({ error: 'ID sesi tidak valid' }); return; }
  const r = await getPool().query(`SELECT email FROM jemaat.portal_sessions WHERE id = $1 AND revoked_at IS NULL`, [id]);
  if (!r.rows.length) { res.status(404).json({ error: 'Sesi tidak ditemukan atau sudah berakhir' }); return; }
  await revokeSession(getPool(), id);
  await recordAuditEntry(req, {
    action: 'Mencabut Sesi Jemaat', domain: 'System', entityType: 'JemaatSession', entityId: id,
    entityName: maskEmail(r.rows[0].email) ?? id, details: `Sesi login jemaat ${maskEmail(r.rows[0].email)} dicabut`, severity: 'critical',
  });
  res.json({ ok: true });
});

// ── Pengurus mencabut semua sesi untuk satu email (mis. HP/akun email hilang) ──
router.post('/jemaat-sessions/revoke', requirePermission('members'), async (req: AuthRequest, res: Response) => {
  const revoked = await revokeSessionsByEmail(getPool(), req.body?.email);
  logger.info('Sesi jemaat dicabut pengurus', { by: req.user?.username, revoked });
  if (revoked > 0) {
    await recordAuditEntry(req, {
      action: 'Mencabut Sesi Jemaat', domain: 'System', entityType: 'JemaatSession', entityId: 'by-email',
      entityName: maskEmail(String(req.body?.email ?? '').trim().toLowerCase()) ?? '-',
      details: `${revoked} sesi login jemaat dicabut`, severity: 'critical',
    });
  }
  res.json({ ok: true, revoked });
});

// ── SMTP status & test (Admin only) ──────────────────────────────────────────
router.get('/smtp-status', requireRole('Admin'), (_req: AuthRequest, res: Response) => {
  const provider = otpProvider();
  const reason = otpUnavailableReason();
  res.json({
    provider,
    configured: !reason,
    reason,
    host: process.env.SMTP_HOST?.trim() || null,
    port: process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : (provider === 'smtp' ? 587 : null),
    user: process.env.SMTP_USER?.trim() || null,
    from: process.env.OTP_EMAIL_FROM?.trim() || null,
  });
});

router.post('/smtp-test', requireRole('Admin'), async (req: AuthRequest, res: Response) => {
  const to = String(req.body?.to ?? '').trim();
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    res.status(400).json({ error: 'Alamat email tidak valid' }); return;
  }
  const church = process.env.CHURCH_NAME || 'GEMAS';
  const subject = `[${church}] Email tes dari SMTP`;
  const text = `Ini adalah email tes dari sistem ${church}. Kalau Anda menerima ini, konfigurasi SMTP sudah benar.`;
  const html = `<div style="font-family:system-ui,Arial,sans-serif;padding:24px;max-width:480px"><p>Ini adalah email tes dari sistem <b>${church}</b>.</p><p style="color:#16a34a;font-weight:600">✓ Konfigurasi SMTP sudah benar.</p></div>`;
  const sent = await sendEmail(to, subject, text, html);
  if (sent) res.json({ ok: true });
  else res.status(503).json({ error: 'SMTP belum dikonfigurasi atau gagal mengirim. Cek log server.' });
});

export default router;
