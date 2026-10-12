// ============================================================
// FINANCE ADD-ON MODULE — Fase 4: General Ledger (Buku Besar)
// ============================================================
// Endpoint pelaporan read-only atas jurnal yang sudah diposting
// (finance.journals/finance.journal_lines, status selalu POSTED — lihat
// requireFinancePermission('view') di server/routes/financeTransaction.ts
// untuk mesin posting-nya). Dua bentuk laporan:
//   - GET /entries        → mutasi baris jurnal per akun (kartu buku besar),
//                            diurutkan tanggal, saldo berjalan dihitung di
//                            frontend memakai normal_balance akun (kolom
//                            debit/kredit mentah dikembalikan apa adanya).
//   - GET /trial-balance   → neraca saldo: total debit/kredit per akun untuk
//                            satu Tahun Fiskal (opsional dipersempit ke satu
//                            Periode).
// ============================================================

import { Router, Response } from 'express';
import { getPool } from '../lib/db.js';
import { requireRealDb, FINANCE_ORG, parsePagination, paginationMeta } from '../lib/financeCrud.js';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { requireFinancePermission as requireFinancePermissionBase } from '../middleware/checkFinancePermission.js';

// Submenu Finance Add-on untuk file ini (dipakai validasi server per-submenu) —
// lihat komentar di checkFinancePermission.ts.
const requireFinancePermission = (action?: string) => requireFinancePermissionBase(action, 'finance-ledger');
import { logger } from '../lib/logger.js';

const router = Router();
router.use(requireAuth, requireRealDb, requireFinancePermission('view'));

// ── Mutasi Buku Besar per akun ──────────────────────────────────────────────────
router.get('/entries', async (req: AuthRequest, res: Response) => {
  try {
    const pool = getPool();
    // Sept 2026: dipindah dari join manual (journal_lines+journals+accounts+
    // transactions+vouchers) ke view finance.v_general_ledger -- view ini
    // sebelumnya tidak dipakai di mana pun (lihat catatan panjang di
    // financeSchema.ts), sudah diperluas dengan seluruh kolom yang dipakai
    // endpoint ini (voucher_number, transaction_id, line_number,
    // normal_balance, journal_description, reversal_of_journal_id) supaya
    // pemindahan ini tidak kehilangan satu kolom pun -- perilaku endpoint
    // TIDAK berubah, hanya query-nya yang disederhanakan/dipusatkan.
    //
    // Kondisi ditulis TANPA prefix alias (mis. "j." / "jl.") karena kedua
    // query di bawah membaca langsung dari finance.v_general_ledger sebagai
    // satu-satunya tabel di FROM (bukan join manual) -- jadi tidak ada
    // ambiguitas nama kolom yang perlu di-disambiguasi dengan alias, dan
    // tidak perlu ada string-replace/regex untuk melepas prefix seperti versi
    //
    // 2026-10-02: view mengekspos kolom ini TETAP bernama "description" (bukan
    // "line_description") -- lihat catatan panjang di financeSchema.ts kenapa
    // ("[object Object]" di production, akar masalahnya CREATE OR REPLACE VIEW
    // yang melanggar aturan urutan/nama kolom Postgres). Jadi alias
    // "line_description" diberikan DI SINI saja, bukan di view-nya.
    // sebelumnya (rawan salah kalau kondisinya berubah bentuk di kemudian hari).
    const conditions = ['organization_id = $1'];
    const params: any[] = [FINANCE_ORG];
    if (req.query.fiscalYearId) { params.push(req.query.fiscalYearId); conditions.push(`fiscal_year_id = $${params.length}`); }
    if (req.query.periodId) { params.push(req.query.periodId); conditions.push(`period_id = $${params.length}`); }
    if (req.query.accountId) { params.push(req.query.accountId); conditions.push(`account_id = $${params.length}`); }
    if (req.query.from) { params.push(req.query.from); conditions.push(`journal_date >= $${params.length}`); }
    if (req.query.to) { params.push(req.query.to); conditions.push(`journal_date <= $${params.length}`); }

    // Filter dimensi (Sept/Okt 2026): Pusat Biaya ada di baris jurnal
    // (finance.journal_lines.cost_center_id), sedangkan Pemasok & Donatur ada
    // di header transaksi (finance.transactions.vendor_id / donor_id). View
    // v_general_ledger SENGAJA tidak diubah (lihat catatan CREATE OR REPLACE
    // VIEW di financeSchema.ts) -- difilter lewat subquery ke tabel dasar.
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const dimFilters: [string, string, string][] = [
      ['costCenterId', 'journal_line_id', 'SELECT id FROM finance.journal_lines WHERE cost_center_id = $N'],
      ['vendorId', 'transaction_id', 'SELECT id FROM finance.transactions WHERE vendor_id = $N'],
      ['donorId', 'transaction_id', 'SELECT id FROM finance.transactions WHERE donor_id = $N'],
    ];
    for (const [qp, col, sub] of dimFilters) {
      const v = req.query[qp];
      if (v === undefined || v === '') continue;
      if (typeof v !== 'string' || !UUID_RE.test(v)) {
        res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: `Parameter ${qp} tidak valid` } });
        return;
      }
      params.push(v);
      conditions.push(`${col} IN (${sub.replace('$N', `$${params.length}`)})`);
    }
    const whereClause = conditions.join(' AND ');

    const { page, pageSize, offset } = parsePagination(req);
    // Dihitung terpisah dari LIMIT/OFFSET di bawah supaya total debit/kredit yang ditampilkan
    // di frontend selalu mencerminkan SELURUH data yang lolos filter, bukan cuma satu halaman.
    const countRes = await pool.query(
      `SELECT COUNT(*)::int AS total, COALESCE(SUM(debit),0) AS total_debit, COALESCE(SUM(credit),0) AS total_credit
       FROM finance.v_general_ledger
       WHERE ${whereClause}`,
      params
    );
    const dataParams = [...params, pageSize, offset];
    const result = await pool.query(
      `SELECT
         journal_line_id, line_number, debit, credit,
         description AS line_description,
         account_id, account_code, account_name, normal_balance,
         journal_id, journal_number, journal_date, journal_description,
         reversal_of_journal_id, period_id, fiscal_year_id,
         voucher_number, transaction_id
       FROM finance.v_general_ledger
       WHERE ${whereClause}
       ORDER BY journal_date ASC, journal_number ASC, line_number ASC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );
    res.json({
      success: true,
      data: result.rows,
      meta: {
        ...paginationMeta(countRes.rows[0].total, page, pageSize),
        totalDebit: Number(countRes.rows[0].total_debit),
        totalCredit: Number(countRes.rows[0].total_credit),
      },
    });
  } catch (err) {
    logger.error('GET gl/entries', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal mengambil mutasi buku besar' } });
  }
});

// ── Neraca Saldo (Trial Balance) ────────────────────────────────────────────────
router.get('/trial-balance', async (req: AuthRequest, res: Response) => {
  try {
    if (!req.query.fiscalYearId) {
      res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Tahun Fiskal wajib dipilih' } });
      return;
    }
    const pool = getPool();
    const conditions = ['j.organization_id = $1', 'j.fiscal_year_id = $2'];
    const params: any[] = [FINANCE_ORG, req.query.fiscalYearId];
    if (req.query.periodId) { params.push(req.query.periodId); conditions.push(`j.period_id = $${params.length}`); }

    const result = await pool.query(
      `SELECT
         a.id AS account_id, a.code AS account_code, a.name AS account_name, a.normal_balance, a.account_type,
         COALESCE(SUM(jl.debit),0) AS total_debit, COALESCE(SUM(jl.credit),0) AS total_credit
       FROM finance.journal_lines jl
       JOIN finance.journals j ON j.id = jl.journal_id
       JOIN finance.accounts a ON a.id = jl.account_id
       WHERE ${conditions.join(' AND ')}
       GROUP BY a.id, a.code, a.name, a.normal_balance, a.account_type
       ORDER BY a.code ASC`,
      params
    );
    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('GET gl/trial-balance', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal menghitung neraca saldo' } });
  }
});

export default router;
