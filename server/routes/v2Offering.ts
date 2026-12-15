import { Router, Response } from 'express';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { requireJemaat, PortalRequest } from './v2Portal.js';
import { submitOffering, getOfferingsByMember, listOfferings, updateOfferingStatus } from '../lib/jemaatOffering.js';
import { qrisUrl } from '../lib/churchConfig.js';
import { logger } from '../lib/logger.js';

const JENIS = ['Mingguan', 'Syukur', 'Persepuluhan', 'Pembangunan', 'Diakonia', 'Lainnya'] as const;
const MAX_BUKTI_BYTES = 3 * 1024 * 1024; // 3 MB base64

// ── Jemaat portal (/api/v2/jemaat/offerings) ─────────────────────────────────
export const jemaatOfferingRouter = Router();

jemaatOfferingRouter.get('/config', requireJemaat, (_req: PortalRequest, res: Response) => {
  res.json({ qrisUrl: qrisUrl(), jenis: JENIS });
});

jemaatOfferingRouter.get('/', requireJemaat, async (req: PortalRequest, res: Response) => {
  try {
    const list = await getOfferingsByMember(req.jemaat!.activeMemberId);
    res.json(list);
  } catch (err) {
    logger.error('GET jemaat/offerings', { error: String(err) });
    res.status(500).json({ error: 'Gagal mengambil riwayat persembahan' });
  }
});

jemaatOfferingRouter.post('/', requireJemaat, async (req: PortalRequest, res: Response) => {
  const { jenis, nominal, catatan, bukti } = req.body ?? {};
  if (!jenis || !JENIS.includes(jenis)) { res.status(400).json({ error: 'Jenis persembahan tidak valid' }); return; }
  const nom = Number(nominal);
  if (!nom || nom < 1000 || nom > 1_000_000_000) { res.status(400).json({ error: 'Nominal tidak valid (min Rp 1.000)' }); return; }
  if (bukti && typeof bukti === 'string' && bukti.length > MAX_BUKTI_BYTES * 1.4) {
    res.status(400).json({ error: 'Ukuran bukti terlalu besar (maks 3 MB)' }); return;
  }
  try {
    const row = await submitOffering({
      memberId: req.jemaat!.activeMemberId,
      jenis, nominal: nom,
      catatan: catatan?.toString().trim() || undefined,
      bukti: bukti?.toString() || undefined,
    });
    res.status(201).json(row);
  } catch (err) {
    logger.error('POST jemaat/offerings', { error: String(err) });
    res.status(500).json({ error: 'Gagal menyimpan persembahan' });
  }
});

// ── Admin (/api/v2/offerings) ─────────────────────────────────────────────────
export const adminOfferingRouter = Router();

adminOfferingRouter.use(requireAuth);

adminOfferingRouter.get('/', async (req: AuthRequest, res: Response) => {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  try {
    res.json(await listOfferings(status));
  } catch (err) {
    logger.error('GET /api/v2/offerings', { error: String(err) });
    res.status(500).json({ error: 'Gagal mengambil data persembahan' });
  }
});

adminOfferingRouter.put('/:id/verify', async (req: AuthRequest, res: Response) => {
  try {
    const row = await updateOfferingStatus(req.params.id, 'verified', req.user!.username);
    if (!row) { res.status(404).json({ error: 'Tidak ditemukan' }); return; }
    res.json(row);
  } catch (err) {
    logger.error('PUT offering/verify', { error: String(err) });
    res.status(500).json({ error: 'Gagal memverifikasi' });
  }
});

adminOfferingRouter.put('/:id/reject', async (req: AuthRequest, res: Response) => {
  const note = req.body?.note?.toString().trim() || 'Ditolak oleh admin';
  try {
    const row = await updateOfferingStatus(req.params.id, 'rejected', req.user!.username, note);
    if (!row) { res.status(404).json({ error: 'Tidak ditemukan' }); return; }
    res.json(row);
  } catch (err) {
    logger.error('PUT offering/reject', { error: String(err) });
    res.status(500).json({ error: 'Gagal menolak' });
  }
});
