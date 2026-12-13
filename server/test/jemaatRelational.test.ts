// ============================================================
// GEMAS v2 — data jemaat di tabel relasional (server/lib/jemaatStore.ts)
// ============================================================
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, uniqueCode } from './helpers.js';
import { getPool } from '../lib/db.js';
import { migrateJemaatFromStore, jemaatIntegrityReport, safeDate } from '../lib/jemaatStore.js';

async function storeRow(collection: string, id: string) {
  const r = await getPool().query('SELECT data FROM gemas_store WHERE collection = $1 AND id = $2', [collection, id]);
  return r.rows[0] ? JSON.parse(r.rows[0].data) : null;
}
async function memberRow(id: string) {
  const r = await getPool().query('SELECT * FROM jemaat.members WHERE id = $1', [id]);
  return r.rows[0] ?? null;
}

describe('GEMAS v2 — data jemaat relasional', () => {
  let app: any;
  const admin = authHeader('user-jemaat-v2-admin');
  const operator = authHeader('user-jemaat-v2-operator', { role: 'Operator' });

  beforeAll(async () => { app = await getTestApp(); });

  const member = (id: string, over: Record<string, any> = {}) => ({
    id, firstName: 'Uji', lastName: 'Relasional', fullName: 'Uji Relasional', gender: 'Perempuan',
    familyRole: 'Anak', birthDate: '1990-05-17', age: 36, familyId: 'fam-x', sectorId: 'sec-x',
    address: 'Jl. Uji', membershipStatus: 'Aktif', phone: '081200000000', memberNumber: 'NI-001',
    pelkatStatus: 'PKP', customField: { nested: [1, 2] },
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...over,
  });

  it('safeDate hanya menerima tanggal kalender yang valid', () => {
    expect(safeDate('1990-05-17')).toBe('1990-05-17');
    expect(safeDate('1990-05-17T10:00:00Z')).toBe('1990-05-17');
    expect(safeDate('2026-02-30')).toBeNull();
    expect(safeDate('17/05/1990')).toBeNull();
    expect(safeDate('')).toBeNull();
    expect(safeDate(undefined)).toBeNull();
  });

  it('PUT/GET /api/data/members menyimpan ke jemaat.members dan mengembalikan objek yang sama persis', async () => {
    const id = uniqueCode('MEM');
    const body = member(id);
    expect((await request(app).put(`/api/data/members/${id}`).set('Authorization', admin).send(body)).status).toBe(200);

    const row = await memberRow(id);
    expect(row).toBeTruthy();
    expect(row.full_name).toBe('Uji Relasional');
    expect(row.sector_id).toBe('sec-x');
    expect(row.family_id).toBe('fam-x');
    expect(row.membership_status).toBe('Aktif');
    expect(row.birth_date.toISOString?.().slice(0, 10) ?? String(row.birth_date)).toContain('1990-05-1');
    expect(await storeRow('members', id)).toBeNull(); // tidak lagi di gemas_store

    const one = await request(app).get(`/api/data/members`).set('Authorization', admin);
    const got = (one.body.data ?? one.body).find((m: any) => m.id === id);
    expect(got).toEqual(body);
  });

  it('tanggal lahir tidak valid tetap tersimpan utuh di data, kolom birth_date kosong', async () => {
    const id = uniqueCode('MEM');
    await request(app).put(`/api/data/members/${id}`).set('Authorization', admin).send(member(id, { birthDate: '1970-13-45' }));
    const row = await memberRow(id);
    expect(row.birth_date).toBeNull();
    expect(row.data.birthDate).toBe('1970-13-45');
    const report = await jemaatIntegrityReport(getPool());
    expect(report.membersWithInvalidBirthDate.some((r: any) => r.id === id)).toBe(true);
  });

  it('keluarga & sektor juga relasional, dan aturan hapus lintas koleksi tetap berlaku', async () => {
    const sec = uniqueCode('SEC'); const fam = uniqueCode('FAM'); const mem = uniqueCode('MEM');
    expect((await request(app).put(`/api/data/sectors/${sec}`).set('Authorization', admin)
      .send({ id: sec, name: `Sektor ${sec}`, leader: 'Ketua', leaderContact: '0812', memberCount: 0 })).status).toBe(200);
    expect((await request(app).put(`/api/data/families/${fam}`).set('Authorization', admin)
      .send({ id: fam, headOfFamily: 'Kepala', headMemberId: mem, sectorId: sec, address: 'Jl. A', memberCount: 1, members: [mem] })).status).toBe(200);
    expect((await request(app).put(`/api/data/members/${mem}`).set('Authorization', admin)
      .send(member(mem, { familyId: fam, sectorId: sec }))).status).toBe(200);

    const s = await getPool().query('SELECT name FROM jemaat.sectors WHERE id = $1', [sec]);
    expect(s.rows[0].name).toBe(`Sektor ${sec}`);
    const f = await getPool().query('SELECT sector_id, head_member_id FROM jemaat.families WHERE id = $1', [fam]);
    expect(f.rows[0]).toEqual({ sector_id: sec, head_member_id: mem });

    // Sektor yang masih dipakai tidak boleh dihapus (aturan v1 tetap jalan di atas tabel relasional)
    expect((await request(app).delete(`/api/data/sectors/${sec}`).set('Authorization', admin)).status).toBe(403);
  });

  it('migrasi dari gemas_store memindahkan data, menyimpan cadangan _legacy_*, dan idempoten', async () => {
    const ids = [uniqueCode('MIG'), uniqueCode('MIG')];
    for (const id of ids) {
      await getPool().query(
        `INSERT INTO gemas_store (collection, id, data, updated_at) VALUES ('members', $1, $2, NOW())`,
        [id, JSON.stringify(member(id, { fullName: `Migrasi ${id}` }))]
      );
    }
    const moved = await migrateJemaatFromStore(getPool());
    expect(moved.members).toBeGreaterThanOrEqual(2);
    for (const id of ids) {
      expect((await memberRow(id)).full_name).toBe(`Migrasi ${id}`);
      expect(await storeRow('members', id)).toBeNull();
      expect((await storeRow('_legacy_members', id)).id).toBe(id);
    }
    // Jalankan lagi: tidak ada yang dipindah, tidak ada error
    expect(await migrateJemaatFromStore(getPool())).toEqual({});
  });

  it('backup export menyertakan anggota dari tabel relasional, restore mengembalikannya', async () => {
    const id = uniqueCode('BAK');
    await request(app).put(`/api/data/members/${id}`).set('Authorization', admin).send(member(id, { fullName: 'Sebelum Backup' }));
    const exp = await request(app).get('/api/backup/export').set('Authorization', admin).buffer(true).parse((res, cb) => {
      let d = ''; res.on('data', (c: any) => { d += c; }); res.on('end', () => cb(null, d));
    });
    expect(exp.status).toBe(200);
    const encrypted = String(exp.body);

    // Ubah setelah backup, lalu restore (tanpa clearFirst): nilai di backup harus kembali,
    // dan masuk ke tabel relasional -- bukan ke gemas_store.
    await request(app).put(`/api/data/members/${id}`).set('Authorization', admin).send(member(id, { fullName: 'Sesudah Backup' }));
    const restoreRes = await request(app).post('/api/backup/restore').set('Authorization', admin)
      .send({ clearFirst: false, encrypted });
    expect(restoreRes.status).toBe(200);
    expect((await memberRow(id)).full_name).toBe('Sebelum Backup');
    expect(await storeRow('members', id)).toBeNull();
  });

  it('DELETE /api/admin/members/:id butuh izin hapus Database Warga (Operator ditolak)', async () => {
    const id = uniqueCode('DEL');
    await request(app).put(`/api/data/members/${id}`).set('Authorization', admin).send(member(id));
    expect((await request(app).delete(`/api/admin/members/${id}`).set('Authorization', operator)).status).toBe(403);
    expect(await memberRow(id)).toBeTruthy();
    expect((await request(app).delete(`/api/admin/members/${id}`).set('Authorization', admin)).status).toBe(200);
    expect(await memberRow(id)).toBeNull();
  });
});
