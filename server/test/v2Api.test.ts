// ============================================================
// GEMAS v2 — API berpaginasi (/api/v2) dan login jemaat via OTP
// ============================================================
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, uniqueCode } from './helpers.js';
import { getPool, upsert } from '../lib/db.js';
import { normalizePhone, maskPhone } from '../lib/phone.js';
import { normalizeEmail, maskEmail } from '../lib/emailAddress.js';
import { lastOtpForTests } from '../lib/otpSender.js';

function randomEmail(): string {
  return `jemaat.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}@contoh.id`;
}

describe('GEMAS v2 — normalisasi nomor HP', () => {
  it('menyamakan berbagai bentuk penulisan', () => {
    expect(normalizePhone('0812-3456-7890')).toBe('6281234567890');
    expect(normalizePhone('+62 812 3456 7890')).toBe('6281234567890');
    expect(normalizePhone('6281234567890')).toBe('6281234567890');
    expect(normalizePhone(81234567890)).toBe('6281234567890'); // angka dari Excel
    expect(normalizePhone('021-555-1234')).toBeNull(); // telepon rumah
    expect(normalizePhone('-')).toBeNull();
    expect(normalizePhone(null)).toBeNull();
    expect(maskPhone('6281234567890')).toBe('0812****7890');
  });

  it('normalisasi & penyamaran email', () => {
    expect(normalizeEmail('  Daniel.Santoso@Gmail.COM ')).toBe('daniel.santoso@gmail.com');
    expect(normalizeEmail('bukan-email')).toBeNull();
    expect(normalizeEmail('a@b')).toBeNull();
    expect(normalizeEmail(null)).toBeNull();
    expect(maskEmail('daniel.santoso@gmail.com')).toBe('d***o@gmail.com');
    expect(maskEmail('ab@x.id')).toBe('a*@x.id');
  });
});

describe('GEMAS v2 — API pengurus /api/v2', () => {
  let app: any;
  const admin = authHeader('user-v2api-admin');
  const run = uniqueCode('V2');
  const sec = `sec-${run}`;
  const fam1 = `fam1-${run}`;
  const fam2 = `fam2-${run}`;

  const put = (col: string, id: string, body: any) =>
    request(app).put(`/api/data/${col}/${id}`).set('Authorization', admin).send({ id, ...body });

  beforeAll(async () => {
    app = await getTestApp();
    expect((await put('sectors', sec, { name: `Sektor ${run}`, leader: 'Ketua Uji', leaderContact: '081100000000' })).status).toBe(200);
    expect((await put('families', fam1, { sectorId: sec, headOfFamily: 'Andreas Uji', headMemberId: `${run}-a`, address: 'Jl. Uji 1', familyCode: `KK-${run}-1` })).status).toBe(200);
    expect((await put('families', fam2, { sectorId: sec, headOfFamily: 'Bertha Uji', headMemberId: `${run}-d`, address: 'Jl. Uji 2', familyCode: `KK-${run}-2` })).status).toBe(200);
    const people = [
      ['a', 'Andreas Uji', fam1, 'Laki-laki', '1970-03-10', 'Aktif'],
      ['b', 'Bella Uji', fam1, 'Perempuan', '2001-07-04', 'Aktif'],
      ['c', 'Carla Uji', fam1, 'Perempuan', '2010-07-06', 'Aktif'],
      ['d', 'Bertha Uji', fam2, 'Perempuan', '1965-12-31', 'Aktif'],
      ['e', 'Edo Uji', fam2, 'Laki-laki', '1999-07-05', 'Pindah'],
      ['f', 'Febri Uji', fam2, 'Perempuan', '2000-02-29', 'Aktif'],
    ];
    for (const [k, name, fam, gender, bd, status] of people) {
      const id = `${run}-${k}`;
      expect((await put('members', id, {
        fullName: name, firstName: name.split(' ')[0], lastName: 'Uji', familyId: fam, sectorId: sec,
        gender, birthDate: bd, membershipStatus: status, memberNumber: `NI-${run}-${k}`,
      })).status).toBe(200);
    }
  });

  it('GET /members menyaring per sektor, mencari, mengurutkan dan memaginasi di server', async () => {
    const r1 = await request(app).get(`/api/v2/members?sectorId=${sec}&pageSize=2&page=1`).set('Authorization', admin);
    expect(r1.status).toBe(200);
    expect(r1.body.meta).toEqual({ total: 6, page: 1, pageSize: 2, totalPages: 3 });
    expect(r1.body.data.map((m: any) => m.fullName)).toEqual(['Andreas Uji', 'Bella Uji']);

    const r3 = await request(app).get(`/api/v2/members?sectorId=${sec}&pageSize=2&page=3`).set('Authorization', admin);
    expect(r3.body.data.map((m: any) => m.fullName)).toEqual(['Edo Uji', 'Febri Uji']);

    const search = await request(app).get(`/api/v2/members?q=${encodeURIComponent(`ni-${run}-c`)}`).set('Authorization', admin);
    expect(search.body.data.map((m: any) => m.id)).toEqual([`${run}-c`]);

    const filtered = await request(app)
      .get(`/api/v2/members?sectorId=${sec}&status=aktif&gender=Perempuan&birthMonth=7&sort=birthDate&order=desc`)
      .set('Authorization', admin);
    expect(filtered.body.data.map((m: any) => m.fullName)).toEqual(['Carla Uji', 'Bella Uji']);

    const one = await request(app).get(`/api/v2/members/${run}-a`).set('Authorization', admin);
    expect(one.body.data.fullName).toBe('Andreas Uji');
    expect((await request(app).get(`/api/v2/members/tidak-ada-${run}`).set('Authorization', admin)).status).toBe(404);
  });

  it('pencarian tidak menganggap % dan _ sebagai wildcard', async () => {
    const r = await request(app).get(`/api/v2/members?sectorId=${sec}&q=%25`).set('Authorization', admin);
    expect(r.body.meta.total).toBe(0);
  });

  it('GET /members/birthdays: hanya anggota aktif, urut dari yang terdekat', async () => {
    const r = await request(app).get(`/api/v2/members/birthdays?from=2027-07-03&days=4&sectorId=${sec}`).set('Authorization', admin);
    expect(r.status).toBe(200);
    expect(r.body.data.map((x: any) => [x.member.fullName, x.inDays])).toEqual([['Bella Uji', 1], ['Carla Uji', 3]]);
    // Edo (5 Juli) tidak muncul karena statusnya Pindah.

    // Lahir 29 Februari: tampil 28 Feb di tahun bukan kabisat, 29 Feb di tahun kabisat.
    const nonLeap = await request(app).get(`/api/v2/members/birthdays?from=2027-02-27&days=3&sectorId=${sec}`).set('Authorization', admin);
    expect(nonLeap.body.data.map((x: any) => [x.member.fullName, x.inDays])).toEqual([['Febri Uji', 1]]);
    const leap = await request(app).get(`/api/v2/members/birthdays?from=2028-02-27&days=3&sectorId=${sec}`).set('Authorization', admin);
    expect(leap.body.data.map((x: any) => [x.member.fullName, x.inDays])).toEqual([['Febri Uji', 2]]);

    const yearEnd = await request(app).get(`/api/v2/members/birthdays?from=2027-12-30&days=3&sectorId=${sec}`).set('Authorization', admin);
    expect(yearEnd.body.data.map((x: any) => x.member.fullName)).toEqual(['Bertha Uji']);
  });

  it('GET /families dengan jumlah anggota, /families/:id dengan daftar anggota, /sectors dengan rekap', async () => {
    const f = await request(app).get(`/api/v2/families?sectorId=${sec}&sort=memberCount&order=desc`).set('Authorization', admin);
    expect(f.body.meta.total).toBe(2);
    expect(f.body.data.map((x: any) => [x.headOfFamily, x.memberCount])).toEqual([['Andreas Uji', 3], ['Bertha Uji', 3]]);

    const one = await request(app).get(`/api/v2/families/${fam1}`).set('Authorization', admin);
    expect(one.body.data.members.map((m: any) => m.fullName)).toEqual(['Andreas Uji', 'Bella Uji', 'Carla Uji']);

    const s = await request(app).get('/api/v2/sectors').set('Authorization', admin);
    const mine = s.body.data.find((x: any) => x.id === sec);
    expect(mine).toMatchObject({ familyCount: 2, memberCount: 6, activeMemberCount: 5 });
  });

  it('Ketua Sektor hanya melihat sektor tugasnya (sama dengan v1)', async () => {
    const other = `sec-other-${run}`;
    await put('members', `${run}-z`, { fullName: 'Zakharia Lain', sectorId: other, familyId: `fam-other-${run}`, membershipStatus: 'Aktif' });
    const ks = `user-v2api-ks-${run}`;
    await upsert('users', ks, { id: ks, username: ks, name: 'KS', role: 'Ketua Sektor', isActive: true, assignedSectorId: sec });
    const h = authHeader(ks, { role: 'Ketua Sektor' });
    const all = await request(app).get('/api/v2/members?pageSize=200').set('Authorization', h);
    expect(all.status).toBe(200);
    expect(all.body.data.every((m: any) => m.sectorId === sec)).toBe(true);
    expect(all.body.meta.total).toBe(6);
    // Mencoba menyaring ke sektor lain tetap kosong.
    expect((await request(app).get(`/api/v2/members?sectorId=${other}`).set('Authorization', h)).body.meta.total).toBe(0);
    expect((await request(app).get(`/api/v2/members/${run}-z`).set('Authorization', h)).status).toBe(404);
    expect((await request(app).get(`/api/v2/families?pageSize=200`).set('Authorization', h)).body.meta.total).toBe(2);

    const none = `user-v2api-ks0-${run}`;
    await upsert('users', none, { id: none, username: none, name: 'KS0', role: 'Ketua Sektor', isActive: true });
    const r = await request(app).get('/api/v2/members').set('Authorization', authHeader(none, { role: 'Ketua Sektor' }));
    expect(r.body.meta.total).toBe(0);
  });

  it('butuh login dan izin modul', async () => {
    expect((await request(app).get('/api/v2/members')).status).toBe(401);
    const stranger = authHeader('user-v2api-stranger', { role: 'Peran Tidak Dikenal' });
    expect((await request(app).get('/api/v2/members').set('Authorization', stranger)).status).toBe(403);
    expect((await request(app).get('/api/v2/sectors').set('Authorization', stranger)).status).toBe(403);
  });
});

describe('GEMAS v2 — login jemaat via OTP (/api/v2/jemaat)', () => {
  let app: any;
  const admin = authHeader('user-v2otp-admin');
  const run = uniqueCode('OTP');
  const fam = `fam-${run}`;
  const sharedEmail = randomEmail(); // email keluarga: dipakai ayah dan anak
  const sharedNorm = normalizeEmail(sharedEmail)!;

  const put = (col: string, id: string, body: any) =>
    request(app).put(`/api/data/${col}/${id}`).set('Authorization', admin).send({ id, ...body });

  async function login(email: string): Promise<string> {
    const r1 = await request(app).post('/api/v2/jemaat/auth/request-otp').send({ email });
    expect(r1.status).toBe(200);
    const code = lastOtpForTests(normalizeEmail(email)!);
    expect(code).toMatch(/^\d{6}$/);
    const r2 = await request(app).post('/api/v2/jemaat/auth/verify-otp').send({ email, code });
    expect(r2.status).toBe(200);
    return r2.body.token;
  }

  beforeAll(async () => {
    app = await getTestApp();
    expect((await put('families', fam, { headOfFamily: 'Yohanes Uji', headMemberId: `${run}-ayah`, sectorId: `sec-${run}`, address: 'Jl. Uji', familyCode: `KK-${run}` })).status).toBe(200);
    const base = { familyId: fam, lastName: 'Uji', membershipStatus: 'Aktif' };
    expect((await put('members', `${run}-ayah`, {
      ...base, fullName: 'Yohanes Uji', firstName: 'Yohanes', familyRole: 'Kepala Keluarga', birthDate: '1968-01-02',
      email: sharedEmail.toUpperCase(), notes: 'catatan internal pengurus', bloodType: 'O',
    })).status).toBe(200);
    expect((await put('members', `${run}-anak`, {
      ...base, fullName: 'Maria Uji', firstName: 'Maria', familyRole: 'Anak', birthDate: '2004-02-03', email: sharedEmail,
    })).status).toBe(200);
    expect((await put('members', `${run}-ibu`, {
      ...base, fullName: 'Ruth Uji', firstName: 'Ruth', familyRole: 'Istri', birthDate: '1970-04-05', email: randomEmail(),
    })).status).toBe(200);
  });

  it('alur lengkap: minta kode, verifikasi, profil, keluarga, ganti anggota, keluar', async () => {
    const r1 = await request(app).post('/api/v2/jemaat/auth/request-otp').send({ email: sharedEmail });
    expect(r1.status).toBe(200);
    expect(r1.body.email).toBe(maskEmail(sharedNorm));
    const code = lastOtpForTests(sharedNorm)!;

    const wrong = code === '000000' ? '111111' : '000000';
    expect((await request(app).post('/api/v2/jemaat/auth/verify-otp').send({ email: sharedEmail, code: wrong })).status).toBe(400);

    const ok = await request(app).post('/api/v2/jemaat/auth/verify-otp').send({ email: sharedEmail, code });
    expect(ok.status).toBe(200);
    expect(String(ok.headers['set-cookie'])).toContain('gemas_jemaat_token=');
    expect(String(ok.headers['set-cookie'])).toContain('Path=/api/v2/jemaat');
    expect(String(ok.headers['set-cookie'])).toContain('HttpOnly');
    // Yang tertua menjadi anggota aktif pertama; keduanya terhubung ke email ini.
    expect(ok.body.activeMemberId).toBe(`${run}-ayah`);
    expect(ok.body.linkedMembers.map((m: any) => m.id)).toEqual([`${run}-ayah`, `${run}-anak`]);
    const bearer = `Bearer ${ok.body.token}`;

    // Kode hanya bisa dipakai sekali.
    expect((await request(app).post('/api/v2/jemaat/auth/verify-otp').send({ email: sharedEmail, code })).status).toBe(400);

    const me = await request(app).get('/api/v2/jemaat/me').set('Authorization', bearer);
    expect(me.status).toBe(200);
    expect(me.body.profile.fullName).toBe('Yohanes Uji');
    expect(me.body.profile.notes).toBeUndefined(); // catatan pengurus tidak bocor
    expect(me.body.family).toMatchObject({ id: fam, headName: 'Yohanes Uji' });

    const family = await request(app).get('/api/v2/jemaat/me/family').set('Authorization', bearer);
    expect(family.body.members.map((m: any) => m.fullName)).toEqual(['Yohanes Uji', 'Ruth Uji', 'Maria Uji']);
    expect(Object.keys(family.body.members[0]).sort()).toEqual(['birthDate', 'familyRole', 'fullName', 'id', 'membershipStatus']);

    const sw = await request(app).post('/api/v2/jemaat/me/switch').set('Authorization', bearer).send({ memberId: `${run}-anak` });
    expect(sw.status).toBe(200);
    expect((await request(app).get('/api/v2/jemaat/me').set('Authorization', bearer)).body.profile.fullName).toBe('Maria Uji');
    // Ruth satu keluarga tetapi emailnya lain: tidak bisa dipilih.
    expect((await request(app).post('/api/v2/jemaat/me/switch').set('Authorization', bearer).send({ memberId: `${run}-ibu` })).status).toBe(403);

    expect((await request(app).post('/api/v2/jemaat/auth/logout').set('Authorization', bearer)).status).toBe(200);
    expect((await request(app).get('/api/v2/jemaat/me').set('Authorization', bearer)).status).toBe(401);
  });

  it('email tak terdaftar mendapat jawaban yang sama, tetapi tidak ada kode terkirim', async () => {
    const email = randomEmail();
    const r = await request(app).post('/api/v2/jemaat/auth/request-otp').send({ email });
    expect(r.status).toBe(200);
    expect(r.body.message).toContain('Jika email ini terdaftar');
    expect(lastOtpForTests(normalizeEmail(email)!)).toBeUndefined();
    expect((await request(app).post('/api/v2/jemaat/auth/request-otp').send({ email: 'bukan-email' })).status).toBe(400);
  });

  it('jeda kirim ulang, batas salah 5 kali, dan kode kedaluwarsa', async () => {
    const email = randomEmail();
    const norm = normalizeEmail(email)!;
    await put('members', `${run}-lock`, { fullName: 'Lukas Uji', familyId: fam, membershipStatus: 'Aktif', email });

    expect((await request(app).post('/api/v2/jemaat/auth/request-otp').send({ email })).status).toBe(200);
    const again = await request(app).post('/api/v2/jemaat/auth/request-otp').send({ email });
    expect(again.status).toBe(429);
    expect(again.body.code).toBe('OTP_COOLDOWN');

    const code = lastOtpForTests(norm)!;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      expect((await request(app).post('/api/v2/jemaat/auth/verify-otp').send({ email, code: wrong })).status).toBe(400);
    }
    // Kode benar pun ditolak setelah 5 kali salah.
    expect((await request(app).post('/api/v2/jemaat/auth/verify-otp').send({ email, code })).status).toBe(400);

    // Kode kedaluwarsa: lewati jeda kirim, minta kode baru, lalu majukan waktunya.
    await getPool().query(`UPDATE jemaat.otp_requests SET created_at = NOW() - interval '2 minutes' WHERE email = $1`, [norm]);
    expect((await request(app).post('/api/v2/jemaat/auth/request-otp').send({ email })).status).toBe(200);
    const fresh = lastOtpForTests(norm)!;
    await getPool().query(`UPDATE jemaat.otp_requests SET expires_at = NOW() - interval '1 second' WHERE email = $1`, [norm]);
    expect((await request(app).post('/api/v2/jemaat/auth/verify-otp').send({ email, code: fresh })).status).toBe(400);
  });

  it('percobaan paralel tidak bisa melewati batas 5 kali salah', async () => {
    const email = randomEmail();
    const norm = normalizeEmail(email)!;
    await put('members', `${run}-par`, { fullName: 'Paulus Uji', familyId: fam, membershipStatus: 'Aktif', email });
    expect((await request(app).post('/api/v2/jemaat/auth/request-otp').send({ email })).status).toBe(200);
    const code = lastOtpForTests(norm)!;
    const guesses = Array.from({ length: 40 }, (_, i) => String(i).padStart(6, '0')).filter(g => g !== code);
    await Promise.all(guesses.map(g => request(app).post('/api/v2/jemaat/auth/verify-otp').send({ email, code: g })));
    const r = await getPool().query(`SELECT attempts FROM jemaat.otp_requests WHERE email = $1`, [norm]);
    expect(r.rows[0].attempts).toBeLessThanOrEqual(5);
  });

  it('token jemaat tidak bisa membuka API pengurus, dan sebaliknya', async () => {
    const email = randomEmail();
    await put('members', `${run}-iso`, { fullName: 'Ishak Uji', familyId: fam, membershipStatus: 'Aktif', email });
    const token = await login(email);
    for (const path of ['/api/v2/members', '/api/data/members', '/api/auth/me']) {
      expect((await request(app).get(path).set('Authorization', `Bearer ${token}`)).status).toBe(401);
    }
    expect((await request(app).get('/api/v2/jemaat/me').set('Authorization', admin)).status).toBe(401);
  });

  it('akses hilang begitu status anggota bukan Aktif lagi atau emailnya diubah', async () => {
    const email = randomEmail();
    const body = { fullName: 'Timotius Uji', familyId: fam, membershipStatus: 'Aktif', email };
    await put('members', `${run}-st`, body);
    const token = await login(email);
    expect((await request(app).get('/api/v2/jemaat/me').set('Authorization', `Bearer ${token}`)).status).toBe(200);

    await put('members', `${run}-st`, { ...body, membershipStatus: 'Pindah' });
    expect((await request(app).get('/api/v2/jemaat/me').set('Authorization', `Bearer ${token}`)).status).toBe(401);
  });

  it('pengurus bisa mencabut semua sesi untuk satu email', async () => {
    const email = randomEmail();
    await put('members', `${run}-rv`, { fullName: 'Rut Uji', familyId: fam, membershipStatus: 'Aktif', email });
    const token = await login(email);
    const r = await request(app).post('/api/v2/jemaat-sessions/revoke').set('Authorization', admin).send({ email });
    expect(r.body.revoked).toBe(1);
    expect((await request(app).get('/api/v2/jemaat/me').set('Authorization', `Bearer ${token}`)).status).toBe(401);
  });

  it('Admin melihat & mencabut sesi login jemaat (email disamarkan, tanpa IP); non-Admin ditolak', async () => {
    const email = randomEmail();
    await put('members', `${run}-adm`, { fullName: 'Andreas Sesi', familyId: fam, membershipStatus: 'Aktif', email });
    const token = await login(email);
    const list = await request(app).get(`/api/v2/jemaat-sessions?q=${encodeURIComponent('andreas sesi')}`).set('Authorization', admin);
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBe(1);
    const row = list.body.data[0];
    expect(row).toMatchObject({ email: maskEmail(normalizeEmail(email)!), activeMember: 'Andreas Sesi', linkedMembers: ['Andreas Sesi'] });
    expect(JSON.stringify(row)).not.toContain(email); // alamat lengkap tidak dikirim
    expect(row.ip).toBeUndefined();
    expect(list.body.stats.emails_eligible).toBeGreaterThanOrEqual(1);

    const majelis = authHeader('user-v2otp-majelis', { role: 'Majelis' });
    expect((await request(app).get('/api/v2/jemaat-sessions').set('Authorization', majelis)).status).toBe(403);
    expect((await request(app).post(`/api/v2/jemaat-sessions/${row.id}/revoke`).set('Authorization', majelis)).status).toBe(403);

    const rv = await request(app).post(`/api/v2/jemaat-sessions/${row.id}/revoke`).set('Authorization', admin);
    expect(rv.status).toBe(200);
    expect((await request(app).get('/api/v2/jemaat/me').set('Authorization', `Bearer ${token}`)).status).toBe(401);
    expect((await request(app).post(`/api/v2/jemaat-sessions/${row.id}/revoke`).set('Authorization', admin)).status).toBe(404);
    expect((await request(app).post('/api/v2/jemaat-sessions/bukan-uuid/revoke').set('Authorization', admin)).status).toBe(400);
  });
});
