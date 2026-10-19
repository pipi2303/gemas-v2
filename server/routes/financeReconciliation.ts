// ============================================================
// FINANCE ADD-ON MODULE — Fase 6: Rekonsiliasi Bank
// ============================================================
// Alur: (1) input Rekening Koran (bank statement) — header + baris mutasi,
// manual entry karena belum ada integrasi API bank; (2) buka Sesi
// Rekonsiliasi untuk satu Rekening Bank + Periode + Rekening Koran, sistem
// menghitung saldo buku (system_balance, dari finance.journal_lines yang
// sudah diposting) dan saldo bank (bank_balance, dari closing_balance
// rekening koran); (3) cocokkan baris rekening koran dengan transaksi yang
// sudah diposting — otomatis (jumlah + arah + tanggal berdekatan, hanya
// dieksekusi kalau kandidatnya tunggal/tidak ambigu) atau manual;
// (4) selesaikan sesi setelah "selisih setelah penyesuaian" = 0, lalu
// disetujui oleh orang LAIN (segregation of duties, konsisten dengan aturan
// verify/approve/post di financeTransaction.ts).
//
// Rumus selisih setelah penyesuaian (standard bank reconciliation):
//   selisih_awal = bank_balance - system_balance
//   net_buku_belum_cocok    = SUM(debit) - SUM(credit) transaksi sistem yang
//                              belum ada padanannya di rekening koran (mis.
//                              cek keluar yang belum cair / setoran dalam
//                              perjalanan)
//   net_bank_belum_cocok    = SUM(credit) - SUM(debit) baris rekening koran
//                              yang belum ada padanannya di sistem (mis.
//                              biaya admin/bunga bank yang belum dijurnal)
//   selisih_penyesuaian = selisih_awal + net_buku_belum_cocok - net_bank_belum_cocok
// Sesi hanya boleh diselesaikan (complete) kalau |selisih_penyesuaian| ~ 0.
//
// Fase 6.1 (menyusul, Sept 2026): dua batasan v1 di atas sudah DIKERJAKAN --
// (a) pencocokan sebagian/split: satu baris rekening koran boleh dicocokkan
// ke beberapa transaksi (atau sebaliknya) sedikit demi sedikit lewat beberapa
// baris finance.reconciliation_matches; matching_status baris jadi 'PARTIAL'
// selama belum lunas. uq_recon_matches_transaction (unique index lama yang
// membatasi 1 transaksi = 1 match) sudah DILEPAS di financeSchema.ts --
// invariant "tidak boleh over-allocated" sekarang dijaga di kode lewat
// SELECT ... FOR UPDATE + SUM(matched_amount), lihat handler /:id/matches
// dan /:id/statement-lines/:lineId/create-adjustment di bawah; (b) entri
// penyesuaian otomatis: endpoint /:id/statement-lines/:lineId/create-adjustment
// membuatkan draft transaksi 2-baris langsung dari baris rekening koran yang
// tidak ada padanannya (mis. biaya admin/bunga bank), lewat peta akun
// finance.bank_adjustment_map (Master Data > Peta Penyesuaian Bank) --
// transaksi hasilnya tetap harus diproses (submit/approve/posting) seperti
// biasa lewat menu Transaksi & Voucher sebelum bisa dicocokkan di sini.
// ============================================================

import { Router, Response, NextFunction } from 'express';
import { getPool, getAll } from '../lib/db.js';
import { requireRealDb, FINANCE_ORG, parsePagination, paginationMeta } from '../lib/financeCrud.js';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { requireFinancePermission as requireFinancePermissionBase } from '../middleware/checkFinancePermission.js';
import { checkPagePermission } from '../lib/permissionCache.js';

// Submenu Finance Add-on untuk file ini (dipakai validasi server per-submenu) —
// lihat komentar di checkFinancePermission.ts.
const requireFinancePermission = (action?: string) => requireFinancePermissionBase(action, 'finance-reconciliation');

// Fase A: /:id/statement-lines/:lineId/create-adjustment (di bawah) membuat
// voucher & transaksi BARU sungguhan (memakan nomor urut voucher) -- bukan
// cuma operasi "rekonsiliasi" murni seperti endpoint lain di file ini. Kalau
// cuma digerbangi requireFinancePermission (submenu 'finance-reconciliation'
// saja), Custom Role yang dikasih akses submenu Rekonsiliasi Bank TAPI TIDAK
// dikasih akses submenu Transaksi & Voucher bisa lolos membuat transaksi baru
// lewat sini -- scope leak lintas-submenu. Middleware ini mewajibkan KEDUA
// submenu sekaligus (AND), beda dari requireAnyFinancePermission() di
// checkFinancePermission.ts yang OR (dipakai utk endpoint referensi bersama).
function requireReconciliationAndTransactionPermission(action?: string) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    const role = req.user?.role;
    if (!role) { res.status(401).json({ error: 'Unauthorized' }); return; }
    if (role === 'Admin') { next(); return; }
    try {
      const customRoles = await getAll<any>('customRoles').catch(() => []);
      const resolvedAction = action ?? 'edit';
      const [hasReconciliation, hasTransaction] = await Promise.all([
        checkPagePermission(role, 'finance-reconciliation', resolvedAction, customRoles),
        checkPagePermission(role, 'finance-transaction', resolvedAction, customRoles),
      ]);
      if (!hasReconciliation || !hasTransaction) {
        logger.warn('Finance permission denied (create-adjustment needs both Reconciliation & Transaction access)', {
          user: req.user?.username, role, action: resolvedAction, path: req.path,
        });
        res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Akses ditolak — butuh izin submenu Rekonsiliasi Bank DAN Transaksi & Voucher untuk membuat jurnal penyesuaian' } });
        return;
      }
      next();
    } catch (err) {
      logger.error('Finance permission check error (create-adjustment)', { message: String(err) });
      res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal memverifikasi akses' } });
    }
  };
}
import { recordFinanceAudit } from '../lib/financeAudit.js';
import { logger } from '../lib/logger.js';

const router = Router();
router.use(requireAuth, requireRealDb);

const EPS = 0.01; // toleransi pembulatan rupiah (NUMERIC(20,2))

// ── Rekening Koran (Bank Statements) ────────────────────────────────────────────

router.get('/bank-statements', requireFinancePermission('view'), async (req: AuthRequest, res: Response) => {
  try {
    const pool = getPool();
    const conditions = ['bs.organization_id = $1'];
    const params: any[] = [FINANCE_ORG];
    if (req.query.bankAccountId) { params.push(req.query.bankAccountId); conditions.push(`bs.bank_account_id = $${params.length}`); }
    const { page, pageSize, offset } = parsePagination(req);
    const countRes = await pool.query(`SELECT COUNT(*)::int AS total FROM finance.bank_statements bs WHERE ${conditions.join(' AND ')}`, params);
    const dataParams = [...params, pageSize, offset];
    const result = await pool.query(
      `SELECT bs.*,
         (SELECT COUNT(*) FROM finance.bank_statement_lines bsl WHERE bsl.statement_id = bs.id) AS line_count,
         (SELECT COUNT(*) FROM finance.bank_statement_lines bsl WHERE bsl.statement_id = bs.id AND bsl.matching_status = 'MATCHED') AS matched_count,
         (SELECT r.id FROM finance.reconciliations r WHERE r.statement_id = bs.id AND r.status <> 'CANCELLED' LIMIT 1) AS reconciliation_id,
         (SELECT r.status FROM finance.reconciliations r WHERE r.statement_id = bs.id AND r.status <> 'CANCELLED' LIMIT 1) AS reconciliation_status
       FROM finance.bank_statements bs
       WHERE ${conditions.join(' AND ')}
       ORDER BY bs.statement_date DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );
    res.json({ success: true, data: result.rows, meta: paginationMeta(countRes.rows[0].total, page, pageSize) });
  } catch (err) {
    logger.error('GET reconciliation/bank-statements', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal mengambil daftar rekening koran' } });
  }
});

router.post('/bank-statements', requireFinancePermission('edit'), async (req: AuthRequest, res: Response) => {
  const { bank_account_id, statement_number, statement_date, opening_balance, closing_balance, lines } = req.body || {};
  if (!bank_account_id || !statement_date || opening_balance === undefined || closing_balance === undefined) {
    res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Rekening bank, tanggal, saldo awal, dan saldo akhir wajib diisi' } });
    return;
  }
  if (!Array.isArray(lines) || lines.length === 0) {
    res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Minimal satu baris mutasi rekening koran wajib diisi' } });
    return;
  }
  for (const [i, l] of lines.entries()) {
    const debit = Number(l.debit || 0), credit = Number(l.credit || 0);
    if (!l.transaction_date) { res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: `Baris ${i + 1}: tanggal wajib diisi` } }); return; }
    if ((debit > 0 && credit > 0) || (debit === 0 && credit === 0)) {
      res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: `Baris ${i + 1}: isi salah satu dari Debit atau Kredit, tidak boleh keduanya` } });
      return;
    }
  }
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const stRes = await client.query(
      `INSERT INTO finance.bank_statements
        (organization_id, bank_account_id, statement_number, statement_date, opening_balance, closing_balance, source_type, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,'MANUAL',$7) RETURNING *`,
      [FINANCE_ORG, bank_account_id, statement_number || null, statement_date, opening_balance, closing_balance, req.user!.userId]
    );
    const statement = stRes.rows[0];
    let lineNumber = 0;
    for (const l of lines) {
      lineNumber += 1;
      await client.query(
        `INSERT INTO finance.bank_statement_lines
          (statement_id, line_number, transaction_date, value_date, reference_number, description, debit, credit, balance)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [statement.id, lineNumber, l.transaction_date, l.value_date || null, l.reference_number || null, l.description || null,
         Number(l.debit || 0), Number(l.credit || 0), l.balance !== undefined && l.balance !== null && l.balance !== '' ? Number(l.balance) : null]
      );
    }
    await client.query('COMMIT');
    logger.info('Bank statement created', { user: req.user?.username, statementId: statement.id, lines: lineNumber });
    res.status(201).json({ success: true, data: statement });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('POST reconciliation/bank-statements', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal menyimpan rekening koran' } });
  } finally {
    client.release();
  }
});

router.get('/bank-statements/:id', requireFinancePermission('view'), async (req: AuthRequest, res: Response) => {
  try {
    const pool = getPool();
    const stRes = await pool.query('SELECT * FROM finance.bank_statements WHERE id = $1 AND organization_id = $2', [req.params.id, FINANCE_ORG]);
    if (stRes.rows.length === 0) { res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Rekening koran tidak ditemukan' } }); return; }
    const linesRes = await pool.query('SELECT * FROM finance.bank_statement_lines WHERE statement_id = $1 ORDER BY line_number ASC', [req.params.id]);
    res.json({ success: true, data: { ...stRes.rows[0], lines: linesRes.rows } });
  } catch (err) {
    logger.error('GET reconciliation/bank-statements/:id', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal mengambil detail rekening koran' } });
  }
});

router.delete('/bank-statements/:id', requireFinancePermission('edit'), async (req: AuthRequest, res: Response) => {
  try {
    const pool = getPool();
    const used = await pool.query(`SELECT id FROM finance.reconciliations WHERE statement_id = $1 AND status <> 'CANCELLED'`, [req.params.id]);
    if (used.rows.length > 0) {
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Rekening koran ini sudah dipakai di sesi rekonsiliasi — batalkan sesinya dulu' } });
      return;
    }
    await pool.query('DELETE FROM finance.bank_statements WHERE id = $1 AND organization_id = $2', [req.params.id, FINANCE_ORG]);
    res.json({ success: true, data: null });
  } catch (err) {
    logger.error('DELETE reconciliation/bank-statements/:id', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal menghapus rekening koran' } });
  }
});

// ── Sesi Rekonsiliasi ────────────────────────────────────────────────────────────

router.get('/', requireFinancePermission('view'), async (req: AuthRequest, res: Response) => {
  try {
    const pool = getPool();
    const conditions = ['r.organization_id = $1'];
    const params: any[] = [FINANCE_ORG];
    if (req.query.bankAccountId) { params.push(req.query.bankAccountId); conditions.push(`r.bank_account_id = $${params.length}`); }
    if (req.query.periodId) { params.push(req.query.periodId); conditions.push(`r.period_id = $${params.length}`); }
    const { page, pageSize, offset } = parsePagination(req);
    const countRes = await pool.query(`SELECT COUNT(*)::int AS total FROM finance.reconciliations r WHERE ${conditions.join(' AND ')}`, params);
    const dataParams = [...params, pageSize, offset];
    const result = await pool.query(
      `SELECT r.*, ba.bank_name, ba.account_name, ba.account_number,
         p.code AS period_code, p.name AS period_name,
         bs.statement_number, bs.statement_date
       FROM finance.reconciliations r
       JOIN finance.bank_accounts ba ON ba.id = r.bank_account_id
       JOIN finance.periods p ON p.id = r.period_id
       LEFT JOIN finance.bank_statements bs ON bs.id = r.statement_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY bs.statement_date DESC NULLS LAST, r.created_at DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );
    res.json({ success: true, data: result.rows, meta: paginationMeta(countRes.rows[0].total, page, pageSize) });
  } catch (err) {
    logger.error('GET reconciliation/', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal mengambil daftar sesi rekonsiliasi' } });
  }
});

async function computeSystemBalance(pool: ReturnType<typeof getPool>, accountId: string, asOfDate: string) {
  const acctRes = await pool.query('SELECT opening_balance, normal_balance FROM finance.accounts WHERE id = $1', [accountId]);
  const acct = acctRes.rows[0];
  if (!acct) throw new Error('Akun GL untuk rekening bank ini tidak ditemukan');
  const sumRes = await pool.query(
    `SELECT COALESCE(SUM(jl.debit),0) AS total_debit, COALESCE(SUM(jl.credit),0) AS total_credit
     FROM finance.journal_lines jl JOIN finance.journals j ON j.id = jl.journal_id
     WHERE jl.account_id = $1 AND j.organization_id = $2 AND j.journal_date <= $3`,
    [accountId, FINANCE_ORG, asOfDate]
  );
  const { total_debit, total_credit } = sumRes.rows[0];
  const opening = Number(acct.opening_balance);
  const debitMinusCredit = Number(total_debit) - Number(total_credit);
  return acct.normal_balance === 'DEBIT' ? opening + debitMinusCredit : opening - debitMinusCredit;
}

router.post('/', requireFinancePermission('edit'), async (req: AuthRequest, res: Response) => {
  const { bank_account_id, period_id, statement_id } = req.body || {};
  if (!bank_account_id || !period_id || !statement_id) {
    res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Rekening bank, periode, dan rekening koran wajib dipilih' } });
    return;
  }
  try {
    const pool = getPool();
    const existing = await pool.query(
      `SELECT id FROM finance.reconciliations WHERE bank_account_id = $1 AND period_id = $2 AND status <> 'CANCELLED'`,
      [bank_account_id, period_id]
    );
    if (existing.rows.length > 0) {
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Sudah ada sesi rekonsiliasi aktif untuk rekening dan periode ini' } });
      return;
    }
    const baRes = await pool.query('SELECT * FROM finance.bank_accounts WHERE id = $1 AND organization_id = $2', [bank_account_id, FINANCE_ORG]);
    const bankAccount = baRes.rows[0];
    if (!bankAccount) { res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Rekening bank tidak ditemukan' } }); return; }
    const periodRes = await pool.query('SELECT * FROM finance.periods WHERE id = $1', [period_id]);
    const period = periodRes.rows[0];
    if (!period) { res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Periode tidak ditemukan' } }); return; }
    const stRes = await pool.query('SELECT * FROM finance.bank_statements WHERE id = $1 AND organization_id = $2', [statement_id, FINANCE_ORG]);
    const statement = stRes.rows[0];
    if (!statement) { res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Rekening koran tidak ditemukan' } }); return; }

    if (String(statement.bank_account_id) !== String(bank_account_id)) {
      res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Rekening koran ini milik rekening bank yang berbeda — pilih rekening koran yang sesuai' } });
      return;
    }
    const inPeriod = await pool.query(
      'SELECT (bs.statement_date BETWEEN p.start_date AND p.end_date) AS ok FROM finance.bank_statements bs, finance.periods p WHERE bs.id = $1 AND p.id = $2',
      [statement_id, period_id]
    );
    if (!inPeriod.rows[0]?.ok) {
      res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Tanggal rekening koran berada di luar periode yang dipilih' } });
      return;
    }

    const systemBalance = await computeSystemBalance(pool, bankAccount.account_id, period.end_date);
    const bankBalance = Number(statement.closing_balance);
    const difference = bankBalance - systemBalance;

    const result = await pool.query(
      `INSERT INTO finance.reconciliations
        (organization_id, bank_account_id, period_id, statement_id, system_balance, bank_balance, difference, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'DRAFT',$8) RETURNING *`,
      [FINANCE_ORG, bank_account_id, period_id, statement_id, systemBalance, bankBalance, difference, req.user!.userId]
    );
    logger.info('Reconciliation session created', { user: req.user?.username, reconciliationId: result.rows[0].id });
    res.status(201).json({ success: true, data: result.rows[0] });
  } catch (err: any) {
    logger.error('POST reconciliation/', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: err?.message || 'Gagal membuat sesi rekonsiliasi' } });
  }
});

async function loadSessionDetail(pool: ReturnType<typeof getPool>, id: string) {
  const rRes = await pool.query(
    `SELECT r.*, ba.bank_name, ba.account_name, ba.account_number, ba.account_id,
       p.code AS period_code, p.name AS period_name, p.end_date AS period_end_date
     FROM finance.reconciliations r
     JOIN finance.bank_accounts ba ON ba.id = r.bank_account_id
     JOIN finance.periods p ON p.id = r.period_id
     WHERE r.id = $1 AND r.organization_id = $2`,
    [id, FINANCE_ORG]
  );
  const session = rRes.rows[0];
  if (!session) return null;

  const statementRes = await pool.query('SELECT * FROM finance.bank_statements WHERE id = $1', [session.statement_id]);
  const statement = statementRes.rows[0];

  // Fase B (split/partial matching): satu baris rekening koran bisa punya
  // LEBIH DARI SATU baris reconciliation_matches (dan sebaliknya, satu
  // transaksi juga bisa tersebar ke beberapa baris rekening koran sejak
  // uq_recon_matches_transaction dilepas) -- karena itu baris rekening koran
  // & baris pencocokan diambil lewat 2 query terpisah lalu dikelompokkan di
  // JS, bukan lewat LEFT JOIN 1:1 seperti versi lama (yang cuma mengambil
  // SATU baris rm per baris rekening koran).
  const stmtLinesRes = await pool.query(
    `SELECT * FROM finance.bank_statement_lines WHERE statement_id = $1 ORDER BY line_number ASC`,
    [session.statement_id]
  );
  const matchesRes = await pool.query(
    `SELECT rm.*, v.voucher_number, t.description AS transaction_description
     FROM finance.reconciliation_matches rm
     LEFT JOIN finance.transactions t ON t.id = rm.transaction_id
     LEFT JOIN finance.vouchers v ON v.id = t.voucher_id
     WHERE rm.reconciliation_id = $1`,
    [id]
  );
  const matchesByLine = new Map<string, any[]>();
  for (const m of matchesRes.rows) {
    const arr = matchesByLine.get(m.statement_line_id) ?? [];
    arr.push(m);
    matchesByLine.set(m.statement_line_id, arr);
  }

  const statementLines = stmtLinesRes.rows.map((l: any) => {
    const matches = matchesByLine.get(l.id) ?? [];
    const lineAmount = Number(l.credit) > 0 ? Number(l.credit) : Number(l.debit);
    const matchedTotal = matches.reduce((acc: number, m: any) => acc + Number(m.matched_amount), 0);
    const remainingAmount = Math.max(0, lineAmount - matchedTotal);
    return { ...l, matches, matched_amount_total: matchedTotal, remaining_amount: remainingAmount };
  });

  // Transaksi sistem yang sudah diposting tapi belum (atau belum sepenuhnya,
  // sejak Fase B) tercocokkan ke rekening koran manapun -- dibandingkan lewat
  // SUM(matched_amount) alih-alih NOT EXISTS murni supaya transaksi yang baru
  // tercocokkan SEBAGIAN tetap muncul di daftar (dengan sisa saldo yang benar).
  // Angka toleransi 0.01 di bawah mengikuti EPS (didefinisikan sekali di atas
  // untuk perbandingan JS; di sini ditulis literal karena dipakai di SQL).
  const bookRes = await pool.query(
    `SELECT t.id AS transaction_id, t.transaction_date, t.description, v.voucher_number, tl.debit, tl.credit,
       COALESCE(rm.matched_total, 0) AS matched_total
     FROM finance.transactions t
     JOIN finance.transaction_lines tl ON tl.transaction_id = t.id
     JOIN finance.vouchers v ON v.id = t.voucher_id
     LEFT JOIN (
       SELECT transaction_id, SUM(matched_amount) AS matched_total
       FROM finance.reconciliation_matches
       WHERE transaction_id IS NOT NULL
       GROUP BY transaction_id
     ) rm ON rm.transaction_id = t.id
     WHERE t.organization_id = $1 AND t.status = 'POSTED' AND tl.bank_account_id = $2
       AND t.transaction_date <= $3
       AND COALESCE(rm.matched_total, 0) < GREATEST(tl.debit, tl.credit) - 0.01
     ORDER BY t.transaction_date ASC`,
    [FINANCE_ORG, session.bank_account_id, statement?.statement_date || session.period_end_date]
  );
  const unmatchedBookTransactions = bookRes.rows.map((t: any) => {
    const txAmount = Number(t.debit) > 0 ? Number(t.debit) : Number(t.credit);
    const matchedTotal = Number(t.matched_total);
    const remainingAmount = Math.max(0, txAmount - matchedTotal);
    return { ...t, matched_amount_total: matchedTotal, remaining_amount: remainingAmount };
  });

  const netBankBelumCocok = statementLines.reduce((acc: number, l: any) => {
    const sign = Number(l.credit) > 0 ? 1 : -1;
    return acc + sign * l.remaining_amount;
  }, 0);
  const netBukuBelumCocok = unmatchedBookTransactions.reduce((acc: number, t: any) => {
    const sign = Number(t.debit) > 0 ? 1 : -1;
    return acc + sign * t.remaining_amount;
  }, 0);
  const adjustedDifference = Number(session.difference) + netBukuBelumCocok - netBankBelumCocok;

  return {
    session,
    statement,
    statementLines,
    unmatchedBookTransactions,
    netBankBelumCocok,
    netBukuBelumCocok,
    adjustedDifference,
    balanced: Math.abs(adjustedDifference) < EPS,
  };
}

router.get('/:id', requireFinancePermission('view'), async (req: AuthRequest, res: Response) => {
  try {
    const pool = getPool();
    const detail = await loadSessionDetail(pool, req.params.id);
    if (!detail) { res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Sesi rekonsiliasi tidak ditemukan' } }); return; }
    res.json({ success: true, data: detail });
  } catch (err) {
    logger.error('GET reconciliation/:id', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal mengambil detail sesi rekonsiliasi' } });
  }
});

// ── Pencocokan Otomatis ──────────────────────────────────────────────────────────
// Hanya mencocokkan kalau kandidatnya TUNGGAL (jumlah + arah sama, tanggal
// dalam rentang ±5 hari) — kalau ambigu (lebih dari satu kandidat), baris
// dibiarkan UNMATCHED supaya dicocokkan manual, demi menghindari salah pasang.
router.post('/:id/auto-match', requireFinancePermission('edit'), async (req: AuthRequest, res: Response) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const rRes = await client.query('SELECT * FROM finance.reconciliations WHERE id = $1 AND organization_id = $2 FOR UPDATE', [req.params.id, FINANCE_ORG]);
    const session = rRes.rows[0];
    if (!session) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Sesi rekonsiliasi tidak ditemukan' } }); return; }
    if (session.status !== 'DRAFT' && session.status !== 'IN_PROGRESS') {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Sesi ini sudah diselesaikan/final — tidak bisa dicocokkan lagi (batalkan sesi dan buat ulang kalau ada yang perlu dikoreksi)' } });
      return;
    }
    const statementRes = await client.query('SELECT * FROM finance.bank_statements WHERE id = $1', [session.statement_id]);
    const statement = statementRes.rows[0];

    const unmatchedLines = await client.query(
      `SELECT * FROM finance.bank_statement_lines
       WHERE statement_id = $1 AND matching_status = 'UNMATCHED'
       ORDER BY line_number ASC`,
      [session.statement_id]
    );
    // Fase B: kunci baris kandidat (FOR UPDATE OF t, diurutkan by id supaya
    // tidak ada risiko deadlock lintas-sesi kalau 2 sesi rekonsiliasi berbeda
    // kebetulan mengincar rekening bank yang sama) -- ini pengaman utama
    // sekarang, menggantikan uq_recon_matches_transaction yang sudah dilepas
    // di financeSchema.ts (lihat catatan di blok catch di bawah).
    const candidates = await client.query(
      `SELECT t.id AS transaction_id, t.transaction_date, tl.debit, tl.credit
       FROM finance.transactions t
       JOIN finance.transaction_lines tl ON tl.transaction_id = t.id
       WHERE t.organization_id = $1 AND t.status = 'POSTED' AND tl.bank_account_id = $2
         AND NOT EXISTS (SELECT 1 FROM finance.reconciliation_matches rm WHERE rm.transaction_id = t.id)
       ORDER BY t.id
       FOR UPDATE OF t`,
      [FINANCE_ORG, session.bank_account_id]
    );
    const used = new Set<string>();
    let matchedCount = 0;
    for (const line of unmatchedLines.rows) {
      const lineAmount = Number(line.credit) > 0 ? Number(line.credit) : Number(line.debit);
      const lineIsCredit = Number(line.credit) > 0; // deposit ke bank = debit di GL akun bank
      const lineDate = new Date(line.transaction_date).getTime();
      const matches = candidates.rows.filter((c: any) => {
        if (used.has(c.transaction_id)) return false;
        const cAmount = lineIsCredit ? Number(c.debit) : Number(c.credit);
        const cOtherSide = lineIsCredit ? Number(c.credit) : Number(c.debit);
        if (cOtherSide > 0) return false; // arah GL harus berlawanan dari sisi yang dicari
        if (Math.abs(cAmount - lineAmount) > EPS) return false;
        const cDate = new Date(c.transaction_date).getTime();
        const diffDays = Math.abs(cDate - lineDate) / 86400000;
        return diffDays <= 5;
      });
      if (matches.length !== 1) continue; // ambigu atau tidak ada kandidat — lewati
      const match = matches[0];
      used.add(match.transaction_id);
      await client.query(
        `INSERT INTO finance.reconciliation_matches
          (reconciliation_id, statement_line_id, transaction_id, matched_amount, match_type, created_by)
         VALUES ($1,$2,$3,$4,'AUTO',$5)`,
        [session.id, line.id, match.transaction_id, lineAmount, req.user!.userId]
      );
      await client.query(`UPDATE finance.bank_statement_lines SET matching_status = 'MATCHED' WHERE id = $1`, [line.id]);
      matchedCount += 1;
    }
    if (matchedCount > 0 && session.status === 'DRAFT') {
      await client.query(`UPDATE finance.reconciliations SET status = 'IN_PROGRESS' WHERE id = $1`, [session.id]);
    }
    await client.query('COMMIT');
    logger.info('Reconciliation auto-match run', { user: req.user?.username, reconciliationId: session.id, matchedCount });
    res.json({ success: true, data: { matchedCount, totalUnmatchedBefore: unmatchedLines.rows.length } });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('POST reconciliation/:id/auto-match', { message: String(err) });
    // uq_recon_matches_transaction sudah DILEPAS (Fase B, financeSchema.ts) --
    // pengaman race sekarang FOR UPDATE OF t di atas, bukan unique index lagi.
    // Kalau 2 sesi rekonsiliasi berbeda kebetulan mengincar rekening bank yang
    // sama & jalan nyaris bersamaan, Postgres akan menahan salah satu query di
    // FOR UPDATE (baru lanjut setelah yang pertama COMMIT/ROLLBACK) -- kalau
    // sampai deadlock (jarang, sudah dimitigasi dgn ORDER BY t.id di atas),
    // Postgres otomatis membatalkan salah satunya dengan error 40P01.
    const isDeadlock = /deadlock/i.test(String(err?.message ?? '')) || err?.code === '40P01';
    res.status(isDeadlock ? 409 : 500).json({
      success: false,
      error: {
        code: isDeadlock ? 'CONFLICT' : 'INTERNAL_ERROR',
        message: isDeadlock ? 'Bentrok dengan sesi rekonsiliasi lain yang berjalan bersamaan — jalankan ulang pencocokan otomatis' : 'Gagal menjalankan pencocokan otomatis',
      },
    });
  } finally {
    client.release();
  }
});

// ── Pencocokan Manual ────────────────────────────────────────────────────────────
router.post('/:id/matches', requireFinancePermission('edit'), async (req: AuthRequest, res: Response) => {
  const { statement_line_id, transaction_id, matched_amount } = req.body || {};
  if (!statement_line_id || !transaction_id) {
    res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Baris rekening koran dan transaksi wajib dipilih' } });
    return;
  }
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const rRes = await client.query('SELECT * FROM finance.reconciliations WHERE id = $1 AND organization_id = $2 FOR UPDATE', [req.params.id, FINANCE_ORG]);
    const session = rRes.rows[0];
    if (!session) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Sesi rekonsiliasi tidak ditemukan' } }); return; }
    if (session.status !== 'DRAFT' && session.status !== 'IN_PROGRESS') {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Sesi ini sudah diselesaikan/final — tidak bisa dicocokkan lagi (batalkan sesi dan buat ulang kalau ada yang perlu dikoreksi)' } });
      return;
    }
    // Fase B: kunci baris rekening koran DAN baris transaksi (FOR UPDATE)
    // sebelum menjumlahkan pencocokan yang sudah ada -- ini pengaman utama
    // sekarang (uq_recon_matches_transaction sudah dilepas di financeSchema.ts)
    // supaya 2 request manual-match yang datang nyaris bersamaan untuk
    // transaksi/baris yang sama tidak bisa sama-sama lolos validasi "belum
    // over-allocated" lalu sama-sama insert (race TOCTOU) -- request kedua
    // menunggu di FOR UPDATE sampai request pertama commit/rollback, baru
    // menghitung ulang sisa saldo dengan data yang sudah ter-update.
    const lineRes = await client.query('SELECT * FROM finance.bank_statement_lines WHERE id = $1 AND statement_id = $2 FOR UPDATE', [statement_line_id, session.statement_id]);
    const line = lineRes.rows[0];
    if (!line) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Baris rekening koran tidak ditemukan' } }); return; }
    const txLockRes = await client.query('SELECT id FROM finance.transactions WHERE id = $1 AND organization_id = $2 FOR UPDATE', [transaction_id, FINANCE_ORG]);
    if (txLockRes.rows.length === 0) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Transaksi tidak ditemukan' } }); return; }

    const lineAmount = Number(line.credit) > 0 ? Number(line.credit) : Number(line.debit);
    const lineSumRes = await client.query(`SELECT COALESCE(SUM(matched_amount),0) AS total FROM finance.reconciliation_matches WHERE statement_line_id = $1`, [statement_line_id]);
    const lineMatchedSoFar = Number(lineSumRes.rows[0].total);
    const lineRemaining = lineAmount - lineMatchedSoFar;
    if (lineRemaining <= EPS) {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Baris ini sudah cocok sepenuhnya — lepas dulu salah satu pencocokan sebelumnya' } });
      return;
    }

    const txLinesRes = await client.query(
      `SELECT tl.debit, tl.credit FROM finance.transaction_lines tl WHERE tl.transaction_id = $1 AND tl.bank_account_id = $2`,
      [transaction_id, session.bank_account_id]
    );
    if (txLinesRes.rows.length === 0) {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Transaksi ini tidak punya baris di rekening bank sesi ini' } });
      return;
    }
    const txLine = txLinesRes.rows[0];
    const txAmount = Number(txLine.debit) > 0 ? Number(txLine.debit) : Number(txLine.credit);
    const txSumRes = await client.query(`SELECT COALESCE(SUM(matched_amount),0) AS total FROM finance.reconciliation_matches WHERE transaction_id = $1`, [transaction_id]);
    const txMatchedSoFar = Number(txSumRes.rows[0].total);
    const txRemaining = txAmount - txMatchedSoFar;
    if (txRemaining <= EPS) {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Transaksi ini sudah cocok sepenuhnya ke baris lain' } });
      return;
    }

    let amount = matched_amount !== undefined && matched_amount !== null ? Number(matched_amount) : Math.min(lineRemaining, txRemaining);
    if (!(amount > 0) || Number.isNaN(amount)) {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Jumlah pencocokan harus lebih besar dari 0' } });
      return;
    }
    if (amount > lineRemaining + EPS) {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: `Jumlah melebihi sisa baris rekening koran (maks. Rp ${lineRemaining.toLocaleString('id-ID')})` } });
      return;
    }
    if (amount > txRemaining + EPS) {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: `Jumlah melebihi sisa transaksi (maks. Rp ${txRemaining.toLocaleString('id-ID')})` } });
      return;
    }
    amount = Math.min(amount, lineRemaining, txRemaining);

    await client.query(
      `INSERT INTO finance.reconciliation_matches
        (reconciliation_id, statement_line_id, transaction_id, matched_amount, match_type, created_by)
       VALUES ($1,$2,$3,$4,'MANUAL',$5)`,
      [session.id, line.id, transaction_id, amount, req.user!.userId]
    );
    const newLineMatched = lineMatchedSoFar + amount;
    const lineStatus = newLineMatched >= lineAmount - EPS ? 'MATCHED' : 'PARTIAL';
    await client.query(`UPDATE finance.bank_statement_lines SET matching_status = $2::finance.matching_status WHERE id = $1`, [line.id, lineStatus]);
    if (session.status === 'DRAFT') {
      await client.query(`UPDATE finance.reconciliations SET status = 'IN_PROGRESS' WHERE id = $1`, [session.id]);
    }
    await client.query('COMMIT');
    logger.info('Reconciliation manual match', { user: req.user?.username, reconciliationId: session.id, statementLineId: statement_line_id, transactionId: transaction_id, amount });
    res.status(201).json({ success: true, data: { matched_amount: amount, line_status: lineStatus } });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('POST reconciliation/:id/matches', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal mencocokkan baris' } });
  } finally {
    client.release();
  }
});

router.delete('/:id/matches/:matchId', requireFinancePermission('edit'), async (req: AuthRequest, res: Response) => {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const rRes = await client.query('SELECT * FROM finance.reconciliations WHERE id = $1 AND organization_id = $2 FOR UPDATE', [req.params.id, FINANCE_ORG]);
    const session = rRes.rows[0];
    if (!session) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Sesi rekonsiliasi tidak ditemukan' } }); return; }
    if (session.status !== 'DRAFT' && session.status !== 'IN_PROGRESS') {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Sesi ini sudah diselesaikan/final — tidak bisa diubah lagi (batalkan sesi dan buat ulang kalau ada yang perlu dikoreksi)' } });
      return;
    }
    const matchRes = await client.query('SELECT * FROM finance.reconciliation_matches WHERE id = $1 AND reconciliation_id = $2', [req.params.matchId, req.params.id]);
    const match = matchRes.rows[0];
    if (!match) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Pencocokan tidak ditemukan' } }); return; }
    const lineRes = await client.query('SELECT * FROM finance.bank_statement_lines WHERE id = $1 FOR UPDATE', [match.statement_line_id]);
    const line = lineRes.rows[0];
    await client.query('DELETE FROM finance.reconciliation_matches WHERE id = $1', [match.id]);
    // Fase B: baris rekening koran bisa punya lebih dari satu pencocokan, jadi
    // status sesudah hapus dihitung ulang dari SISA total (bukan langsung
    // di-reset ke UNMATCHED seperti versi v1 yang cuma dukung 1:1).
    if (line) {
      const lineAmount = Number(line.credit) > 0 ? Number(line.credit) : Number(line.debit);
      const sumRes = await client.query(`SELECT COALESCE(SUM(matched_amount),0) AS total FROM finance.reconciliation_matches WHERE statement_line_id = $1`, [match.statement_line_id]);
      const remainingMatched = Number(sumRes.rows[0].total);
      const newStatus = remainingMatched <= EPS ? 'UNMATCHED' : (remainingMatched >= lineAmount - EPS ? 'MATCHED' : 'PARTIAL');
      await client.query(`UPDATE finance.bank_statement_lines SET matching_status = $2::finance.matching_status WHERE id = $1`, [match.statement_line_id, newStatus]);
    }
    await client.query('COMMIT');
    logger.info('Reconciliation match removed', { user: req.user?.username, reconciliationId: req.params.id, matchId: req.params.matchId });
    res.json({ success: true, data: null });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('DELETE reconciliation/:id/matches/:matchId', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal melepas pencocokan' } });
  } finally {
    client.release();
  }
});

// ── Fase A: Buat Jurnal Penyesuaian dari Baris Rekening Koran ───────────────────
// Untuk baris rekening koran yang tidak punya padanan transaksi sistem sama
// sekali (mis. biaya admin bank, bunga bank, potongan pajak) -- alih-alih
// mengharuskan bendahara pindah ke menu Transaksi & Voucher secara manual,
// endpoint ini membuatkan draft transaksi 2-baris (debit/kredit) langsung dari
// baris rekening koran, memakai peta akun finance.bank_adjustment_map. Baris
// rekening koran TETAP UNMATCHED setelah ini -- baru tercocokkan lewat alur
// pencocokan manual/otomatis biasa setelah transaksi ini diposting, supaya
// endpoint ini tetap sesederhana & seaman mungkin (tidak menyentuh logika
// saldo/matching_status sama sekali).
async function resolveBankAdjustmentMap(client: any, mapKey: string): Promise<{ accountId: string; fundId: string | null } | null> {
  const r = await client.query(
    'SELECT account_id, fund_id FROM finance.bank_adjustment_map WHERE organization_id = $1 AND map_key = $2',
    [FINANCE_ORG, mapKey]
  );
  const row = r.rows[0];
  if (!row || !row.account_id) return null;
  return { accountId: row.account_id, fundId: row.fund_id ?? null };
}

router.post('/:id/statement-lines/:lineId/create-adjustment', requireReconciliationAndTransactionPermission('edit'), async (req: AuthRequest, res: Response) => {
  const { map_key, description } = req.body || {};
  if (!map_key) {
    res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Alasan penyesuaian (map_key) wajib dipilih' } });
    return;
  }
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const rRes = await client.query('SELECT * FROM finance.reconciliations WHERE id = $1 AND organization_id = $2 FOR UPDATE', [req.params.id, FINANCE_ORG]);
    const session = rRes.rows[0];
    if (!session) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Sesi rekonsiliasi tidak ditemukan' } }); return; }
    if (session.status !== 'DRAFT' && session.status !== 'IN_PROGRESS') {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Sesi ini sudah diselesaikan/final — tidak bisa membuat penyesuaian baru' } });
      return;
    }
    const lineRes = await client.query('SELECT * FROM finance.bank_statement_lines WHERE id = $1 AND statement_id = $2 FOR UPDATE', [req.params.lineId, session.statement_id]);
    const line = lineRes.rows[0];
    if (!line) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Baris rekening koran tidak ditemukan' } }); return; }
    if (line.matching_status === 'MATCHED') {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Baris ini sudah cocok sepenuhnya' } });
      return;
    }

    const adjMap = await resolveBankAdjustmentMap(client, map_key);
    if (!adjMap) {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: `Alasan "${map_key}" belum dipetakan ke akun GL — atur dulu di Master Data > Peta Penyesuaian Bank` } });
      return;
    }

    const baRes = await client.query('SELECT * FROM finance.bank_accounts WHERE id = $1 AND organization_id = $2', [session.bank_account_id, FINANCE_ORG]);
    const bankAccount = baRes.rows[0];
    if (!bankAccount) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Rekening bank tidak ditemukan' } }); return; }

    const periodRes = await client.query('SELECT * FROM finance.periods WHERE id = $1', [session.period_id]);
    const period = periodRes.rows[0];
    if (!period) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Periode tidak ditemukan' } }); return; }
    if (period.status !== 'OPEN') {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Periode sesi ini sudah tidak Terbuka (Open) — tidak bisa membuat transaksi baru' } });
      return;
    }
    const fyRes = await client.query('SELECT * FROM finance.fiscal_years WHERE id = $1 AND organization_id = $2', [period.fiscal_year_id, FINANCE_ORG]);
    const fiscalYear = fyRes.rows[0];
    if (!fiscalYear) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Tahun Fiskal tidak ditemukan' } }); return; }

    // Idempoten: satu baris rekening koran hanya boleh punya SATU transaksi penyesuaian aktif
    // (klik ganda / retry sebelumnya membuat dua voucher beban dan biaya tercatat dobel).
    const dup = await client.query(
      `SELECT v.voucher_number FROM finance.transactions t JOIN finance.vouchers v ON v.id = t.voucher_id
       WHERE t.source_statement_line_id = $1 AND t.status NOT IN ('CANCELLED','REVERSED') LIMIT 1`,
      [line.id]
    );
    if (dup.rows.length > 0) {
      await client.query('ROLLBACK');
      res.status(409).json({ success: false, error: { code: 'ALREADY_EXISTS', message: `Baris ini sudah punya transaksi penyesuaian aktif (${dup.rows[0].voucher_number}) — selesaikan atau batalkan transaksi itu dulu` } });
      return;
    }
    const isBankIn = Number(line.credit) > 0;
    // Jumlah = SISA yang belum cocok (baris PARTIAL tidak boleh disesuaikan sebesar nilai penuh).
    const matchedRes = await client.query('SELECT COALESCE(SUM(matched_amount),0) AS total FROM finance.reconciliation_matches WHERE statement_line_id = $1', [line.id]);
    const lineFull = isBankIn ? Number(line.credit) : Number(line.debit);
    const amount = Math.round((lineFull - Number(matchedRes.rows[0].total)) * 100) / 100;
    if (amount <= 0) {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Baris ini sudah cocok sepenuhnya' } });
      return;
    }
    const voucherTypeCode = isBankIn ? 'BBM' : 'BBK';
    const vtRes = await client.query(
      'SELECT * FROM finance.voucher_types WHERE organization_id = $1 AND code = $2 AND is_active = TRUE',
      [FINANCE_ORG, voucherTypeCode]
    );
    const voucherType = vtRes.rows[0];
    if (!voucherType) { await client.query('ROLLBACK'); res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: `Jenis Voucher ${voucherTypeCode} tidak ditemukan` } }); return; }

    const desc = description || `Penyesuaian Rekonsiliasi: ${line.description || map_key}`;

    const seqRes = await client.query(
      `INSERT INTO finance.voucher_sequences (organization_id, fiscal_year_id, voucher_type_id, current_number)
       VALUES ($1,$2,$3,1)
       ON CONFLICT (organization_id, fiscal_year_id, voucher_type_id)
       DO UPDATE SET current_number = finance.voucher_sequences.current_number + 1
       RETURNING current_number`,
      [FINANCE_ORG, period.fiscal_year_id, voucherType.id]
    );
    const seqNumber = seqRes.rows[0].current_number;
    const voucherNumber = `${voucherType.prefix}/${fiscalYear.code}/${String(seqNumber).padStart(4, '0')}`;

    const voucherRes = await client.query(
      `INSERT INTO finance.vouchers
        (organization_id, fiscal_year_id, period_id, voucher_type_id, voucher_number, voucher_date, description, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [FINANCE_ORG, period.fiscal_year_id, period.id, voucherType.id, voucherNumber, line.transaction_date, desc, req.user!.userId]
    );
    const voucher = voucherRes.rows[0];

    const txRes = await client.query(
      `INSERT INTO finance.transactions
        (organization_id, voucher_id, fiscal_year_id, period_id, transaction_type, transaction_date, description, total_debit, total_credit, created_by, source_statement_line_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10) RETURNING *`,
      [FINANCE_ORG, voucher.id, period.fiscal_year_id, period.id, voucherType.transaction_type, line.transaction_date, desc, amount, req.user!.userId, line.id]
    );
    const tx = txRes.rows[0];

    if (isBankIn) {
      await client.query(
        `INSERT INTO finance.transaction_lines (transaction_id, line_number, account_id, bank_account_id, description, debit, credit)
         VALUES ($1,1,$2,$3,$4,$5,0)`,
        [tx.id, bankAccount.account_id, bankAccount.id, desc, amount]
      );
      await client.query(
        `INSERT INTO finance.transaction_lines (transaction_id, line_number, account_id, fund_id, description, debit, credit)
         VALUES ($1,2,$2,$3,$4,0,$5)`,
        [tx.id, adjMap.accountId, adjMap.fundId, desc, amount]
      );
    } else {
      await client.query(
        `INSERT INTO finance.transaction_lines (transaction_id, line_number, account_id, fund_id, description, debit, credit)
         VALUES ($1,1,$2,$3,$4,$5,0)`,
        [tx.id, adjMap.accountId, adjMap.fundId, desc, amount]
      );
      await client.query(
        `INSERT INTO finance.transaction_lines (transaction_id, line_number, account_id, bank_account_id, description, debit, credit)
         VALUES ($1,2,$2,$3,$4,0,$5)`,
        [tx.id, bankAccount.account_id, bankAccount.id, desc, amount]
      );
    }

    await client.query('COMMIT');
    // Audit ditulis SESUDAH commit: kalau commit gagal tidak ada jejak untuk transaksi yang tidak pernah ada.
    await recordFinanceAudit(req, 'Dibuat (Penyesuaian Rekonsiliasi)', 'FinanceTransaction', tx.id, voucherNumber, `Draft transaksi penyesuaian ${voucherNumber} dibuat dari baris rekening koran (${map_key}) pada sesi rekonsiliasi`, 'sensitive');
    logger.info('Reconciliation adjustment transaction created', { user: req.user?.username, reconciliationId: session.id, statementLineId: line.id, transactionId: tx.id, voucherNumber });
    res.status(201).json({ success: true, data: { transactionId: tx.id, voucherNumber } });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('POST reconciliation/:id/statement-lines/:lineId/create-adjustment', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: err?.message || 'Gagal membuat transaksi penyesuaian' } });
  } finally {
    client.release();
  }
});

// ── Selesaikan & Setujui Sesi (segregation of duties: penyetuju harus beda orang) ─
router.put('/:id/complete', requireFinancePermission('approve'), async (req: AuthRequest, res: Response) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // SELECT ... FOR UPDATE mengunci sesi ini SELAMA transaksi -- pola yang sama
    // seperti POST /:id/matches & DELETE /:id/matches/:matchId di file ini,
    // supaya complete/approve/cancel tidak race dengan aksi lain di sesi yang
    // sama (mis. selesaikan sesi bersamaan dengan pencocokan baru masuk).
    const rRes = await client.query('SELECT * FROM finance.reconciliations WHERE id = $1 AND organization_id = $2 FOR UPDATE', [req.params.id, FINANCE_ORG]);
    const session = rRes.rows[0];
    if (!session) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Sesi rekonsiliasi tidak ditemukan' } }); return; }
    if (session.status !== 'DRAFT' && session.status !== 'IN_PROGRESS') {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Sesi ini tidak dalam status yang bisa diselesaikan' } });
      return;
    }
    const detail = await loadSessionDetail(client as any, session.id);
    if (!detail!.balanced) {
      await client.query('ROLLBACK');
      res.status(400).json({
        success: false,
        error: { code: 'NOT_BALANCED', message: `Selisih setelah penyesuaian belum nol (Rp ${detail!.adjustedDifference.toLocaleString('id-ID')}) — cocokkan semua baris dulu sebelum menyelesaikan sesi` },
      });
      return;
    }
    const result = await client.query(
      `UPDATE finance.reconciliations SET status = 'COMPLETED', completed_at = NOW(), completed_by = $2
       WHERE id = $1 RETURNING *`,
      [session.id, req.user!.userId]
    );
    await client.query('COMMIT');
    logger.info('Reconciliation completed', { user: req.user?.username, reconciliationId: session.id });
    await recordFinanceAudit(req, 'Diselesaikan', 'FinanceReconciliation', session.id, `Sesi ${session.id.slice(0, 8)}`, `Sesi rekonsiliasi ${session.id.slice(0, 8)} diselesaikan (saldo cocok)`, 'sensitive');
    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('PUT reconciliation/:id/complete', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal menyelesaikan sesi rekonsiliasi' } });
  } finally {
    client.release();
  }
});

router.put('/:id/approve', requireFinancePermission('approve'), async (req: AuthRequest, res: Response) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const rRes = await client.query('SELECT * FROM finance.reconciliations WHERE id = $1 AND organization_id = $2 FOR UPDATE', [req.params.id, FINANCE_ORG]);
    const session = rRes.rows[0];
    if (!session) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Sesi rekonsiliasi tidak ditemukan' } }); return; }
    if (session.status !== 'COMPLETED') {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Hanya sesi berstatus Selesai yang bisa disetujui' } });
      return;
    }
    if (session.completed_by === req.user!.userId) {
      await client.query('ROLLBACK');
      res.status(403).json({ success: false, error: { code: 'SEGREGATION_OF_DUTIES', message: 'Orang yang menyelesaikan sesi tidak bisa menyetujui sesinya sendiri — perlu orang lain (segregation of duties)' } });
      return;
    }
    // Cek ulang keseimbangan saat persetujuan: kondisi data bisa berubah sejak sesi diselesaikan
    // (mis. transaksi dibalik, atau match diubah di versi lama). Jangan menyetujui selisih yang tidak nol.
    const detail = await loadSessionDetail(client as any, session.id);
    if (!detail || !detail.balanced) {
      await client.query('ROLLBACK');
      res.status(400).json({
        success: false,
        error: { code: 'NOT_BALANCED', message: `Selisih rekonsiliasi saat ini belum nol (Rp ${Number(detail?.adjustedDifference ?? 0).toLocaleString('id-ID')}) — sesi tidak bisa disetujui. Batalkan sesi dan buat ulang.` },
      });
      return;
    }
    const result = await client.query(
      `UPDATE finance.reconciliations SET status = 'APPROVED', approved_at = NOW(), approved_by = $2
       WHERE id = $1 RETURNING *`,
      [session.id, req.user!.userId]
    );
    await client.query('COMMIT');
    logger.info('Reconciliation approved', { user: req.user?.username, reconciliationId: session.id });
    await recordFinanceAudit(req, 'Disetujui', 'FinanceReconciliation', session.id, `Sesi ${session.id.slice(0, 8)}`, `Sesi rekonsiliasi ${session.id.slice(0, 8)} disetujui`, 'sensitive');
    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('PUT reconciliation/:id/approve', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal menyetujui sesi rekonsiliasi' } });
  } finally {
    client.release();
  }
});

router.put('/:id/cancel', requireFinancePermission('edit'), async (req: AuthRequest, res: Response) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const rRes = await client.query('SELECT * FROM finance.reconciliations WHERE id = $1 AND organization_id = $2 FOR UPDATE', [req.params.id, FINANCE_ORG]);
    const session = rRes.rows[0];
    if (!session) { await client.query('ROLLBACK'); res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Sesi rekonsiliasi tidak ditemukan' } }); return; }
    if (session.status === 'APPROVED') {
      await client.query('ROLLBACK');
      res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: 'Sesi yang sudah disetujui tidak bisa dibatalkan' } });
      return;
    }
    // Bersihkan match sesi ini + kembalikan baris rekening koran ke UNMATCHED. Tanpa ini baris
    // tetap MATCHED/PARTIAL dan transaksi yang pernah dicocokkan tidak muncul lagi sebagai belum
    // cocok di sesi baru untuk statement yang sama (query unmatched menjumlah match lintas sesi).
    await client.query('DELETE FROM finance.reconciliation_matches WHERE reconciliation_id = $1', [session.id]);
    await client.query(
      `UPDATE finance.bank_statement_lines SET matching_status = 'UNMATCHED'
       WHERE statement_id = $1 AND matching_status <> 'UNMATCHED'`,
      [session.statement_id]
    );
    const result = await client.query(
      `UPDATE finance.reconciliations SET status = 'CANCELLED', notes = COALESCE($2, notes) WHERE id = $1 RETURNING *`,
      [session.id, req.body?.reason || null]
    );
    await client.query('COMMIT');
    logger.info('Reconciliation cancelled', { user: req.user?.username, reconciliationId: session.id });
    await recordFinanceAudit(req, 'Dibatalkan', 'FinanceReconciliation', session.id, `Sesi ${session.id.slice(0, 8)}`, `Sesi rekonsiliasi ${session.id.slice(0, 8)} dibatalkan`, 'normal');
    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('PUT reconciliation/:id/cancel', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal membatalkan sesi rekonsiliasi' } });
  } finally {
    client.release();
  }
});

export default router;
