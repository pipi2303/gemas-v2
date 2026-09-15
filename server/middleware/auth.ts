import { Request, Response, NextFunction } from 'express';
import { verifyToken, JWTPayload } from '../lib/jwt.js';
import { isBlacklisted } from '../lib/tokenBlacklist.js';
import { getOne } from '../lib/db.js';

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
    if (req.user.jti && isBlacklisted(req.user.jti)) {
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
    const currentUser = await getOne<{ mustChangePassword?: boolean; isActive?: boolean }>('users', req.user.userId);
    if (!currentUser || currentUser.isActive === false) {
      res.status(401).json({ error: 'Akun tidak ditemukan atau sudah dinonaktifkan' });
      return;
    }
    if (currentUser.mustChangePassword) {
      res.status(403).json({ error: 'Anda wajib mengganti password sebelum melanjutkan', code: 'MUST_CHANGE_PASSWORD' });
      return;
    }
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
