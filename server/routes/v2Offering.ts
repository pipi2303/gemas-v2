import { Router, Response } from 'express';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { requireJemaat, PortalRequest } from './v2Portal.js';
import { submitOffering, getOfferingsByMember, listOfferings, updateOfferingStatus } from '../lib/jemaatOffering.js';
import { qrisUrl } from '../lib/churchConfig.js';
import { logger } from '../lib/logger.js';
import { upsert, getOne } from '../lib/db.js';
import { sendPushToSectors } from '../lib/pushNotification.js';

const JENIS = ['Mingguan', 'Syukur', 'Persepuluhan', 'Pembangunan', 'Diakonia', 'Lainnya'] as const;
const MAX_BUKTI_BYTES = 3 * 1024 * 1024; // 3 MB base64
const MAX_QRIS_BYTES = 500 * 1024; // 500 KB per gambar QRIS
const QRIS_CONFIG_ID = 'qris-config';

/** Ambil map jenis → URL/base64 dari DB, fallback ke env CHURCH_QRIS_URL untuk semua jenis. */
async function getQrisMap(): Promise<Record<string, string>> {
  const rec = await getOne<{ qrisMap?: Record<string, string> }>('qrisSettings', QRIS_CONFIG_ID).catch(() => null);
  if (rec?.qrisMap && Object.keys(rec.qrisMap).length > 0) return rec.qrisMap;
  const fallback = qrisUrl();
  if (!fallback) return {};
  return Object.fromEntries(JENIS.map(j => [j, fallback]));
}

// ── Jemaat portal (/api/v2/jemaat/offerings) ─────────────────────────────────
export const jemaatOfferingRouter = Router();

jemaatOfferingRouter.get('/config', requireJemaat, async (_req: PortalRequest, res: Response) => {
  const qrisMap = await getQrisMap().catch(() => ({}));
  res.json({ qrisMap, jenis: JENIS });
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
    const row = await updateOfferingStatus(String(req.params.id), 'verified', req.user!.username);
    if (!row) { res.status(404).json({ error: 'Tidak ditemukan' }); return; }
    // Finance reconciliation: auto-create Offering record di gemas_store
    const offeringId = `online_${row.id.slice(0, 8)}`;
    await upsert('offerings', offeringId, {
      id: offeringId,
      date: new Date().toISOString().slice(0, 10),
      type: row.jenis,
      amount: row.nominal,
      paymentMethod: 'QRIS',
      memberId: row.member_id,
      description: 'Persembahan online (diverifikasi)',
      createdAt: new Date().toISOString(),
    }).catch(e => logger.warn('Finance reconciliation gagal', { error: String(e) }));
    res.json(row);
  } catch (err) {
    logger.error('PUT offering/verify', { error: String(err) });
    res.status(500).json({ error: 'Gagal memverifikasi' });
  }
});

adminOfferingRouter.put('/:id/reject', async (req: AuthRequest, res: Response) => {
  const note = req.body?.note?.toString().trim() || 'Ditolak oleh admin';
  try {
    const row = await updateOfferingStatus(String(req.params.id), 'rejected', req.user!.username, note);
    if (!row) { res.status(404).json({ error: 'Tidak ditemukan' }); return; }
    res.json(row);
  } catch (err) {
    logger.error('PUT offering/reject', { error: String(err) });
    res.status(500).json({ error: 'Gagal menolak' });
  }
});

// ── Admin: QRIS config (/api/v2/qris-config) ─────────────────────────────────
export const qrisConfigRouter = Router();
qrisConfigRouter.use(requireAuth);

qrisConfigRouter.get('/', async (_req: AuthRequest, res: Response) => {
  try {
    const map = await getQrisMap();
    res.json({ qrisMap: map, jenis: JENIS });
  } catch (err) {
    res.status(500).json({ error: 'Gagal mengambil konfigurasi QRIS' });
  }
});

qrisConfigRouter.put('/', async (req: AuthRequest, res: Response) => {
  const { qrisMap } = req.body ?? {};
  if (!qrisMap || typeof qrisMap !== 'object') {
    res.status(400).json({ error: 'qrisMap wajib diisi (object jenis→url/base64)' }); return;
  }
  // Validasi ukuran tiap gambar
  for (const [jenis, val] of Object.entries(qrisMap)) {
    if (typeof val === 'string' && val.length > MAX_QRIS_BYTES * 1.4) {
      res.status(400).json({ error: `Gambar QRIS "${jenis}" terlalu besar (maks 500 KB)` }); return;
    }
  }
  try {
    await upsert('qrisSettings', QRIS_CONFIG_ID, { id: QRIS_CONFIG_ID, qrisMap });
    res.json({ ok: true });
  } catch (err) {
    logger.error('PUT qris-config', { error: String(err) });
    res.status(500).json({ error: 'Gagal menyimpan konfigurasi QRIS' });
  }
});

// ── Push broadcast dengan segmentasi sektor ───────────────────────────────────
export const pushBroadcastRouter = Router();
pushBroadcastRouter.use(requireAuth);

pushBroadcastRouter.post('/', async (req: AuthRequest, res: Response) => {
  const { title, body, url, sectorIds } = req.body ?? {};
  if (!title || !body) { res.status(400).json({ error: 'title dan body wajib diisi' }); return; }
  try {
    const result = await sendPushToSectors({ title, body, url }, sectorIds);
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('POST /push/broadcast', { error: String(err) });
    res.status(500).json({ error: 'Gagal mengirim notifikasi' });
  }
});
