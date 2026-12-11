// ============================================================
// Persembahan Digital & Distribusi Bantuan -> Finance Add-on OTOMATIS
// (server/lib/financeAutoLedger.ts)
// ============================================================
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, seedBaseFinanceData, uniqueCode } from './helpers.js';
import { getPool } from '../lib/db.js';

async function txRow(id: string) {
  const r = await getPool().query(
    `SELECT t.*, vt.code AS voucher_code FROM finance.transactions t
     JOIN finance.vouchers v ON v.id = t.voucher_id JOIN finance.voucher_types vt ON vt.id = v.voucher_type_id
     WHERE t.id = $1`, [id]);
  return r.rows[0];
}
async function txLines(id: string) {
  const r = await getPool().query(
    `SELECT l.*, a.code AS account_code, f.code AS fund_code FROM finance.transaction_lines l
     JOIN finance.accounts a ON a.id = l.account_id LEFT JOIN finance.funds f ON f.id = l.fund_id
     WHERE l.transaction_id = $1 ORDER BY l.line_number`, [id]);
  return r.rows.map((x: any) => ({ ...x, debit: Number(x.debit), credit: Number(x.credit) }));
}
async function stored(collection: string, id: string) {
  const r = await getPool().query('SELECT data FROM gemas_store WHERE collection = $1 AND id = $2', [collection, id]);
  return r.rows[0] ? JSON.parse(r.rows[0].data) : null;
}

describe('Finance — transaksi otomatis dari Persembahan & Distribusi Bantuan', () => {
  let app: any;
  const admin = authHeader('user-autoledger-admin');

  // Tahun fiskal unik per run supaya tanggal uji tidak bertabrakan dengan data run/test lain.
  let Y = '2031';
  const d = (mmdd: string) => `${Y}-${mmdd}`;

  beforeAll(async () => {
    app = await getTestApp();
    const seed = await seedBaseFinanceData(app, request, admin, { uniqueFiscalYear: true });
    Y = String(seed.periods[0].start_date).slice(0, 4);
  });

  const offering = (id: string, over: Record<string, any> = {}) => ({
    id, type: 'Mingguan', amount: 100000, paymentMethod: 'Tunai', date: d('03-02'),
    donorName: 'Jemaat Test', createdAt: new Date().toISOString(), ...over,
  });

  it('persembahan langsung tertaut ke satu draft BKM per tanggal, seimbang, dan ikut berubah saat diedit/dihapus', async () => {
    const date = d('03-02');
    const a = uniqueCode('OFF'); const b = uniqueCode('OFF');

    const r1 = await request(app).put(`/api/data/offerings/${a}`).set('Authorization', admin).send(offering(a, { date }));
    expect(r1.status).toBe(200);
    expect(r1.body.ledgerError).toBeUndefined();
    const txId = r1.body.data.depositedTransactionId;
    expect(txId).toBeTruthy();

    const r2 = await request(app).put(`/api/data/offerings/${b}`).set('Authorization', admin).send(offering(b, { date, type: 'Syukur', amount: 50000 }));
    expect(r2.body.data.depositedTransactionId).toBe(txId); // draft yang sama

    let tx = await txRow(txId);
    expect(tx.status).toBe('DRAFT');
    expect(tx.voucher_code).toBe('BKM');
    expect(tx.source_key).toBe(`offering:${date}:CASH`);
    expect(Number(tx.total_debit)).toBe(150000);
    expect(Number(tx.total_credit)).toBe(150000);
    let lines = await txLines(txId);
    expect(lines.find(l => l.account_code === '1101')?.debit).toBe(150000);
    expect(lines.find(l => l.account_code === '4101')?.credit).toBe(100000);
    expect(lines.find(l => l.account_code === '4102')?.credit).toBe(50000);

    // Edit nominal selama draft masih DRAFT -> boleh, draft dibangun ulang
    const edit = await request(app).put(`/api/data/offerings/${a}`).set('Authorization', admin).send(offering(a, { date, amount: 200000 }));
    expect(edit.status).toBe(200);
    tx = await txRow(txId);
    expect(Number(tx.total_debit)).toBe(250000);

    // Hapus satu -> draft diperbarui; hapus semua -> draft dibatalkan
    expect((await request(app).delete(`/api/data/offerings/${b}`).set('Authorization', admin)).status).toBe(200);
    expect(Number((await txRow(txId)).total_debit)).toBe(200000);
    expect((await request(app).delete(`/api/data/offerings/${a}`).set('Authorization', admin)).status).toBe(200);
    expect((await txRow(txId)).status).toBe('CANCELLED');
  });

  it('Transfer/QRIS masuk draft BBM terpisah dari Tunai', async () => {
    const date = d('03-03');
    const cash = uniqueCode('OFF'); const bank = uniqueCode('OFF');
    const rc = await request(app).put(`/api/data/offerings/${cash}`).set('Authorization', admin).send(offering(cash, { date }));
    const rb = await request(app).put(`/api/data/offerings/${bank}`).set('Authorization', admin).send(offering(bank, { date, paymentMethod: 'QRIS', type: 'Pembangunan', amount: 300000 }));
    expect(rc.body.data.depositedTransactionId).not.toBe(rb.body.data.depositedTransactionId);
    const btx = await txRow(rb.body.data.depositedTransactionId);
    expect(btx.voucher_code).toBe('BBM');
    const lines = await txLines(btx.id);
    expect(lines.find(l => l.account_code === '1102')?.debit).toBe(300000);
    const credit = lines.find(l => l.account_code === '4104');
    expect(credit?.credit).toBe(300000);
    expect(credit?.fund_code).toBe('DP');
  });

  it('setelah draft diajukan, persembahan terkunci dan persembahan baru di tanggal sama masuk draft baru', async () => {
    const date = d('03-04');
    const a = uniqueCode('OFF');
    const r = await request(app).put(`/api/data/offerings/${a}`).set('Authorization', admin).send(offering(a, { date }));
    const txId = r.body.data.depositedTransactionId;
    const submit = await request(app).put(`/api/v1/finance/transactions/${txId}/submit`).set('Authorization', admin).send({});
    expect(submit.status).toBe(200);

    const edit = await request(app).put(`/api/data/offerings/${a}`).set('Authorization', admin).send(offering(a, { date, amount: 1 }));
    expect(edit.status).toBe(403);
    const del = await request(app).delete(`/api/data/offerings/${a}`).set('Authorization', admin);
    expect(del.status).toBe(403);
    expect((await stored('offerings', a)).amount).toBe(100000);

    const b = uniqueCode('OFF');
    const rb = await request(app).put(`/api/data/offerings/${b}`).set('Authorization', admin).send(offering(b, { date }));
    expect(rb.body.data.depositedTransactionId).toBeTruthy();
    expect(rb.body.data.depositedTransactionId).not.toBe(txId);
  });

  it('baris draft otomatis tidak bisa diedit manual dari modul Finance', async () => {
    const a = uniqueCode('OFF');
    const r = await request(app).put(`/api/data/offerings/${a}`).set('Authorization', admin).send(offering(a, { date: d('03-05') }));
    const txId = r.body.data.depositedTransactionId;
    const lines = await txLines(txId);
    const addLine = await request(app).post(`/api/v1/finance/transactions/${txId}/lines`).set('Authorization', admin)
      .send({ account_id: lines[0].account_id, side: 'debit', amount: 1 });
    expect(addLine.status).toBe(400);
    expect(addLine.body.error.code).toBe('AUTO_LEDGER');
    const delLine = await request(app).delete(`/api/v1/finance/transactions/${txId}/lines/${lines[0].id}`).set('Authorization', admin);
    expect(delLine.status).toBe(400);
  });

  it('gagal masuk Buku Besar (tanpa Tahun Fiskal) tetap menyimpan persembahan dengan tanda tertunda', async () => {
    const a = uniqueCode('OFF');
    const r = await request(app).put(`/api/data/offerings/${a}`).set('Authorization', admin).send(offering(a, { date: '2099-06-01' }));
    expect(r.status).toBe(200);
    expect(r.body.ledgerError).toMatch(/Tahun Fiskal/);
    const s = await stored('offerings', a);
    expect(s.depositedTransactionId).toBeUndefined();
    expect(s.ledgerSyncError).toMatch(/Tahun Fiskal/);
    // Klien tidak bisa memalsukan tautan Buku Besar
    const forged = await request(app).put(`/api/data/offerings/${a}`).set('Authorization', admin)
      .send({ ...offering(a, { date: '2099-06-01' }), depositedTransactionId: 'palsu' });
    expect(forged.body.data.depositedTransactionId).toBeUndefined();
  });

  it('draft yang dibatalkan bendahara melepas tautan, lalu sinkron ulang membuat draft baru', async () => {
    const a = uniqueCode('OFF');
    const r = await request(app).put(`/api/data/offerings/${a}`).set('Authorization', admin).send(offering(a, { date: d('03-06') }));
    const txId = r.body.data.depositedTransactionId;
    const cancel = await request(app).delete(`/api/v1/finance/transactions/${txId}`).set('Authorization', admin);
    expect(cancel.status).toBe(200);
    let s = await stored('offerings', a);
    expect(s.depositedTransactionId).toBeUndefined();
    expect(s.ledgerSyncError).toBeTruthy();

    const resync = await request(app).post('/api/v1/finance/transactions/auto-ledger/resync').set('Authorization', admin).send({});
    expect(resync.status).toBe(200);
    s = await stored('offerings', a);
    expect(s.depositedTransactionId).toBeTruthy();
    expect(s.depositedTransactionId).not.toBe(txId);
    expect(s.ledgerSyncError).toBeUndefined();
  });

  it('dua persembahan yang disimpan bersamaan untuk tanggal & kas yang sama tetap satu draft', async () => {
    const date = d('03-07');
    const ids = [uniqueCode('OFF'), uniqueCode('OFF'), uniqueCode('OFF')];
    const res = await Promise.all(ids.map(id => request(app).put(`/api/data/offerings/${id}`).set('Authorization', admin).send(offering(id, { date }))));
    const txIds = new Set(res.map(r => r.body.data.depositedTransactionId));
    expect(txIds.size).toBe(1);
    const tx = await txRow(String([...txIds][0]));
    expect(Number(tx.total_debit)).toBe(300000);
  });

  const aid = (id: string, over: Record<string, any> = {}) => ({
    id, type: 'Ekonomi', recipientName: 'Penerima Test', phone: '0811', address: 'Jl. Test',
    description: 'Bantuan biaya hidup', reason: 'Kebutuhan mendesak', status: 'Disetujui',
    requestedDate: d('03-01'), amount: 500000, paymentMethod: 'Tunai',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...over,
  });

  it('bantuan Disalurkan membuat draft pengeluaran Dana Diakonia; berubah/batal mengikuti data bantuan', async () => {
    const id = uniqueCode('AID');
    const approved = await request(app).put(`/api/data/aidDistributions/${id}`).set('Authorization', admin).send(aid(id));
    expect(approved.status).toBe(200);
    expect(approved.body.data.ledgerTransactionId).toBeUndefined(); // belum disalurkan

    const dist = await request(app).put(`/api/data/aidDistributions/${id}`).set('Authorization', admin)
      .send(aid(id, { status: 'Disalurkan', distributedDate: `${Y}-03-10T02:00:00.000Z` }));
    const txId = dist.body.data.ledgerTransactionId;
    expect(txId).toBeTruthy();
    let tx = await txRow(txId);
    expect(tx.voucher_code).toBe('BKK');
    expect(String(tx.transaction_date.toISOString?.() ?? tx.transaction_date)).toContain(`${Y}-03-1`);
    const lines = await txLines(txId);
    const debit = lines.find(l => l.account_code === '5301');
    expect(debit?.debit).toBe(500000);
    expect(debit?.fund_code).toBe('DD');
    expect(lines.find(l => l.account_code === '1101')?.credit).toBe(500000);

    // Ganti ke Transfer -> draft lama batal, draft BBK baru
    const tr = await request(app).put(`/api/data/aidDistributions/${id}`).set('Authorization', admin)
      .send(aid(id, { status: 'Disalurkan', distributedDate: `${Y}-03-10T02:00:00.000Z`, paymentMethod: 'Transfer' }));
    const txId2 = tr.body.data.ledgerTransactionId;
    expect(txId2).not.toBe(txId);
    expect((await txRow(txId)).status).toBe('CANCELLED');
    expect((await txRow(txId2)).voucher_code).toBe('BBK');

    // Status mundur -> draft dibatalkan
    const back = await request(app).put(`/api/data/aidDistributions/${id}`).set('Authorization', admin).send(aid(id, { status: 'Disetujui' }));
    expect(back.body.data.ledgerTransactionId).toBeUndefined();
    expect((await txRow(txId2)).status).toBe('CANCELLED');
  });

  it('bantuan yang draft-nya sudah diajukan: nominal terkunci, catatan tetap bisa diubah, tidak bisa dihapus', async () => {
    const id = uniqueCode('AID');
    const body = aid(id, { status: 'Disalurkan', distributedDate: d('03-11') });
    const r = await request(app).put(`/api/data/aidDistributions/${id}`).set('Authorization', admin).send(body);
    const txId = r.body.data.ledgerTransactionId;
    expect((await request(app).put(`/api/v1/finance/transactions/${txId}/submit`).set('Authorization', admin).send({})).status).toBe(200);

    const amountChange = await request(app).put(`/api/data/aidDistributions/${id}`).set('Authorization', admin).send({ ...body, amount: 1 });
    expect(amountChange.status).toBe(403);
    const notes = await request(app).put(`/api/data/aidDistributions/${id}`).set('Authorization', admin).send({ ...body, notes: 'Sudah diterima' });
    expect(notes.status).toBe(200);
    expect(notes.body.data.ledgerTransactionId).toBe(txId);
    expect((await request(app).delete(`/api/data/aidDistributions/${id}`).set('Authorization', admin)).status).toBe(403);
  });
});
