// ============================================================
// FINANCE ADD-ON MODULE — Test pelepasan aset & kunci field aset terkapitalisasi
// ============================================================
// Menguji:
//   - menghapus aset yang sudah dikapitalisasi memposting jurnal pelepasan seimbang
//     (Dr Akumulasi Penyusutan + Dr Investasi dalam Aset Tetap sebesar nilai buku,
//     Cr Aset Tetap sebesar nilai perolehan) -- di kedua mode integrasi
//   - jurnal pelepasan tidak bisa diposting (peta akun kosong) = penghapusan DITOLAK
//   - aset yang belum pernah dikapitalisasi tetap bisa dihapus tanpa jurnal
//   - kategori/tanggal/nilai perolehan/umur ekonomis dikunci setelah kapitalisasi
//     (PUT dan POST-upsert), field lain tetap bebas, sebelum kapitalisasi bebas
//   - cron penyusutan melewati aset yang sudah punya jurnal pelepasan
// ============================================================
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, uniqueCode } from './helpers.js';
import { getPool } from '../lib/db.js';
import { jakartaDateString } from '../lib/financeAssetIntegration.js';

const ORG = 'gpib-bahtera-kasih';

function assetBody(id: string, over: Record<string, unknown> = {}) {
  const d = new Date();
  d.setMonth(d.getMonth() - 6);
  return {
    id, assetCode: uniqueCode('AST'), name: `Aset Lepas ${id}`, category: 'Elektronik',
    location: 'Gudang', condition: 'Baik', acquisitionMethod: 'Pembelian',
    acquisitionDate: d.toISOString().slice(0, 10), acquisitionValue: 12000000, usefulLifeYears: 4,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    ...over,
  };
}

async function one(sql: string, params: unknown[]) {
  return (await getPool().query(sql, params)).rows;
}

async function ensureOpenPeriodForToday(app: any, admin: string) {
  const today = jakartaDateString();
  const q = await getPool().query(
    `SELECT 1 FROM finance.periods WHERE start_date <= $1 AND end_date >= $1 AND status = 'OPEN'`, [today]
  );
  if (q.rows.length > 0) return;
  const code = uniqueCode('FYDSP');
  const res = await request(app).post('/api/v1/finance/fiscal-years').set('Authorization', admin).send({
    code, name: `Tahun Fiskal ${code}`, startDate: `${today.slice(0, 4)}-01-01`,
  });
  if (res.status >= 300) throw new Error(`Gagal menyiapkan periode hari ini: ${JSON.stringify(res.body)}`);
}

describe('Finance — Pelepasan aset & kunci field aset terkapitalisasi', () => {
  let app: any;
  const admin = authHeader('user-asset-disposal-admin');
  const created: string[] = [];

  async function createAsset(over: Record<string, unknown> = {}) {
    const id = uniqueCode('ASD');
    created.push(id);
    const res = await request(app).post('/api/data/churchAssets').set('Authorization', admin).send(assetBody(id, over));
    expect(res.status).toBe(200);
    return id;
  }
  async function capitalize(id: string) {
    const res = await request(app).post('/api/v1/finance/asset-integration/capitalize').set('Authorization', admin).send({ assetId: id });
    expect(res.body.data.skipped).toBe(false);
  }
  const runDep = () => request(app).post('/api/v1/finance/asset-integration/run-depreciation').set('Authorization', admin).send({});
  const del = (id: string) => request(app).delete(`/api/data/churchAssets/${id}`).set('Authorization', admin);
  const assetExists = async (id: string) =>
    (await one(`SELECT 1 FROM gemas_store WHERE collection = 'churchAssets' AND id = $1`, [id])).length > 0;

  beforeAll(async () => {
    app = await getTestApp();
    await ensureOpenPeriodForToday(app, admin);
    await getPool().query('DELETE FROM finance.asset_accounting_settings WHERE organization_id = $1', [ORG]);
  });

  afterAll(async () => {
    await getPool().query('DELETE FROM finance.asset_accounting_settings WHERE organization_id = $1', [ORG]);
    await getPool().query(`DELETE FROM gemas_store WHERE collection = 'churchAssets' AND id = ANY($1)`, [created]);
    await getPool().query(
      `UPDATE finance.asset_accounting_map SET account_id = (SELECT account_id FROM finance.asset_accounting_map WHERE map_key = 'ASSET_ELEKTRONIK' LIMIT 1) WHERE map_key = 'EQUITY_CREDIT' AND account_id IS NULL`
    );
  });

  it('mengunci kategori, tanggal, nilai perolehan, dan umur ekonomis setelah dikapitalisasi (PUT & POST-upsert); field lain tetap bebas', async () => {
    const id = await createAsset();
    // Sebelum kapitalisasi: nilai masih boleh diubah.
    const pre = await request(app).put(`/api/data/churchAssets/${id}`).set('Authorization', admin).send(assetBody(id, { acquisitionValue: 13000000 }));
    expect(pre.status).toBe(200);
    const stored = (await one(`SELECT data FROM gemas_store WHERE collection = 'churchAssets' AND id = $1`, [id]))[0];
    const base = JSON.parse(stored.data);

    await capitalize(id);

    const putValue = await request(app).put(`/api/data/churchAssets/${id}`).set('Authorization', admin).send({ ...base, acquisitionValue: 99000000 });
    expect(putValue.status).toBe(403);
    expect(putValue.body.error).toMatch(/sudah dikapitalisasi/);
    expect(putValue.body.error).toMatch(/nilai perolehan/);

    const putCat = await request(app).put(`/api/data/churchAssets/${id}`).set('Authorization', admin).send({ ...base, category: 'Kendaraan' });
    expect(putCat.status).toBe(403);
    expect(putCat.body.error).toMatch(/kategori/);

    const putLife = await request(app).put(`/api/data/churchAssets/${id}`).set('Authorization', admin).send({ ...base, usefulLifeYears: 9 });
    expect(putLife.status).toBe(403);

    const postUpsert = await request(app).post('/api/data/churchAssets').set('Authorization', admin).send({ ...base, acquisitionValue: 99000000 });
    expect(postUpsert.status).toBe(403);

    const putLoc = await request(app).put(`/api/data/churchAssets/${id}`).set('Authorization', admin).send({ ...base, location: 'Ruang Utama', condition: 'Cukup Baik' });
    expect(putLoc.status).toBe(200);
    const after = JSON.parse((await one(`SELECT data FROM gemas_store WHERE collection = 'churchAssets' AND id = $1`, [id]))[0].data);
    expect(after.location).toBe('Ruang Utama');
    expect(after.acquisitionValue).toBe(13000000);

    // Endpoint daftar aset terkapitalisasi memuat id ini.
    const ids = await request(app).get('/api/v1/finance/asset-integration/capitalized-ids').set('Authorization', admin);
    expect(ids.body.data).toContain(id);
  });

  it('menghapus aset terkapitalisasi memposting jurnal pelepasan seimbang dan mencatat log', async () => {
    const id = await createAsset();
    await capitalize(id);
    await runDep();
    const dep = await one('SELECT amount FROM finance.asset_depreciation_log WHERE organization_id = $1 AND asset_id = $2', [ORG, id]);
    expect(dep.length).toBeGreaterThanOrEqual(1);
    const accumulated = dep.reduce((n: number, r: any) => n + Number(r.amount), 0);

    const res = await del(id);
    expect(res.status).toBe(200);
    expect(await assetExists(id)).toBe(false);

    const log = (await one('SELECT * FROM finance.asset_disposal_log WHERE organization_id = $1 AND asset_id = $2', [ORG, id]))[0];
    expect(log).toBeTruthy();
    expect(Number(log.cost)).toBe(12000000);
    expect(Number(log.accumulated)).toBeCloseTo(accumulated, 2);
    expect(Number(log.net_book_value)).toBeCloseTo(12000000 - accumulated, 2);

    const lines = await one('SELECT account_id, debit, credit FROM finance.journal_lines WHERE journal_id = $1', [log.journal_id]);
    const totalDebit = lines.reduce((n: number, l: any) => n + Number(l.debit), 0);
    const totalCredit = lines.reduce((n: number, l: any) => n + Number(l.credit), 0);
    expect(totalDebit).toBeCloseTo(totalCredit, 2);
    expect(totalCredit).toBeCloseTo(12000000, 2);

    const maps = await one(
      `SELECT map_key, account_id FROM finance.asset_accounting_map WHERE organization_id = $1 AND map_key IN ('ASSET_ELEKTRONIK','ACCUM_DEP_ELEKTRONIK','EQUITY_CREDIT')`, [ORG]
    );
    const acc = (k: string) => maps.find((m: any) => m.map_key === k).account_id;
    const creditAsset = lines.find((l: any) => l.account_id === acc('ASSET_ELEKTRONIK'));
    expect(Number(creditAsset.credit)).toBeCloseTo(12000000, 2);
    const debitAccum = lines.find((l: any) => l.account_id === acc('ACCUM_DEP_ELEKTRONIK'));
    expect(Number(debitAccum.debit)).toBeCloseTo(accumulated, 2);
    const debitEquity = lines.find((l: any) => l.account_id === acc('EQUITY_CREDIT'));
    expect(Number(debitEquity.debit)).toBeCloseTo(12000000 - accumulated, 2);

    // Hapus ulang aset yang sudah hilang tidak membuat jurnal kedua.
    const again = await del(id);
    expect(again.status).toBe(200);
    expect((await one('SELECT 1 FROM finance.asset_disposal_log WHERE organization_id = $1 AND asset_id = $2', [ORG, id])).length).toBe(1);
  });

  it('aset yang belum pernah dikapitalisasi bisa dihapus tanpa jurnal pelepasan', async () => {
    const id = await createAsset();
    const res = await del(id);
    expect(res.status).toBe(200);
    expect(await assetExists(id)).toBe(false);
    expect((await one('SELECT 1 FROM finance.asset_disposal_log WHERE organization_id = $1 AND asset_id = $2', [ORG, id])).length).toBe(0);
  });

  it('mode Dipisah tetap memposting jurnal pelepasan untuk aset yang pernah dikapitalisasi', async () => {
    const id = await createAsset();
    await capitalize(id);
    await request(app).put('/api/v1/finance/asset-integration/settings').set('Authorization', admin).send({ mode: 'SEPARATE' });
    try {
      const res = await del(id);
      expect(res.status).toBe(200);
      expect((await one('SELECT 1 FROM finance.asset_disposal_log WHERE organization_id = $1 AND asset_id = $2', [ORG, id])).length).toBe(1);
    } finally {
      await request(app).put('/api/v1/finance/asset-integration/settings').set('Authorization', admin).send({ mode: 'JOURNALED' });
    }
  });

  it('jurnal pelepasan gagal (peta akun kosong) = penghapusan ditolak 409 dan aset tetap ada; setelah peta dipulihkan bisa dihapus', async () => {
    const id = await createAsset();
    await capitalize(id);
    const original = (await one(`SELECT account_id FROM finance.asset_accounting_map WHERE organization_id = $1 AND map_key = 'EQUITY_CREDIT'`, [ORG]))[0].account_id;
    await getPool().query(`UPDATE finance.asset_accounting_map SET account_id = NULL WHERE organization_id = $1 AND map_key = 'EQUITY_CREDIT'`, [ORG]);
    try {
      const blocked = await del(id);
      expect(blocked.status).toBe(409);
      expect(blocked.body.error).toMatch(/Peta Akuntansi Aset/);
      expect(await assetExists(id)).toBe(true);
      expect((await one('SELECT 1 FROM finance.asset_disposal_log WHERE organization_id = $1 AND asset_id = $2', [ORG, id])).length).toBe(0);
    } finally {
      await getPool().query(`UPDATE finance.asset_accounting_map SET account_id = $2 WHERE organization_id = $1 AND map_key = 'EQUITY_CREDIT'`, [ORG, original]);
    }
    const ok = await del(id);
    expect(ok.status).toBe(200);
    expect(await assetExists(id)).toBe(false);
  });

  it('cron penyusutan melewati aset yang sudah punya jurnal pelepasan', async () => {
    const id = await createAsset();
    await capitalize(id);
    // Simulasi: jurnal pelepasan sudah terposting tetapi record aset gagal terhapus.
    await getPool().query(
      `INSERT INTO finance.asset_disposal_log (organization_id, asset_id, cost, accumulated, net_book_value) VALUES ($1,$2,12000000,0,12000000)`,
      [ORG, id]
    );
    const res = await runDep();
    expect(res.status).toBe(200);
    expect((await one('SELECT 1 FROM finance.asset_depreciation_log WHERE organization_id = $1 AND asset_id = $2', [ORG, id])).length).toBe(0);
  });
});
