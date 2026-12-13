// ============================================================
// FINANCE ADD-ON MODULE — Integrasi Akuntansi Aset (Fase Lanjutan)
// ============================================================
// Menautkan modul Manajemen Aset (ChurchAsset, koleksi generik `churchAssets`
// di gemas_store) ke Finance Add-on secara OTOMATIS — dua peristiwa:
//
// 1) KAPITALISASI (sekali per aset, saat aset baru dibuat dengan
//    acquisitionValue > 0): jurnal Bukti Memorial (BM) — Debit "Aset Tetap -
//    <kategori>", Kredit "Investasi dalam Aset Tetap" (akun Saldo Dana
//    bersama). Sisi Kredit SENGAJA selalu ke akun Dana/Ekuitas ini untuk
//    SEMUA acquisitionMethod (termasuk Pembelian) — TIDAK PERNAH menyentuh
//    Kas/Bank — supaya tidak ada risiko dobel-hitung dengan voucher kas
//    manual yang mungkin dibuat bendahara terpisah untuk pembelian yang
//    sama. Ini keputusan desain eksplisit (dikonfirmasi user), menghindari
//    pengulangan bug double-counting yang pernah terjadi di sistem lama
//    (lihat catatan panjang di AssetManagement.tsx baris ~408-417).
//
// 2) PENYUSUTAN BULANAN (berkala, lewat cron di server/index.ts): garis
//    lurus (straight-line) dari acquisitionValue/usefulLifeYears, dimulai
//    BULAN SETELAH acquisitionDate. Setiap bulan yang "berhutang" (belum
//    ada di finance.asset_depreciation_log) diposting sebagai jurnal Bukti
//    Penyusutan (BP) terpisah — Debit "Beban Penyusutan - <kategori>",
//    Kredit "Akumulasi Penyusutan - <kategori>" (akun kontra-aset).
//
// Kedua jenis jurnal LANGSUNG diposting (status POSTED, posted_by='system')
// tanpa melalui alur submit/verify/approve manusia — karena ini entri yang
// dibuat sistem secara deterministik (bukan input manusia), maka prinsip
// segregation-of-duties yang berlaku untuk transaksi manual tidak relevan
// di sini. Kegagalan integrasi finance (map belum dikonfigurasi, periode
// tidak Terbuka, dst.) SENGAJA tidak pernah melempar error yang membatalkan
// pembuatan/pengubahan aset itu sendiri — modul Aset (fungsi inti
// operasional gereja) harus tetap jalan normal walau sisi finance-nya
// gagal/tertunda; kegagalan cukup dicatat ke log & Log Aktivitas.
//
// MODE (Okt 2026): integrasi ini bisa dimatikan per organisasi lewat
// finance.asset_accounting_settings -- JOURNALED (default, perilaku di atas)
// atau SEPARATE (Manajemen Aset berdiri sendiri, tidak ada jurnal baru).
// Mengganti mode TIDAK pernah menghapus/membalik jurnal yang sudah terposting.
// Penyusutan hanya berjalan untuk aset yang SUDAH punya jurnal kapitalisasi
// (asset_capitalization_log) -- tanpa itu Akumulasi Penyusutan tidak punya
// lawan di sisi Aset Tetap dan Neraca jadi janggal. Aset yang dibuat saat mode
// SEPARATE dapat dikapitalisasi belakangan lewat backfillCapitalization().
//
// PELEPASAN (Okt 2026): menghapus aset yang sudah dikapitalisasi dari Manajemen
// Aset memposting jurnal pelepasan otomatis (disposeAssetOnDelete, dipanggil dari
// DELETE /api/data/churchAssets/:id) -- kebalikan persis kapitalisasi, tetap tidak
// menyentuh Kas/Bank. Jurnal gagal (peta akun belum lengkap, periode tertutup) =
// penghapusan aset DITOLAK supaya Neraca tidak menyimpan aset hantu. Berlaku di
// kedua mode integrasi. Nilai perolehan, kategori, tanggal perolehan, dan umur
// ekonomis aset yang sudah dikapitalisasi dikunci (findCapitalizedFieldChange).
//
// SEMUA nilai finansial (acquisitionValue, category, usefulLifeYears, dst.)
// SELALU diambil ulang dari record ChurchAsset yang tersimpan di
// `churchAssets` (bukan dipercaya dari body request) — endpoint pemanggil
// hanya mengirim assetId — supaya endpoint ini tidak bisa disalahgunakan
// untuk menyuntik jurnal palsu dengan nilai sembarang.
// ============================================================

import { financeOrgId } from './churchConfig.js';
import { getAll, getOne, upsert } from './db.js';
import { logger } from './logger.js';

/** Kunci organization_id finance.* -- lihat server/lib/churchConfig.ts (BUKAN nama tampilan). */
export const FINANCE_ORG = financeOrgId();

/**
 * Tanggal kalender HARI INI menurut Asia/Jakarta ('YYYY-MM-DD'), terlepas dari TZ
 * proses Node. Dulu jurnal sistem memakai toISOString() (UTC): cron `0 3 1 * *`
 * Asia/Jakarta berjalan 20:00 UTC hari sebelumnya, sehingga jurnal bertanggal akhir
 * bulan LALU (periode berbeda, bisa sudah CLOSED), sementara hitungan bulan penyusutan
 * memakai getMonth() lokal -- dua acuan berbeda dalam satu fungsi.
 */
export function jakartaDateString(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** Jumlah bulan penyusutan yang sudah "berhutang" per `today` (bulan kalender Jakarta),
 *  dihitung dari bulan SETELAH tanggal perolehan, dibatasi umur ekonomis. */
export function depreciationMonthsOwed(acquisitionDate: string, today: Date, totalMonths: number): number {
  const [ay, am] = String(acquisitionDate).slice(0, 10).split('-').map(Number);
  const [ty, tm] = jakartaDateString(today).split('-').map(Number);
  if (!ay || !am || !ty || !tm) return 0;
  return Math.min((ty - ay) * 12 + (tm - am), totalMonths);
}

export const ASSET_CATEGORY_KEY: Record<string, string> = {
  'Tanah': 'TANAH',
  'Bangunan': 'BANGUNAN',
  'Kendaraan': 'KENDARAAN',
  'Inventaris': 'INVENTARIS',
  'Elektronik': 'ELEKTRONIK',
  'Peralatan Ibadah': 'PERALATAN_IBADAH',
  'Lainnya': 'LAINNYA',
};

interface ChurchAssetLite {
  id: string;
  assetCode: string;
  name: string;
  category: string;
  acquisitionDate: string;
  acquisitionValue: number;
  usefulLifeYears: number;
}

interface JournalLineInput {
  accountId: string;
  debit: number;
  credit: number;
  fundId?: string | null;
}

interface PostResult {
  skipped: boolean;
  reason?: string;
  transactionId?: string;
  journalId?: string;
  voucherNumber?: string;
  journalNumber?: string;
}

async function resolveMap(client: any, mapKey: string): Promise<{ accountId: string | null; fundId: string | null } | null> {
  const r = await client.query(
    'SELECT account_id, fund_id FROM finance.asset_accounting_map WHERE organization_id = $1 AND map_key = $2',
    [FINANCE_ORG, mapKey]
  );
  if (r.rows.length === 0) return null;
  return { accountId: r.rows[0].account_id, fundId: r.rows[0].fund_id };
}

export type AssetAccountingMode = 'JOURNALED' | 'SEPARATE';

/** Mode integrasi aset; baris belum ada -> JOURNALED (kompatibel dengan data lama). */
export async function getAssetAccountingMode(client: { query: (sql: string, params?: any[]) => Promise<any> }): Promise<AssetAccountingMode> {
  const r = await client.query(
    'SELECT mode FROM finance.asset_accounting_settings WHERE organization_id = $1',
    [FINANCE_ORG]
  );
  return r.rows[0]?.mode === 'SEPARATE' ? 'SEPARATE' : 'JOURNALED';
}

export async function setAssetAccountingMode(client: { query: (sql: string, params?: any[]) => Promise<any> }, mode: AssetAccountingMode, user: string): Promise<void> {
  await client.query(
    `INSERT INTO finance.asset_accounting_settings (organization_id, mode, updated_at, updated_by)
     VALUES ($1, $2, NOW(), $3)
     ON CONFLICT (organization_id) DO UPDATE SET mode = EXCLUDED.mode, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
    [FINANCE_ORG, mode, user]
  );
}

function isEligibleForCapitalization(a: ChurchAssetLite): boolean {
  return (Number(a.acquisitionValue) || 0) > 0
    && (Number(a.usefulLifeYears) || 0) > 0
    && !!ASSET_CATEGORY_KEY[a.category];
}

export interface AssetAccountingStatus {
  mode: AssetAccountingMode;
  totalAssets: number;
  capitalizedCount: number;
  /** Aset layak kapitalisasi (nilai & masa manfaat > 0, kategori dikenal) yang belum punya jurnal kapitalisasi. */
  uncapitalizedCount: number;
}

export async function getAssetAccountingStatus(pool: { connect: () => Promise<any> }): Promise<AssetAccountingStatus> {
  const client = await pool.connect();
  try {
    const mode = await getAssetAccountingMode(client);
    const assets = await getAll<ChurchAssetLite>('churchAssets');
    const logRes = await client.query('SELECT asset_id FROM finance.asset_capitalization_log WHERE organization_id = $1', [FINANCE_ORG]);
    const done = new Set<string>(logRes.rows.map((r: any) => r.asset_id));
    const eligible = assets.filter(isEligibleForCapitalization);
    return {
      mode,
      totalAssets: assets.length,
      capitalizedCount: eligible.filter(a => done.has(a.id)).length,
      uncapitalizedCount: eligible.filter(a => !done.has(a.id)).length,
    };
  } finally {
    client.release();
  }
}

/**
 * Membuat & langsung memposting satu jurnal sistem (voucher+transaksi+
 * transaction_lines+journal+journal_lines, dalam SATU koneksi client yang
 * sudah dalam BEGIN..COMMIT milik pemanggil). Meniru persis mekanika
 * PUT /transactions/:id/post di financeTransaction.ts, hanya tanpa alur
 * status manusia (langsung dibuat & disimpan sebagai POSTED).
 */
export async function createAndPostSystemJournal(
  client: any,
  opts: {
    voucherTypeCode: string;
    transactionDate: string; // 'YYYY-MM-DD'
    description: string;
    lines: JournalLineInput[];
  }
): Promise<PostResult> {
  const totalDebit = opts.lines.reduce((s, l) => s + Number(l.debit), 0);
  const totalCredit = opts.lines.reduce((s, l) => s + Number(l.credit), 0);
  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    return { skipped: true, reason: `Jurnal tidak balance (debit ${totalDebit} != kredit ${totalCredit})` };
  }
  for (const l of opts.lines) {
    const isDebit = Number(l.debit) > 0 && Number(l.credit) === 0;
    const isCredit = Number(l.credit) > 0 && Number(l.debit) === 0;
    if (!isDebit && !isCredit) {
      return { skipped: true, reason: 'Setiap baris jurnal harus satu sisi (debit XOR kredit)' };
    }
  }

  const periodRes = await client.query(
    `SELECT p.id, p.status, p.fiscal_year_id, fy.code AS fy_code
     FROM finance.periods p
     JOIN finance.fiscal_years fy ON fy.id = p.fiscal_year_id
     WHERE fy.organization_id = $1 AND p.start_date <= $2 AND p.end_date >= $2`,
    [FINANCE_ORG, opts.transactionDate]
  );
  if (periodRes.rows.length === 0) return { skipped: true, reason: 'Tidak ada periode Tahun Fiskal yang mencakup tanggal ini' };
  const period = periodRes.rows[0];
  if (period.status !== 'OPEN') return { skipped: true, reason: `Periode untuk tanggal ini berstatus ${period.status} (bukan Terbuka)` };

  const vtRes = await client.query(
    'SELECT id, prefix, transaction_type FROM finance.voucher_types WHERE organization_id = $1 AND code = $2 AND is_active = TRUE',
    [FINANCE_ORG, opts.voucherTypeCode]
  );
  if (vtRes.rows.length === 0) return { skipped: true, reason: `Jenis Voucher ${opts.voucherTypeCode} tidak ditemukan/nonaktif` };
  const voucherType = vtRes.rows[0];

  const seqRes = await client.query(
    `INSERT INTO finance.voucher_sequences (organization_id, fiscal_year_id, voucher_type_id, current_number)
     VALUES ($1,$2,$3,1)
     ON CONFLICT (organization_id, fiscal_year_id, voucher_type_id)
     DO UPDATE SET current_number = finance.voucher_sequences.current_number + 1
     RETURNING current_number`,
    [FINANCE_ORG, period.fiscal_year_id, voucherType.id]
  );
  const voucherNumber = `${voucherType.prefix}/${period.fy_code}/${String(seqRes.rows[0].current_number).padStart(4, '0')}`;

  const voucherRes = await client.query(
    `INSERT INTO finance.vouchers
      (organization_id, fiscal_year_id, period_id, voucher_type_id, voucher_number, voucher_date, description, status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'POSTED',$8) RETURNING id`,
    [FINANCE_ORG, period.fiscal_year_id, period.id, voucherType.id, voucherNumber, opts.transactionDate, opts.description, 'system']
  );
  const voucherId = voucherRes.rows[0].id;

  const txRes = await client.query(
    `INSERT INTO finance.transactions
      (organization_id, voucher_id, fiscal_year_id, period_id, transaction_type, transaction_date, description, total_debit, total_credit, status, posted_at, posted_by, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'POSTED',NOW(),$10,$10) RETURNING id`,
    [FINANCE_ORG, voucherId, period.fiscal_year_id, period.id, voucherType.transaction_type, opts.transactionDate, opts.description, totalDebit, totalCredit, 'system']
  );
  const transactionId = txRes.rows[0].id;

  let lineNumber = 1;
  for (const l of opts.lines) {
    await client.query(
      `INSERT INTO finance.transaction_lines (transaction_id, line_number, account_id, fund_id, description, debit, credit)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [transactionId, lineNumber, l.accountId, l.fundId ?? null, opts.description, l.debit, l.credit]
    );
    lineNumber++;
  }

  const journalSeqRes = await client.query(
    `INSERT INTO finance.journal_sequences (organization_id, fiscal_year_id, current_number)
     VALUES ($1,$2,1)
     ON CONFLICT (organization_id, fiscal_year_id)
     DO UPDATE SET current_number = finance.journal_sequences.current_number + 1
     RETURNING current_number`,
    [FINANCE_ORG, period.fiscal_year_id]
  );
  const journalNumber = `JV/${period.fy_code}/${String(journalSeqRes.rows[0].current_number).padStart(4, '0')}`;

  const journalRes = await client.query(
    `INSERT INTO finance.journals
      (organization_id, transaction_id, voucher_id, fiscal_year_id, period_id, journal_number, journal_date, description, total_debit, total_credit, posted_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [FINANCE_ORG, transactionId, voucherId, period.fiscal_year_id, period.id, journalNumber, opts.transactionDate, opts.description, totalDebit, totalCredit, 'system']
  );
  const journalId = journalRes.rows[0].id;

  lineNumber = 1;
  for (const l of opts.lines) {
    await client.query(
      `INSERT INTO finance.journal_lines (journal_id, line_number, account_id, fund_id, debit, credit, description)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [journalId, lineNumber, l.accountId, l.fundId ?? null, l.debit, l.credit, opts.description]
    );
    lineNumber++;
  }

  return { skipped: false, transactionId, journalId, voucherNumber, journalNumber };
}

/**
 * Menulis entry Log Aktivitas langsung (tanpa lewat recordAuditEntry() yang
 * mensyaratkan objek `req` HTTP) — dipakai oleh cron penyusutan yang berjalan
 * tanpa konteks request. Bentuknya sengaja disamakan dengan recordAuditEntry()
 * di server/lib/auditLog.ts supaya tetap tampil normal di ActivityLog.tsx.
 */
async function writeSystemAuditEntry(params: {
  action: string;
  entityType: string;
  entityId: string;
  entityName: string;
  details: string;
  severity?: 'normal' | 'sensitive' | 'critical';
}): Promise<void> {
  const logEntry = {
    id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
    userId: 'system',
    userName: 'System (Integrasi Aset)',
    userRole: '-',
    action: params.action,
    domain: 'Financial',
    entityType: params.entityType,
    entityId: params.entityId,
    entityName: params.entityName,
    timestamp: new Date().toISOString(),
    details: params.details,
    ipAddress: '-',
    severity: params.severity ?? 'normal',
  };
  try {
    await upsert('activityLogs', logEntry.id, logEntry);
  } catch (err) {
    logger.error('writeSystemAuditEntry gagal', { message: String(err) });
  }
}

/**
 * Jurnal kapitalisasi — dipanggil dari endpoint POST /asset-integration/capitalize
 * (server/routes/financeAssetIntegration.ts), sekali per aset (idempotent lewat
 * finance.asset_capitalization_log). client HARUS sudah dalam transaksi
 * BEGIN..COMMIT milik pemanggil (pemanggil yang bertanggung jawab commit/rollback).
 */
export async function capitalizeAsset(client: any, asset: ChurchAssetLite): Promise<PostResult & { alreadyDone?: boolean }> {
  if ((await getAssetAccountingMode(client)) === 'SEPARATE') {
    return { skipped: true, reason: 'Mode integrasi aset: Dipisah — aset tidak dijurnal ke Finance' };
  }
  const existing = await client.query(
    'SELECT 1 FROM finance.asset_capitalization_log WHERE organization_id = $1 AND asset_id = $2',
    [FINANCE_ORG, asset.id]
  );
  if (existing.rows.length > 0) return { skipped: true, reason: 'Aset ini sudah pernah dikapitalisasi', alreadyDone: true };

  const value = Number(asset.acquisitionValue) || 0;
  const usefulLife = Number(asset.usefulLifeYears) || 0;
  if (value <= 0 || usefulLife <= 0) {
    return { skipped: true, reason: 'Nilai perolehan atau masa manfaat aset ini nol/kosong — tidak dikapitalisasi' };
  }
  const catKey = ASSET_CATEGORY_KEY[asset.category];
  if (!catKey) return { skipped: true, reason: `Kategori aset "${asset.category}" tidak dikenal` };

  const assetMap = await resolveMap(client, `ASSET_${catKey}`);
  const equityMap = await resolveMap(client, 'EQUITY_CREDIT');
  if (!assetMap?.accountId || !equityMap?.accountId) {
    return { skipped: true, reason: 'Peta Akuntansi Aset belum lengkap dikonfigurasi — cek Master Data > Peta Akuntansi Aset' };
  }

  const today = jakartaDateString();
  const result = await createAndPostSystemJournal(client, {
    voucherTypeCode: 'BM',
    transactionDate: today,
    description: `Kapitalisasi aset ${asset.assetCode} - ${asset.name} (tgl perolehan ${asset.acquisitionDate})`,
    lines: [
      { accountId: assetMap.accountId, debit: value, credit: 0 },
      { accountId: equityMap.accountId, debit: 0, credit: value },
    ],
  });
  if (result.skipped) return result;

  await client.query(
    `INSERT INTO finance.asset_capitalization_log (organization_id, asset_id, transaction_id, journal_id, amount)
     VALUES ($1,$2,$3,$4,$5)`,
    [FINANCE_ORG, asset.id, result.transactionId, result.journalId, value]
  );
  return result;
}

/**
 * Penyusutan garis lurus bulanan untuk SATU aset — memposting semua bulan
 * yang "berhutang" (dari bulan setelah acquisitionDate s.d. bulan berjalan,
 * dibatasi usefulLifeYears*12 bulan) yang belum ada di
 * finance.asset_depreciation_log. Setiap bulan = satu jurnal BP terpisah,
 * SEMUA bertanggal HARI INI (bukan tanggal historis bulan itu) — supaya
 * catch-up bulan-bulan lama tidak pernah butuh periode lama yang sudah
 * CLOSED (lihat catatan modul di atas). client HARUS sudah dalam transaksi
 * milik pemanggil.
 */
export async function runDepreciationForAsset(client: any, asset: ChurchAssetLite, today: Date): Promise<PostResult[]> {
  const value = Number(asset.acquisitionValue) || 0;
  const usefulLife = Number(asset.usefulLifeYears) || 0;
  if (value <= 0 || usefulLife <= 0) return [];
  const catKey = ASSET_CATEGORY_KEY[asset.category];
  if (!catKey) return [{ skipped: true, reason: `Kategori aset "${asset.category}" tidak dikenal` }];

  // Penyusutan tanpa kapitalisasi akan membuat Akumulasi Penyusutan tidak punya
  // lawan di sisi Aset Tetap -- lewati sampai aset ini dikapitalisasi.
  // FOR SHARE: berlomba dengan disposeAssetOnDelete (yang mengunci baris ini FOR UPDATE
  // lalu menjumlah akumulasi). Tanpa kunci ini penyusutan bisa terposting setelah
  // pelepasan menghitung akumulasi -> Akumulasi Penyusutan tanpa lawan di sisi Aset.
  const capRes = await client.query(
    'SELECT 1 FROM finance.asset_capitalization_log WHERE organization_id = $1 AND asset_id = $2 FOR SHARE',
    [FINANCE_ORG, asset.id]
  );
  if (capRes.rows.length === 0) {
    return [{ skipped: true, reason: 'Aset belum dikapitalisasi ke Finance — penyusutan dilewati' }];
  }
  // Aset yang sudah dilepas (jurnal pelepasan terposting) tidak boleh disusutkan
  // lagi, mis. kalau penghapusan record aset gagal sesudah jurnal terposting.
  const dispRes = await client.query(
    'SELECT 1 FROM finance.asset_disposal_log WHERE organization_id = $1 AND asset_id = $2',
    [FINANCE_ORG, asset.id]
  );
  if (dispRes.rows.length > 0) {
    return [{ skipped: true, reason: 'Aset sudah dilepas dari Finance — penyusutan dilewati' }];
  }

  const expenseMap = await resolveMap(client, `EXPENSE_${catKey}`);
  const accumMap = await resolveMap(client, `ACCUM_DEP_${catKey}`);
  if (!expenseMap?.accountId || !accumMap?.accountId) {
    return [{ skipped: true, reason: 'Peta Akuntansi Aset belum lengkap dikonfigurasi' }];
  }

  const totalMonths = usefulLife * 12;
  const monthlyAmount = Math.round((value / totalMonths) * 100) / 100;

  const acqDate = new Date(String(asset.acquisitionDate).slice(0, 10) + 'T00:00:00Z');
  if (Number.isNaN(acqDate.getTime())) return [{ skipped: true, reason: `Tanggal perolehan aset tidak valid: ${asset.acquisitionDate}` }];
  const monthsOwed = depreciationMonthsOwed(asset.acquisitionDate, today, totalMonths);
  if (monthsOwed <= 0) return [];

  const existingRes = await client.query(
    'SELECT period_year_month FROM finance.asset_depreciation_log WHERE organization_id = $1 AND asset_id = $2',
    [FINANCE_ORG, asset.id]
  );
  const existingMonths = new Set<string>(existingRes.rows.map((r: any) => r.period_year_month));

  const accSumRes = await client.query(
    'SELECT COALESCE(SUM(amount),0) AS total FROM finance.asset_depreciation_log WHERE organization_id = $1 AND asset_id = $2',
    [FINANCE_ORG, asset.id]
  );
  let accumulatedSoFar = Number(accSumRes.rows[0].total);

  const todayStr = jakartaDateString(today);
  const results: PostResult[] = [];

  for (let n = 1; n <= monthsOwed; n++) {
    const acqYear = acqDate.getUTCFullYear();
    const acqMonth = acqDate.getUTCMonth(); // 0-indexed
    const target = acqMonth + n;
    const ymYear = acqYear + Math.floor(target / 12);
    const ymMonth = (target % 12) + 1;
    const ymKey = `${ymYear}-${String(ymMonth).padStart(2, '0')}`;
    if (existingMonths.has(ymKey)) continue;

    let amount = monthlyAmount;
    if (accumulatedSoFar + amount > value) amount = Math.round((value - accumulatedSoFar) * 100) / 100;
    if (amount <= 0) continue;

    const result = await createAndPostSystemJournal(client, {
      voucherTypeCode: 'BP',
      transactionDate: todayStr,
      description: `Penyusutan ${ymKey} - ${asset.assetCode} - ${asset.name}`,
      lines: [
        { accountId: expenseMap.accountId, debit: amount, credit: 0 },
        { accountId: accumMap.accountId, debit: 0, credit: amount },
      ],
    });
    if (result.skipped) {
      results.push(result);
      // Kalau gagal karena periode berjalan tidak Terbuka, bulan-bulan
      // berikutnya juga pasti gagal (tanggalnya sama, hari ini) -- hentikan
      // aset ini, coba lagi run berikutnya.
      break;
    }
    await client.query(
      `INSERT INTO finance.asset_depreciation_log (organization_id, asset_id, period_year_month, transaction_id, journal_id, amount)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [FINANCE_ORG, asset.id, ymKey, result.transactionId, result.journalId, amount]
    );
    accumulatedSoFar += amount;
    results.push(result);
  }

  return results;
}

/**
 * Entry point cron bulanan (dipanggil dari server/index.ts) — juga dipakai
 * endpoint manual POST /asset-integration/run-depreciation untuk uji/pemicu
 * on-demand. Membuka koneksi & transaksi SENDIRI PER ASET (bukan satu
 * transaksi raksasa untuk semua aset) supaya satu aset yang gagal/error
 * tidak membatalkan aset lain yang sudah berhasil diproses dalam run yang
 * sama.
 */
export async function runAssetDepreciationJob(pool: { connect: () => Promise<any> }): Promise<{ processed: number; posted: number; skipped: number; errors: number; mode: AssetAccountingMode }> {
  const today = new Date();
  const modeClient = await pool.connect();
  let mode: AssetAccountingMode;
  try {
    mode = await getAssetAccountingMode(modeClient);
  } finally {
    modeClient.release();
  }
  if (mode === 'SEPARATE') {
    logger.info('Cron penyusutan aset dilewati: mode integrasi aset = Dipisah');
    return { processed: 0, posted: 0, skipped: 0, errors: 0, mode };
  }
  const assets = await getAll<ChurchAssetLite>('churchAssets');
  let posted = 0;
  let skipped = 0;
  let errors = 0;

  for (const asset of assets) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const results = await runDepreciationForAsset(client, asset, today);
      await client.query('COMMIT');
      for (const r of results) {
        if (r.skipped) skipped++;
        else posted++;
      }
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      errors++;
      logger.error('runAssetDepreciationJob gagal untuk 1 aset', { assetId: asset.id, message: String(err) });
    } finally {
      client.release();
    }
  }

  logger.info('Cron penyusutan aset selesai', { processed: assets.length, posted, skipped, errors });
  if (posted > 0 || errors > 0) {
    await writeSystemAuditEntry({
      action: 'Penyusutan Otomatis',
      entityType: 'FinanceAssetDepreciation',
      entityId: jakartaDateString(today),
      entityName: `Run penyusutan ${jakartaDateString(today)}`,
      details: `${posted} jurnal penyusutan diposting, ${skipped} dilewati, ${errors} error, dari ${assets.length} aset diperiksa.`,
      severity: errors > 0 ? 'sensitive' : 'normal',
    });
  }
  return { processed: assets.length, posted, skipped, errors, mode };
}

/**
 * Kapitalisasi massal aset layak yang belum punya jurnal kapitalisasi (mis. aset
 * yang dibuat saat mode Dipisah, lalu mode dikembalikan ke Dijurnal). Satu
 * transaksi per aset supaya satu kegagalan tidak membatalkan yang lain. Hanya
 * berjalan di mode JOURNALED (capitalizeAsset sendiri juga menolak di SEPARATE).
 */
export async function backfillCapitalization(pool: { connect: () => Promise<any> }): Promise<{ processed: number; capitalized: number; skipped: number; errors: number; reasons: string[] }> {
  const assets = (await getAll<ChurchAssetLite>('churchAssets')).filter(isEligibleForCapitalization);
  let capitalized = 0;
  let skipped = 0;
  let errors = 0;
  const reasons = new Set<string>();
  for (const asset of assets) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await capitalizeAsset(client, asset);
      if (result.skipped) {
        await client.query('ROLLBACK');
        // "sudah dikapitalisasi" = kondisi normal, bukan dilewati karena masalah.
        if (!result.alreadyDone) {
          skipped++;
          if (result.reason) reasons.add(result.reason);
        }
      } else {
        await client.query('COMMIT');
        capitalized++;
      }
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      errors++;
      logger.error('backfillCapitalization gagal untuk 1 aset', { assetId: asset.id, message: String(err) });
    } finally {
      client.release();
    }
  }
  return { processed: assets.length, capitalized, skipped, errors, reasons: [...reasons].slice(0, 5) };
}

export async function getCapitalizedAssetIds(pool: { connect: () => Promise<any> }): Promise<string[]> {
  const client = await pool.connect();
  try {
    const r = await client.query('SELECT asset_id FROM finance.asset_capitalization_log WHERE organization_id = $1', [FINANCE_ORG]);
    return r.rows.map((x: any) => x.asset_id as string);
  } finally {
    client.release();
  }
}

function missingFinanceSchema(err: any): boolean {
  return err?.code === '42P01'; // undefined_table: skema finance belum ada (mis. dev tanpa Finance)
}

/**
 * Cegah perubahan field yang menentukan jurnal pada aset yang SUDAH dikapitalisasi.
 * Mengembalikan pesan penolakan, atau null kalau boleh. Fail-open hanya bila skema
 * finance belum ada; error lain ikut ditolak supaya tidak diam-diam melonggarkan kunci.
 */
export async function findCapitalizedFieldChange(pool: { connect: () => Promise<any> }, assetId: string, incoming: Record<string, any>): Promise<string | null> {
  try {
    const stored = await getOne<any>('churchAssets', assetId);
    if (!stored) return null;
    const client = await pool.connect();
    let capitalized = false;
    try {
      const r = await client.query('SELECT 1 FROM finance.asset_capitalization_log WHERE organization_id = $1 AND asset_id = $2', [FINANCE_ORG, assetId]);
      capitalized = r.rows.length > 0;
    } finally {
      client.release();
    }
    if (!capitalized) return null;
    const changed: string[] = [];
    if (incoming.category !== undefined && incoming.category !== stored.category) changed.push('kategori');
    if (incoming.acquisitionDate !== undefined && String(incoming.acquisitionDate).slice(0, 10) !== String(stored.acquisitionDate).slice(0, 10)) changed.push('tanggal perolehan');
    if (incoming.acquisitionValue !== undefined && Number(incoming.acquisitionValue) !== Number(stored.acquisitionValue)) changed.push('nilai perolehan');
    if (incoming.usefulLifeYears !== undefined && Number(incoming.usefulLifeYears) !== Number(stored.usefulLifeYears)) changed.push('umur ekonomis');
    if (changed.length === 0) return null;
    return `Aset ini sudah dikapitalisasi ke Finance — ${changed.join(', ')} tidak dapat diubah. Kalau salah input, hapus aset lalu buat ulang.`;
  } catch (err) {
    if (missingFinanceSchema(err)) return null;
    logger.error('findCapitalizedFieldChange gagal', { assetId, message: String(err) });
    return 'Gagal memeriksa status kapitalisasi aset — coba lagi.';
  }
}

/**
 * Jurnal pelepasan sebelum record aset dihapus. Mengembalikan null kalau boleh lanjut
 * menghapus (aset tidak pernah dikapitalisasi, sudah dilepas, atau jurnal berhasil
 * diposting), atau pesan penolakan kalau penghapusan harus dibatalkan.
 */
export async function disposeAssetOnDelete(pool: { connect: () => Promise<any> }, assetId: string): Promise<string | null> {
  let client: any;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const capRes = await client.query(
      'SELECT amount FROM finance.asset_capitalization_log WHERE organization_id = $1 AND asset_id = $2 FOR UPDATE',
      [FINANCE_ORG, assetId]
    );
    if (capRes.rows.length === 0) { await client.query('ROLLBACK'); return null; }
    const disp = await client.query('SELECT 1 FROM finance.asset_disposal_log WHERE organization_id = $1 AND asset_id = $2', [FINANCE_ORG, assetId]);
    if (disp.rows.length > 0) { await client.query('ROLLBACK'); return null; }

    const asset = await getOne<ChurchAssetLite>('churchAssets', assetId);
    if (!asset) { await client.query('ROLLBACK'); return null; }
    const catKey = ASSET_CATEGORY_KEY[asset.category];
    const assetMap = catKey ? await resolveMap(client, `ASSET_${catKey}`) : null;
    const accumMap = catKey ? await resolveMap(client, `ACCUM_DEP_${catKey}`) : null;
    const equityMap = await resolveMap(client, 'EQUITY_CREDIT');
    if (!assetMap?.accountId || !accumMap?.accountId || !equityMap?.accountId) {
      await client.query('ROLLBACK');
      return 'Aset ini sudah dikapitalisasi ke Finance, tetapi Peta Akuntansi Aset belum lengkap sehingga jurnal pelepasan tidak dapat diposting — lengkapi di Finance > Master Data > Peta Akuntansi Aset, lalu coba hapus lagi.';
    }

    const cost = Number(capRes.rows[0].amount);
    const accRes = await client.query('SELECT COALESCE(SUM(amount),0) AS total FROM finance.asset_depreciation_log WHERE organization_id = $1 AND asset_id = $2', [FINANCE_ORG, assetId]);
    const accumulated = Math.round(Number(accRes.rows[0].total) * 100) / 100;
    const nbv = Math.round((cost - accumulated) * 100) / 100;
    if (nbv < 0) {
      await client.query('ROLLBACK');
      return 'Akumulasi penyusutan aset ini melebihi nilai yang dikapitalisasi — periksa jurnalnya secara manual sebelum menghapus aset.';
    }

    const lines: JournalLineInput[] = [];
    if (accumulated > 0) lines.push({ accountId: accumMap.accountId, debit: accumulated, credit: 0 });
    if (nbv > 0) lines.push({ accountId: equityMap.accountId, debit: nbv, credit: 0 });
    lines.push({ accountId: assetMap.accountId, debit: 0, credit: cost });

    const result = await createAndPostSystemJournal(client, {
      voucherTypeCode: 'BM',
      transactionDate: jakartaDateString(),
      description: `Pelepasan aset ${asset.assetCode} - ${asset.name} (dihapus dari Manajemen Aset)`,
      lines,
    });
    if (result.skipped) {
      await client.query('ROLLBACK');
      return `Jurnal pelepasan aset tidak dapat diposting ke Finance: ${result.reason}. Aset belum dihapus.`;
    }
    await client.query(
      `INSERT INTO finance.asset_disposal_log (organization_id, asset_id, transaction_id, journal_id, cost, accumulated, net_book_value)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [FINANCE_ORG, assetId, result.transactionId, result.journalId, cost, accumulated, nbv]
    );
    await client.query('COMMIT');
    await writeSystemAuditEntry({
      action: 'Pelepasan Aset Otomatis',
      entityType: 'FinanceAssetDisposal',
      entityId: assetId,
      entityName: `${asset.assetCode} - ${asset.name}`,
      details: `Aset dilepas dari Finance sebagai jurnal ${result.journalNumber}: nilai perolehan ${cost}, akumulasi penyusutan ${accumulated}, nilai buku ${nbv}.`,
      severity: 'sensitive',
    });
    return null;
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (missingFinanceSchema(err)) return null;
    logger.error('disposeAssetOnDelete gagal', { assetId, message: String(err) });
    return 'Gagal memposting jurnal pelepasan aset ke Finance — aset belum dihapus, coba lagi.';
  } finally {
    if (client) client.release();
  }
}

// Dipakai endpoint capitalize untuk mengambil ulang data aset yang sebenarnya
// dari `churchAssets` (bukan mempercayai body request) -- lihat catatan modul.
export async function getChurchAssetById(assetId: string): Promise<ChurchAssetLite | null> {
  return getOne<ChurchAssetLite>('churchAssets', assetId);
}
