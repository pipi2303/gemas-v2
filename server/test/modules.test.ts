// ============================================================
// GEMAS v2 — identitas gereja, sakelar modul, registri, backup modul
// ============================================================
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, uniqueCode, findAuditEntry } from './helpers.js';
import { getPool, upsert, getOne } from '../lib/db.js';
import { financeOrgId, LEGACY_FINANCE_ORG_ID } from '../lib/churchConfig.js';
import { invalidateModuleFlags } from '../lib/modules.js';
import { validateLink } from '../../modules/tautan-penting/server.js';
import { normalizeEmail } from '../lib/emailAddress.js';
import { lastOtpForTests } from '../lib/otpSender.js';

const MOD = 'tautan-penting';

describe('GEMAS v2 — identitas gereja & modul', () => {
  let app: any;
  const admin = authHeader('user-mod-admin');
  const operator = authHeader('user-mod-operator', { role: 'Operator' });
  const majelis = authHeader('user-mod-majelis', { role: 'Majelis' });
  let savedLetterhead: any;

  const setModule = (enabled: boolean) =>
    request(app).put(`/api/modules/${MOD}`).set('Authorization', admin).send({ enabled });

  beforeAll(async () => {
    app = await getTestApp();
    savedLetterhead = await getOne('orgLetterhead', 'default').catch(() => null);
    await setModule(false);
  });
  afterAll(async () => {
    await setModule(false);
    if (savedLetterhead) await upsert('orgLetterhead', 'default', savedLetterhead);
    else await getPool().query(`DELETE FROM gemas_store WHERE collection='orgLetterhead' AND id='default'`);
    delete process.env.MODULES_FORCE_OFF;
    invalidateModuleFlags();
  });

  it('kunci organisasi finance tetap nilai lama kecuali FINANCE_ORG_ID diisi', () => {
    expect(LEGACY_FINANCE_ORG_ID).toBe('gpib-bahtera-kasih');
    expect(financeOrgId()).toBe(process.env.FINANCE_ORG_ID || 'gpib-bahtera-kasih');
  });

  it('GET /api/config publik: nama dari Pengaturan Surat bila diisi, selain itu dari env', async () => {
    await getPool().query(`DELETE FROM gemas_store WHERE collection='orgLetterhead' AND id='default'`);
    const a = await request(app).get('/api/config');
    expect(a.status).toBe(200);
    expect(a.body.church.name).toBe(process.env.CHURCH_NAME || 'GEMAS');
    expect(a.body.modules).not.toContain(MOD);

    await upsert('orgLetterhead', 'default', { id: 'default', churchName: 'GPIB Jemaat Uji Coba' });
    const b = await request(app).get('/api/config');
    expect(b.body.church.name).toBe('GPIB Jemaat Uji Coba');
  });

  it('modul mati: rute 404, tidak ada di config; hanya Admin yang bisa melihat & mengubah sakelar', async () => {
    expect((await request(app).get(`/api/m/${MOD}`).set('Authorization', admin)).status).toBe(404);
    const list = await request(app).get('/api/modules').set('Authorization', admin);
    expect(list.status).toBe(200);
    expect(list.body.data.find((m: any) => m.id === MOD)).toMatchObject({ enabled: false, group: 'A', unmet: [], schemaVersion: 1, latestSchemaVersion: 1 });
    expect((await request(app).get('/api/modules').set('Authorization', majelis)).status).toBe(403);
    expect((await request(app).put(`/api/modules/${MOD}`).set('Authorization', majelis).send({ enabled: true })).status).toBe(403);
    expect((await request(app).put(`/api/modules/tidak-ada`).set('Authorization', admin).send({ enabled: true })).status).toBe(404);
    expect((await request(app).put(`/api/modules/${MOD}`).set('Authorization', admin).send({ enabled: 'ya' })).status).toBe(400);
    // Sakelar tidak bisa diubah lewat API data generik.
    expect((await request(app).put(`/api/data/moduleFlags/${MOD}`).set('Authorization', admin).send({ id: MOD, enabled: true })).status).toBe(403);
  });

  it('menyalakan modul: tercatat di audit, muncul di config, rute hidup dengan izin modul kasar', async () => {
    const on = await setModule(true);
    expect(on.status).toBe(200);
    expect(await findAuditEntry(MOD, 'Menyalakan Modul')).toBeTruthy();
    expect((await request(app).get('/api/config')).body.modules).toContain(MOD);

    const title = uniqueCode('Tautan');
    // Operator: Peribadahan & Kegiatan = lihat saja.
    expect((await request(app).get(`/api/m/${MOD}`).set('Authorization', operator)).status).toBe(200);
    expect((await request(app).post(`/api/m/${MOD}`).set('Authorization', operator).send({ title, url: 'https://contoh.org' })).status).toBe(403);
    // Majelis: boleh menambah.
    const created = await request(app).post(`/api/m/${MOD}`).set('Authorization', majelis)
      .send({ title, url: 'https://youtube.com/@gereja', category: 'Livestream' });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    const upd = await request(app).put(`/api/m/${MOD}/${id}`).set('Authorization', majelis)
      .send({ title, url: 'https://youtube.com/@gereja/live', forJemaat: false });
    expect(upd.body.data).toMatchObject({ url: 'https://youtube.com/@gereja/live', forJemaat: false });
    const list = await request(app).get(`/api/m/${MOD}`).set('Authorization', operator);
    expect(list.body.data.some((x: any) => x.id === id)).toBe(true);
    expect((await request(app).post(`/api/m/${MOD}`).set('Authorization', majelis).send({ title: 'x', url: 'javascript:alert(1)' })).status).toBe(400);
    expect((await request(app).delete(`/api/m/${MOD}/${id}`).set('Authorization', operator)).status).toBe(403);
    expect((await request(app).delete(`/api/m/${MOD}/${id}`).set('Authorization', majelis)).status).toBe(200);
  });

  it('validasi tautan hanya menerima http(s)', () => {
    expect(validateLink({ title: 'A', url: 'https://a.org' }).ok).toBe(true);
    expect(validateLink({ title: 'A', url: 'data:text/html,hi' }).ok).toBe(false);
    expect(validateLink({ title: '', url: 'https://a.org' }).ok).toBe(false);
  });

  it('mematikan modul tidak menghapus data; MODULES_FORCE_OFF mengalahkan pilihan Admin', async () => {
    await setModule(true);
    const title = uniqueCode('Tetap');
    const c = await request(app).post(`/api/m/${MOD}`).set('Authorization', admin).send({ title, url: 'https://a.org' });
    await setModule(false);
    expect((await request(app).get(`/api/m/${MOD}`).set('Authorization', admin)).status).toBe(404);
    const row = await getPool().query(`SELECT title FROM mod_tautan_penting.links WHERE id = $1`, [c.body.data.id]);
    expect(row.rows[0].title).toBe(title);

    await setModule(true);
    process.env.MODULES_FORCE_OFF = `lain,${MOD}`;
    invalidateModuleFlags();
    expect((await request(app).get(`/api/m/${MOD}`).set('Authorization', admin)).status).toBe(404);
    const again = await setModule(true);
    expect(again.status).toBe(409);
    const st = (await request(app).get('/api/modules').set('Authorization', admin)).body.data.find((m: any) => m.id === MOD);
    expect(st).toMatchObject({ enabled: false, chosen: true, forcedOff: true });
    delete process.env.MODULES_FORCE_OFF;
    invalidateModuleFlags();
    expect((await request(app).get(`/api/m/${MOD}`).set('Authorization', admin)).status).toBe(200);
  });

  it('rute jemaat modul: butuh modul menyala dan sesi jemaat; hanya tautan untuk jemaat', async () => {
    await setModule(true);
    const pub = uniqueCode('Publik'); const internal = uniqueCode('Internal');
    await request(app).post(`/api/m/${MOD}`).set('Authorization', admin).send({ title: pub, url: 'https://a.org' });
    await request(app).post(`/api/m/${MOD}`).set('Authorization', admin).send({ title: internal, url: 'https://b.org', forJemaat: false });

    expect((await request(app).get(`/api/v2/jemaat/m/${MOD}`)).status).toBe(401);
    const email = `modul.${Date.now().toString(36)}@contoh.id`;
    const mid = uniqueCode('MEMMOD');
    await request(app).put(`/api/data/members/${mid}`).set('Authorization', admin).send({ id: mid, fullName: 'Jemaat Modul', membershipStatus: 'Aktif', email });
    await request(app).post('/api/v2/jemaat/auth/request-otp').send({ email });
    const v = await request(app).post('/api/v2/jemaat/auth/verify-otp').send({ email, code: lastOtpForTests(normalizeEmail(email)!) });
    const bearer = `Bearer ${v.body.token}`;
    const r = await request(app).get(`/api/v2/jemaat/m/${MOD}`).set('Authorization', bearer);
    expect(r.status).toBe(200);
    const titles = r.body.data.map((x: any) => x.title);
    expect(titles).toContain(pub);
    expect(titles).not.toContain(internal);
    // Token pengurus tidak berlaku di rute jemaat.
    expect((await request(app).get(`/api/v2/jemaat/m/${MOD}`).set('Authorization', admin)).status).toBe(401);

    await setModule(false);
    expect((await request(app).get(`/api/v2/jemaat/m/${MOD}`).set('Authorization', bearer)).status).toBe(404);
  });

  it('tabel modul ikut backup dan dipulihkan saat restore', async () => {
    await setModule(true);
    const title = uniqueCode('Backup');
    const c = await request(app).post(`/api/m/${MOD}`).set('Authorization', admin).send({ title, url: 'https://backup.org', category: 'Uji' });
    const id = c.body.data.id;
    const exp = await request(app).get('/api/backup/export').set('Authorization', admin).buffer(true).parse((res, cb) => {
      let d = ''; res.on('data', (x: any) => { d += x; }); res.on('end', () => cb(null, d));
    });
    expect(exp.status).toBe(200);
    await getPool().query(`DELETE FROM mod_tautan_penting.links WHERE id = $1`, [id]);
    const rs = await request(app).post('/api/backup/restore').set('Authorization', admin).send({ clearFirst: false, encrypted: String(exp.body) });
    expect(rs.status).toBe(200);
    const row = await getPool().query(`SELECT title, url, category, for_jemaat FROM mod_tautan_penting.links WHERE id = $1`, [id]);
    expect(row.rows[0]).toMatchObject({ title, url: 'https://backup.org/', category: 'Uji', for_jemaat: true });
    // Koleksi modul yang tidak dikenal dilewati, tidak ditulis ke gemas_store.
    const rs2 = await request(app).post('/api/backup/restore').set('Authorization', admin)
      .send({ clearFirst: false, data: { 'mod:skema.tidak_ada': [{ id: 'x' }] } });
    expect(rs2.body.skippedModuleCollections).toEqual(['mod:skema.tidak_ada']);
    const leak = await getPool().query(`SELECT 1 FROM gemas_store WHERE collection = 'mod:skema.tidak_ada'`);
    expect(leak.rows.length).toBe(0);
  });
});
