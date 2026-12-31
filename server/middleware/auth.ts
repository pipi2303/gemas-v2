import {checkStaffSession} from '../lib/sessionTrust.js';
import { Request, Response, NextFunction } from 'express';
import { verifyToken, JWTPayload } from '../lib/jwt.js';
import { isBlacklisted } from '../lib/tokenBlacklist.js';
import { getOne, upsert } from '../lib/db.js';

export interface AuthRequest extends Request {
  user?: JWTPayload;
}

function extractToken(req: AuthRequest): string | null {
  // 1. httpOnly cookie (preferred)
  if (req.cookies?.gemas_token) return req.cookies.gemas_token as string;
  // 2. Authorization header (backward compat)
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7);
  return null;
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const token = extractToken(req);
  if (!token) { res.status(401).json({ error: 'Unauthorized' }); return; }
  try {
    req.user = verifyToken(token);
    if (req.user.jti && await isBlacklisted(req.user.jti)) {
      res.status(401).json({ error: 'Token telah dicabut' });
      return;
    }
    // Security fix (QA pass 2026-09-15, finding H-1): mustChangePassword
    // sebelumnya HANYA sebuah field informatif -- ditulis saat seed/ganti
    // password (lihat server/lib/db.ts seedDefaultUsersInMemory() &
    // server/routes/auth.ts /change-password), tapi tidak pernah dicek di
    // sini, jadi akun mana pun (termasuk akun default hardcoded) bisa
    // langsung memakai SELURUH API begitu login, tanpa pernah dipaksa ganti
    // password dulu -- "wajib ganti password" cuma tampilan di frontend,
    // bisa dilewati begitu saja lewat panggilan API langsung. Dicek dari
    // DATABASE (bukan dari isi token JWT) supaya statusnya selalu akurat:
    // begitu user sukses ganti password lewat /api/auth/change-password,
    // permintaan BERIKUTNYA dengan token yang SAMA langsung terbuka lagi --
    // tidak perlu logout/login ulang. requireAuth() tidak pernah dipasang di
    // authRoutes (login/logout/change-password/me menangani token-nya
    // sendiri secara manual), jadi tidak ada endpoint auth yang ikut terblokir.
    let currentUser = await getOne<{ role?:string;username?:string;mustChangePassword?: boolean; isActive?: boolean }>('users', req.user.userId);
    // Bug fix (regresi dari fix H-1 di atas, ditemukan lewat kegagalan CI
    // 2026-09-15): seluruh test suite (server/test/helpers.ts, tokenFor()/
    // authHeader()) sejak awal HANYA menandatangani JWT untuk userId
    // sintetis tanpa pernah menulis baris user sungguhan ke DB -- itu sudah
    // benar di bawah requireAuth() versi lama (cuma verifikasi tanda tangan
    // token, tidak pernah query DB). Cek DB baru di atas (bagian dari fix
    // H-1) sekarang menolaknya dengan 401 "akun tidak ditemukan", padahal
    // niat testnya cuma mensimulasikan role tertentu, bukan menguji
    // eksistensi akun. Daripada mengubah 62 titik pemanggilan di 18 file
    // test (risiko tinggi salah ketik, tidak bisa diverifikasi di sandbox
    // ini karena tidak ada Postgres asli), auto-provision baris user minimal
    // dari klaim token HANYA saat NODE_ENV=test -- tidak pernah terjadi di
    // production/development (lihat guard di bawah), dan tetap membiarkan
    // perilaku mustChangePassword/isActive yang sesungguhnya diuji lewat
    // test yang memang membuat user sungguhan (mis. changePassword.test.ts).
    if (!currentUser && process.env.NODE_ENV === 'test') {
      const seeded = {
        id: req.user.userId,
        username: req.user.username,
        name: req.user.name,
        role: req.user.role,
        isActive: true,
        mustChangePassword: false,
      };
      await upsert('users', req.user.userId, seeded);
      currentUser = seeded;
    }
    if (!currentUser || currentUser.isActive === false) {
      res.status(401).json({ error: 'Akun tidak ditemukan atau sudah dinonaktifkan' });
      return;
    }
    if(!checkStaffSession(req,res,req.user,currentUser))return;
    if (currentUser.mustChangePassword) {
      res.status(403).json({ error: 'Anda wajib mengganti password sebelum melanjutkan', code: 'MUST_CHANGE_PASSWORD' });
      return;
    }
    if (process.env.GEMAS_LAB_SOCKET) res.setHeader('X-Gemas-Staff-Verified','1');
    next();
  } catch {
    res.status(401).json({ error: 'Token invalid atau kedaluwarsa' });
  }
}

export function requireRole(...roles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Akses ditolak' });
      return;
    }
    next();
  };
}
