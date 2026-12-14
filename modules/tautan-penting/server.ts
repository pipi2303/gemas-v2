import { Router, Response } from 'express';
import crypto from 'crypto';
import { getPool } from '../../server/lib/db.js';
import { requirePermission } from '../../server/middleware/checkPermission.js';
import type { AuthRequest } from '../../server/middleware/auth.js';
import { recordAuditEntry } from '../../server/lib/auditLog.js';
import type { ServerModulePart } from '../server-types.js';
import meta from './meta.js';

const T = 'mod_tautan_penting.links';

const schemaSql = `
CREATE SCHEMA IF NOT EXISTS mod_tautan_penting;
CREATE TABLE IF NOT EXISTS ${T} (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  url         TEXT NOT NULL,
  category    TEXT,
  description TEXT,
  sort_order  INT NOT NULL DEFAULT 0,
  for_jemaat  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by  TEXT
);
`;

function toDto(r: any) {
  return {
    id: r.id, title: r.title, url: r.url, category: r.category, description: r.description,
    sortOrder: r.sort_order, forJemaat: r.for_jemaat, updatedAt: r.updated_at,
  };
}

/** Hanya http(s): mencegah tautan javascript:/data: yang bisa menjalankan skrip. */
export function validateLink(body: any): { ok: true; value: any } | { ok: false; error: string } {
  const title = String(body?.title ?? '').trim();
  const url = String(body?.url ?? '').trim();
  const category = body?.category ? String(body.category).trim().slice(0, 60) : null;
  const description = body?.description ? String(body.description).trim().slice(0, 300) : null;
  const sortOrder = Number.isInteger(body?.sortOrder) ? body.sortOrder : 0;
  const forJemaat = body?.forJemaat !== false;
  if (!title || title.length > 120) return { ok: false, error: 'Judul wajib diisi (maks. 120 karakter)' };
  let parsed: URL;
  try { parsed = new URL(url); } catch { return { ok: false, error: 'Alamat tautan tidak valid' }; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ok: false, error: 'Tautan harus diawali http:// atau https://' };
  if (url.length > 500) return { ok: false, error: 'Alamat tautan terlalu panjang' };
  return { ok: true, value: { title, url: parsed.toString(), category, description, sortOrder, forJemaat } };
}

const router = Router();
const perm = requirePermission(meta.permissionKey);

router.get('/', perm, async (_req: AuthRequest, res: Response) => {
  const r = await getPool().query(`SELECT * FROM ${T} ORDER BY sort_order ASC, lower(title) ASC`);
  res.json({ data: r.rows.map(toDto) });
});

router.post('/', perm, async (req: AuthRequest, res: Response) => {
  const v = validateLink(req.body);
  if (!v.ok) { res.status(400).json({ error: v.error }); return; }
  const id = crypto.randomUUID();
  const x = v.value;
  const r = await getPool().query(
    `INSERT INTO ${T} (id, title, url, category, description, sort_order, for_jemaat, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [id, x.title, x.url, x.category, x.description, x.sortOrder, x.forJemaat, req.user?.username ?? null]
  );
  await recordAuditEntry(req, { action: 'Menambah', domain: 'System', entityType: 'TautanPenting', entityId: id, entityName: x.title, details: `Tautan penting ditambahkan: ${x.title}`, severity: 'normal' });
  res.status(201).json({ data: toDto(r.rows[0]) });
});

router.put('/:id', perm, async (req: AuthRequest, res: Response) => {
  const v = validateLink(req.body);
  if (!v.ok) { res.status(400).json({ error: v.error }); return; }
  const x = v.value;
  const r = await getPool().query(
    `UPDATE ${T} SET title=$2, url=$3, category=$4, description=$5, sort_order=$6, for_jemaat=$7,
            updated_by=$8, updated_at=NOW() WHERE id=$1 RETURNING *`,
    [String(req.params.id), x.title, x.url, x.category, x.description, x.sortOrder, x.forJemaat, req.user?.username ?? null]
  );
  if (!r.rows.length) { res.status(404).json({ error: 'Tautan tidak ditemukan' }); return; }
  await recordAuditEntry(req, { action: 'Mengubah', domain: 'System', entityType: 'TautanPenting', entityId: String(req.params.id), entityName: x.title, details: `Tautan penting diubah: ${x.title}`, severity: 'normal' });
  res.json({ data: toDto(r.rows[0]) });
});

router.delete('/:id', perm, async (req: AuthRequest, res: Response) => {
  const r = await getPool().query(`DELETE FROM ${T} WHERE id=$1 RETURNING title`, [String(req.params.id)]);
  if (!r.rows.length) { res.status(404).json({ error: 'Tautan tidak ditemukan' }); return; }
  await recordAuditEntry(req, { action: 'Menghapus', domain: 'System', entityType: 'TautanPenting', entityId: String(req.params.id), entityName: r.rows[0].title, details: `Tautan penting dihapus: ${r.rows[0].title}` });
  res.json({ ok: true });
});

// Aplikasi jemaat: hanya tautan yang ditandai untuk jemaat.
const jemaatRouter = Router();
jemaatRouter.get('/', async (_req, res: Response) => {
  const r = await getPool().query(
    `SELECT id, title, url, category, description FROM ${T} WHERE for_jemaat ORDER BY sort_order ASC, lower(title) ASC`
  );
  res.json({ data: r.rows });
});

// Contoh migrasi: perubahan skema setelah rilis ditambahkan sebagai versi baru.
const migrations = [
  { version: 1, name: 'index urutan tampil', sql: `CREATE INDEX IF NOT EXISTS idx_tautan_penting_order ON ${T} (sort_order, lower(title))` },
];

const part: ServerModulePart = { schemaSql, router, jemaatRouter, backupTables: [T], migrations };
export default part;
