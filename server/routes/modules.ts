import { disabledPages, disabledCollections, enabled } from '../lib/featureAccess.js';
// GEMAS v2 — /api/config (publik) dan /api/modules (Admin: Modul & Fitur)
import { Router, Request, Response } from 'express';
import { requireAuth, requireRole, AuthRequest } from '../middleware/auth.js';
import { churchIdentity } from '../lib/churchConfig.js';
import { getOne } from '../lib/db.js';
import { enabledModuleIds, moduleStatusList, setModuleEnabled, ModuleToggleError } from '../lib/modules.js';
import { recordAuditEntry } from '../lib/auditLog.js';
import { findModuleMeta } from '../../modules/registry.meta.js';

/** Nama tampilan: Profil gereja (Pengaturan Surat -> Nama Gereja) bila terisi, selain itu env. */
export async function resolveChurchName(): Promise<string> {
  try {
    const lh = await getOne<{ churchName?: string }>('orgLetterhead', 'default');
    const n = lh?.churchName?.trim();
    if (n) return n;
  } catch { /* DB belum siap */ }
  return churchIdentity().name;
}

export async function publicConfig() {
  const id = churchIdentity();
  const name = await resolveChurchName();
  return {
    church: { slug: id.slug, name, shortName: id.shortName === id.name ? name : id.shortName, logoUrl: id.logoUrl,
      ...(process.env.GEMAS_LAB_SOCKET && {
        brandName: process.env.CHURCH_SHORT_NAME || undefined,
        color: process.env.GEMAS_BRAND_COLOR || undefined,
        welcome: process.env.GEMAS_WELCOME || undefined,
      }) },
    modules: await enabledModuleIds(),
    ...(process.env.GEMAS_LAB_SOCKET ? {
      plan: process.env.GEMAS_PLAN, disabledPages: [...disabledPages], disabledCollections: disabledCollections()
    } : {}),
    vapidPublicKey: enabled('push') ? process.env.VAPID_PUBLIC_KEY?.trim() || '' : '',
  };
}

/** GET /api/config -- tanpa login: dipakai halaman login & aplikasi jemaat. */
export async function configHandler(_req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-cache');
  res.json(await publicConfig());
}

const router = Router();
router.use(requireAuth, requireRole('Admin'));

router.get('/', async (_req: AuthRequest, res: Response) => {
  res.json({ data: await moduleStatusList() });
});

router.put('/:id', async (req: AuthRequest, res: Response) => {
  const id = String(req.params.id);
  if (typeof req.body?.enabled !== 'boolean') { res.status(400).json({ error: 'Field enabled (true/false) wajib diisi' }); return; }
  try {
    const rec = await setModuleEnabled(id, req.body.enabled, req.user?.username || 'admin');
    await recordAuditEntry(req, {
      action: rec.enabled ? 'Menyalakan Modul' : 'Mematikan Modul',
      domain: 'System', entityType: 'Module', entityId: id,
      entityName: findModuleMeta(id)?.name ?? id,
      details: `Modul "${findModuleMeta(id)?.name ?? id}" ${rec.enabled ? 'dinyalakan' : 'dimatikan'}`,
      severity: 'critical',
    });
    res.json({ ok: true, data: rec });
  } catch (err) {
    if (err instanceof ModuleToggleError) { res.status(err.status).json({ error: err.message }); return; }
    throw err;
  }
});

export default router;
