// ============================================================
// FINANCE ADD-ON MODULE — Regresi temuan audit Okt 2026: Rekonsiliasi Bank
// ============================================================
//  1. Sesi hanya boleh memakai rekening koran milik rekening bank yang sama & tanggalnya di periode sesi.
//  2. Membatalkan sesi membersihkan match & mengembalikan baris rekening koran ke UNMATCHED.
//  3. Sesi COMPLETED tidak bisa diubah lagi; approve mengecek ulang keseimbangan.
//  4. create-adjustment idempoten per baris rekening koran & memakai SISA yang belum cocok.
// ============================================================
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, seedBaseFinanceData, uniqueCode } from './helpers.js';
import { getPool } from '../lib/db.js';

describe('Finance Reconciliation — regresi audit', () => {
  let app: any;
  let seed: Awaited<ReturnType<typeof seedBaseFinanceData>>;
  const admin = authHeader('user-recfix-admin');
  const approver = authHeader('user-recfix-approver');
  let bankA: string;
  let bankB: string;
  const R = '/api/v1/finance/reconciliation';

  async function statement(bankId: string, periodIndex: number, lines: any[], date?: string) {
    const res = await request(app).post(`${R}/bank-statements`).set('Authorization', admin).send({
      bank_account_id: bankId, statement_date: date ?? seed.periods[periodIndex].start_date,
      opening_balance: 0, closing_balance: 0, lines,
    });
    expect(res.status).toBe(201);
    return res.body.data;
  }
  const dayIn = (i: number) => seed.periods[i].start_date;
  async function session(bankId: string, periodIndex: number, statementId: string) {
    return request(app).post(R).set('Authorization', admin).send({ bank_account_id: bankId, period_id: seed.periods[periodIndex].id, statement_id: statementId });
  }
  async function lineIds(sessionId: string): Promise<string[]> {
    const d = await request(app).get(`${R}/${sessionId}`).set('Authorization', admin);
    return d.body.data.statementLines.map((l: any) => l.id);
  }

  beforeAll(async () => {
    app = await getTestApp();
    seed = await seedBaseFinanceData(app, request, admin);
    const mk = async (name: string) => {
      const r = await request(app).post('/api/v1/finance/bank-accounts').set('Authorization', admin).send({
        account_id: seed.assetAccountId, bank_name: name, account_number: uniqueCode('ACC'), account_name: name,
      });
      expect(r.status).toBe(201);
      return r.body.data.id as string;
    };
    bankA = await mk('Bank Fix A');
    bankB = await mk('Bank Fix B');
    // Peta penyesuaian: biaya admin bank -> akun beban test.
    const map = (await request(app).get('/api/v1/finance/bank-adjustment-map').set('Authorization', admin)).body.data.find((m: any) => m.map_key === 'BANK_ADMIN_FEE');
    const put = await request(app).put(`/api/v1/finance/bank-adjustment-map/${map.id}`).set('Authorization', admin).send({ account_id: seed.expenseAccountId });
    expect(put.status).toBe(200);
  });

  // Rekening bank test bersifat organization-wide: nonaktifkan supaya tidak mengganggu checklist tutup buku test lain.
  afterAll(async () => {
    for (const id of [bankA, bankB]) await request(app).delete(`/api/v1/finance/bank-accounts/${id}`).set('Authorization', admin);
  });

  it('menolak rekening koran milik bank lain dan rekening koran di luar periode', async () => {
    const stmtOfB = await statement(bankB, 1, [{ transaction_date: dayIn(1), credit: 1000 }]);
    const wrongBank = await session(bankA, 1, stmtOfB.id);
    expect(wrongBank.status).toBe(400);
    expect(wrongBank.body.error.message).toMatch(/berbeda/i);

    const stmtOtherMonth = await statement(bankA, 1, [{ transaction_date: dayIn(1), credit: 1000 }], dayIn(3));
    const wrongPeriod = await session(bankA, 1, stmtOtherMonth.id);
    expect(wrongPeriod.status).toBe(400);
    expect(wrongPeriod.body.error.message).toMatch(/periode/i);
  });

  it('membatalkan sesi membersihkan match, mengembalikan baris ke UNMATCHED, dan statement bisa direkonsiliasi ulang', async () => {
    const stmt = await statement(bankA, 2, [{ transaction_date: dayIn(2), credit: 100000 }, { transaction_date: dayIn(2), debit: 100000 }]);
    const s1 = (await session(bankA, 2, stmt.id)).body.data;
    const [lineId] = await lineIds(s1.id);

    const txRes = await request(app).post('/api/v1/finance/transactions').set('Authorization', admin).send({
      voucher_type_id: seed.voucherTypeId, fiscal_year_id: seed.fiscalYearId, transaction_date: dayIn(2), description: 'Tx cocok lalu batal',
    });
    const txId = txRes.body.data.id;
    await request(app).post(`/api/v1/finance/transactions/${txId}/lines`).set('Authorization', admin).send({ account_id: seed.assetAccountId, side: 'debit', amount: 100000, bank_account_id: bankA });
    await request(app).post(`/api/v1/finance/transactions/${txId}/lines`).set('Authorization', admin).send({ account_id: seed.expenseAccountId, side: 'credit', amount: 100000 });

    const m1 = await request(app).post(`${R}/${s1.id}/matches`).set('Authorization', admin).send({ statement_line_id: lineId, transaction_id: txId });
    expect(m1.status).toBe(201);
    const st = await getPool().query('SELECT matching_status FROM finance.bank_statement_lines WHERE id = $1', [lineId]);
    expect(st.rows[0].matching_status).toBe('MATCHED');

    const cancel = await request(app).put(`${R}/${s1.id}/cancel`).set('Authorization', admin).send({ reason: 'salah' });
    expect(cancel.status).toBe(200);
    const after = await getPool().query('SELECT matching_status FROM finance.bank_statement_lines WHERE id = $1', [lineId]);
    expect(after.rows[0].matching_status).toBe('UNMATCHED');
    const matches = await getPool().query('SELECT COUNT(*)::int AS n FROM finance.reconciliation_matches WHERE reconciliation_id = $1', [s1.id]);
    expect(matches.rows[0].n).toBe(0);

    // Sesi baru untuk statement yang sama: transaksi yang sama bisa dicocokkan lagi.
    const s2 = (await session(bankA, 2, stmt.id)).body.data;
    const [line2] = await lineIds(s2.id);
    const m2 = await request(app).post(`${R}/${s2.id}/matches`).set('Authorization', admin).send({ statement_line_id: line2, transaction_id: txId });
    expect(m2.status).toBe(201);
  });

  it('sesi COMPLETED tidak bisa diubah, dan approve menolak kalau selisih sudah tidak nol', async () => {
    const stmt = await statement(bankA, 3, [{ transaction_date: dayIn(3), credit: 100000 }, { transaction_date: dayIn(3), debit: 100000 }]);
    const s = (await session(bankA, 3, stmt.id)).body.data;
    const [lineId] = await lineIds(s.id);
    expect((await request(app).put(`${R}/${s.id}/complete`).set('Authorization', admin)).status).toBe(200);

    const addMatch = await request(app).post(`${R}/${s.id}/matches`).set('Authorization', admin).send({ statement_line_id: lineId, transaction_id: '00000000-0000-0000-0000-000000000000' });
    expect(addMatch.status).toBe(400);
    expect(addMatch.body.error.code).toBe('INVALID_STATE');
    const adj = await request(app).post(`${R}/${s.id}/statement-lines/${lineId}/create-adjustment`).set('Authorization', admin).send({ map_key: 'BANK_ADMIN_FEE' });
    expect(adj.status).toBe(400);
    expect(adj.body.error.code).toBe('INVALID_STATE');

    // Meniru drift data sesudah sesi diselesaikan.
    await getPool().query('UPDATE finance.reconciliations SET bank_balance = system_balance + 5000, difference = 5000 WHERE id = $1', [s.id]);
    const approve = await request(app).put(`${R}/${s.id}/approve`).set('Authorization', approver);
    expect(approve.status).toBe(400);
    expect(approve.body.error.code).toBe('NOT_BALANCED');
  });

  it('create-adjustment idempoten per baris dan memakai sisa yang belum cocok (bukan nilai penuh)', async () => {
    const stmt = await statement(bankA, 4, [{ transaction_date: dayIn(4), debit: 100000 }, { transaction_date: dayIn(4), debit: 50000 }]);
    const s = (await session(bankA, 4, stmt.id)).body.data;
    const [fullLine, partialLine] = await lineIds(s.id);

    // Baris penuh: dua kali klik -> hanya satu transaksi.
    const a1 = await request(app).post(`${R}/${s.id}/statement-lines/${fullLine}/create-adjustment`).set('Authorization', admin).send({ map_key: 'BANK_ADMIN_FEE' });
    expect(a1.status).toBe(201);
    const a2 = await request(app).post(`${R}/${s.id}/statement-lines/${fullLine}/create-adjustment`).set('Authorization', admin).send({ map_key: 'BANK_ADMIN_FEE' });
    expect(a2.status).toBe(409);
    const cnt = await getPool().query('SELECT COUNT(*)::int AS n FROM finance.transactions WHERE source_statement_line_id = $1', [fullLine]);
    expect(cnt.rows[0].n).toBe(1);
    const amt = await getPool().query('SELECT total_debit FROM finance.transactions WHERE id = $1', [a1.body.data.transactionId]);
    expect(Number(amt.rows[0].total_debit)).toBe(100000);

    // Baris PARTIAL (20.000 dari 50.000 sudah cocok): penyesuaian hanya 30.000.
    await getPool().query(
      `INSERT INTO finance.reconciliation_matches (reconciliation_id, statement_line_id, matched_amount, match_type, created_by)
       VALUES ($1, $2, 20000, 'MANUAL', 'test')`, [s.id, partialLine]);
    await getPool().query(`UPDATE finance.bank_statement_lines SET matching_status = 'PARTIAL' WHERE id = $1`, [partialLine]);
    const p = await request(app).post(`${R}/${s.id}/statement-lines/${partialLine}/create-adjustment`).set('Authorization', admin).send({ map_key: 'BANK_ADMIN_FEE' });
    expect(p.status).toBe(201);
    const pamt = await getPool().query('SELECT total_debit FROM finance.transactions WHERE id = $1', [p.body.data.transactionId]);
    expect(Number(pamt.rows[0].total_debit)).toBe(30000);
  });
});
