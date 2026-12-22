import { enabled } from './lib/featureAccess.js';
import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { hashPassword, isHashed } from './lib/passwordUtils.js';
import { getJwtSecret } from './lib/jwt.js';
import cron from 'node-cron';
import { initSchema, getPool, getAll, upsert, isUsingInMemoryStore } from './lib/db.js';
import { relExportRows } from './lib/jemaatStore.js';
import { moduleExportRows } from './lib/modules.js';
import { purgeJemaatAuthData } from './lib/jemaatAuth.js';
import { brandedManifest, brandedHtml, distFile } from './lib/branding.js';
import { resolveChurchName } from './routes/modules.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';
import { encryptData } from './routes/backup.js';
import { runAssetDepreciationJob } from './lib/financeAssetIntegration.js';
import { dumpFinanceSchema } from './lib/financeBackup.js';
import { getPendingReminders, markReminderSent } from './lib/serviceScheduling.js';
import { sendEmail } from './lib/otpSender.js';
import { churchIdentity } from './lib/churchConfig.js';

// ── Validate environment variables ───────────────────────────────────────────
function validateEnv() {
  const { DATABASE_URL, CLIENT_ORIGIN, NODE_ENV } = process.env;
  if (NODE_ENV === 'production' && !DATABASE_URL?.trim()) throw new Error('DATABASE_URL wajib di produksi');
  if (!DATABASE_URL) {
    logger.warn('DATABASE_URL is not set — running with in-memory storage fallback');
  }
  // Security fix: sebelumnya cuma warning lalu tetap jalan pakai kunci fallback
  // hardcoded, termasuk di production -- lihat catatan lengkap di
  // server/lib/jwt.ts getJwtSecret(). Di production, ini sekarang benar-benar
  // menghentikan startup server (fail-fast) alih-alih diam-diam berjalan
  // dengan kunci yang sudah publik.
  try {
    getJwtSecret();
  } catch (err) {
    logger.error(String(err instanceof Error ? err.message : err));
    process.exit(1);
  }
  // Security fix: CORS di server/app.ts dulu "izinkan semua origin" kalau
  // CLIENT_ORIGIN kosong -- aman untuk dev, tapi kalau lolos ke production (env
  // var lupa di-set) jadi celah CSRF/credential-leak karena credentials:true
  // aktif. Sekarang production WAJIB set CLIENT_ORIGIN, sama seperti JWT_SECRET,
  // sebagai lapis pertama (lapis kedua ada di server/app.ts sendiri).
  if (NODE_ENV === 'production' && !CLIENT_ORIGIN?.trim()) {
    logger.error(
      'CLIENT_ORIGIN wajib di-set saat NODE_ENV=production -- server menolak start ' +
      'karena tanpa ini middleware CORS akan mengizinkan origin apa pun mengakses API ' +
      '(termasuk request berkredensial), lihat server/app.ts.'
    );
    process.exit(1);
  }
}

// ── Migrate plaintext passwords to bcrypt on startup ─────────────────────────
async function migratePlaintextPasswords() {
  try {
    const users = await getAll<any>('users');
    const plain = users.filter((u: any) => u.password && !isHashed(String(u.password)));
    if (plain.length === 0) return;
    for (const user of plain) {
      await upsert('users', user.id, { ...user, password: await hashPassword(String(user.password)) });
    }
    logger.info(`Migrated ${plain.length} plaintext password(s) to bcrypt`);
  } catch (err) {
    logger.warn('Password migration notice', { message: String(err) });
  }
}

// ── Automated backup (JSON export ke disk) ────────────────────────────────────
import {restoreRevocations} from './lib/tokenBlacklist.js';
const workerSocket = process.env.GEMAS_LAB_SOCKET;
const BACKUP_DIR = workerSocket
  ? path.resolve('.gemas-local/backups', process.env.CHURCH_SLUG!)
  : path.resolve(process.cwd(), 'backups');

async function runBackup() {
  try {
    if (!fs.existsSync(BACKUP_DIR)) {
      fs.mkdirSync(BACKUP_DIR, { recursive: true });
    }

    const pool = getPool();
    const result = await pool.query<{ collection: string; id: string; data: string }>(
      'SELECT collection, id, data FROM gemas_store ORDER BY collection, updated_at ASC'
    );
    // GEMAS v2: anggota/keluarga/sektor ada di tabel relasional (jemaat.*) --
    // ikut dimasukkan supaya isi file backup tetap sama seperti di v1.
    if (!isUsingInMemoryStore()) result.rows.push(...await relExportRows(pool), ...await moduleExportRows(pool));

    const grouped: Record<string, unknown[]> = {};
    for (const row of result.rows) {
      if (!grouped[row.collection]) grouped[row.collection] = [];
      grouped[row.collection].push(JSON.parse(row.data));
    }
    if (grouped.users) {
      grouped.users = (grouped.users as any[]).map(({ password: _pw, ...u }) => u);
    }

    // Audit gap fix (2026-10-02, lihat audit "apalagi yang kurang"): backup
    // harian ini SEBELUMNYA hanya membaca gemas_store -- skema relasional
    // Finance Add-on (finance.* di Postgres: voucher/transaksi/jurnal/RKA/
    // dst) tidak pernah ikut ter-backup sama sekali, walau backup "berhasil"
    // setiap hari. dumpFinanceSchema() (server/lib/financeBackup.ts)
    // menambahkan seluruh isi schema finance secara dinamis (lihat komentar
    // besar di file itu kenapa daftar tabelnya tidak di-hardcode, dan kenapa
    // kolom bertipe DATE butuh penanganan khusus supaya tidak bergeser satu
    // hari saat nanti direstore).
    const financeSchema = await dumpFinanceSchema(pool);

    // Audit gap fix: backup manual (POST /api/backup/export, lihat backup.ts)
    // sudah dienkripsi AES-256-GCM lewat encryptData(), tapi backup harian
    // otomatis ini sebelumnya ditulis sebagai JSON POLOS ke disk -- berisi
    // seluruh data gereja (minus password user) tanpa proteksi apa pun kalau
    // disk/volume backup itu sendiri bocor atau diakses pihak tak berwenang.
    // Disamakan sekarang: pakai encryptData() yang sama (kunci diturunkan dari
    // JWT_SECRET yang sama), format & marker identik jadi tetap bisa direstore
    // lewat alur restore yang sudah ada (field `encrypted` di POST /api/backup/restore).
    const filename = `gemas-backup-${new Date().toISOString().slice(0, 10)}.enc.json`;
    const filePath = path.join(BACKUP_DIR, filename);
    const plaintext = JSON.stringify({ exportedAt: new Date().toISOString(), data: grouped, financeSchema });
    fs.writeFileSync(filePath, encryptData(plaintext));

    // Hapus backup lebih dari 7 hari (termasuk file lama format .json polos
    // dari sebelum fix ini, supaya tidak menumpuk selamanya di disk)
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith('gemas-backup-'))
      .sort();
    if (files.length > 7) {
      files.slice(0, files.length - 7).forEach(f => {
        try { fs.unlinkSync(path.join(BACKUP_DIR, f)); } catch {}
      });
    }

    logger.info('Automated backup completed', {
      file: filename,
      collections: Object.keys(grouped).length,
      financeTables: Object.keys(financeSchema).length,
    });
  } catch (err) {
    logger.warn('Automated backup skipped', { message: String(err) });
    if (workerSocket) throw err;
  }
}

async function startServer() {
  validateEnv();

  const app = createApp();
  const PORT = 3000;

  // ── Vite middleware (dev) / Static asset serving (prod) ───────────────────────
  const cspHeader = "default-src 'self' https: data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data: https:; style-src 'self' 'unsafe-inline' https:; worker-src 'self' blob: data:; img-src 'self' data: blob: https:; font-src 'self' data: https:; connect-src 'self' https: wss: ws: data: blob:;";

  app.use((_req, res, next) => {
    res.setHeader('Content-Security-Policy', cspHeader);
    next();
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        host: '0.0.0.0',
        port: PORT,
        headers: {
          'Content-Security-Policy': cspHeader,
        },
        hmr: {
          clientPort: 443,
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(workerSocket ? '.gemas-local/web' : 'dist');
    // Manifest & index.html disajikan dengan nama gereja deployment ini (lihat
    // server/lib/branding.ts), jadi express.static tidak boleh menyajikan
    // index.html/manifest mentahnya.
    const sendManifest = (kind: 'staff' | 'jemaat', rel: string[]) => async (_req: express.Request, res: express.Response) => {
      res.type('application/manifest+json').setHeader('Cache-Control', 'no-cache');
      res.send(brandedManifest(distFile(distPath, ...rel), kind, await resolveChurchName()));
    };
    const sendHtml = async (res: express.Response, kind: 'staff' | 'jemaat', rel: string[]) => {
      res.type('html').setHeader('Cache-Control', 'no-cache');
      res.send(brandedHtml(distFile(distPath, ...rel), kind, await resolveChurchName()));
    };
    app.get('/manifest.webmanifest', sendManifest('staff', ['manifest.webmanifest']));
    app.get('/jemaat/manifest.webmanifest', sendManifest('jemaat', ['jemaat', 'manifest.webmanifest']));
    app.use(express.static(distPath, { index: false }));
    // Aplikasi jemaat (build terpisah di dist/jemaat, lihat vite.jemaat.config.ts):
    // path apa pun di bawah /jemaat/ yang bukan file -> index.html aplikasi jemaat.
    app.use('/jemaat', (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') { next(); return; }
      if (path.extname(req.path)) { res.status(404).end(); return; } // file yang tidak ada
      void sendHtml(res, 'jemaat', ['jemaat', 'index.html']);
    });
    app.get('*all', (_req, res) => {
      void sendHtml(res, 'staff', ['index.html']);
    });
  }

  // ── Initialize database schema and background jobs ───────────────────────────
  await initSchema();
  if (workerSocket && isUsingInMemoryStore()) throw new Error('Database tenant tidak tersedia');
  await migratePlaintextPasswords();

  if (workerSocket) await restoreRevocations(getPool());
  const tasks = new Map<string, () => Promise<unknown>>();
  function schedule(name: string, expression: string, run: () => Promise<unknown>) {
    if (workerSocket) tasks.set(name,run);
    else cron.schedule(expression, async () => { await run(); }, { timezone: 'Asia/Jakarta' });
  }
  // Backup otomatis setiap hari jam 02:00 WIB
  schedule('backup','0 2 * * *',runBackup);

  // Penyusutan aset otomatis: tanggal 1 tiap bulan jam 03:00 WIB (lihat
  // server/lib/financeAssetIntegration.ts) -- catch-up semua bulan yang
  // "berhutang" per aset, idempotent lewat finance.asset_depreciation_log.
  // Sengaja dijadwalkan sesudah backup (02:00) supaya tidak tumpang tindih
  // beban I/O. Kegagalan per-aset dicatat & tidak menghentikan aset lain
  // (lihat runAssetDepreciationJob) -- tidak perlu try/catch tambahan di sini.
  // Retensi data login jemaat (OTP & sesi yang sudah berakhir) setiap hari
  // 02:30 WIB -- lihat purgeJemaatAuthData() di server/lib/jemaatAuth.ts.
  schedule('purge','30 2 * * *', async () => {
    if (!isUsingInMemoryStore()) logger.info('Retensi data login jemaat',await purgeJemaatAuthData(getPool()));
  });
  schedule('assets','0 3 1 * *', async () => {
    if (enabled('assets') && enabled('finance-ledger')) await runAssetDepreciationJob(getPool());
  });

  // Reminder H-1 jadwal pelayan — setiap hari pukul 09:00 WIB
  schedule('reminders','0 9 * * *', async () => {
    if (isUsingInMemoryStore()) return;
    if (!enabled('worship-schedules') || !enabled('portal')) return;
    const church = churchIdentity().name;
    const origin = process.env.CLIENT_ORIGIN?.split(',')[0]?.trim() || '';
    try {
      const reminders = await getPendingReminders();
      for (const r of reminders) {
        if (!r.member_email) continue;
        const url = `${origin}/jemaat/?confirmToken=${r.token}`;
        const subject = `[${church}] Pengingat: Besok Anda bertugas sebagai ${r.officer_category}`;
        const text = `Yth. ${r.officer_name},\n\nIni adalah pengingat bahwa besok Anda bertugas sebagai ${r.officer_category} pada:\n  ${r.schedule_title}\n  ${r.schedule_date}${r.schedule_time ? ' pukul ' + r.schedule_time : ''}\n\nKonfirmasi: ${url}\n\n-- ${church}`;
        const html = `<div style="font-family:system-ui,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px"><p>Yth. <b>${r.officer_name}</b>,</p><p>Pengingat: besok Anda bertugas sebagai <b>${r.officer_category}</b> pada <b>${r.schedule_title}</b> (${r.schedule_date}${r.schedule_time ? ' · ' + r.schedule_time : ''}).</p><p><a href="${url}">Konfirmasi kehadiran</a></p><p style="color:#64748b;font-size:13px">-- ${church}</p></div>`;
        const sent = await sendEmail(r.member_email, subject, text, html);
        if (sent) await markReminderSent(r.id);
      }
      if (reminders.length > 0) logger.info('Reminder jadwal pelayan terkirim', { count: reminders.length });
    } catch (err) {
      logger.error('Cron reminder jadwal pelayan gagal', { error: String((err as any)?.message) });
      if (workerSocket) throw err;
    }
  });
  if (workerSocket) process.on('message', async (msg: any) => {
    if (msg?.kind !== 'task' || !tasks.has(msg.task)) return;
    let ok = false;
    try { await tasks.get(msg.task)!(); ok = true; }
    catch { logger.error('Tugas worker gagal', { task: msg.task }); }
    if (process.connected) process.send?.({ kind:'task-result', id:msg.id, ok });
  });

  const server = workerSocket
    ? app.listen(workerSocket, () => process.send?.('ready'))
    : app.listen(PORT, '0.0.0.0', () => {
    logger.info(`GEMAS server running on http://0.0.0.0:${PORT}`, { port: PORT, env: process.env.NODE_ENV });
  });

  // ── Graceful shutdown ─────────────────────────────────────────────────────────
  function shutdown() {
    logger.info('Shutting down gracefully...');
    server.close(() => {
      getPool().end().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000);
  }

  if (workerSocket) {
    let lastCpu = process.cpuUsage();
    let lastTime = performance.now();
    const report = () => {
      const now = performance.now();
      const usage = process.cpuUsage();
      const elapsed = now - lastTime;
      const cpu = elapsed >= 1000 ? Math.round((usage.user + usage.system - lastCpu.user - lastCpu.system) / elapsed) / 10 : null;
      lastCpu = usage;
      lastTime = now;
      const db = getPool();
      if (process.connected) process.send?.({ rss: process.memoryUsage().rss, cpu,
        pool: { max: db.options.max, idle: db.idleCount, total: db.totalCount, waiting: db.waitingCount } });
    };
    setInterval(report, 15000).unref();
    process.on('message', msg => { if (msg === 'stats') report(); });
    process.on('disconnect', shutdown);
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

// ── Process-level error guards ────────────────────────────────────────────────
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', { reason: String(reason) });
});
process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { message: err.message });
});

startServer().catch(err => {
  logger.error('Failed to start server', { message: err.message });
  process.exit(1);
});
