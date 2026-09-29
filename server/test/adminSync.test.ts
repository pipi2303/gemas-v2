// ============================================================
// Database Jemaat — Test: POST /api/admin/sync (normalisasi Peran Keluarga)
// ============================================================
// Bug fix (2026-09-29, ditemukan saat audit migrasi data GPIB Bahtera Kasih):
// ROLE_MAP di admin.ts sebelumnya mengarah ke ARAH SEBALIKNYA dari yang
// dimaksud -- setiap kali endpoint ini dipanggil (tombol "Sinkronisasi" di
// menu Database Jemaat/Keluarga), nilai familyRole BAKU saat ini ('Anak',
// dipakai dropdown Hubungan Keluarga di MemberDatabase.tsx) balik ditimpa jadi
// kode singkatan lama ('AN'), yang tidak dikenali FAMILY_ROLE_CODE
// (attestationNumbering.ts) sehingga generate No. Induk anggota baru di
// keluarga itu salah jatuh ke kode 'Lainnya'. Test ini mengunci perilaku yang
// BENAR: sinkronisasi menormalkan kode/label LAMA -> nilai baku saat ini,
// dan TIDAK PERNAH mengubah nilai yang sudah baku.
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, uniqueCode } from './helpers.js';

describe('POST /api/admin/sync — normalisasi Peran Keluarga', () => {
  const admin = authHeader('user-adminsync', { role: 'Admin' });

  it('TIDAK mengubah familyRole yang sudah baku (Anak/Istri/Orang Tua/KK/Lainnya)', async () => {
    const app = await getTestApp();
    const id = `m-${uniqueCode('sync')}`;
    await request(app).put(`/api/data/members/${id}`).set('Authorization', admin).send({
      id, fullName: `Sudah Baku ${id}`, firstName: 'Sudah', lastName: 'Baku',
      gender: 'Laki-laki', birthDate: '2010-01-01', familyRole: 'Anak',
    });

    const res = await request(app).post('/api/admin/sync').set('Authorization', admin);
    expect(res.status).toBe(200);

    const after = await request(app).get('/api/data/members').set('Authorization', admin);
    const row = (after.body as any[]).find(m => m.id === id);
    expect(row.familyRole).toBe('Anak');
  });

  it('menormalkan kode singkatan lama (AN/IS/OT) ke nilai baku saat ini', async () => {
    const app = await getTestApp();
    const idAn = `m-${uniqueCode('sync')}`;
    const idIs = `m-${uniqueCode('sync')}`;
    const idOt = `m-${uniqueCode('sync')}`;
    await request(app).put(`/api/data/members/${idAn}`).set('Authorization', admin).send({
      id: idAn, fullName: `Legacy AN ${idAn}`, firstName: 'Legacy', lastName: 'AN',
      gender: 'Laki-laki', birthDate: '2010-01-01', familyRole: 'AN',
    });
    await request(app).put(`/api/data/members/${idIs}`).set('Authorization', admin).send({
      id: idIs, fullName: `Legacy IS ${idIs}`, firstName: 'Legacy', lastName: 'IS',
      gender: 'Perempuan', birthDate: '1980-01-01', familyRole: 'IS',
    });
    await request(app).put(`/api/data/members/${idOt}`).set('Authorization', admin).send({
      id: idOt, fullName: `Legacy OT ${idOt}`, firstName: 'Legacy', lastName: 'OT',
      gender: 'Perempuan', birthDate: '1950-01-01', familyRole: 'OT',
    });

    const res = await request(app).post('/api/admin/sync').set('Authorization', admin);
    expect(res.status).toBe(200);
    expect(res.body.rolesNormalized).toBeGreaterThanOrEqual(3);

    const after = await request(app).get('/api/data/members').set('Authorization', admin);
    const all: any[] = after.body;
    expect(all.find(m => m.id === idAn).familyRole).toBe('Anak');
    expect(all.find(m => m.id === idIs).familyRole).toBe('Istri');
    expect(all.find(m => m.id === idOt).familyRole).toBe('Orang Tua');
  });

  it('menormalkan peran yang sudah tidak ada padanan langsungnya (Cucu/Keponakan/Famili) ke Lainnya + keterangan', async () => {
    const app = await getTestApp();
    const idCucu = `m-${uniqueCode('sync')}`;
    await request(app).put(`/api/data/members/${idCucu}`).set('Authorization', admin).send({
      id: idCucu, fullName: `Legacy Cucu ${idCucu}`, firstName: 'Legacy', lastName: 'Cucu',
      gender: 'Laki-laki', birthDate: '2018-01-01', familyRole: 'CU',
    });

    const res = await request(app).post('/api/admin/sync').set('Authorization', admin);
    expect(res.status).toBe(200);

    const after = await request(app).get('/api/data/members').set('Authorization', admin);
    const row = (after.body as any[]).find(m => m.id === idCucu);
    expect(row.familyRole).toBe('Lainnya');
    expect(row.familyRoleOther).toBe('Cucu');
  });
});
