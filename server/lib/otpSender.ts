// ============================================================
// GEMAS v2 — Pengiriman kode OTP login jemaat
// ============================================================
// Penyedia dipilih lewat env OTP_PROVIDER:
//
//   disabled (default) -- login jemaat dimatikan; endpoint OTP menjawab 503.
//   fonnte             -- WhatsApp lewat Fonnte (FONNTE_TOKEN wajib).
//   webhook            -- POST JSON {phone, message} ke OTP_WEBHOOK_URL, dengan
//                         header Authorization: Bearer OTP_WEBHOOK_SECRET.
//                         Untuk gateway WA/SMS lain tanpa mengubah kode.
//   console            -- kode hanya ditulis ke log server. Untuk pengembangan
//                         dan staging internal. Di NODE_ENV=production hanya
//                         jalan kalau OTP_ALLOW_CONSOLE=true, supaya tidak
//                         pernah aktif di production tanpa disengaja.
//
// Di NODE_ENV=test, default-nya console dan kode terakhir disimpan di memori
// (lastOtpForTests) supaya test bisa login tanpa gateway sungguhan.
// ============================================================
import { logger } from './logger.js';

export type OtpProvider = 'disabled' | 'fonnte' | 'webhook' | 'console';

const lastCodes = new Map<string, string>();

export function otpProvider(): OtpProvider {
  const raw = (process.env.OTP_PROVIDER || '').trim().toLowerCase();
  if (!raw) return process.env.NODE_ENV === 'test' ? 'console' : 'disabled';
  if (raw === 'fonnte' || raw === 'webhook' || raw === 'console') return raw;
  return 'disabled';
}

/** null kalau siap dipakai; selain itu alasan kenapa login jemaat belum aktif. */
export function otpUnavailableReason(): string | null {
  const p = otpProvider();
  if (p === 'disabled') return 'Login jemaat belum diaktifkan (OTP_PROVIDER belum diatur).';
  if (p === 'fonnte' && !process.env.FONNTE_TOKEN) return 'FONNTE_TOKEN belum diatur.';
  if (p === 'webhook' && !process.env.OTP_WEBHOOK_URL) return 'OTP_WEBHOOK_URL belum diatur.';
  if (p === 'console' && process.env.NODE_ENV === 'production' && process.env.OTP_ALLOW_CONSOLE !== 'true') {
    return 'OTP_PROVIDER=console tidak diizinkan di production tanpa OTP_ALLOW_CONSOLE=true.';
  }
  return null;
}

export function otpMessage(code: string, minutes: number): string {
  const church = process.env.CHURCH_NAME || 'GEMAS';
  return `Kode masuk ${church}: ${code}\nBerlaku ${minutes} menit. Jangan berikan kode ini kepada siapa pun, termasuk pengurus gereja.`;
}

/** Kirim pesan OTP. Melempar error kalau penyedia menolak. */
export async function sendOtp(phoneNorm: string, code: string, minutes: number): Promise<void> {
  const provider = otpProvider();
  const message = otpMessage(code, minutes);

  if (provider === 'console') {
    if (process.env.NODE_ENV === 'test') lastCodes.set(phoneNorm, code);
    else logger.info('OTP (console provider)', { phone: phoneNorm, code });
    return;
  }

  if (provider === 'fonnte') {
    const res = await fetch('https://api.fonnte.com/send', {
      method: 'POST',
      headers: { Authorization: String(process.env.FONNTE_TOKEN) },
      body: new URLSearchParams({ target: phoneNorm, message, countryCode: '62' }),
      signal: AbortSignal.timeout(10_000),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok || body?.status === false) {
      throw new Error(`Fonnte menolak pengiriman: ${body?.reason || res.status}`);
    }
    return;
  }

  if (provider === 'webhook') {
    const res = await fetch(String(process.env.OTP_WEBHOOK_URL), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.OTP_WEBHOOK_SECRET ? { Authorization: `Bearer ${process.env.OTP_WEBHOOK_SECRET}` } : {}),
      },
      body: JSON.stringify({ phone: phoneNorm, message }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Webhook OTP menjawab ${res.status}`);
    return;
  }

  throw new Error('Login jemaat belum diaktifkan');
}

/** Hanya untuk test: kode OTP terakhir yang "dikirim" ke nomor ini. */
export function lastOtpForTests(phoneNorm: string): string | undefined {
  if (process.env.NODE_ENV !== 'test') return undefined;
  return lastCodes.get(phoneNorm);
}
