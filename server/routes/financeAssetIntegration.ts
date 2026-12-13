// ============================================================
// FINANCE ADD-ON MODULE — Integrasi Akuntansi Aset: endpoint HTTP
// ============================================================
// POST /capitalize dipanggil otomatis oleh AppContext.tsx tepat setelah
// addChurchAsset() berhasil (fire-and-forget, kegagalan di sini TIDAK
// pernah membatalkan pembuatan aset itu sendiri -- lihat catatan panjang di
// financeAssetIntegration.ts). Sengaja HANYA requireAuth (BUKAN
// requireFinancePermission) -- pengguna yang membuat aset baru lewat modul
// Manajemen Aset umumnya tidak (dan tidak perlu) punya izin submenu Finance
// apa pun; jurnal yang dihasilkan selalu tercatat atas nama 'system', bukan
// atas nama pengguna pemanggil. Untuk mencegah endpoint ini disalahgunakan
// menyuntik jurnal dengan nilai sembarang, SEMUA angka finansial diambil
// ulang dari record ChurchAsset yang benar-benar tersimpan (getChurchAssetById)
// -- body request hanya perlu mengirim assetId.
//
// POST /run-depreciation adalah pemicu manual (selain cron bulanan di
// server/index.ts) -- dipakai untuk verifikasi/uji dan supaya bendahara bisa
// menjalankan penyusutan kapan pun tanpa menunggu jadwal cron. Digerbangi ke
// submenu Tutup Buku (finance-period-closing) karena secara konsep serupa:
// operasi administratif periodik, bukan alur kerja transaksi harian.
// ============================================================

import { Router, Response } from 'express';
import { getPool } from '../lib/db.js';
import { requireRealDb } from '../lib/financeCrud.js';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { requirePermission } from '../middleware/checkPermission.js';
import { requireFinancePermission as requireFinancePermissionBase } from '../middleware/checkFinancePermission.js';
import { recordFinanceAudit } from '../lib/financeAudit.js';
import {
  capitalizeAsset, getChurchAssetById, runAssetDepreciationJob,
  jakartaDateString, getAssetAccountingMode, setAssetAccountingMode, getAssetAccountingStatus, backfillCapitalization, getCapitalizedAssetIds,
} from '../lib/financeAssetIntegration.js';
import { logger } from '../lib/logger.js';

const requireFinancePermission = (action?: string) => requireFinancePermissionBase(action, 'finance-period-closing');

// Pengaturan mode & backfill dikunci ke submenu Master Data (tempat kartu
// pengaturannya tampil), terpisah dari alias Tutup Buku di atas.
const requireSettingsPermission = (action?: string) => requireFinancePermissionBase(action, 'finance-master-data');

const router = Router();

// GET /settings: hanya requireAuth -- modul Manajemen Aset (yang penggunanya
// belum tentu punya izin Finance) membacanya untuk menampilkan keterangan
// integrasi yang benar. Isinya bukan data sensitif (mode + hitungan aset).
router.get('/settings', requireAuth, requireRealDb, async (_req: AuthRequest, res: Response) => {
  try {
    res.json({ success: true, data: await getAssetAccountingStatus(getPool()) });
  } catch (err) {
    logger.error('GET asset-integration/settings', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal membaca pengaturan integrasi aset' } });
  }
});

// Daftar id aset yang sudah dikapitalisasi: dipakai UI Manajemen Aset untuk
// mengunci field jurnal di form edit dan menyesuaikan teks konfirmasi hapus.
router.get('/capitalized-ids', requireAuth, requireRealDb, async (_req: AuthRequest, res: Response) => {
  try {
    res.json({ success: true, data: await getCapitalizedAssetIds(getPool()) });
  } catch (err) {
    logger.error('GET asset-integration/capitalized-ids', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal membaca daftar aset terkapitalisasi' } });
  }
});

router.put('/settings', requireAuth, requireRealDb, requireSettingsPermission('edit'), async (req: AuthRequest, res: Response) => {
  const mode = req.body?.mode;
  if (mode !== 'JOURNALED' && mode !== 'SEPARATE') {
    res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: "mode harus 'JOURNALED' atau 'SEPARATE'" } });
    return;
  }
  const pool = getPool();
  try {
    const client = await pool.connect();
    try {
      const before = await getAssetAccountingMode(client);
      if (before !== mode) {
        await setAssetAccountingMode(client, mode, req.user?.username || req.user?.userId || 'unknown');
        await recordFinanceAudit(
          req,
          'Ubah Mode Integrasi Aset',
          'FinanceAssetAccountingSettings',
          'asset-accounting-mode',
          'Mode Integrasi Aset',
          `Mode integrasi aset diubah dari ${before} ke ${mode}. Jurnal yang sudah terposting tidak berubah.`,
          'sensitive'
        );
      }
    } finally {
      client.release();
    }
    res.json({ success: true, data: await getAssetAccountingStatus(pool) });
  } catch (err) {
    logger.error('PUT asset-integration/settings', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal menyimpan pengaturan integrasi aset' } });
  }
});

router.post('/backfill-capitalization', requireAuth, requireRealDb, requireSettingsPermission('edit'), async (req: AuthRequest, res: Response) => {
  try {
    const pool = getPool();
    const client = await pool.connect();
    let mode;
    try { mode = await getAssetAccountingMode(client); } finally { client.release(); }
    if (mode === 'SEPARATE') {
      res.status(409).json({ success: false, error: { code: 'MODE_SEPARATE', message: 'Mode integrasi aset sedang Dipisah — ubah ke Dijurnal dulu sebelum mengkapitalisasi aset.' } });
      return;
    }
    const result = await backfillCapitalization(pool);
    await recordFinanceAudit(
      req,
      'Kapitalisasi Aset Massal',
      'FinanceAssetCapitalization',
      jakartaDateString(),
      'Kapitalisasi aset yang belum tercatat',
      `${result.capitalized} aset dikapitalisasi, ${result.skipped} dilewati, ${result.errors} error, dari ${result.processed} aset layak.`,
      'sensitive'
    );
    res.json({ success: true, data: result });
  } catch (err) {
    logger.error('POST asset-integration/backfill-capitalization', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal mengkapitalisasi aset' } });
  }
});

// Security fix (Des 2026): sebelumnya cukup requireAuth -- role apa pun (mis.
// Operator, yang tidak punya akses Manajemen Aset sama sekali) bisa memicu jurnal
// kapitalisasi aset ke Buku Besar. Satu-satunya pemanggil sah adalah
// addChurchAsset() di AppContext.tsx, sesaat setelah menambah aset, jadi syaratnya
// sama: izin `create` pada churchAssets (halaman Manajemen Aset).
router.post('/capitalize', requireAuth, requireRealDb, requirePermission('churchAssets'), async (req: AuthRequest, res: Response) => {
  const { assetId } = req.body || {};
  if (!assetId) {
    res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'assetId wajib diisi' } });
    return;
  }
  // AppContext.tsx memanggil endpoint ini fire-and-forget SEGERA setelah
  // apiSave('churchAssets', ...) -- juga fire-and-forget -- jadi PUT
  // /api/data/churchAssets/:id yang menyimpan aset itu sendiri BELUM TENTU
  // sudah commit ke DB saat request ini tiba (race antar 2 request HTTP
  // independen dari browser yang sama). Retry pendek beberapa kali alih-alih
  // langsung 404 di percobaan pertama -- jauh lebih murah/aman daripada
  // mengubah addChurchAsset() jadi async (breaking change ke banyak
  // call site yang mengandalkan return value sinkron) atau mempercayai data
  // aset dari body request (lihat catatan keamanan di komentar modul ini).
  let asset = await getChurchAssetById(assetId);
  for (let attempt = 0; !asset && attempt < 3; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 300));
    asset = await getChurchAssetById(assetId);
  }
  if (!asset) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Aset tidak ditemukan' } });
    return;
  }
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await capitalizeAsset(client, asset);
    if (result.skipped) {
      await client.query('ROLLBACK');
      // "sudah dikapitalisasi" & sejenis BUKAN error bagi pemanggil (AppContext) --
      // 200 dengan skipped:true supaya frontend tidak menampilkan pesan error ke user.
      res.json({ success: true, data: { skipped: true, reason: result.reason } });
      return;
    }
    await client.query('COMMIT');
    logger.info('Aset dikapitalisasi ke Finance Add-on', { assetId, journalNumber: result.journalNumber });
    await recordFinanceAudit(
      req,
      'Kapitalisasi Otomatis',
      'FinanceAssetCapitalization',
      assetId,
      `${asset.assetCode} - ${asset.name}`,
      `Aset ${asset.assetCode} dikapitalisasi otomatis sebagai jurnal ${result.journalNumber} (${result.voucherNumber})`,
      'normal'
    );
    res.json({ success: true, data: { skipped: false, journalNumber: result.journalNumber, voucherNumber: result.voucherNumber } });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('POST asset-integration/capitalize', { assetId, message: String(err) });
    // Tetap 200 (bukan 500) -- kegagalan integrasi finance tidak boleh membuat
    // frontend (yang sudah terlanjur berhasil membuat asetnya) menampilkan error.
    res.json({ success: true, data: { skipped: true, reason: 'Gagal memposting jurnal kapitalisasi — dicatat untuk ditinjau ulang' } });
  } finally {
    client.release();
  }
});

router.post('/run-depreciation', requireAuth, requireRealDb, requireFinancePermission('edit'), async (req: AuthRequest, res: Response) => {
  try {
    const pool = getPool();
    const result = await runAssetDepreciationJob(pool);
    logger.info('Penyusutan aset dijalankan manual', { user: req.user?.username, ...result });
    await recordFinanceAudit(
      req,
      'Jalankan Penyusutan Manual',
      'FinanceAssetDepreciation',
      jakartaDateString(),
      `Run manual ${jakartaDateString()}`,
      `${result.posted} jurnal penyusutan diposting, ${result.skipped} dilewati, ${result.errors} error, dari ${result.processed} aset.`,
      'sensitive'
    );
    res.json({ success: true, data: result });
  } catch (err) {
    logger.error('POST asset-integration/run-depreciation', { message: String(err) });
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Gagal menjalankan penyusutan aset' } });
  }
});

export default router;
