import {requireAuth,type AuthRequest} from '../middleware/auth.js';
import {registerSession,listSessions,revokeSession} from '../lib/deviceSessions.js';
import {sessionClaims,checkStaffSession} from '../lib/sessionTrust.js';
import {staffEmail} from '../lib/staffEmail.js';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { getAll, getPool, upsert } from '../lib/db.js';
import { credentialVersion, signToken, verifyToken } from '../lib/jwt.js';
import { logger } from '../lib/logger.js';
import { hashPassword, verifyPassword } from '../lib/passwordUtils.js';
import { blacklistToken, isBlacklisted } from '../lib/tokenBlacklist.js';

const COOKIE_NAME = 'gemas_token';
const COOKIE_MAX_AGE = 8 * 60 * 60 * 1000;

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: COOKIE_MAX_AGE,
  };
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator:req=>JSON.stringify([req.get('x-gemas-network')&&process.env.GEMAS_LAB_SOCKET?req.get('x-gemas-network'):req.ip,
    req.path,typeof req.body?.username==='string'?req.body.username.trim().toLowerCase().slice(0,160):'']),
  skipSuccessfulRequests:true,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  message: { error: 'Terlalu banyak percobaan login. Coba lagi dalam 15 menit.' },
});

const router = Router();

const proof={challenge:z.string().regex(/^[a-f0-9]{64}$/).optional(),code:z.string().regex(/^\d{6}$/).optional()};
const LoginSchema = z.object({
  ...proof,
  username: z.string().min(1),
  password: z.string().min(1),
});

router.post('/login', loginLimiter, async (req: Request, res: Response) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Input tidak valid' }); return; }

  const { username, password } = parsed.data;

  try {
    const users = await getAll<any>('users');
    const cleanUsername = username.trim().toLowerCase();
    const user = users.find((u: any) => u.username?.toLowerCase() === cleanUsername && u.isActive !== false);

    if (!user || (process.env.GEMAS_LAB_SOCKET && req.get('x-gemas-expired')==='1' && user.role!=='Admin') || (process.env.GEMAS_LAB_SOCKET && req.get('x-gemas-sso-required')==='1' && user.role!=='Admin')) { res.status(401).json({ error: 'Username atau password salah' }); return; }

    const { valid, needsUpgrade } = await verifyPassword(password, user.password);

    if (!valid) {
      if(!await staffEmail(res,user,{action:'failed'}))return;
      res.status(401).json({ error: 'Username atau password salah' }); return; }

    // Auto-upgrade plaintext ke bcrypt
    if (needsUpgrade) {
      user.password=await hashPassword(password);
      await upsert('users',user.id,user);
    }

    const {challenge,code}=parsed.data;
    if(await staffEmail(res,user,{...sessionClaims(req,'password',user.password),version:credentialVersion(user.password),challenge,code}))await issueSession(req,res,user,'password');
  } catch (err) {
    logger.error('Login error', { message: String(err) });
    res.status(500).json({ error: 'Server error' });
  }
});

async function issueSession(req:Request,res:Response,user:any,method:string){

    const token = signToken({
      ...sessionClaims(req,method,user.password),
      userId: user.id, username: user.username,
      role: user.role, name: user.name || user.fullName || user.username,
    });

    res.cookie(COOKIE_NAME, token, cookieOptions());
    try{await registerSession(req,res,token);}
    catch{res.removeHeader('Set-Cookie');throw Error('Pencatatan sesi gagal');}
    if(process.env.GEMAS_LAB_SOCKET)res.set('X-Gemas-Session-Issued','1');
    const { password: _pw, ...safeUser } = user;
    logger.info('User logged in', { username: user.username, role: user.role });
    res.set('Cache-Control','no-store');
    res.json(process.env.GEMAS_LAB_SOCKET ? { user: safeUser } : { token, user: safeUser });
}

router.post('/sso/finish',loginLimiter,async(req:Request,res:Response)=>{
  const encoded=req.get('x-gemas-sso-user');
  if(!process.env.GEMAS_LAB_SOCKET || !encoded){
    res.status(401).json({error:'Tiket SSO tidak berlaku.'});return;
  }
  const id=Buffer.from(encoded,'base64url').toString();
  const user=(await getAll<any>('users')).find(u=>u.id===id&&u.isActive!==false);
  if(!user||user.mustChangePassword){
    res.status(403).json({error:'Hubungi admin untuk mengaktifkan akun atau menyelesaikan penggantian kata sandi.'});return;
  }
  res.set('Cache-Control','no-store');
  if(await staffEmail(res,user,{method:'sso'}))await issueSession(req,res,user,'sso');
});

const AdminOtpSchema=z.object({
  action:z.enum(['status','enable','disable']),email:z.string().trim().email().max(160).optional(),
  currentPassword:z.string().min(1).max(256).optional(),...proof
}).strict();

router.post('/admin-otp',loginLimiter,async(req:Request,res:Response)=>{
  if(!process.env.GEMAS_LAB_SOCKET)return res.sendStatus(404);
  const input=AdminOtpSchema.safeParse(req.body);
  if(!input.success)return res.status(400).json({error:'Periksa email dan kode.'});
  const token=req.cookies?.[COOKIE_NAME];
  if(!token)return res.sendStatus(401);
  try{
    const payload=verifyToken(token);
    if(payload.jti&&await isBlacklisted(payload.jti))return res.sendStatus(401);
    const user=(await getAll<any>('users')).find(u=>u.id===payload.userId&&u.isActive!==false);
    if(!user||user.mustChangePassword)return res.sendStatus(403);
    if(!checkStaffSession(req,res,payload,user))return;
    const {action,email,currentPassword,challenge,code}=input.data;
    if(action!=='status'&&(!currentPassword||!(await verifyPassword(currentPassword,user.password)).valid)){
      return res.status(400).json({error:'Kata sandi salah.'});
    }
    await staffEmail(res,user,{action,email,challenge,code,version:credentialVersion(user.password),
      browser:payload.browser,epoch:payload.epoch});
  }catch{return res.sendStatus(401);}
});

router.post('/email-otp',(_req,res)=>{
  res.status(410).json({error:'Gunakan halaman login untuk verifikasi OTP Admin.'});
});

router.post('/logout', async (req: Request, res: Response) => {
  const token = req.cookies?.gemas_token || req.headers.authorization?.slice(7);
  if (token) {
    try {
      const payload = verifyToken(token);
      if (payload.jti) {
        try { await blacklistToken(payload.jti); }
        catch { res.status(503).json({error:'Pencabutan sesi gagal. Coba lagi.'}); return; }
      }
    } catch { /* token already invalid, ignore */ }
  }
  res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict' });
  res.json({ ok: true });
});

// Audit gap fix: sebelumnya TIDAK ADA cara bagi user untuk mengganti password
// sendiri lewat aplikasi sama sekali -- satu-satunya jalan adalah Admin reset
// manual lewat menu User Management. Ini jadi krusial karena 16 user awal semua
// di-seed dengan password default pola "Nama123" (lihat scripts/seed-users-pg.mjs
// & seedDefaultUsersInMemory di server/lib/db.ts, field mustChangePassword: true)
// -- tanpa endpoint ini, password default itu tidak akan pernah benar-benar
// diganti oleh staf yang bersangkutan.
const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'Password baru minimal 8 karakter'),
});

router.put('/change-password', async (req: Request, res: Response) => {
  const token = req.cookies?.[COOKIE_NAME] || req.headers.authorization?.slice(7);
  if (!token) { res.status(401).json({ error: 'Unauthorized' }); return; }

  const parsed = ChangePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid' });
    return;
  }
  const { currentPassword, newPassword } = parsed.data;

  try {
    const payload = verifyToken(token);
    if(payload.jti && await isBlacklisted(payload.jti)){ res.status(401).json({error:'Token telah dicabut'}); return; }
    const users = await getAll<any>('users');
    const user = users.find((u: any) => u.id === payload.userId && u.isActive !== false);
    if (!user) { res.status(401).json({ error: 'User tidak ditemukan' }); return; }
    if(!checkStaffSession(req,res,payload,user))return;

    // PENTING: 400, BUKAN 401 -- apiClient.ts men-treat semua respons 401 sebagai
    // sesi berakhir dan otomatis clearToken()/logout paksa (lihat request() di
    // src/lib/apiClient.ts). Salah ketik password saat ini bukan kegagalan sesi,
    // jadi harus tetap 400 supaya user tidak ter-logout diam-diam saat salah ketik.
    if(process.env.GEMAS_LAB_SOCKET&&req.get('x-gemas-expired')==='1'&&(user.role!=='Admin'||!user.mustChangePassword))return res.sendStatus(403);
    const { valid } = await verifyPassword(currentPassword, user.password);
    if (!valid) { res.status(400).json({ error: 'Password saat ini salah' }); return; }

    const password = await hashPassword(newPassword);
    if (!process.env.GEMAS_LAB_SOCKET) {
      await upsert('users', user.id, { ...user, password, mustChangePassword: false });
    } else {
      const changed = await getPool().query(
        `UPDATE gemas_store SET data=(data::jsonb || $1::jsonb)::text,updated_at=now()
         WHERE collection='users' AND id=$2 AND data::jsonb->>'password'=$3
           AND coalesce(data::jsonb->>'isActive','true')='true'`,
        [JSON.stringify({password,mustChangePassword:false}),user.id,user.password]);
      if (!changed.rowCount) { res.status(409).json({error:'Akun berubah. Masuk kembali.'}); return; }

      // Preserve original login time. Tokens held by other devices now fail validation.
      const renewed = signToken({
        ...sessionClaims(req,payload.method || 'password',password), iat:payload.iat,
        userId:user.id, username:user.username, role:user.role, name:payload.name,
      });
      res.cookie(COOKIE_NAME,renewed,cookieOptions());
      try{await registerSession(req,res,renewed);}
      catch{res.removeHeader('Set-Cookie');throw Error('Pencatatan sesi gagal');}
      res.set('Cache-Control','no-store');
    }

    logger.info('User changed own password', { username: user.username });
    res.json({ ok: true });
  } catch {
    res.status(401).json({ error: 'Token invalid' });
  }
});

router.get('/me', async (req: Request, res: Response) => {
  const token = req.cookies?.[COOKIE_NAME] || req.headers.authorization?.slice(7);
  if (!token) { res.status(401).json({ error: 'Unauthorized' }); return; }
  try {
    const payload = verifyToken(token);
    if(payload.jti && await isBlacklisted(payload.jti)){ res.status(401).json({error:'Token telah dicabut'}); return; }
    const users = await getAll<any>('users');
    const user = users.find((u: any) => u.id === payload.userId && u.isActive !== false);
    if (!user) { res.status(401).json({ error: 'User tidak ditemukan' }); return; }
    if(!checkStaffSession(req,res,payload,user))return;
    const { password: _pw, ...safeUser } = user;
    res.json({ user: safeUser });
  } catch {
    res.status(401).json({ error: 'Token invalid' });
  }
});

if(process.env.GEMAS_LAB_SOCKET){
  router.get('/sessions',requireAuth,async(req:AuthRequest,res)=>{
    res.set('Cache-Control','no-store');
    res.json(await listSessions(req.user!,Number(req.get('x-gemas-minutes'))));
  });
  router.post('/sessions/revoke',requireAuth,async(req:AuthRequest,res)=>{
    const id=z.string().uuid().safeParse(req.body?.id);
    if(!id.success)return res.sendStatus(400);
    if(!await revokeSession(req.user!,id.data,Number(req.get('x-gemas-minutes'))))
      return res.status(404).json({error:'Sesi lain tidak ditemukan atau sudah berakhir.'});
    res.json({ok:true});
  });
}

export default router;
