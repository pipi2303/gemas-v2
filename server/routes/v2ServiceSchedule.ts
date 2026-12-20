import { Router, Response } from 'express';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { requireJemaat, PortalRequest } from './v2Portal.js';
import {
  upsertConfirmations, getConfirmationsBySchedule, getConfirmationsByMember,
  getConfirmationByToken, respondToConfirmation, findMemberByName,
} from '../lib/serviceScheduling.js';
import { sendEmail } from '../lib/otpSender.js';
import { getAll } from '../lib/db.js';
import { churchIdentity } from '../lib/churchConfig.js';
import { logger } from '../lib/logger.js';

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
}

function confirmEmail(opts: { name: string; church: string; title: string; date: string; time?: string; category: string; url: string }) {
  const subject = `[${opts.church}] Konfirmasi Jadwal Pelayanan – ${opts.title}`;
  const text = `Yth. ${opts.name},\n\nAnda dijadwalkan sebagai ${opts.category} pada:\n  ${opts.title}\n  ${opts.date}${opts.time ? ' pukul ' + opts.time : ''}\n\nMohon konfirmasi kehadiran Anda:\n${opts.url}\n\n-- ${opts.church}`;
  const html = `<div style="font-family:system-ui,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2933">
    <p>Yth. <b>${escapeHtml(opts.name)}</b>,</p>
    <p>Anda dijadwalkan sebagai <b>${escapeHtml(opts.category)}</b> pada:</p>
    <div style="background:#f0f7fb;border-left:4px solid #144f6b;padding:12px 16px;margin:16px 0;border-radius:4px">
      <b>${escapeHtml(opts.title)}</b><br>
      <span style="color:#475569">${escapeHtml(opts.date)}${opts.time ? ' · ' + escapeHtml(opts.time) : ''}</span>
    </div>
    <p>Mohon konfirmasi kehadiran Anda:</p>
    <div style="margin:20px 0;text-align:center">
      <a href="${opts.url}&action=confirmed" style="display:inline-block;background:#16a34a;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600;margin-right:8px">✓ Hadir</a>
      <a href="${opts.url}&action=declined" style="display:inline-block;background:#dc2626;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600">✗ Tidak Hadir</a>
    </div>
    <p style="font-size:13px;color:#64748b">Atau buka link ini: <a href="${opts.url}">${opts.url}</a></p>
    <p style="margin-top:24px;color:#64748b;font-size:13px">-- ${escapeHtml(opts.church)}</p>
  </div>`;
  return { subject, text, html };
}

// ── Admin (/api/v2/service-schedules) ────────────────────────────────────────
export const adminServiceScheduleRouter = Router();
adminServiceScheduleRouter.use(requireAuth);

/** Ambil status konfirmasi untuk satu jadwal. */
adminServiceScheduleRouter.get('/:scheduleId/confirmations', async (req: AuthRequest, res: Response) => {
  try {
    res.json(await getConfirmationsBySchedule(String(req.params.scheduleId)));
  } catch (err) {
    logger.error('GET service-schedule confirmations', { error: String(err) });
    res.status(500).json({ error: 'Gagal mengambil data konfirmasi' });
  }
});

/** Kirim undangan konfirmasi ke semua petugas di jadwal ini. */
adminServiceScheduleRouter.post('/:scheduleId/send-confirmations', async (req: AuthRequest, res: Response) => {
  const scheduleId = String(req.params.scheduleId);
  const { scheduleTitle, scheduleDate, scheduleTime, officers, clientOrigin } = req.body ?? {};

  if (!Array.isArray(officers) || officers.length === 0) {
    res.status(400).json({ error: 'Daftar petugas wajib diisi' }); return;
  }

  const origin = clientOrigin || process.env.CLIENT_ORIGIN?.split(',')[0]?.trim() || '';
  const church = churchIdentity().name;

  const results: { name: string; email: string | null; sent: boolean; memberId: string | null }[] = [];

  for (const { name, category } of officers as { name: string; category: string }[]) {
    const member = await findMemberByName(name).catch(() => null);
    const [conf] = await upsertConfirmations([{
      scheduleId, scheduleTitle: scheduleTitle || scheduleId,
      scheduleDate, scheduleTime,
      officerName: name, officerCategory: category,
      memberId: member?.id, memberEmail: member?.email ?? undefined,
    }]);

    let sent = false;
    if (member?.email) {
      const url = `${origin}/jemaat/?confirmToken=${conf.token}`;
      const msg = confirmEmail({ name: member.fullName || name, church, title: scheduleTitle || scheduleId, date: scheduleDate, time: scheduleTime, category, url });
      sent = await sendEmail(member.email, msg.subject, msg.text, msg.html);
    }
    results.push({ name, email: member?.email ?? null, sent, memberId: member?.id ?? null });
  }

  res.json({ ok: true, results });
});

// ── Jemaat portal (/api/v2/jemaat/my-schedules) ───────────────────────────────
export const jemaatScheduleRouter = Router();

jemaatScheduleRouter.get('/', requireJemaat, async (req: PortalRequest, res: Response) => {
  try {
    res.json(await getConfirmationsByMember(req.jemaat!.activeMemberId));
  } catch (err) {
    res.status(500).json({ error: 'Gagal mengambil jadwal' });
  }
});

// ── Token-based confirm (no auth) ─────────────────────────────────────────────
export const publicConfirmRouter = Router();

publicConfirmRouter.get('/:token', async (req, res: Response) => {
  const conf = await getConfirmationByToken(req.params.token).catch(() => null);
  if (!conf) { res.status(404).json({ error: 'Token tidak ditemukan atau sudah kedaluwarsa' }); return; }
  res.json({
    scheduleTitle: conf.schedule_title,
    scheduleDate: conf.schedule_date,
    scheduleTime: conf.schedule_time,
    officerName: conf.officer_name,
    officerCategory: conf.officer_category,
    status: conf.status,
    respondedAt: conf.responded_at,
  });
});

publicConfirmRouter.post('/:token', async (req, res: Response) => {
  const action = (req.body?.action as string) || '';
  if (action !== 'confirmed' && action !== 'declined') {
    res.status(400).json({ error: 'action harus "confirmed" atau "declined"' }); return;
  }
  try {
    const conf = await respondToConfirmation(req.params.token, action, req.body?.notes);
    if (!conf) { res.status(404).json({ error: 'Token tidak ditemukan' }); return; }
    res.json({ ok: true, status: conf.status });
  } catch (err) {
    res.status(500).json({ error: 'Gagal menyimpan konfirmasi' });
  }
});
