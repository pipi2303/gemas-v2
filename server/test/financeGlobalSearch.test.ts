// ============================================================
// FINANCE ADD-ON MODULE — Test: pencarian lintas-entitas (GlobalSearch)
// ============================================================
// GET /api/v1/finance/search dipakai GlobalSearch.tsx (lihat komentar di
// financeMasterData.ts) untuk menemukan RECORD finance (transaksi/voucher,
// pemasok, donatur, RKA) dari kotak pencarian global -- sebelumnya kotak ini
// hanya bisa menemukan shortcut navigasi ke halaman submenu Finance, tidak
// pernah menemukan recordnya sendiri. Test ini memverifikasi: (1) hasil
// ditemukan untuk masing-masing dari keempat entitas, dalam bentuk yang
// dipakai langsung oleh GlobalSearch.tsx (type/group/page/title/subtitle),
// (2) query < 2 karakter tidak memicu query database sama sekali (balik
// array kosong), dan (3) endpoint tetap digating permission seperti endpoint
// finance lain (requireAnyFinancePermission('view')) -- bukan celah akses
// baru yang lolos tanpa izin Finance Add-on sama sekali.
// ============================================================
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, seedBaseFinanceData, uniqueCode } from './helpers.js';

describe('Finance — Pencarian lintas-entitas (GlobalSearch)', () => {
  let app: any;
  let seed: Awaited<ReturnType<typeof seedBaseFinanceData>>;
  const admin = authHeader('user-admin-search');
  const marker = uniqueCode('MARKER');

  beforeAll(async () => {
    app = await getTestApp();
    seed = await seedBaseFinanceData(app, request, admin);

    // Transaksi + baris jurnal berimbang, deskripsi mengandung marker unik
    const txRes = await request(app).post('/api/v1/finance/transactions').set('Authorization', admin).send({
      voucher_type_id: seed.voucherTypeId,
      fiscal_year_id: seed.fiscalYearId,
      transaction_date: seed.transactionDate,
      description: `Transaksi pencarian ${marker}`,
    });
    expect(txRes.status).toBe(201);
    await request(app).post(`/api/v1/finance/transactions/${txRes.body.data.id}/lines`).set('Authorization', admin).send({
      account_id: seed.expenseAccountId, side: 'debit', amount: 50000,
    });
    await request(app).post(`/api/v1/finance/transactions/${txRes.body.data.id}/lines`).set('Authorization', admin).send({
      account_id: seed.assetAccountId, side: 'credit', amount: 50000,
    });

    // Pemasok
    const vendorRes = await request(app).post('/api/v1/finance/vendors').set('Authorization', admin).send({
      code: uniqueCode('VND'), name: `CV Pencarian ${marker}`,
    });
    expect(vendorRes.status).toBe(201);

    // Donatur
    const donorRes = await request(app).post('/api/v1/finance/donors').set('Authorization', admin).send({
      code: uniqueCode('DNR'), name: `Donatur Pencarian ${marker}`, donor_type: 'INDIVIDUAL',
    });
    expect(donorRes.status).toBe(201);

    // RKA
    const budgetRes = await request(app).post('/api/v1/finance/budgets').set('Authorization', admin).send({
      fiscal_year_id: seed.fiscalYearId, code: uniqueCode('RKA'), name: `RKA Pencarian ${marker}`,
    });
    expect(budgetRes.status).toBe(201);
  });

  it('menemukan transaksi, pemasok, donatur, dan RKA lewat satu marker unik', async () => {
    const res = await request(app).get(`/api/v1/finance/search?q=${marker}`).set('Authorization', admin);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const data: any[] = res.body.data;

    const byType = (t: string) => data.find(r => r.type === t);

    const tx = byType('financeTransaction');
    expect(tx).toBeTruthy();
    expect(tx.group).toBe('Keuangan (Finance Add-on)');
    expect(tx.page).toBe('finance-transaction');
    expect(tx.title).toMatch(/^Voucher /);
    expect(typeof tx.data.id).toBe('string');

    const vendor = byType('financeVendor');
    expect(vendor).toBeTruthy();
    expect(vendor.page).toBe('finance-master-data');
    expect(vendor.title).toBe(`CV Pencarian ${marker}`);

    const donor = byType('financeDonor');
    expect(donor).toBeTruthy();
    expect(donor.page).toBe('finance-master-data');
    expect(donor.title).toBe(`Donatur Pencarian ${marker}`);

    const budget = byType('financeBudget');
    expect(budget).toBeTruthy();
    expect(budget.page).toBe('finance-budget');
    expect(budget.title).toBe(`RKA Pencarian ${marker}`);
  });

  it('query kurang dari 2 karakter balik array kosong, bukan error', async () => {
    const res = await request(app).get('/api/v1/finance/search?q=a').set('Authorization', admin);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('query tanpa parameter q balik array kosong', async () => {
    const res = await request(app).get('/api/v1/finance/search').set('Authorization', admin);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('vendor/donatur yang sudah dinonaktifkan (soft-deleted) tidak ikut muncul', async () => {
    const delMarker = uniqueCode('DELMARK');
    const vendorRes = await request(app).post('/api/v1/finance/vendors').set('Authorization', admin).send({
      code: uniqueCode('VND'), name: `Vendor Dihapus ${delMarker}`,
    });
    await request(app).delete(`/api/v1/finance/vendors/${vendorRes.body.data.id}`).set('Authorization', admin);

    const res = await request(app).get(`/api/v1/finance/search?q=${delMarker}`).set('Authorization', admin);
    expect(res.body.data.find((r: any) => r.type === 'financeVendor')).toBeUndefined();
  });

  it('ditolak (403) untuk role tanpa akses submenu Finance Add-on mana pun', async () => {
    const noAccess = authHeader('user-noaccess-search', { role: 'Jemaat' });
    const res = await request(app).get(`/api/v1/finance/search?q=${marker}`).set('Authorization', noAccess);
    expect(res.status).toBe(403);
  });
});
