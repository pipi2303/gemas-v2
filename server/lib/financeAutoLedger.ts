// ============================================================
// Transaksi Finance Add-on OTOMATIS dari modul sumber
// ============================================================
// 1. Persembahan Digital (koleksi generik `offerings`)
//    Setiap persembahan yang disimpan langsung ditautkan ke transaksi DRAFT di
//    Finance Add-on -- SATU draft per (tanggal persembahan, kas/rekening tujuan):
//      - Tunai                         -> voucher BKM, debit Kas (map CASH_DEBIT)
//      - Transfer/QRIS tanpa rekening  -> voucher BBM, debit Bank (map BANK_DEBIT)
//      - Transfer/QRIS dgn Kode QRIS yang terpasang ke rekening -> BBM per rekening
//    Kredit: satu baris per kategori (akun + dana dari offering_deposit_map).
//    Baris draft SELALU dibangun ulang dari seluruh persembahan yang tertaut ke
//    draft itu, jadi menambah/mengubah/menghapus persembahan selama draft belum
//    diajukan otomatis memperbarui draft-nya. Begitu bendahara mengajukan draft
//    (status bukan DRAFT lagi), persembahan yang tertaut terkunci; koreksi lewat
//    reversal/adjustment di Finance. Persembahan baru di tanggal yang sama
//    setelah itu masuk ke draft BARU.
//
// 2. Distribusi Bantuan diakonia (koleksi generik `aidDistributions`)
//    Bantuan berstatus "Disalurkan" dengan nominal > 0 membuat SATU draft
//    pengeluaran (BKK bila Tunai, BBK bila Transfer): debit Beban Bantuan
//    Diakonia (map AID_EXPENSE, Dana Diakonia), kredit Kas/Bank.
//
// Ketahanan: penulisan ke Finance dijalankan di SAVEPOINT. Kalau gagal (Tahun
// Fiskal belum ada, periode ditutup, peta akun belum lengkap, dst.) data sumber
// TETAP tersimpan dengan `ledgerSyncError`, dan bisa disinkronkan ulang lewat
// POST /api/v1/finance/transactions/auto-ledger/resync setelah masalahnya
// dibereskan. Pencatatan persembahan/bantuan tidak pernah terblokir oleh
// masalah konfigurasi Finance.
// ============================================================
import { getPool, isUsingInMemoryStore } from './db.js';
import { FINANCE_ORG } from './financeCrud.js';
import { jakartaDateString } from './financeAssetIntegration.js';
import { logger } from './logger.js';

type Client = { query: (sql: string, params?: any[]) => Promise<any> };

export class LedgerLockedError extends Error {
  status = 403;
}

const OFFERING_FINANCIAL_FIELDS = ['type', 'amount', 'paymentMethod', 'date', 'qrisCodeId'] as const;
const AID_FINANCIAL_FIELDS = ['amount', 'status', 'paymentMethod', 'distributedDate'] as const;
const SERVER_MANAGED_OFFERING_FIELDS = ['depositedTransactionId', 'depositedAt', 'ledgerSyncError'];
const SERVER_MANAGED_AID_FIELDS = ['ledgerTransactionId', 'ledgerSyncedAt', 'ledgerSyncError'];

function errMsg(err: any): string {
  return err?.message ? String(err.message) : String(err);
}

// ── Helper penyimpanan gemas_store dalam transaksi client yang sama ────────────
async function lockRecord(client: Client, collection: string, id: string): Promise<any | null> {
  const r = await client.query(
    'SELECT data FROM gemas_store WHERE collection = $1 AND id = $2 FOR UPDATE',
    [collection, id]
  );
  return r.rows[0] ? JSON.parse(r.rows[0].data) : null;
}

async function writeRecord(client: Client, collection: string, id: string, data: any) {
  await client.query(
    `INSERT INTO gemas_store (collection, id, data, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [collection, id, JSON.stringify(data)]
  );
}

async function txStatus(client: Client, txId: string | undefined | null): Promise<string | null> {
  if (!txId) return null;
  const r = await client.query(
    'SELECT status FROM finance.transactions WHERE id::text = $1 AND organization_id = $2',
    [String(txId), FINANCE_ORG]
  );
  return r.rows[0]?.status ?? null;
}

/** Tautan masih "hidup" kalau transaksinya ada dan tidak dibatalkan. Tautan ke transaksi
 *  yang tidak dikenal (mis. data lama/impor) dianggap terkunci, demi aman. */
function linkIsLocked(status: string | null, hasLink: boolean): boolean {
  if (!hasLink) return false;
  return status !== 'DRAFT' && status !== 'CANCELLED';
}

async function resolveMap(client: Client, mapKey: string) {
  const r = await client.query(
    'SELECT account_id, fund_id, cash_account_id FROM finance.offering_deposit_map WHERE organization_id = $1 AND map_key = $2',
    [FINANCE_ORG, mapKey]
  );
  const row = r.rows[0];
  if (!row || !row.account_id) return null;
  return { accountId: row.account_id as string, fundId: (row.fund_id ?? null) as string | null, cashAccountId: (row.cash_account_id ?? null) as string | null };
}

async function resolveQrisBank(client: Client, qrisCodeId: string) {
  const r = await client.query(
    `SELECT ba.id AS bank_account_id, ba.account_id AS gl_account_id, ba.bank_name, ba.account_number
     FROM finance.qris_codes qc
     JOIN finance.bank_accounts ba ON ba.id = qc.bank_account_id AND ba.is_active = TRUE
     WHERE qc.id::text = $1 AND qc.organization_id = $2`,
    [String(qrisCodeId), FINANCE_ORG]
  );
  const row = r.rows[0];
  if (!row) return null;
  return { bankAccountId: row.bank_account_id as string, glAccountId: row.gl_account_id as string, label: `${row.bank_name} ${row.account_number}` };
}

// ── Draft transaksi milik sistem ──────────────────────────────────────────────
async function findOpenDraft(client: Client, sourceKey: string): Promise<string | null> {
  const r = await client.query(
    `SELECT id FROM finance.transactions
     WHERE organization_id = $1 AND source_key = $2 AND status = 'DRAFT'
     ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
    [FINANCE_ORG, sourceKey]
  );
  return r.rows[0]?.id ?? null;
}

async function createDraft(client: Client, userId: string, opts: {
  sourceKey: string; voucherTypeCode: string; date: string; description: string;
  payerName?: string | null; payeeName?: string | null;
}): Promise<string> {
  const vt = await client.query(
    'SELECT * FROM finance.voucher_types WHERE organization_id = $1 AND code = $2 AND is_active = TRUE',
    [FINANCE_ORG, opts.voucherTypeCode]
  );
  if (vt.rows.length === 0) throw new Error(`Jenis Voucher ${opts.voucherTypeCode} tidak ditemukan di Master Data Finance`);
  const voucherType = vt.rows[0];

  // Tahun Fiskal yang memuat tanggal transaksi (utamakan yang aktif).
  const fy = await client.query(
    `SELECT * FROM finance.fiscal_years
     WHERE organization_id = $1 AND start_date <= $2 AND end_date >= $2
     ORDER BY is_current DESC, created_at DESC LIMIT 1`,
    [FINANCE_ORG, opts.date]
  );
  if (fy.rows.length === 0) throw new Error(`Belum ada Tahun Fiskal untuk tanggal ${opts.date} — tambahkan di Master Data Finance`);
  const fiscalYear = fy.rows[0];

  const pr = await client.query(
    'SELECT id, status FROM finance.periods WHERE fiscal_year_id = $1 AND start_date <= $2 AND end_date >= $2',
    [fiscalYear.id, opts.date]
  );
  if (pr.rows.length === 0) throw new Error(`Tanggal ${opts.date} di luar periode Tahun Fiskal ${fiscalYear.code}`);
  if (pr.rows[0].status !== 'OPEN') throw new Error(`Periode untuk tanggal ${opts.date} sudah tidak Terbuka (Open)`);
  const period = pr.rows[0];

  const seq = await client.query(
    `INSERT INTO finance.voucher_sequences (organization_id, fiscal_year_id, voucher_type_id, current_number)
     VALUES ($1,$2,$3,1)
     ON CONFLICT (organization_id, fiscal_year_id, voucher_type_id)
     DO UPDATE SET current_number = finance.voucher_sequences.current_number + 1
     RETURNING current_number`,
    [FINANCE_ORG, fiscalYear.id, voucherType.id]
  );
  const voucherNumber = `${voucherType.prefix}/${fiscalYear.code}/${String(seq.rows[0].current_number).padStart(4, '0')}`;

  const v = await client.query(
    `INSERT INTO finance.vouchers
      (organization_id, fiscal_year_id, period_id, voucher_type_id, voucher_number, voucher_date, description, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [FINANCE_ORG, fiscalYear.id, period.id, voucherType.id, voucherNumber, opts.date, opts.description, userId]
  );
  const t = await client.query(
    `INSERT INTO finance.transactions
      (organization_id, voucher_id, fiscal_year_id, period_id, transaction_type, transaction_date,
       payer_name, payee_name, description, created_by, source_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [FINANCE_ORG, v.rows[0].id, fiscalYear.id, period.id, voucherType.transaction_type, opts.date,
     opts.payerName ?? null, opts.payeeName ?? null, opts.description, userId, opts.sourceKey]
  );
  return t.rows[0].id;
}

interface DraftLine {
  accountId: string; fundId?: string | null; cashAccountId?: string | null; bankAccountId?: string | null;
  description: string; debit: number; credit: number;
}

/** Ganti seluruh baris draft. Draft tanpa baris dibatalkan (status CANCELLED). */
async function replaceDraftLines(client: Client, txId: string, userId: string, lines: DraftLine[], header?: { description?: string; payeeName?: string | null; date?: string }) {
  const cur = await client.query('SELECT status, voucher_id FROM finance.transactions WHERE id = $1 FOR UPDATE', [txId]);
  const row = cur.rows[0];
  if (!row) return;
  if (row.status !== 'DRAFT') throw new LedgerLockedError('Transaksi Buku Besar terkait sudah diajukan — koreksi lewat modul Finance');
  await client.query('DELETE FROM finance.transaction_lines WHERE transaction_id = $1', [txId]);
  const effective = lines.filter(l => l.debit > 0 || l.credit > 0);
  if (effective.length === 0) {
    await client.query(`UPDATE finance.transactions SET status = 'CANCELLED', total_debit = 0, total_credit = 0, updated_at = NOW(), updated_by = $2 WHERE id = $1`, [txId, userId]);
    await client.query(`UPDATE finance.vouchers SET status = 'CANCELLED', updated_at = NOW(), updated_by = $2 WHERE id = $1`, [row.voucher_id, userId]);
    return;
  }
  let n = 1;
  for (const l of effective) {
    await client.query(
      `INSERT INTO finance.transaction_lines
        (transaction_id, line_number, account_id, fund_id, cash_account_id, bank_account_id, description, debit, credit)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [txId, n++, l.accountId, l.fundId ?? null, l.cashAccountId ?? null, l.bankAccountId ?? null, l.description, l.debit, l.credit]
    );
  }
  const totalDebit = effective.reduce((s, l) => s + l.debit, 0);
  const totalCredit = effective.reduce((s, l) => s + l.credit, 0);
  await client.query(
    `UPDATE finance.transactions SET total_debit = $2, total_credit = $3,
       description = COALESCE($4, description), payee_name = COALESCE($5, payee_name),
       updated_at = NOW(), updated_by = $6
     WHERE id = $1`,
    [txId, totalDebit, totalCredit, header?.description ?? null, header?.payeeName ?? null, userId]
  );
}

async function cancelDraftIfOpen(client: Client, txId: string, userId: string) {
  const st = await txStatus(client, txId);
  if (st === 'DRAFT') await replaceDraftLines(client, txId, userId, []);
}

// ── Persembahan ───────────────────────────────────────────────────────────────
interface OfferingTarget { sourceKey: string; voucherCode: 'BKM' | 'BBM'; debit: { accountId: string; cashAccountId: string | null; bankAccountId: string | null }; label: string }

async function offeringTarget(client: Client, o: any): Promise<OfferingTarget> {
  const date = String(o.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Tanggal persembahan tidak valid');
  if (o.paymentMethod === 'Tunai') {
    const m = await resolveMap(client, 'CASH_DEBIT');
    if (!m) throw new Error('Peta akun Kas (CASH_DEBIT) belum dikonfigurasi di Master Data Finance');
    return { sourceKey: `offering:${date}:CASH`, voucherCode: 'BKM', debit: { accountId: m.accountId, cashAccountId: m.cashAccountId, bankAccountId: null }, label: 'Tunai' };
  }
  if (o.qrisCodeId) {
    const b = await resolveQrisBank(client, o.qrisCodeId);
    if (b) return { sourceKey: `offering:${date}:BANK:${b.bankAccountId}`, voucherCode: 'BBM', debit: { accountId: b.glAccountId, cashAccountId: null, bankAccountId: b.bankAccountId }, label: `Transfer/QRIS (${b.label})` };
  }
  const m = await resolveMap(client, 'BANK_DEBIT');
  if (!m) throw new Error('Peta akun Bank (BANK_DEBIT) belum dikonfigurasi di Master Data Finance');
  return { sourceKey: `offering:${date}:BANK:DEFAULT`, voucherCode: 'BBM', debit: { accountId: m.accountId, cashAccountId: m.cashAccountId, bankAccountId: null }, label: 'Transfer/QRIS' };
}

/** Bangun ulang baris draft persembahan dari semua persembahan yang tertaut ke draft itu. */
async function rebuildOfferingDraft(client: Client, txId: string, userId: string) {
  const linked = await client.query(
    `SELECT data FROM gemas_store WHERE collection = 'offerings' AND (data::jsonb)->>'depositedTransactionId' = $1 ORDER BY id`,
    [String(txId)]
  );
  const items = linked.rows.map((r: any) => JSON.parse(r.data)).filter((o: any) => Number(o.amount) > 0);
  if (items.length === 0) { await replaceDraftLines(client, txId, userId, []); return; }
  const target = await offeringTarget(client, items[0]);
  const byType = new Map<string, number>();
  for (const o of items) byType.set(o.type, (byType.get(o.type) ?? 0) + Number(o.amount));
  const total = Array.from(byType.values()).reduce((s, v) => s + v, 0);
  const date = String(items[0].date).slice(0, 10);
  const description = `Persembahan ${target.label} ${date} (otomatis, ${items.length} catatan)`;
  const lines: DraftLine[] = [{ ...target.debit, description, debit: total, credit: 0 }];
  for (const [type, amount] of byType) {
    const m = await resolveMap(client, type);
    if (!m) throw new Error(`Kategori persembahan "${type}" belum punya akun GL rujukan di Master Data Finance`);
    lines.push({ accountId: m.accountId, fundId: m.fundId, description: `Persembahan ${type}`, debit: 0, credit: amount });
  }
  await replaceDraftLines(client, txId, userId, lines, { description });
}

async function linkOfferingToDraft(client: Client, userId: string, o: any): Promise<string | null> {
  if (!(Number(o.amount) > 0)) return null;
  const target = await offeringTarget(client, o);
  // Serialisasi per sourceKey supaya dua persembahan yang disimpan bersamaan untuk
  // tanggal & kas yang sama tidak membuat dua draft terpisah.
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [target.sourceKey]);
  let txId = await findOpenDraft(client, target.sourceKey);
  if (!txId) {
    txId = await createDraft(client, userId, {
      sourceKey: target.sourceKey, voucherTypeCode: target.voucherCode, date: String(o.date).slice(0, 10),
      description: `Persembahan ${target.label} ${String(o.date).slice(0, 10)} (otomatis)`,
    });
  }
  return txId;
}

export interface LedgerSaveResult { data: any; ledgerError?: string }

/** Simpan persembahan + perbarui draft Buku Besar dalam satu transaksi Postgres. */
export async function saveOfferingWithLedger(userId: string, id: string, incoming: any): Promise<LedgerSaveResult> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await lockRecord(client, 'offerings', id);
    const data = { ...incoming, id };
    for (const f of SERVER_MANAGED_OFFERING_FIELDS) delete data[f];

    const oldTxId: string | null = existing?.depositedTransactionId ?? null;
    const oldStatus = await txStatus(client, oldTxId);
    if (linkIsLocked(oldStatus, !!oldTxId)) {
      throw new LedgerLockedError('Persembahan ini sudah diajukan di Buku Besar (Finance Add-on) dan tidak bisa diubah langsung — gunakan alur reversal/adjustment di modul Finance untuk koreksi');
    }
    const liveOldTx = oldStatus === 'DRAFT' ? oldTxId : null;

    await client.query('SAVEPOINT ledger');
    let ledgerError: string | undefined;
    try {
      const newTxId = await linkOfferingToDraft(client, userId, data);
      if (newTxId) {
        data.depositedTransactionId = newTxId;
        data.depositedAt = existing?.depositedTransactionId === newTxId && existing?.depositedAt ? existing.depositedAt : new Date().toISOString();
      }
      await writeRecord(client, 'offerings', id, data);
      if (newTxId) await rebuildOfferingDraft(client, newTxId, userId);
      if (liveOldTx && liveOldTx !== newTxId) await rebuildOfferingDraft(client, liveOldTx, userId);
      await client.query('RELEASE SAVEPOINT ledger');
    } catch (err: any) {
      await client.query('ROLLBACK TO SAVEPOINT ledger');
      if (err instanceof LedgerLockedError) throw err;
      ledgerError = errMsg(err);
      delete data.depositedTransactionId; delete data.depositedAt;
      data.ledgerSyncError = ledgerError;
      await writeRecord(client, 'offerings', id, data);
      if (liveOldTx) await rebuildOfferingDraft(client, liveOldTx, userId);
    }
    await client.query('COMMIT');
    if (ledgerError) logger.warn('Persembahan tersimpan tanpa Buku Besar', { id, ledgerError });
    return { data, ledgerError };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Hapus persembahan; draft terkait diperbarui (atau dibatalkan kalau kosong). */
export async function deleteOfferingWithLedger(userId: string, id: string): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await lockRecord(client, 'offerings', id);
    const txId: string | null = existing?.depositedTransactionId ?? null;
    const status = await txStatus(client, txId);
    if (linkIsLocked(status, !!txId)) {
      throw new LedgerLockedError('Persembahan ini sudah diajukan di Buku Besar (Finance Add-on) dan tidak bisa dihapus langsung — gunakan alur reversal/adjustment di modul Finance untuk koreksi');
    }
    await client.query(`DELETE FROM gemas_store WHERE collection = 'offerings' AND id = $1`, [id]);
    if (txId && status === 'DRAFT') await rebuildOfferingDraft(client, txId, userId);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ── Distribusi Bantuan ────────────────────────────────────────────────────────
function aidNeedsLedger(a: any): boolean {
  return a?.status === 'Disalurkan' && Number(a?.amount) > 0;
}

async function upsertAidDraft(client: Client, userId: string, a: any, existingTxId: string | null): Promise<string> {
  const isTransfer = a.paymentMethod === 'Transfer';
  const credit = await resolveMap(client, isTransfer ? 'BANK_DEBIT' : 'CASH_DEBIT');
  if (!credit) throw new Error(`Peta akun ${isTransfer ? 'Bank (BANK_DEBIT)' : 'Kas (CASH_DEBIT)'} belum dikonfigurasi di Master Data Finance`);
  const expense = await resolveMap(client, 'AID_EXPENSE');
  if (!expense) throw new Error('Peta akun Beban Bantuan Diakonia (AID_EXPENSE) belum dikonfigurasi di Master Data Finance');
  // distributedDate diisi UI sebagai ISO (UTC) -- ambil tanggal kalender Jakarta-nya.
  const rawDate = a.distributedDate ? String(a.distributedDate) : '';
  const date = rawDate.includes('T') ? jakartaDateString(new Date(rawDate)) : (rawDate.slice(0, 10) || jakartaDateString());
  const voucherCode = isTransfer ? 'BBK' : 'BKK';
  const description = `Bantuan diakonia ${a.type ?? ''} — ${a.recipientName ?? ''} (otomatis)`.replace(/\s+/g, ' ');

  // Draft lama dipakai lagi hanya kalau jenis voucher & tanggalnya masih sama;
  // kalau berubah, draft lama dibatalkan dan dibuat draft baru.
  let txId = existingTxId;
  if (txId) {
    const r = await client.query(
      `SELECT t.transaction_date::text AS d, vt.code FROM finance.transactions t
       JOIN finance.vouchers v ON v.id = t.voucher_id JOIN finance.voucher_types vt ON vt.id = v.voucher_type_id
       WHERE t.id = $1`, [txId]);
    const row = r.rows[0];
    if (!row || row.code !== voucherCode || String(row.d).slice(0, 10) !== date) {
      await cancelDraftIfOpen(client, txId, userId);
      txId = null;
    }
  }
  if (!txId) {
    txId = await createDraft(client, userId, {
      sourceKey: `aid:${a.id}`, voucherTypeCode: voucherCode, date, description, payeeName: a.recipientName ?? null,
    });
  }
  const amount = Number(a.amount);
  await replaceDraftLines(client, txId, userId, [
    { accountId: expense.accountId, fundId: expense.fundId, description, debit: amount, credit: 0 },
    { accountId: credit.accountId, cashAccountId: isTransfer ? null : credit.cashAccountId, description, debit: 0, credit: amount },
  ], { description, payeeName: a.recipientName ?? null });
  return txId;
}

/** Simpan data bantuan + draft pengeluaran Buku Besar dalam satu transaksi Postgres. */
export async function saveAidWithLedger(userId: string, id: string, incoming: any): Promise<LedgerSaveResult> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await lockRecord(client, 'aidDistributions', id);
    const data = { ...incoming, id };
    for (const f of SERVER_MANAGED_AID_FIELDS) delete data[f];

    const oldTxId: string | null = existing?.ledgerTransactionId ?? null;
    const oldStatus = await txStatus(client, oldTxId);
    if (linkIsLocked(oldStatus, !!oldTxId)) {
      const changed = AID_FINANCIAL_FIELDS.filter(f => String(existing?.[f] ?? '') !== String(data[f] ?? ''));
      if (changed.length > 0) {
        throw new LedgerLockedError('Bantuan ini sudah diajukan di Buku Besar (Finance Add-on) — nominal, status, metode, dan tanggal salur tidak bisa diubah langsung. Koreksi lewat modul Finance');
      }
      // Field non-keuangan (catatan, alamat, dst.) tetap boleh diubah.
      data.ledgerTransactionId = existing.ledgerTransactionId;
      data.ledgerSyncedAt = existing.ledgerSyncedAt;
      await writeRecord(client, 'aidDistributions', id, data);
      await client.query('COMMIT');
      return { data };
    }
    const liveOldTx = oldStatus === 'DRAFT' ? oldTxId : null;

    await client.query('SAVEPOINT ledger');
    let ledgerError: string | undefined;
    try {
      if (aidNeedsLedger(data)) {
        const txId = await upsertAidDraft(client, userId, data, liveOldTx);
        data.ledgerTransactionId = txId;
        data.ledgerSyncedAt = new Date().toISOString();
      } else if (liveOldTx) {
        await cancelDraftIfOpen(client, liveOldTx, userId);
      }
      await writeRecord(client, 'aidDistributions', id, data);
      await client.query('RELEASE SAVEPOINT ledger');
    } catch (err: any) {
      await client.query('ROLLBACK TO SAVEPOINT ledger');
      if (err instanceof LedgerLockedError) throw err;
      ledgerError = errMsg(err);
      data.ledgerSyncError = ledgerError;
      if (liveOldTx) await cancelDraftIfOpen(client, liveOldTx, userId);
      await writeRecord(client, 'aidDistributions', id, data);
    }
    await client.query('COMMIT');
    if (ledgerError) logger.warn('Bantuan tersimpan tanpa Buku Besar', { id, ledgerError });
    return { data, ledgerError };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteAidWithLedger(userId: string, id: string): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await lockRecord(client, 'aidDistributions', id);
    const txId: string | null = existing?.ledgerTransactionId ?? null;
    const status = await txStatus(client, txId);
    if (linkIsLocked(status, !!txId)) {
      throw new LedgerLockedError('Bantuan ini sudah diajukan di Buku Besar (Finance Add-on) dan tidak bisa dihapus — koreksi lewat modul Finance');
    }
    if (txId && status === 'DRAFT') await cancelDraftIfOpen(client, txId, userId);
    await client.query(`DELETE FROM gemas_store WHERE collection = 'aidDistributions' AND id = $1`, [id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ── Sinkron ulang & pembatalan dari sisi Finance ──────────────────────────────

/** Saat draft otomatis dibatalkan dari modul Finance, lepaskan tautan data sumbernya
 *  supaya bisa ditautkan lagi (sinkron ulang) dan tidak terkunci ke transaksi batal. */
export async function unlinkSourcesOfCancelledTx(client: Client, txId: string) {
  for (const [collection, field] of [['offerings', 'depositedTransactionId'], ['aidDistributions', 'ledgerTransactionId']] as const) {
    const r = await client.query(
      `SELECT id, data FROM gemas_store WHERE collection = $1 AND (data::jsonb)->>$2 = $3 FOR UPDATE`,
      [collection, field, String(txId)]
    );
    for (const row of r.rows) {
      const d = JSON.parse(row.data);
      delete d[field];
      if (collection === 'offerings') delete d.depositedAt; else delete d.ledgerSyncedAt;
      d.ledgerSyncError = 'Transaksi Buku Besar dibatalkan di modul Finance — sinkronkan ulang bila perlu';
      await writeRecord(client, collection, row.id, d);
    }
  }
}

export function isAutoLedgerTransaction(tx: { source_key?: string | null } | undefined | null): boolean {
  return !!tx?.source_key;
}

/** Tautkan ulang semua persembahan & bantuan yang belum punya transaksi hidup. */
export async function resyncAutoLedger(userId: string): Promise<{ offerings: { synced: number; failed: number }; aid: { synced: number; failed: number }; errors: { collection: string; id: string; error: string }[] }> {
  const result = { offerings: { synced: 0, failed: 0 }, aid: { synced: 0, failed: 0 }, errors: [] as { collection: string; id: string; error: string }[] };
  const pool = getPool();
  const pending = await pool.query(
    `SELECT collection, id, data FROM gemas_store
     WHERE (collection = 'offerings' AND COALESCE((data::jsonb)->>'depositedTransactionId', '') = '')
        OR (collection = 'aidDistributions' AND COALESCE((data::jsonb)->>'ledgerTransactionId', '') = ''
            AND (data::jsonb)->>'status' = 'Disalurkan')
     ORDER BY collection, id`
  );
  for (const row of pending.rows) {
    const d = JSON.parse(row.data);
    try {
      const r = row.collection === 'offerings'
        ? await saveOfferingWithLedger(userId, row.id, d)
        : await saveAidWithLedger(userId, row.id, d);
      const bucket = row.collection === 'offerings' ? result.offerings : result.aid;
      if (r.ledgerError) { bucket.failed++; result.errors.push({ collection: row.collection, id: row.id, error: r.ledgerError }); }
      else if (row.collection === 'offerings' ? r.data.depositedTransactionId : r.data.ledgerTransactionId) bucket.synced++;
    } catch (err) {
      const bucket = row.collection === 'offerings' ? result.offerings : result.aid;
      bucket.failed++;
      result.errors.push({ collection: row.collection, id: row.id, error: errMsg(err) });
    }
  }
  return result;
}

export function autoLedgerAvailable(): boolean {
  return !isUsingInMemoryStore();
}

export { OFFERING_FINANCIAL_FIELDS };
