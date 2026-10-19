// ============================================================
// FINANCE ADD-ON MODULE — Tanggal Asia/Jakarta & kunci cron-vs-pelepasan (aset)
// ============================================================
//  1. jakartaDateString / depreciationMonthsOwed memakai kalender Jakarta, TIDAK
//     bergantung TZ proses Node (cron 03:00 WIB tgl 1 = 20:00 UTC hari sebelumnya).
//  2. runDepreciationForAsset mengunci baris log kapitalisasi (FOR SHARE) sehingga
//     tidak bisa menyelip sesudah pelepasan aset menghitung akumulasi.
// ============================================================
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, uniqueCode } from './helpers.js';
import { getPool } from '../lib/db.js';
import { jakartaDateString, depreciationMonthsOwed, runDepreciationForAsset } from '../lib/financeAssetIntegration.js';

const ORG = 'gpib-bahtera-kasih';

describe('Aset — tanggal Asia/Jakarta (unit)', () => {
  it('jakartaDateString: 20:00 UTC tgl 31 = 03:00 WIB tgl 1 bulan berikutnya', () => {
    expect(jakartaDateString(new Date('2026-10-31T20:00:00Z'))).toBe('2026-11-01');
    expect(jakartaDateString(new Date('2026-11-30T16:59:59Z'))).toBe('2026-11-30');
    expect(jakartaDateString(new Date('2026-12-31T17:00:00Z'))).toBe('2027-01-01');
  });

  it('depreciationMonthsOwed: cron 03:00 WIB tgl 1 sudah menghitung bulan baru, dibatasi umur ekonomis', () => {
    const cronRun = new Date('2026-10-31T20:00:00Z'); // 1 Nov 2026 03:00 WIB
    // Perolehan 15 Jan 2026 -> Feb..Nov = 10 bulan (kode lama berbasis UTC/lokal menghasilkan 9).
    expect(depreciationMonthsOwed('2026-01-15', cronRun, 48)).toBe(10);
    // Bulan perolehan sendiri tidak disusutkan.
    expect(depreciationMonthsOwed('2026-11-20', cronRun, 48)).toBe(0);
    // Tanggal perolehan berformat ISO dengan jam tetap terbaca.
    expect(depreciationMonthsOwed('2026-01-15T00:00:00.000Z', cronRun, 48)).toBe(10);
    // Dibatasi umur ekonomis.
    expect(depreciationMonthsOwed('2020-01-01', cronRun, 24)).toBe(24);
  });
});

describe('Aset — cron penyusutan mengunci baris kapitalisasi', () => {
  let app: any;
  const admin = authHeader('user-asset-dates-admin');
  const id = uniqueCode('ASDT');

  beforeAll(async () => {
    app = await getTestApp();
    const today = jakartaDateString();
    const q = await getPool().query(`SELECT 1 FROM finance.periods WHERE start_date <= $1 AND end_date >= $1 AND status = 'OPEN'`, [today]);
    if (q.rows.length === 0) {
      const code = uniqueCode('FYDT');
      const res = await request(app).post('/api/v1/finance/fiscal-years').set('Authorization', admin).send({
        code, name: `Tahun Fiskal ${code}`, startDate: `${today.slice(0, 4)}-01-01`,
      });
      if (res.status >= 300) throw new Error(`Gagal menyiapkan periode: ${JSON.stringify(res.body)}`);
    }
    await getPool().query('DELETE FROM finance.asset_accounting_settings WHERE organization_id = $1', [ORG]);
    const d = new Date(); d.setMonth(d.getMonth() - 6);
    const body = {
      id, assetCode: uniqueCode('AST'), name: 'Aset Lock', category: 'Elektronik', location: 'Gudang', condition: 'Baik',
      acquisitionMethod: 'Pembelian', acquisitionDate: d.toISOString().slice(0, 10), acquisitionValue: 12000000, usefulLifeYears: 4,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    expect((await request(app).post('/api/data/churchAssets').set('Authorization', admin).send(body)).status).toBe(200);
    const cap = await request(app).post('/api/v1/finance/asset-integration/capitalize').set('Authorization', admin).send({ assetId: id });
    expect(cap.body.data.skipped).toBe(false);
  });

  afterAll(async () => {
    await getPool().query(`DELETE FROM gemas_store WHERE collection = 'churchAssets' AND id = $1`, [id]);
  });

  it('penyusutan menunggu sementara pelepasan memegang kunci baris kapitalisasi (tidak menyelip)', async () => {
    const pool = getPool();
    const holder = await pool.connect();
    const dep = await pool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT 1 FROM finance.asset_capitalization_log WHERE organization_id = $1 AND asset_id = $2 FOR UPDATE', [ORG, id]);

      await dep.query('BEGIN');
      await dep.query("SET LOCAL lock_timeout = '400ms'");
      const asset = { id, assetCode: 'X', name: 'X', category: 'Elektronik', acquisitionDate: '2026-01-01', acquisitionValue: 12000000, usefulLifeYears: 4 };
      await expect(runDepreciationForAsset(dep, asset, new Date())).rejects.toMatchObject({ code: '55P03' }); // lock_not_available
    } finally {
      await dep.query('ROLLBACK').catch(() => {});
      await holder.query('ROLLBACK').catch(() => {});
      dep.release(); holder.release();
    }
  });
});
