// ============================================================
// Regression test: jejak audit harus mencatat PENGGUNA YANG SEBENARNYA.
// ============================================================
// Ditemukan lewat type-check (tsc): server/routes/data.ts membaca `user?.id`
// padahal payload JWT hanya punya `userId` (lihat server/lib/jwt.ts), sehingga
// `id` selalu undefined dan setiap entri audit koleksi umum (/api/data/*)
// tercatat atas nama 'system' -- jejak audit tidak bisa menunjuk siapa pelakunya.
// Juga: detail audit "Approval Wajib" voucher type dulu berupa objek (tampil
// "[object Object]" di UI), padahal kolom details bertipe string.
// ============================================================
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, uniqueCode, findAuditEntry, seedBaseFinanceData } from './helpers.js';

describe('Jejak audit — atribusi pengguna & format detail', () => {
  let app: any;
  beforeAll(async () => { app = await getTestApp(); });

  it('entri audit /api/data/* mencatat userId pengguna yang login, bukan "system"', async () => {
    const userId = `user-audit-${uniqueCode('U')}`;
    const roomId = `room-${uniqueCode('R')}`;
    const res = await request(app).post('/api/data/rooms')
      .set('Authorization', authHeader(userId, { name: 'Petugas Audit' }))
      .send({ id: roomId, name: `Ruang ${roomId}`, capacity: 10, isActive: true });
    expect(res.status).toBe(200);

    const entry = await findAuditEntry(roomId, 'Menambahkan');
    expect(entry).not.toBeNull();
    expect(entry.userId).toBe(userId);
    expect(entry.userName).toBe('Petugas Audit');
  });

  it('audit perubahan "Approval Wajib" voucher type memakai detail berupa teks, bukan objek', async () => {
    const admin = authHeader(`user-audit-vt-${uniqueCode('U')}`);
    const seed = await seedBaseFinanceData(app, request, admin, { uniqueFiscalYear: true });
    const get = await request(app).get('/api/v1/finance/voucher-types').set('Authorization', admin);
    const vt = get.body.data.find((v: any) => v.id === seed.voucherTypeId);
    const res = await request(app).put(`/api/v1/finance/voucher-types/${vt.id}`).set('Authorization', admin)
      .send({ ...vt, requires_approval: !vt.requires_approval });
    expect(res.status).toBe(200);
    const entry = await findAuditEntry(String(vt.id), vt.requires_approval ? 'Nonaktifkan Approval Wajib' : 'Aktifkan Approval Wajib');
    expect(entry).not.toBeNull();
    expect(typeof entry.details).toBe('string');
    expect(entry.details).toContain('Approval wajib');
    // kembalikan agar tidak mengubah data tes lain
    await request(app).put(`/api/v1/finance/voucher-types/${vt.id}`).set('Authorization', admin).send({ ...vt, requires_approval: vt.requires_approval });
  });
});
