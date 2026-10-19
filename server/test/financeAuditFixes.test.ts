// ============================================================
// FINANCE ADD-ON MODULE — Regresi temuan audit Okt 2026
// ============================================================
//  1. Auto-post (jenis voucher tanpa approval) harus menambah realisasi RKA
//     (budget_lines.actual_amount), dan /reverse harus mengembalikannya -- dulu
//     auto-post tidak menambah, lalu reverse melanggar ck_budget_actual (500).
//  2. Reverse tidak boleh gagal pada transaksi lama yang realisasinya belum pernah
//     bertambah (actual_amount di-clamp ke 0).
//  3. Jurnal pembalik bertanggal sama dengan jurnal asal (bukan CURRENT_DATE) supaya
//     konsisten dengan period_id-nya.
//  4. Akun induk (is_postable = FALSE) ditolak di baris transaksi.
// ============================================================
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, seedBaseFinanceData, uniqueCode, findAuditEntry } from './helpers.js';
import { getPool } from '../lib/db.js';

describe('Finance — regresi audit: RKA auto-post, tanggal pembalik, akun induk', () => {
  let app: any;
  let seed: Awaited<ReturnType<typeof seedBaseFinanceData>>;
  let noApprovalVoucherTypeId: string;
  const admin = authHeader('user-auditfix-admin');
  const approver = authHeader('user-auditfix-approver');
  const verifier = authHeader('user-auditfix-verifier');

  async function activeBudgetLine(amount: number): Promise<string> {
    const code = uniqueCode('RKAFIX');
    const budgetRes = await request(app).post('/api/v1/finance/budgets').set('Authorization', admin).send({
      fiscal_year_id: seed.fiscalYearId, code, name: `RKA ${code}`,
    });
    const budget = budgetRes.body.data;
    const bl = await request(app).post(`/api/v1/finance/budgets/${budget.id}/lines`).set('Authorization', admin).send({
      account_id: seed.expenseAccountId, period_id: seed.periods[0].id, budget_amount: amount,
    });
    expect(bl.status).toBe(201);
    await request(app).put(`/api/v1/finance/budgets/${budget.id}/submit`).set('Authorization', admin);
    await request(app).put(`/api/v1/finance/budgets/${budget.id}/approve`).set('Authorization', approver);
    await request(app).put(`/api/v1/finance/budgets/${budget.id}/activate`).set('Authorization', approver);
    return bl.body.data.id;
  }

  async function actualOf(budgetLineId: string): Promise<number> {
    const r = await getPool().query('SELECT actual_amount FROM finance.budget_lines WHERE id = $1', [budgetLineId]);
    return Number(r.rows[0].actual_amount);
  }

  async function createTx(voucherTypeId: string, budgetLineId: string | null, amount: number) {
    const txRes = await request(app).post('/api/v1/finance/transactions').set('Authorization', admin).send({
      voucher_type_id: voucherTypeId, fiscal_year_id: seed.fiscalYearId, transaction_date: seed.transactionDate,
      description: `Tx audit-fix ${uniqueCode('T')}`,
    });
    expect(txRes.status).toBe(201);
    const tx = txRes.body.data;
    const l1 = await request(app).post(`/api/v1/finance/transactions/${tx.id}/lines`).set('Authorization', admin).send({
      account_id: seed.expenseAccountId, side: 'debit', amount, ...(budgetLineId ? { budget_line_id: budgetLineId } : {}),
    });
    expect(l1.status).toBe(201);
    const l2 = await request(app).post(`/api/v1/finance/transactions/${tx.id}/lines`).set('Authorization', admin).send({
      account_id: seed.assetAccountId, side: 'credit', amount,
    });
    expect(l2.status).toBe(201);
    return tx;
  }

  beforeAll(async () => {
    app = await getTestApp();
    seed = await seedBaseFinanceData(app, request, admin);
    // Jenis voucher tanpa approval wajib (salinan BM) -- tidak mengubah BM yang dipakai test lain.
    const code = `NA${String(Date.now()).slice(-8)}`;
    const ins = await getPool().query(
      `INSERT INTO finance.voucher_types (organization_id, code, name, transaction_type, prefix, created_by)
       SELECT organization_id, $1, 'Tanpa Approval (test)', transaction_type, $1, 'test-runner'
       FROM finance.voucher_types WHERE id = $2 RETURNING id`,
      [code, seed.voucherTypeId]
    );
    noApprovalVoucherTypeId = ins.rows[0].id;
    await getPool().query('UPDATE finance.voucher_types SET requires_approval = FALSE WHERE id = $1', [noApprovalVoucherTypeId]);
  });

  it('auto-post menambah realisasi RKA, dan reverse mengembalikannya (tidak 500)', async () => {
    const blId = await activeBudgetLine(1000000);
    const tx = await createTx(noApprovalVoucherTypeId, blId, 400000);

    const submit = await request(app).put(`/api/v1/finance/transactions/${tx.id}/submit`).set('Authorization', admin);
    expect(submit.status).toBe(200);
    expect(submit.body.data.status).toBe('POSTED'); // jalur auto-post
    expect(await actualOf(blId)).toBe(400000);

    const rev = await request(app).put(`/api/v1/finance/transactions/${tx.id}/reverse`).set('Authorization', approver).send({ reason: 'test' });
    expect(rev.status).toBe(200);
    expect(await actualOf(blId)).toBe(0);
  });

  it('reverse transaksi lama yang realisasinya tidak pernah bertambah tidak gagal (clamp ke 0)', async () => {
    const blId = await activeBudgetLine(1000000);
    const tx = await createTx(noApprovalVoucherTypeId, blId, 250000);
    await request(app).put(`/api/v1/finance/transactions/${tx.id}/submit`).set('Authorization', admin);
    // Meniru data lama: realisasi tidak pernah ditambah saat auto-post.
    await getPool().query('UPDATE finance.budget_lines SET actual_amount = 0 WHERE id = $1', [blId]);

    const rev = await request(app).put(`/api/v1/finance/transactions/${tx.id}/reverse`).set('Authorization', approver).send({ reason: 'data lama' });
    expect(rev.status).toBe(200);
    expect(await actualOf(blId)).toBe(0);
  });

  it('jurnal pembalik bertanggal sama dengan jurnal asal dan satu periode', async () => {
    const tx = await createTx(noApprovalVoucherTypeId, null, 50000);
    await request(app).put(`/api/v1/finance/transactions/${tx.id}/submit`).set('Authorization', admin);
    const rev = await request(app).put(`/api/v1/finance/transactions/${tx.id}/reverse`).set('Authorization', approver).send({ reason: 'tanggal' });
    expect(rev.status).toBe(200);

    const js = await getPool().query(
      `SELECT journal_date::text AS d, period_id, reversal_of_journal_id FROM finance.journals WHERE transaction_id = $1 ORDER BY (reversal_of_journal_id IS NOT NULL)`,
      [tx.id]
    );
    expect(js.rows.length).toBe(2);
    expect(js.rows[1].d).toBe(js.rows[0].d);
    expect(js.rows[1].period_id).toBe(js.rows[0].period_id);
    // Bukan hari ini (tahun fiskal test jauh di masa depan) -- membuktikan tidak lagi CURRENT_DATE.
    expect(js.rows[1].d).not.toBe(new Date().toISOString().slice(0, 10));
  });

  it('baris transaksi pada akun induk (is_postable = FALSE) ditolak', async () => {
    const groups = (await request(app).get('/api/v1/finance/account-groups').set('Authorization', admin)).body.data as any[];
    const exp = groups.find(g => g.code === 'EXP');
    const acc = await request(app).post('/api/v1/finance/accounts').set('Authorization', admin).send({
      group_id: exp.id, code: uniqueCode('PARENT'), name: 'Akun Induk Test',
    });
    expect(acc.status).toBe(201);
    await getPool().query('UPDATE finance.accounts SET is_postable = FALSE WHERE id = $1', [acc.body.data.id]);

    const txRes = await request(app).post('/api/v1/finance/transactions').set('Authorization', admin).send({
      voucher_type_id: seed.voucherTypeId, fiscal_year_id: seed.fiscalYearId, transaction_date: seed.transactionDate, description: 'Akun induk',
    });
    const res = await request(app).post(`/api/v1/finance/transactions/${txRes.body.data.id}/lines`).set('Authorization', admin).send({
      account_id: acc.body.data.id, side: 'debit', amount: 1000,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/induk/i);
    void verifier;
  });

  // ── Kelompok 4: SoD, race baris, kunci master data, audit voucher type ─────────
  it('SoD: pengaju (bukan pembuat) tidak bisa memverifikasi, menyetujui, atau memposting transaksi yang diajukannya', async () => {
    const creator = authHeader('user-sod-creator');
    const submitter = authHeader('user-sod-submitter');
    const verifier2 = authHeader('user-sod-verifier');
    const approver2 = authHeader('user-sod-approver');
    const poster = authHeader('user-sod-poster');

    const txRes = await request(app).post('/api/v1/finance/transactions').set('Authorization', creator).send({
      voucher_type_id: seed.voucherTypeId, fiscal_year_id: seed.fiscalYearId, transaction_date: seed.transactionDate, description: 'SoD pengaju',
    });
    const id = txRes.body.data.id;
    await request(app).post(`/api/v1/finance/transactions/${id}/lines`).set('Authorization', submitter).send({ account_id: seed.expenseAccountId, side: 'debit', amount: 5000 });
    await request(app).post(`/api/v1/finance/transactions/${id}/lines`).set('Authorization', submitter).send({ account_id: seed.assetAccountId, side: 'credit', amount: 5000 });
    expect((await request(app).put(`/api/v1/finance/transactions/${id}/submit`).set('Authorization', submitter)).status).toBe(200);

    const selfVerify = await request(app).put(`/api/v1/finance/transactions/${id}/verify`).set('Authorization', submitter);
    expect(selfVerify.status).toBe(403);
    expect(selfVerify.body.error.code).toBe('SEGREGATION_OF_DUTIES');
    expect((await request(app).put(`/api/v1/finance/transactions/${id}/verify`).set('Authorization', verifier2)).status).toBe(200);

    const selfApprove = await request(app).put(`/api/v1/finance/transactions/${id}/approve`).set('Authorization', submitter);
    expect(selfApprove.status).toBe(403);
    expect((await request(app).put(`/api/v1/finance/transactions/${id}/approve`).set('Authorization', approver2)).status).toBe(200);

    const selfPost = await request(app).put(`/api/v1/finance/transactions/${id}/post`).set('Authorization', submitter);
    expect(selfPost.status).toBe(403);
    expect((await request(app).put(`/api/v1/finance/transactions/${id}/post`).set('Authorization', poster)).status).toBe(200);
  });

  it('reverse tanpa alasan ditolak (400)', async () => {
    const tx = await createTx(noApprovalVoucherTypeId, null, 1000);
    await request(app).put(`/api/v1/finance/transactions/${tx.id}/submit`).set('Authorization', admin);
    const noReason = await request(app).put(`/api/v1/finance/transactions/${tx.id}/reverse`).set('Authorization', approver).send({});
    expect(noReason.status).toBe(400);
    const blank = await request(app).put(`/api/v1/finance/transactions/${tx.id}/reverse`).set('Authorization', approver).send({ reason: '   ' });
    expect(blank.status).toBe(400);
  });

  it('POST /lines mengunci baris transaksi (menunggu kalau ada yang memegang kunci) dan total header selalu sama dengan jumlah baris', async () => {
    const txRes = await request(app).post('/api/v1/finance/transactions').set('Authorization', admin).send({
      voucher_type_id: seed.voucherTypeId, fiscal_year_id: seed.fiscalYearId, transaction_date: seed.transactionDate, description: 'Race baris',
    });
    const id = txRes.body.data.id;

    // Kunci dipegang pihak lain -> request harus MENUNGGU, bukan lanjut membaca total basi.
    const holder = await getPool().connect();
    await holder.query('BEGIN');
    await holder.query('SELECT 1 FROM finance.transactions WHERE id = $1 FOR UPDATE', [id]);
    let settled = false;
    const pending = request(app).post(`/api/v1/finance/transactions/${id}/lines`).set('Authorization', admin)
      .send({ account_id: seed.expenseAccountId, side: 'debit', amount: 100 }).then(r => { settled = true; return r; });
    await new Promise(r => setTimeout(r, 400));
    expect(settled).toBe(false);
    await holder.query('COMMIT');
    holder.release();
    expect((await pending).status).toBe(201);

    // Dua request paralel: total header harus tepat = jumlah baris.
    await Promise.all([
      request(app).post(`/api/v1/finance/transactions/${id}/lines`).set('Authorization', admin).send({ account_id: seed.assetAccountId, side: 'credit', amount: 70 }),
      request(app).post(`/api/v1/finance/transactions/${id}/lines`).set('Authorization', admin).send({ account_id: seed.assetAccountId, side: 'credit', amount: 30 }),
    ]);
    const chk = await getPool().query(
      `SELECT t.total_debit, t.total_credit, COALESCE(SUM(l.debit),0) AS d, COALESCE(SUM(l.credit),0) AS c
       FROM finance.transactions t JOIN finance.transaction_lines l ON l.transaction_id = t.id WHERE t.id = $1 GROUP BY t.id`, [id]);
    expect(Number(chk.rows[0].total_debit)).toBe(Number(chk.rows[0].d));
    expect(Number(chk.rows[0].total_credit)).toBe(Number(chk.rows[0].c));
    expect(Number(chk.rows[0].d)).toBe(100);
    expect(Number(chk.rows[0].c)).toBe(100);
  });

  it('submit menolak transaksi yang total header-nya tidak sinkron dengan barisnya', async () => {
    const tx = await createTx(seed.voucherTypeId, null, 400);
    // Header "seimbang" tetapi tidak sama dengan jumlah baris (meniru korupsi akibat race).
    await getPool().query('UPDATE finance.transactions SET total_debit = 999, total_credit = 999 WHERE id = $1', [tx.id]);
    const res = await request(app).put(`/api/v1/finance/transactions/${tx.id}/submit`).set('Authorization', admin);
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/sinkron|seimbang/i);
  });

  it('akun yang sudah dipakai: tipe/saldo normal/saldo awal/group terkunci; akun baru tidak bisa menimpa tipe dari kelompok', async () => {
    const groups = (await request(app).get('/api/v1/finance/account-groups').set('Authorization', admin)).body.data as any[];
    const exp = groups.find(g => g.code === 'EXP');

    // POST dengan account_type/normal_balance palsu -> harus mengikuti kelompok.
    const forged = await request(app).post('/api/v1/finance/accounts').set('Authorization', admin).send({
      group_id: exp.id, code: uniqueCode('FORGE'), name: 'Akun Palsu Tipe', account_type: 'REVENUE', normal_balance: 'CREDIT',
    });
    expect(forged.status).toBe(201);
    expect(forged.body.data.account_type).toBe(exp.account_type);
    expect(forged.body.data.normal_balance).toBe(exp.normal_balance);

    // Akun belum dipakai: boleh diubah.
    const unusedPut = await request(app).put(`/api/v1/finance/accounts/${forged.body.data.id}`).set('Authorization', admin).send({ opening_balance: 10 });
    expect(unusedPut.status).toBe(200);

    // Akun dipakai (seed.expenseAccountId dipakai createTx di atas): perubahan terkunci, perubahan lain boleh.
    const flip = await request(app).put(`/api/v1/finance/accounts/${seed.expenseAccountId}`).set('Authorization', admin).send({ normal_balance: 'CREDIT' });
    expect(flip.status).toBe(409);
    expect(flip.body.error.code).toBe('LOCKED_FIELD');
    const unpost = await request(app).put(`/api/v1/finance/accounts/${seed.expenseAccountId}`).set('Authorization', admin).send({ is_postable: false });
    expect(unpost.status).toBe(409);
    const rename = await request(app).put(`/api/v1/finance/accounts/${seed.expenseAccountId}`).set('Authorization', admin).send({ name: 'Beban Test (diubah nama)' });
    expect(rename.status).toBe(200);
    // Kirim ulang nilai yang SAMA (seperti form UI) tidak dianggap perubahan.
    const cur = (await request(app).get('/api/v1/finance/accounts').set('Authorization', admin)).body.data.find((a: any) => a.id === seed.expenseAccountId);
    const same = await request(app).put(`/api/v1/finance/accounts/${seed.expenseAccountId}`).set('Authorization', admin)
      .send({ normal_balance: cur.normal_balance, account_type: cur.account_type, group_id: cur.group_id, is_postable: cur.is_postable, opening_balance: cur.opening_balance });
    expect(same.status).toBe(200);
  });

  it('jenis voucher BARU tanpa approval wajib tercatat di audit trail (critical)', async () => {
    const code = `NB${String(Date.now()).slice(-8)}`;
    const res = await request(app).post('/api/v1/finance/voucher-types').set('Authorization', admin).send({
      code, name: 'Tanpa Approval Baru', transaction_type: 'MEMORIAL', prefix: code, requires_approval: false,
    });
    expect(res.status).toBe(201);
    const entry = await findAuditEntry(String(res.body.data.id), 'Buat Jenis Voucher Tanpa Approval');
    expect(entry).not.toBeNull();
    expect(entry.severity).toBe('critical');
  });
});
