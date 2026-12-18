// ============================================================
// GEMAS v2 — Pengiriman kode OTP login jemaat (lewat EMAIL)
// ============================================================
// Penyedia dipilih lewat env OTP_PROVIDER:
//
//   disabled (default) -- login jemaat dimatikan; endpoint OTP menjawab 503.
//   smtp               -- email lewat server SMTP mana pun: Google Workspace /
//                         Gmail (pakai App Password), email domain gereja, atau
//                         layanan relay (Mailgun, SES, Brevo, dsb.).
//                           SMTP_HOST       mis. smtp.gmail.com
//                           SMTP_PORT       587 (STARTTLS, default) atau 465
//                           SMTP_SECURE     true untuk port 465
//                           SMTP_USER       akun pengirim
//                           SMTP_PASS       password / App Password
//                           OTP_EMAIL_FROM  mis. "GEMAS Bahtera Kasih <noreply@gerejaanda.org>"
//                                           (default: SMTP_USER)
//   console            -- kode hanya ditulis ke log server. Untuk pengembangan
//                         dan staging internal. Di NODE_ENV=production hanya
//                         jalan kalau OTP_ALLOW_CONSOLE=true.
//
// Di NODE_ENV=test, default-nya console dan kode terakhir disimpan di memori
// (lastOtpForTests) supaya test bisa login tanpa server email sungguhan.
// ============================================================
import nodemailer from 'nodemailer';
import { logger } from './logger.js';

export type OtpProvider = 'disabled' | 'smtp' | 'console';

const lastCodes = new Map<string, string>();

export function otpProvider(): OtpProvider {
  const raw = (process.env.OTP_PROVIDER || '').trim().toLowerCase();
  if (!raw) return process.env.NODE_ENV === 'test' ? 'console' : 'disabled';
  if (raw === 'smtp' || raw === 'console') return raw;
  return 'disabled';
}

/** null kalau siap dipakai; selain itu alasan kenapa login jemaat belum aktif. */
export function otpUnavailableReason(): string | null {
  const p = otpProvider();
  if (p === 'disabled') return 'Login jemaat belum diaktifkan (OTP_PROVIDER belum diatur).';
  if (p === 'smtp') {
    const missing = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'].filter(k => !process.env[k]);
    if (missing.length) return `Pengaturan email belum lengkap: ${missing.join(', ')}.`;
  }
  if (p === 'console' && process.env.NODE_ENV === 'production' && process.env.OTP_ALLOW_CONSOLE !== 'true') {
    return 'OTP_PROVIDER=console tidak diizinkan di production tanpa OTP_ALLOW_CONSOLE=true.';
  }
  return null;
}

function churchName() {
  return process.env.CHURCH_NAME || 'GEMAS';
}

export function otpEmail(code: string, minutes: number) {
  const church = churchName();
  const subject = `${code} adalah kode masuk Jemaat ${church}`;
  const text =
    `Syalom,\n\n` +
    `Kode masuk aplikasi Jemaat ${church}:\n\n    ${code}\n\n` +
    `Kode berlaku ${minutes} menit. Jangan berikan kode ini kepada siapa pun, termasuk pengurus gereja.\n\n` +
    `Jika Anda tidak sedang mencoba masuk, abaikan email ini.\n\n` +
    `-- ${church}`;
  const html =
    `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2933">` +
    `<p style="margin:0 0 16px">Syalom,</p>` +
    `<p style="margin:0 0 8px">Kode masuk aplikasi <b>Jemaat ${escapeHtml(church)}</b>:</p>` +
    `<p style="font-size:32px;letter-spacing:8px;font-weight:700;color:#144f6b;margin:16px 0;font-family:ui-monospace,Menlo,monospace">${code}</p>` +
    `<p style="margin:0 0 8px">Kode berlaku ${minutes} menit. <b>Jangan berikan kode ini kepada siapa pun</b>, termasuk pengurus gereja.</p>` +
    `<p style="margin:16px 0 0;color:#64748b;font-size:13px">Jika Anda tidak sedang mencoba masuk, abaikan email ini.</p>` +
    `</div>`;
  return { subject, text, html };
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

let transport: nodemailer.Transporter | null = null;
function smtp(): nodemailer.Transporter {
  if (!transport) {
    const port = parseInt(process.env.SMTP_PORT || '587', 10);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }
  return transport;
}

/** Kirim kode OTP ke alamat email. Melempar error kalau server email menolak. */
export async function sendOtp(email: string, code: string, minutes: number): Promise<void> {
  const provider = otpProvider();

  if (provider === 'console') {
    if (process.env.NODE_ENV === 'test') lastCodes.set(email, code);
    else logger.info('OTP (console provider)', { email, code });
    return;
  }

  if (provider === 'smtp') {
    const msg = otpEmail(code, minutes);
    await smtp().sendMail({
      from: process.env.OTP_EMAIL_FROM || process.env.SMTP_USER,
      to: email,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
    });
    return;
  }

  throw new Error('Login jemaat belum diaktifkan');
}

/** Kirim email generic (bukan OTP) via SMTP yang sama. Tidak melempar di console/disabled. */
export async function sendEmail(to: string, subject: string, text: string, html: string): Promise<boolean> {
  if (otpProvider() !== 'smtp') {
    logger.info('sendEmail (non-smtp)', { to, subject });
    return false;
  }
  try {
    await smtp().sendMail({ from: process.env.OTP_EMAIL_FROM || process.env.SMTP_USER, to, subject, text, html });
    return true;
  } catch (err) {
    logger.error('sendEmail gagal', { to, subject, error: String((err as any)?.message) });
    return false;
  }
}

/** Hanya untuk test: kode OTP terakhir yang "dikirim" ke email ini. */
export function lastOtpForTests(email: string): string | undefined {
  if (process.env.NODE_ENV !== 'test') return undefined;
  return lastCodes.get(email);
}
