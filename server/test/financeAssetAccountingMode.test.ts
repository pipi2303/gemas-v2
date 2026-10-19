// ============================================================
// FINANCE ADD-ON MODULE — Test mode integrasi aset (Dijurnal / Dipisah)
// ============================================================
// Menguji pengaturan finance.asset_accounting_settings:
//   - default (belum ada baris) = JOURNALED
//   - mode SEPARATE: capitalize & cron penyusutan tidak membuat jurnal apa pun
//   - kembali ke JOURNALED: backfill mengkapitalisasi aset yang terlewat, idempoten
//   - penyusutan hanya untuk aset yang SUDAH dikapitalisasi
//   - validasi input & penolakan backfill saat SEPARATE
// Jurnal sistem selalu bertanggal HARI INI, jadi test memastikan ada periode
// OPEN yang mencakup hari ini (membuat tahun fiskal kalau belum ada).
// ============================================================
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, uniqueCode, findAuditEntry } from './helpers.js';
import { getPool } from '../lib/db.js';
import { jakartaDateString } from '../lib/financeAssetIntegration.js';

const ORG = 'gpib-bahtera-kasih';

async function seedAsset(id: string, over: Record<string, unknown> = {}) {
  // Perolehan 6 bulan lalu supaya ada bulan penyusutan yang "berhutang".
  const d = new Date();
  d.setMonth(d.getMonth() - 6);
  const acquisitionDate = d.toISOString().slice(0, 10);
  const data = {
    id, assetCode: uniqueCode('AST'), name: `Aset Test ${id}`, category: 'Elektronik',
    acquisitionDate, acquisitionValue: 12000000, usefulLifeYears: 4,
    ...over,
  };
  await getPool().query(
    `INSERT INTO gemas_store (collection, id, data, updated_at) VALUES ('churchAssets', $1, $2, NOW())
     ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [id, JSON.stringify(data)]
  );
}

async function capLog(id: string) {
  const r = await getPool().query('SELECT * FROM finance.asset_capitalization_log WHERE organization_id = $1 AND asset_id = $2', [ORG, id]);
  return r.rows;
}
async function depLog(id: string) {
  const r = await getPool().query('SELECT * FROM finance.asset_depreciation_log WHERE organization_id = $1 AND asset_id = $2', [ORG, id]);
  return r.rows;
}

async function ensureOpenPeriodForToday(app: any, admin: string) {
  const today = jakartaDateString();
  const q = await getPool().query(
    `SELECT 1 FROM finance.periods WHERE start_date <= $1 AND end_date >= $1 AND status = 'OPEN'`,
    [today]
  );
  if (q.rows.length > 0) return;
  const code = uniqueCode('FYAST');
  const res = await request(app).post('/api/v1/finance/fiscal-years').set('Authorization', admin).send({
    code, name: `Tahun Fiskal ${code}`, startDate: `${today.slice(0, 4)}-01-01`,
  });
  if (res.status >= 300) throw new Error(`Gagal menyiapkan periode untuk hari ini: ${JSON.stringify(res.body)}`);
}

describe('Finance — Mode integrasi aset (Dijurnal / Dipisah)', () => {
  let app: any;
  const admin = authHeader('user-asset-mode-admin');
  const idA = uniqueCode('ASSETA');
  const idB = uniqueCode('ASSETB');
  const idC = uniqueCode('ASSETC');
  const idInvalid = uniqueCode('ASSETZ');

  beforeAll(async () => {
    app = await getTestApp();
    await ensureOpenPeriodForToday(app, admin);
    await getPool().query('DELETE FROM finance.asset_accounting_settings WHERE organization_id = $1', [ORG]);
    await seedAsset(idA);
    await seedAsset(idB);
    await seedAsset(idC);
    await seedAsset(idInvalid, { acquisitionValue: 0 }); // tidak layak kapitalisasi
  });

  afterAll(async () => {
    await getPool().query('DELETE FROM finance.asset_accounting_settings WHERE organization_id = $1', [ORG]);
    await getPool().query(`DELETE FROM gemas_store WHERE collection = 'churchAssets' AND id = ANY($1)`, [[idA, idB, idC, idInvalid]]);
  });

  it('default tanpa baris pengaturan = JOURNALED, dan GET /settings hanya butuh login', async () => {
    const res = await request(app).get('/api/v1/finance/asset-integration/settings').set('Authorization', authHeader('user-asset-mode-viewer', { role: 'Operator' }));
    expect(res.status).toBe(200);
    expect(res.body.data.mode).toBe('JOURNALED');
    // 3 aset layak (A, B, C) belum dikapitalisasi; idInvalid tidak dihitung.
    expect(res.body.data.uncapitalizedCount).toBeGreaterThanOrEqual(3);
  });

  it('mode JOURNALED: capitalize membuat jurnal & log, dan idempoten', async () => {
    const res = await request(app).post('/api/v1/finance/asset-integration/capitalize').set('Authorization', admin).send({ assetId: idA });
    expect(res.status).toBe(200);
    expect(res.body.data.skipped).toBe(false);
    expect((await capLog(idA)).length).toBe(1);

    const again = await request(app).post('/api/v1/finance/asset-integration/capitalize').set('Authorization', admin).send({ assetId: idA });
    expect(again.body.data.skipped).toBe(true);
    expect((await capLog(idA)).length).toBe(1);
  });

  it('PUT /settings menolak mode tidak valid (400)', async () => {
    const res = await request(app).put('/api/v1/finance/asset-integration/settings').set('Authorization', admin).send({ mode: 'ASAL' });
    expect(res.status).toBe(400);
  });

  it('mode SEPARATE: capitalize dilewati, cron penyusutan tidak memposting apa pun, backfill ditolak (409)', async () => {
    const put = await request(app).put('/api/v1/finance/asset-integration/settings').set('Authorization', admin).send({ mode: 'SEPARATE' });
    expect(put.status).toBe(200);
    expect(put.body.data.mode).toBe('SEPARATE');
    expect(await findAuditEntry('asset-accounting-mode', 'Ubah Mode Integrasi Aset')).not.toBeNull();

    const depBefore = (await depLog(idA)).length;
    const cap = await request(app).post('/api/v1/finance/asset-integration/capitalize').set('Authorization', admin).send({ assetId: idB });
    expect(cap.status).toBe(200);
    expect(cap.body.data.skipped).toBe(true);
    expect(cap.body.data.reason).toMatch(/Dipisah/);
    expect((await capLog(idB)).length).toBe(0);

    const dep = await request(app).post('/api/v1/finance/asset-integration/run-depreciation').set('Authorization', admin).send({});
    expect(dep.status).toBe(200);
    expect(dep.body.data.mode).toBe('SEPARATE');
    expect(dep.body.data.posted).toBe(0);
    expect((await depLog(idA)).length).toBe(depBefore); // aset A (sudah dikapitalisasi) pun tidak disusutkan

    const bf = await request(app).post('/api/v1/finance/asset-integration/backfill-capitalization').set('Authorization', admin).send({});
    expect(bf.status).toBe(409);
    expect((await capLog(idB)).length).toBe(0);
  });

  it('kembali ke JOURNALED: backfill mengkapitalisasi aset yang terlewat (idempoten) dan penyusutan hanya untuk aset terkapitalisasi', async () => {
    const put = await request(app).put('/api/v1/finance/asset-integration/settings').set('Authorization', admin).send({ mode: 'JOURNALED' });
    expect(put.body.data.mode).toBe('JOURNALED');
    expect(put.body.data.uncapitalizedCount).toBeGreaterThanOrEqual(2); // B & C

    // Penyusutan SEBELUM backfill: B dan C belum dikapitalisasi -> tidak disusutkan.
    const depFirst = await request(app).post('/api/v1/finance/asset-integration/run-depreciation').set('Authorization', admin).send({});
    expect(depFirst.status).toBe(200);
    expect((await depLog(idB)).length).toBe(0);
    expect((await depLog(idC)).length).toBe(0);
    // A sudah dikapitalisasi -> disusutkan (perolehan 6 bulan lalu -> >= 1 bulan berhutang).
    expect((await depLog(idA)).length).toBeGreaterThanOrEqual(1);

    const bf = await request(app).post('/api/v1/finance/asset-integration/backfill-capitalization').set('Authorization', admin).send({});
    expect(bf.status).toBe(200);
    expect(bf.body.data.capitalized).toBeGreaterThanOrEqual(2);
    expect(bf.body.data.errors).toBe(0);
    expect((await capLog(idB)).length).toBe(1);
    expect((await capLog(idC)).length).toBe(1);
    expect((await capLog(idInvalid)).length).toBe(0);

    const bf2 = await request(app).post('/api/v1/finance/asset-integration/backfill-capitalization').set('Authorization', admin).send({});
    expect(bf2.body.data.capitalized).toBe(0);

    // Setelah dikapitalisasi, B & C ikut disusutkan.
    await request(app).post('/api/v1/finance/asset-integration/run-depreciation').set('Authorization', admin).send({});
    expect((await depLog(idB)).length).toBeGreaterThanOrEqual(1);
    expect((await depLog(idC)).length).toBeGreaterThanOrEqual(1);

    const status = await request(app).get('/api/v1/finance/asset-integration/settings').set('Authorization', admin);
    expect(status.body.data.mode).toBe('JOURNALED');
  });

  it('jurnal yang sudah terposting tidak berubah saat mode berganti (SEPARATE -> JOURNALED)', async () => {
    const before = (await getPool().query(
      `SELECT COUNT(*)::int AS n FROM finance.journals j JOIN finance.asset_capitalization_log l ON l.journal_id = j.id WHERE l.asset_id = ANY($1)`,
      [[idA, idB, idC]]
    )).rows[0].n;
    await request(app).put('/api/v1/finance/asset-integration/settings').set('Authorization', admin).send({ mode: 'SEPARATE' });
    await request(app).put('/api/v1/finance/asset-integration/settings').set('Authorization', admin).send({ mode: 'JOURNALED' });
    const after = (await getPool().query(
      `SELECT COUNT(*)::int AS n FROM finance.journals j JOIN finance.asset_capitalization_log l ON l.journal_id = j.id WHERE l.asset_id = ANY($1)`,
      [[idA, idB, idC]]
    )).rows[0].n;
    expect(after).toBe(before);
    expect(before).toBe(3);
  });
});
