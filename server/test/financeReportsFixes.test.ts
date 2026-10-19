// ============================================================
// FINANCE ADD-ON MODULE — Regresi temuan audit Okt 2026: Laporan
// ============================================================
//  1. Arus Kas metode tidak langsung: pembelian aset tunai tidak terhitung dobel di Operasi,
//     kenaikan kewajiban bertanda benar, kapitalisasi/penyusutan tanpa kas tidak mengubah Operasi
//     -> total Operasi sama dengan metode langsung dan balanced = true.
//  2. Dashboard: Saldo Dana Efektif memakai surplus kumulatif (sama seperti Neraca) di tahun fiskal ke-2+.
//  3. Laporan Aktivitas: baris tanpa dana tetap masuk rincian per dana/roll-up ISAK 35; filter dana
//     berlaku juga untuk rincian per dana.
// ============================================================
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, seedBaseFinanceData, uniqueCode } from './helpers.js';

describe('Finance Reports — regresi audit (arus kas tidak langsung, dashboard, aktivitas)', () => {
  let app: any;
  let seed: Awaited<ReturnType<typeof seedBaseFinanceData>>;
  const admin = authHeader('user-rptfix-admin');
  const verifier = authHeader('user-rptfix-verifier');
  const approver = authHeader('user-rptfix-approver');
  const poster = authHeader('user-rptfix-poster');
  let acc: Record<string, string> = {};

  async function mkAccount(groupCode: string, label: string): Promise<string> {
    const groups = (await request(app).get('/api/v1/finance/account-groups').set('Authorization', admin)).body.data as any[];
    const g = groups.find(x => x.code === groupCode);
    const r = await request(app).post('/api/v1/finance/accounts').set('Authorization', admin).send({
      group_id: g.id, code: uniqueCode(groupCode), name: `${label} (test laporan)`,
    });
    expect(r.status).toBe(201);
    return r.body.data.id;
  }

  async function post(lines: { account_id: string; side: 'debit' | 'credit'; amount: number; fund_id?: string }[], date: string, fy = seed) {
    const txRes = await request(app).post('/api/v1/finance/transactions').set('Authorization', admin).send({
      voucher_type_id: fy.voucherTypeId, fiscal_year_id: fy.fiscalYearId, transaction_date: date, description: 'Test laporan',
    });
    const id = txRes.body.data.id;
    for (const l of lines) expect((await request(app).post(`/api/v1/finance/transactions/${id}/lines`).set('Authorization', admin).send(l)).status).toBe(201);
    await request(app).put(`/api/v1/finance/transactions/${id}/submit`).set('Authorization', admin);
    await request(app).put(`/api/v1/finance/transactions/${id}/verify`).set('Authorization', verifier);
    await request(app).put(`/api/v1/finance/transactions/${id}/approve`).set('Authorization', approver);
    expect((await request(app).put(`/api/v1/finance/transactions/${id}/post`).set('Authorization', poster)).status).toBe(200);
  }

  const flow = (p: any, method: string) =>
    request(app).get('/api/v1/finance/reports/cash-flow').query({ from: p.start_date, to: p.end_date, method }).set('Authorization', admin);

  beforeAll(async () => {
    app = await getTestApp();
    seed = await seedBaseFinanceData(app, request, admin, { uniqueFiscalYear: true });
    acc.cash = await mkAccount('AST', 'Kas');
    acc.fixed = await mkAccount('AST', 'Aset Tetap');
    acc.accum = await mkAccount('AST', 'Akumulasi Penyusutan');
    acc.liab = await mkAccount('LIB', 'Titipan');
    acc.fund = await mkAccount('FBL', 'Investasi Aset Tetap');
    acc.rev = await mkAccount('REV', 'Pendapatan');
    const cc = await request(app).post('/api/v1/finance/cash-accounts').set('Authorization', admin).send({
      account_id: acc.cash, code: uniqueCode('KASRF'), name: 'Kas Laporan Test', opening_balance: 0,
    });
    expect(cc.status).toBe(201);
  });

  const scenarios: { name: string; period: number; lines: () => any[]; operating: number }[] = [
    { name: 'pembelian aset tetap tunai', period: 0, operating: 0,
      lines: () => [{ account_id: acc.fixed, side: 'debit', amount: 100000 }, { account_id: acc.cash, side: 'credit', amount: 100000 }] },
    { name: 'menerima titipan (kenaikan kewajiban) tunai', period: 1, operating: 0,
      lines: () => [{ account_id: acc.cash, side: 'debit', amount: 60000 }, { account_id: acc.liab, side: 'credit', amount: 60000 }] },
    { name: 'kapitalisasi aset tanpa kas (Dr Aset / Cr Saldo Dana)', period: 2, operating: 0,
      lines: () => [{ account_id: acc.fixed, side: 'debit', amount: 500000 }, { account_id: acc.fund, side: 'credit', amount: 500000 }] },
    { name: 'penyusutan tanpa kas (Dr Beban / Cr Akumulasi)', period: 3, operating: 0,
      lines: () => [{ account_id: seed.expenseAccountId, side: 'debit', amount: 40000 }, { account_id: acc.accum, side: 'credit', amount: 40000 }] },
  ];

  for (const sc of scenarios) {
    it(`indirect = direct & balanced: ${sc.name}`, async () => {
      await post(sc.lines(), seed.periods[sc.period].start_date);
      const direct = (await flow(seed.periods[sc.period], 'direct')).body.data;
      const indirect = (await flow(seed.periods[sc.period], 'indirect')).body.data;
      expect(direct.balanced).toBe(true);
      expect(indirect.balanced).toBe(true);
      expect(direct.operating.total).toBeCloseTo(sc.operating, 5);
      expect(indirect.operating.total).toBeCloseTo(direct.operating.total, 5);
      expect(indirect.investing).toEqual(direct.investing);
      expect(indirect.financing).toEqual(direct.financing);
    });
  }

  it('indirect = direct pada skenario campuran (pendapatan tunai + beban terutang)', async () => {
    const p = seed.periods[4];
    await post([{ account_id: acc.cash, side: 'debit', amount: 200000 }, { account_id: acc.rev, side: 'credit', amount: 200000 }], p.start_date);
    await post([{ account_id: seed.expenseAccountId, side: 'debit', amount: 30000 }, { account_id: acc.liab, side: 'credit', amount: 30000 }], p.start_date);
    const direct = (await flow(p, 'direct')).body.data;
    const indirect = (await flow(p, 'indirect')).body.data;
    expect(direct.operating.total).toBeCloseTo(200000, 5);
    expect(indirect.operating.total).toBeCloseTo(200000, 5);
    expect(indirect.balanced).toBe(true);
  });

  it('Aktivitas: baris tanpa dana tetap masuk rincian per dana & roll-up; filter dana berlaku ke rincian', async () => {
    const fund = await request(app).post('/api/v1/finance/funds').set('Authorization', admin).send({
      code: uniqueCode('FND'), name: 'Dana Test Laporan', fund_type: 'GENERAL', restriction_type: 'UNRESTRICTED',
    });
    expect(fund.status).toBe(201);
    const p = seed.periods[5];
    await post([{ account_id: acc.cash, side: 'debit', amount: 100000 }, { account_id: acc.rev, side: 'credit', amount: 100000, fund_id: fund.body.data.id }], p.start_date);
    await post([{ account_id: acc.cash, side: 'debit', amount: 50000 }, { account_id: acc.rev, side: 'credit', amount: 50000 }], p.start_date);

    const all = (await request(app).get('/api/v1/finance/reports/activity-statement').query({ from: p.start_date, to: p.end_date }).set('Authorization', admin)).body.data;
    expect(all.netSurplus).toBeCloseTo(150000, 5);
    const byFundNet = all.byFund.reduce((s: number, f: any) => s + f.net, 0);
    expect(byFundNet).toBeCloseTo(150000, 5);
    expect(all.byFund.some((f: any) => f.unassigned && Math.abs(f.net - 50000) < 0.01)).toBe(true);
    const rollNet = all.isak35Rollup.unrestricted.net + all.isak35Rollup.restricted.net;
    expect(rollNet).toBeCloseTo(all.netSurplus, 5);

    const filtered = (await request(app).get('/api/v1/finance/reports/activity-statement').query({ from: p.start_date, to: p.end_date, fundId: fund.body.data.id }).set('Authorization', admin)).body.data;
    expect(filtered.totalRevenue).toBeCloseTo(100000, 5);
    expect(filtered.byFund.length).toBe(1);
    expect(filtered.byFund[0].net).toBeCloseTo(100000, 5);
    expect(filtered.isak35Rollup.unrestricted.net + filtered.isak35Rollup.restricted.net).toBeCloseTo(filtered.netSurplus, 5);
  });

  it('Dashboard: Saldo Dana Efektif di tahun fiskal berikutnya sama dengan Neraca (surplus tahun lalu ikut)', async () => {
    // seed (tahun fiskal 1) sudah punya surplus dari skenario di atas. Buat tahun fiskal berikutnya.
    const seed2 = await seedBaseFinanceData(app, request, admin, { uniqueFiscalYear: true });
    const dash = (await request(app).get('/api/v1/finance/dashboard').query({ fiscalYearId: seed2.fiscalYearId }).set('Authorization', admin)).body.data;
    const bs = (await request(app).get('/api/v1/finance/reports/balance-sheet').query({ asOfDate: dash.asOfDate.slice(0, 10) }).set('Authorization', admin)).body.data;
    expect(Math.abs(bs.netSurplus)).toBeGreaterThan(0);
    expect(dash.totalFundBalanceEffective).toBeCloseTo(bs.totalFundBalanceEffective, 5);
    expect(dash.totalAssets).toBeCloseTo(bs.totalAssets, 5);
    // YTD tahun fiskal baru tetap hanya tahun ini (belum ada jurnal) -- tidak ikut berubah.
    expect(dash.ytdNetSurplus).toBeCloseTo(0, 5);
  });
});
