import {selfServiceRouter} from './routes/selfService.js';
import { enforceFeatures } from './lib/featureAccess.js';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { getPool, isUsingInMemoryStore } from './lib/db.js';
import { logger } from './lib/logger.js';
import authRoutes from './routes/auth.js';
import dataRoutes from './routes/data.js';
import backupRoutes from './routes/backup.js';
import permissionsRoutes from './routes/permissions.js';
import adminRoutes from './routes/admin.js';
import financeMasterDataRoutes from './routes/financeMasterData.js';
import financeBudgetRoutes from './routes/financeBudget.js';
import financeTransactionRoutes from './routes/financeTransaction.js';
import financeLedgerRoutes from './routes/financeLedger.js';
import financeReconciliationRoutes from './routes/financeReconciliation.js';
import financePeriodClosingRoutes from './routes/financePeriodClosing.js';
import financeReportsRoutes from './routes/financeReports.js';
import financeDashboardRoutes from './routes/financeDashboard.js';
import financeAssetIntegrationRoutes from './routes/financeAssetIntegration.js';
import letterNumbersRoutes from './routes/letterNumbers.js';
import outgoingLettersRoutes from './routes/outgoingLetters.js';
import incomingLettersRoutes from './routes/incomingLetters.js';
import v2PortalRoutes, { requireJemaat } from './routes/v2Portal.js';
import { jemaatOfferingRouter, adminOfferingRouter, pushBroadcastRouter, qrisConfigRouter } from './routes/v2Offering.js';
import { adminServiceScheduleRouter, jemaatScheduleRouter, publicConfirmRouter } from './routes/v2ServiceSchedule.js';
import modulesRoutes, { configHandler } from './routes/modules.js';
import { mountStaffModuleRoutes, mountJemaatModuleRoutes } from './lib/modules.js';
import v2JemaatRoutes from './routes/v2Jemaat.js';

/** Express app tanpa app.listen()/cron — dipakai baik oleh server lokal/VPS (server/index.ts) maupun serverless function Vercel (api/server.ts). */
export function createApp() {
  const app = express();

  app.set('trust proxy', true);

  // CSP FIX -- sebelumnya contentSecurityPolicy: false (dimatikan total, browser
  // tidak dapat perlindungan XSS/injection sama sekali dari header ini). Diaktifkan
  // dengan policy yang disesuaikan kebutuhan nyata aplikasi ini (bukan default
  // helmet yang terlalu ketat untuk SPA React+Tailwind ini):
  // - style-src perlu 'unsafe-inline' karena banyak komponen pakai inline
  //   style={{...}} React (bukan <style> tag/CSS-in-JS terpisah) -- tanpa ini UI
  //   akan rusak luas. script-src TETAP ketat ('self' saja, tanpa unsafe-inline/eval)
  //   karena itu vektor XSS yang paling berbahaya.
  // - fonts.googleapis.com/fonts.gstatic.com diizinkan karena src/styles/fonts.css
  //   memang memuat Google Fonts (Cinzel/Inter/Playfair/Plus Jakarta Sans).
  // - img-src izinkan data:/blob: karena banyak fitur generate QR/preview PDF/upload
  //   gambar memakai data URI & blob URL di client.
  // - connect-src 'self' saja -- semua panggilan API app ini memang same-origin.
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));

  app.use(cookieParser());
  app.use(express.json({ limit: '10mb' }));

  const allowedOrigins = (process.env.CLIENT_ORIGIN || '')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean);

  // Security fix: sebelumnya allowedOrigins.length === 0 dianggap "izinkan semua
  // origin" -- niatnya cuma untuk kenyamanan dev lokal (lihat .env.example), tapi
  // kalau CLIENT_ORIGIN kosong/salah di production (mis. lupa di-set di Portainer),
  // server diam-diam menerima origin APAPUN selama credentials:true aktif -- celah
  // CSRF/credential-leak. Sekarang production WAJIB reject kalau allowedOrigins
  // kosong (server juga menolak start sama sekali lewat validateEnv() di
  // server/index.ts sebagai lapis pertama, defense-in-depth); perilaku "izinkan
  // semua" hanya tersisa di luar production (dev/test lokal), sama seperti pola
  // JWT_SECRET di server/lib/jwt.ts.
  const isProduction = process.env.NODE_ENV === 'production';

  app.use(cors({
    origin: (origin, cb) => {
      if (!origin || (allowedOrigins.length === 0 && !isProduction) || allowedOrigins.includes(origin)) {
        return cb(null, true);
      }
      cb(new Error('Not allowed by CORS'));
    },
    credentials: true,
  }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 1000,
    standardHeaders: true,
    legacyHeaders: false,
    validate: false,
    message: { error: 'Terlalu banyak request. Coba lagi sebentar.' },
    skip: (req) => req.path === '/auth/me' || req.path === '/health',
  });
  app.use('/api/', apiLimiter);

  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      logger.info('request', { method: req.method, path: req.path, ip: req.ip });
    }
    next();
  });

  app.get('/api/health', async (_req, res) => {
    // Security/reliability fix (QA pass 2026-09-15, finding H-2): sebelumnya
    // endpoint ini menyimpulkan status database HANYA dari berhasil/gagalnya
    // query 'SELECT 1' -- tapi mock query runner in-memory (lihat mockQuery()
    // di server/lib/db.ts) SENGAJA menjawab 'SELECT 1' dengan sukses (untuk
    // keperluan lain), jadi cabang catch di sini tidak pernah tercapai dan
    // endpoint SELALU melapor 'connected' walau sedang jalan di in-memory
    // fallback. Ini fatal karena .github/workflows/deploy.yml memakai endpoint
    // ini persis untuk memutuskan apakah deploy production sehat -- deploy
    // dengan PostgreSQL yang sama sekali tidak terjangkau tetap dilaporkan
    // sukses. Sekarang pakai isUsingInMemoryStore() -- flag internal yang
    // di-set langsung oleh getPool()/initSchema() saat gagal konek -- bukan
    // hasil tebakan dari perilaku query mock.
    try {
      await getPool().query('SELECT 1');
      if (isUsingInMemoryStore()) {
        res.status(503).json({ status: 'degraded', database: 'in-memory-fallback' });
        return;
      }
      res.json({ status: 'ok', database: 'connected' });
    } catch {
      res.status(503).json({ status: 'degraded', database: 'in-memory-fallback' });
    }
  });

  app.use('/api', enforceFeatures);
  app.use('/api/auth', authRoutes);
  if (process.env.GEMAS_LAB_SOCKET) app.use('/api/self-service', selfServiceRouter());
  app.use('/api/data', dataRoutes);
  app.use('/api/backup', backupRoutes);
  app.use('/api/permissions', permissionsRoutes);
  app.use('/api/admin', adminRoutes);
  // Bug fix (QA pass 2026-09-15, finding F-1): modul Finance (double-entry
  // ledger) bergantung pada skema relasional PostgreSQL asli (server/lib/
  // financeSchema.ts) yang TIDAK direplikasi oleh in-memory fallback store
  // (server/lib/financeInMemory.ts hanya seed data demo, bukan implementasi
  // penuh) -- lihat QA finding F-1: seluruh test Finance gagal saat fallback
  // aktif. Sebelumnya modul ini diam2 berjalan di atas fallback dan bisa
  // menghasilkan data keuangan yang salah/tidak konsisten tanpa peringatan.
  // Di production, tolak eksplisit dengan 503 selama fallback aktif --
  // lebih aman daripada silently wrong financial data.
  app.use('/api/v1/finance', (req: Request, res: Response, next: NextFunction) => {
    if (process.env.NODE_ENV === 'production' && isUsingInMemoryStore()) {
      res.status(503).json({
        error: 'Modul Finance tidak tersedia: database utama sedang tidak terhubung (mode fallback sementara). Hubungi administrator.',
        code: 'FINANCE_DB_UNAVAILABLE',
      });
      return;
    }
    next();
  });

  app.use('/api/v1/finance', financeMasterDataRoutes);
  app.use('/api/v1/finance/budgets', financeBudgetRoutes);
  app.use('/api/v1/finance/transactions', financeTransactionRoutes);
  app.use('/api/v1/finance/gl', financeLedgerRoutes);
  app.use('/api/v1/finance/reconciliation', financeReconciliationRoutes);
  app.use('/api/v1/finance/period-closing', financePeriodClosingRoutes);
  app.use('/api/v1/finance/reports', financeReportsRoutes);
  app.use('/api/v1/finance/dashboard', financeDashboardRoutes);
  app.use('/api/v1/finance/asset-integration', financeAssetIntegrationRoutes);
  app.use('/api/letters', letterNumbersRoutes);
  app.use('/api/outgoing-letters', outgoingLettersRoutes);
  app.use('/api/incoming-letters', incomingLettersRoutes);
  // GEMAS v2: portal jemaat (login OTP) HARUS dipasang sebelum router pengurus
  // /api/v2, karena router pengurus memasang requireAuth untuk semua path-nya.
  // Modul (modules/<id>/): konfigurasi publik, pengaturan Admin, rute tiap modul.
  app.get('/api/config', configHandler);
  app.use('/api/modules', modulesRoutes);
  mountStaffModuleRoutes(app);
  mountJemaatModuleRoutes(app, requireJemaat);
  app.use('/api/v2/jemaat', v2PortalRoutes);
  app.use('/api/v2/jemaat/offerings', jemaatOfferingRouter);
  app.use('/api/v2/jemaat/my-schedules', jemaatScheduleRouter);
  app.use('/api/v2/offerings', adminOfferingRouter);
  app.use('/api/v2/qris-config', qrisConfigRouter);
  app.use('/api/v2/service-schedules', adminServiceScheduleRouter);
  app.use('/api/v2/service-confirm', publicConfirmRouter);
  app.use('/api/v2/push/broadcast', pushBroadcastRouter);
  app.use('/api/v2', v2JemaatRoutes);

  // Tangani seluruh request /api yang belum ter-handle agar tidak pernah jatuh ke Vite SPA index.html (<!doctype html>)
  app.use('/api', (req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      error: {
        code: 'NOT_FOUND',
        message: `Endpoint API tidak ditemukan: ${req.method} ${req.originalUrl}`,
      },
    });
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    // Bug fix (QA pass 2026-09-15, finding F-3): body-parser (express.json())
    // melempar SyntaxError untuk JSON request body yang tidak valid. Sebelumnya
    // ini jatuh ke handler generik di bawah dan mengembalikan 500 (Internal
    // server error), padahal ini murni kesalahan input klien (400), bukan
    // kegagalan server.
    if (err instanceof SyntaxError && 'status' in err && (err as any).status === 400 && 'body' in err) {
      res.status(400).json({ error: 'Body request bukan JSON yang valid' });
      return;
    }
    logger.error('Unhandled error', { message: err.message });
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
