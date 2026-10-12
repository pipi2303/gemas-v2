// ============================================================
// FINANCE ADD-ON MODULE — Test: filter dimensi di Buku Besar
// ============================================================
// GET /api/v1/finance/gl/entries sekarang bisa difilter per Pusat Biaya
// (journal_lines.cost_center_id), Pemasok (transactions.vendor_id) dan
// Donatur (transactions.donor_id). Filter ini sebelumnya sengaja ditunda
// (lihat catatan di financeSchema.ts). Test membuktikan filter benar-benar
// menyaring baris jurnal yang diposting, dan parameter non-UUID ditolak 400.
// ============================================================
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, seedBaseFinanceData, uniqueCode } from './helpers.js';

describe('Finance — Buku Besar: filter Pusat Biaya / Pemasok / Donatur', () => {
  let app: any;
  let seed: Awaited<ReturnType<typeof seedBaseFinanceData>>;
  const admin = authHeader('user-admin-gldim');
  const verifier = authHeader('user-verifier-gldim');
  const approver = authHeader('user-approver-gldim');
  let costCenterId: string; let vendorId: string; let donorId: string;
  let txWithDims: string; let txPlain: string;

  async function postTx(opts: { vendor?: string; donor?: string; costCenter?: string; amount: number }) {
    const created = await request(app).post('/api/v1/finance/transactions').set('Authorization', admin).send({
      voucher_type_id: seed.voucherTypeId, fiscal_year_id: seed.fiscalYearId, transaction_date: seed.transactionDate,
      description: `Transaksi filter dimensi ${uniqueCode('GL')}`,
      ...(opts.vendor ? { vendor_id: opts.vendor } : {}), ...(opts.donor ? { donor_id: opts.donor } : {}),
    });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    const l1 = await request(app).post(`/api/v1/finance/transactions/${id}/lines`).set('Authorization', admin).send({
      account_id: seed.expenseAccountId, side: 'debit', amount: opts.amount, ...(opts.costCenter ? { cost_center_id: opts.costCenter } : {}),
    });
    expect(l1.status).toBe(201);
    await request(app).post(`/api/v1/finance/transactions/${id}/lines`).set('Authorization', admin).send({
      account_id: seed.assetAccountId, side: 'credit', amount: opts.amount,
    });
    expect((await request(app).put(`/api/v1/finance/transactions/${id}/submit`).set('Authorization', admin)).status).toBe(200);
    expect((await request(app).put(`/api/v1/finance/transactions/${id}/verify`).set('Authorization', verifier)).status).toBe(200);
    expect((await request(app).put(`/api/v1/finance/transactions/${id}/approve`).set('Authorization', approver)).status).toBe(200);
    expect((await request(app).put(`/api/v1/finance/transactions/${id}/post`).set('Authorization', approver)).status).toBe(200);
    return id as string;
  }

  beforeAll(async () => {
    app = await getTestApp();
    seed = await seedBaseFinanceData(app, request, admin, { uniqueFiscalYear: true });
    costCenterId = (await request(app).post('/api/v1/finance/cost-centers').set('Authorization', admin).send({ code: uniqueCode('PB'), name: 'PB Filter GL' })).body.data.id;
    vendorId = (await request(app).post('/api/v1/finance/vendors').set('Authorization', admin).send({ code: uniqueCode('VND'), name: 'Vendor Filter GL' })).body.data.id;
    donorId = (await request(app).post('/api/v1/finance/donors').set('Authorization', admin).send({ code: uniqueCode('DNR'), name: 'Donatur Filter GL', donor_type: 'INDIVIDUAL' })).body.data.id;
    txWithDims = await postTx({ vendor: vendorId, donor: donorId, costCenter: costCenterId, amount: 111000 });
    txPlain = await postTx({ amount: 222000 });
  });

  const entries = async (qs: string) => {
    const res = await request(app).get(`/api/v1/finance/gl/entries?fiscalYearId=${seed.fiscalYearId}&${qs}`).set('Authorization', admin);
    expect(res.status).toBe(200);
    return res.body.data as any[];
  };

  it('tanpa filter dimensi: baris dari kedua transaksi muncul', async () => {
    const all = await entries('');
    const txIds = new Set(all.map(r => r.transaction_id));
    expect(txIds.has(txWithDims)).toBe(true);
    expect(txIds.has(txPlain)).toBe(true);
  });

  it('filter costCenterId hanya mengembalikan baris jurnal yang memakai pusat biaya itu', async () => {
    const rows = await entries(`costCenterId=${costCenterId}`);
    expect(rows.length).toBe(1);
    expect(rows[0].transaction_id).toBe(txWithDims);
    expect(Number(rows[0].debit)).toBe(111000);
  });

  it('filter vendorId dan donorId hanya mengembalikan baris dari transaksi yang memakai pemasok/donatur itu', async () => {
    for (const qs of [`vendorId=${vendorId}`, `donorId=${donorId}`]) {
      const rows = await entries(qs);
      expect(rows.length).toBe(2); // debit + kredit transaksi bersangkutan
      expect(rows.every(r => r.transaction_id === txWithDims)).toBe(true);
    }
  });

  it('parameter dimensi yang bukan UUID ditolak 400', async () => {
    const res = await request(app).get(`/api/v1/finance/gl/entries?fiscalYearId=${seed.fiscalYearId}&vendorId=bukan-uuid`).set('Authorization', admin);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
