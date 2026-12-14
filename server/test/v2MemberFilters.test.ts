// Filter Database Warga di server (gap 7): hasil /api/v2/members harus sama
// dengan filter lama di klien (MemberDatabase.tsx).
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, uniqueCode } from './helpers.js';
import { normPelkat as clientNormPelkat } from '../../src/app/utils/pelkatUtils.js';
import { normPelkat } from '../routes/v2Jemaat.js';

const d = process.env.DATABASE_URL ? describe : describe.skip;

d('GEMAS v2 — filter Database Warga di server', () => {
  let app: any;
  const admin = authHeader('user-v2filter-admin');
  const run = uniqueCode('FLT').toLowerCase();
  const sec = `sec-${run}`;
  const put = (id: string, body: any) =>
    request(app).put(`/api/data/members/${id}`).set('Authorization', admin).send({ id, sectorId: sec, ...body });
  const list = async (qs: Record<string, string>) => {
    const r = await request(app).get('/api/v2/members?' + new URLSearchParams({ sectorId: sec, pageSize: '100', ...qs })).set('Authorization', admin);
    expect(r.status).toBe(200);
    return r.body;
  };
  const yearsAgo = (n: number) => { const t = new Date(); t.setFullYear(t.getFullYear() - n); t.setDate(t.getDate() - 2); return t.toISOString().slice(0, 10); };

  beforeAll(async () => {
    app = await getTestApp();
    const rows = [
      { id: `${run}-a`, fullName: 'Anak Satu', gender: 'Laki-laki', birthDate: yearsAgo(8), membershipStatus: 'Aktif', pelkatStatus: 'Pelkat PA', phone: '081211110001', joinDate: '2020-01-15', position: 'Anggota' },
      { id: `${run}-b`, fullName: 'Bunga Pemuda', gender: 'Perempuan', birthDate: yearsAgo(20), membershipStatus: 'Aktif', pelkatStatus: 'PELKAT-GP', phone: '081299990002', joinDate: '2023-06-01', position: 'Diaken' },
      { id: `${run}-c`, fullName: 'Carlos Dewasa', gender: 'Laki-laki', birthDate: yearsAgo(40), membershipStatus: 'Pindah', pelkatStatus: 'PKB', joinDate: 'tidak tahu', position: 'Penatua' },
      { id: `${run}-d`, fullName: 'Dina Lansia', gender: 'Perempuan', membershipStatus: 'Aktif', age: 70, pelkatStatus: 'PKLU', joinDate: '2023-02-30' },
    ];
    for (const r of rows) expect((await put(r.id, r)).status).toBe(200);
  });

  it('normPelkat server = klien', () => {
    for (const v of ['Pelkat GP', 'PELKAT-GP', 'gp', 'P K L U', null]) expect(normPelkat(v)).toBe(clientNormPelkat(v));
  });

  it('cari nama / nomor HP; filter status, gender, pelkat', async () => {
    expect((await list({ q: 'bunga' })).data.map((m: any) => m.fullName)).toEqual(['Bunga Pemuda']);
    expect((await list({ q: '9999' })).data.map((m: any) => m.fullName)).toEqual(['Bunga Pemuda']);
    expect((await list({ status: 'Aktif' })).meta.total).toBe(3);
    expect((await list({ gender: 'Perempuan' })).meta.total).toBe(2);
    expect((await list({ pelkat: 'PELKAT GP' })).data.map((m: any) => m.fullName)).toEqual(['Bunga Pemuda']);
  });

  it('kelompok usia dihitung dari tanggal lahir (tanpa tanggal lahir pakai data.age)', async () => {
    const names = async (g: string) => (await list({ ageGroup: g })).data.map((m: any) => m.fullName);
    expect(await names('anak')).toEqual(['Anak Satu']);
    expect(await names('pemuda')).toEqual(['Bunga Pemuda']);
    expect(await names('dewasa')).toEqual(['Carlos Dewasa']);
    expect(await names('lansia')).toEqual(['Dina Lansia']);
  });

  it('periode tanggal (inklusif); tanggal tidak valid dilewati, bukan error', async () => {
    const r = await list({ periodField: 'joinDate', periodFrom: '2023-01-01', periodTo: '2023-06-01' });
    expect(r.data.map((m: any) => m.fullName)).toEqual(['Bunga Pemuda']);
    expect((await list({ periodField: 'joinDate', periodFrom: '2000-01-01' })).meta.total).toBe(2);
    expect((await list({ periodField: 'bukanKolom', periodFrom: '2000-01-01' })).meta.total).toBe(4); // diabaikan
  });

  it('urutan per kolom tabel & halaman', async () => {
    expect((await list({ sort: 'age', order: 'desc' })).data.map((m: any) => m.fullName))
      .toEqual(['Dina Lansia', 'Carlos Dewasa', 'Bunga Pemuda', 'Anak Satu']);
    expect((await list({ sort: 'position' })).data.map((m: any) => m.fullName).slice(0, 3))
      .toEqual(['Anak Satu', 'Bunga Pemuda', 'Carlos Dewasa']);
    const p2 = await list({ sort: 'fullName', pageSize: '3', page: '2' });
    expect(p2.meta).toMatchObject({ total: 4, page: 2, totalPages: 2 });
    expect(p2.data.map((m: any) => m.fullName)).toEqual(['Dina Lansia']);
  });
});

d('GEMAS v2 — filter Data Keluarga di server', () => {
  let app: any;
  const admin = authHeader('user-v2ffilter-admin');
  const run = uniqueCode('FFL').toLowerCase();
  const sec = `sec-${run}`;
  const put = (col: string, id: string, body: any) =>
    request(app).put(`/api/data/${col}/${id}`).set('Authorization', admin).send({ id, ...body });
  const list = async (qs: Record<string, string>) => {
    const r = await request(app).get('/api/v2/families?' + new URLSearchParams({ sectorId: sec, ...qs })).set('Authorization', admin);
    expect(r.status).toBe(200);
    return r.body;
  };

  beforeAll(async () => {
    app = await getTestApp();
    const ok = (r: any) => expect(r.status).toBe(200);
    ok(await put('families', `${run}-1`, { sectorId: sec, headOfFamily: 'Budi Tunggal', headMemberId: `${run}-m1`, address: 'Jl. Melati 1', familyCode: `KK-${run}-1` }));
    ok(await put('families', `${run}-2`, { sectorId: sec, headOfFamily: 'Andi Besar', headMemberId: `${run}-m20`, address: 'Jl. Kenanga 9', familyCode: `KK-${run}-2` }));
    await put('members', `${run}-m1`, { fullName: 'Budi Tunggal', familyId: `${run}-1`, sectorId: sec, membershipStatus: 'Aktif' });
    for (let i = 0; i < 6; i++) await put('members', `${run}-m2${i}`, { fullName: `Keluarga Besar ${i} Yosua`, familyId: `${run}-2`, sectorId: sec, membershipStatus: 'Aktif' });
  });

  it('cari alamat atau nama anggota; filter jumlah anggota; urutan alamat', async () => {
    expect((await list({ q: 'kenanga' })).data.map((f: any) => f.id)).toEqual([`${run}-2`]);
    expect((await list({ q: 'yosua' })).data.map((f: any) => f.id)).toEqual([`${run}-2`]);
    expect((await list({ size: 'single' })).data.map((f: any) => f.id)).toEqual([`${run}-1`]);
    const large = await list({ size: 'large' });
    expect(large.data.map((f: any) => [f.id, f.memberCount])).toEqual([[`${run}-2`, 6]]);
    expect((await list({ sort: 'address', order: 'desc' })).data.map((f: any) => f.id)).toEqual([`${run}-1`, `${run}-2`]);
    expect((await list({ sort: 'headOfFamily' })).data.map((f: any) => f.id)).toEqual([`${run}-2`, `${run}-1`]);
  });
});
