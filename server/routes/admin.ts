import { Router, Response } from 'express';
import { getAll, batchUpsert, upsert, getPool, isUsingInMemoryStore } from '../lib/db.js';
import { relRemove } from '../lib/jemaatStore.js';
import { requireAuth, requireRole, AuthRequest } from '../middleware/auth.js';
import { requirePermission } from '../middleware/checkPermission.js';
import { logger } from '../lib/logger.js';

const router = Router();

// Peta kode/label PERAN LAMA (dari import lawas & versi sebelumnya tombol
// Sinkronisasi) -> nilai KANONIK yang dipakai dropdown "Hubungan Keluarga"
// saat ini di form Tambah/Edit Anggota (lihat opts=['KK','Istri','Anak',
// 'Orang Tua','Lainnya'] di MemberDatabase.tsx & FamilyDatabase.tsx, dan
// FAMILY_ROLE_CODE di attestationNumbering.ts yang HANYA mengenali 5 nilai itu
// -- nilai lain otomatis jatuh ke kode 'Lainnya' saat generate No. Induk).
//
// Bug fix (2026-09-29, ditemukan saat audit migrasi data GPIB Bahtera Kasih):
// peta ini SEBELUMNYA mengarah ke ARAH SEBALIKNYA (mis. 'Anak' -> 'AN').
// Akibatnya, SETIAP KALI admin klik "Sinkronisasi", SEMUA anggota berperan
// 'Anak' (nilai baku yg dipakai dropdown saat ini) balik ditimpa jadi 'AN'
// (kode singkatan lama) -- dibuktikan lewat pengujian langsung di sandbox
// (probe_sync.ts): PUT member dgn familyRole:'Anak', lalu POST /api/admin/sync,
// hasilnya familyRole berubah jadi 'AN'. 'AN' tidak dikenali FAMILY_ROLE_CODE,
// jadi No. Induk anggota BARU yg ditambahkan ke keluarga itu sesudahnya salah
// dapat kode 'Lainnya' (…-5xx), bukan 'Anak' (…-3xx). Diperbaiki mengarah ke
// nilai baku, plus familyRoleOther utk peran yg sudah tidak ada padanan
// langsungnya di 5 nilai baku (Cucu/Keponakan/Famili -> 'Lainnya' + keterangan).
const ROLE_MAP: Record<string, { role: string; other?: string }> = {
  'Kepala Keluarga': { role: 'KK' },
  'Istri/Suami':     { role: 'Istri' },
  'IS':              { role: 'Istri' },
  'AN':              { role: 'Anak' },
  'OT':              { role: 'Orang Tua' },
  'Cucu':            { role: 'Lainnya', other: 'Cucu' },
  'CU':              { role: 'Lainnya', other: 'Cucu' },
  'Keponakan':       { role: 'Lainnya', other: 'Keponakan' },
  'KA':              { role: 'Lainnya', other: 'Keponakan' },
  'Famili':          { role: 'Lainnya', other: 'Famili' },
  'FA':              { role: 'Lainnya', other: 'Famili' },
};
const HEAD_ROLES = new Set(['KK', 'Kepala Keluarga']);

type SyncResult = { familiesCreated: number; familiesUpdated: number; rolesNormalized: number; sectorsUpdated: number };

async function runSync(): Promise<SyncResult> {
  const now = new Date().toISOString();
  const [members, families, sectors] = await Promise.all([
    getAll<any>('members'),
    getAll<any>('families'),
    getAll<any>('sectors'),
  ]);

  const familyIds = new Set(families.map((f: any) => f.id as string));
  const groups = new Map<string, any[]>();
  for (const m of members) {
    if (m.familyId && !familyIds.has(m.familyId)) {
      if (!groups.has(m.familyId)) groups.set(m.familyId, []);
      groups.get(m.familyId)!.push(m);
    }
  }

  const batchItems: { collection: string; id: string; data: unknown }[] = [];

  let familiesCreated = 0;
  for (const [fid, mlist] of groups.entries()) {
    const head = mlist.find(m => HEAD_ROLES.has(m.familyRole)) ?? mlist[0];
    const fam = {
      id: fid,
      headOfFamily: head.familyName || head.fullName || '',
      headMemberId: head.id,
      sectorId: head.sectorId || '',
      address: head.address || '',
      memberCount: mlist.length,
      members: mlist.map((m: any) => m.id),
      createdAt: now,
      updatedAt: now,
    };
    batchItems.push({ collection: 'families', id: fid, data: fam });
    familiesCreated++;
  }

  let rolesNormalized = 0;
  for (const m of members) {
    const mapped = m.familyRole ? ROLE_MAP[m.familyRole] : undefined;
    if (mapped) {
      batchItems.push({
        collection: 'members',
        id: m.id,
        data: { ...m, familyRole: mapped.role, familyRoleOther: mapped.other ?? m.familyRoleOther, updatedAt: now },
      });
      rolesNormalized++;
    }
  }

  const sectorCounts: Record<string, number> = {};
  for (const m of members) {
    if (m.sectorId) sectorCounts[m.sectorId] = (sectorCounts[m.sectorId] ?? 0) + 1;
  }
  let sectorsUpdated = 0;
  for (const s of sectors) {
    const actual = sectorCounts[s.id] ?? 0;
    if (s.memberCount !== actual) {
      batchItems.push({
        collection: 'sectors',
        id: s.id,
        data: { ...s, memberCount: actual, updatedAt: now },
      });
      sectorsUpdated++;
    }
  }

  // Reconcile members[] & memberCount for EXISTING families too (not just the
  // orphaned ones created above) — a member added/edited/deleted/moved between
  // families anywhere (single edit, CSV import, etc.) must be reflected here,
  // mirroring the sector reconciliation above.
  const familyMemberIds: Record<string, string[]> = {};
  for (const m of members) {
    if (m.familyId) {
      (familyMemberIds[m.familyId] ??= []).push(m.id);
    }
  }
  let familiesUpdated = 0;
  for (const f of families) {
    const actualMembers = familyMemberIds[f.id] ?? [];
    const currentMembers = Array.isArray(f.members) ? f.members : [];
    const sameMembers =
      currentMembers.length === actualMembers.length &&
      [...currentMembers].sort().join(',') === [...actualMembers].sort().join(',');
    if (!sameMembers || f.memberCount !== actualMembers.length) {
      batchItems.push({
        collection: 'families',
        id: f.id,
        data: { ...f, members: actualMembers, memberCount: actualMembers.length, updatedAt: now },
      });
      familiesUpdated++;
    }
  }

  await batchUpsert(batchItems);
  return { familiesCreated, familiesUpdated, rolesNormalized, sectorsUpdated };
}

async function writeAuditLog(userId: string, username: string, action: string, meta: Record<string, unknown>) {
  const id = `audit_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await upsert('audit_logs', id, {
    id, userId, username, action, meta,
    timestamp: new Date().toISOString(),
  });
}

// POST /api/admin/sync
router.post('/sync', requireAuth, requireRole('Admin'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await runSync();
    await writeAuditLog(req.user!.userId, req.user!.username, 'sync', result);
    logger.info('Admin sync executed', { user: req.user!.username, ...result });
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('Sync error', { user: req.user?.username, message: String(err) });
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// POST /api/admin/members/import
router.post('/members/import', requireAuth, requireRole('Admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { members: incoming }: { members: any[] } = req.body;
    if (!Array.isArray(incoming) || incoming.length === 0) {
      res.status(400).json({ ok: false, error: 'No members provided' });
      return;
    }

    const now = new Date().toISOString();
    const existing = await getAll<any>('members');
    const byNum  = new Map(existing.map(m => [String(m.memberNumber ?? '').toLowerCase(), true]));
    const byName = new Map(existing.map(m => [String(m.fullName ?? '').toLowerCase(), true]));

    const toInsert: any[] = [];
    let duplicates = 0;
    for (const raw of incoming) {
      const numKey  = String(raw.memberNumber ?? '').toLowerCase();
      const nameKey = String(raw.fullName ?? '').toLowerCase();
      if ((numKey && byNum.has(numKey)) || (nameKey && byName.has(nameKey))) {
        duplicates++;
        continue;
      }
      const id = `m${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      toInsert.push({ ...raw, id, createdAt: now, updatedAt: now });
      if (numKey)  byNum.set(numKey, true);
      if (nameKey) byName.set(nameKey, true);
    }

    if (toInsert.length > 0) {
      await batchUpsert(toInsert.map(m => ({ collection: 'members', id: m.id, data: m })));
    }

    const syncResult = await runSync();
    await writeAuditLog(req.user!.userId, req.user!.username, 'members_import', {
      imported: toInsert.length, duplicates, ...syncResult,
    });
    logger.info('Members imported', { user: req.user!.username, imported: toInsert.length, duplicates });
    res.json({ ok: true, imported: toInsert.length, duplicates, ...syncResult });
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'P3195') { res.status(409).json({ error: err.message }); return; }
    logger.error('Batch import error', { user: req.user?.username, message: String(err) });
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// DELETE /api/admin/members/:id — hapus member beserta data sakramen terkait (atomic)
// Security fix (v2): sebelumnya cuma requireAuth -- role apa pun yang login (termasuk
// Operator yang hanya boleh melihat Database Warga) bisa menghapus anggota lewat API.
// Sekarang wajib punya izin hapus di halaman Database Warga, sama seperti DELETE
// /api/data/members/:id.
router.delete('/members/:id', requireAuth, requirePermission('members'), async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const pool = getPool();
  // v2: satu client untuk seluruh transaksi (sebelumnya BEGIN/COMMIT lewat pool
  // bisa jatuh ke koneksi berbeda sehingga tidak benar-benar atomik).
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Hapus member (tabel relasional jemaat.members di v2; gemas_store di mode in-memory)
    if (isUsingInMemoryStore()) {
      await client.query('DELETE FROM gemas_store WHERE collection = $1 AND id = $2', ['members', id]);
    } else {
      await relRemove(client, 'members', String(id));
    }

    // Hapus sakramen terkait (berdasarkan memberId dalam data JSON)
    const sacramentCollections = ['baptisms', 'sidis', 'attestations'];
    for (const col of sacramentCollections) {
      await client.query(
        `DELETE FROM gemas_store WHERE collection = $1 AND data::jsonb->>'memberId' = $2`,
        [col, id]
      );
    }

    await client.query('COMMIT');
    logger.info('Member deleted atomically', { memberId: id, user: req.user?.username });
    // Reconcile sector/family member counts now that a member is gone — this route
    // bypasses the client-side addMember/updateMember/deleteMember sync in AppContext,
    // so without this the deleted member would linger in sector/family counts.
    const syncResult = await runSync().catch(err => {
      logger.error('Post-delete sync error', { memberId: id, message: String(err) });
      return null;
    });
    res.json({ ok: true, ...(syncResult ?? {}) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('Atomic member delete error', { message: String(err) });
    res.status(500).json({ error: 'Gagal menghapus member' });
  } finally {
    client.release();
  }
});

export default router;
