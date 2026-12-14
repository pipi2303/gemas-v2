// ============================================================
// GEMAS v2 — Sakelar modul (server)
// ============================================================
// Status nyala/mati tiap modul disimpan di gemas_store koleksi `moduleFlags`
// (id = id modul), jadi ikut backup/restore dan jalan juga di mode in-memory.
// Koleksi ini hanya bisa diubah lewat PUT /api/modules/:id (Admin), tidak lewat
// /api/data generik (lihat blockDormantFinanceWrite di routes/data.ts).
//
// Urutan penentu status:
//   1. env MODULES_FORCE_OFF=a,b  -> mati, apa pun isi DB (sakelar darurat)
//   2. moduleFlags di DB          -> pilihan Admin
//   3. meta.defaultEnabled        -> bawaan modul (modul baru: false)
// ============================================================
import type { Express, Request, Response, NextFunction } from 'express';
import { getAll, getOne, upsert, getPool, isUsingInMemoryStore } from './db.js';
import { otpUnavailableReason } from './otpSender.js';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { PAGE_MODULE, COLLECTION_PAGE } from './permissionCache.js';
import { logger } from './logger.js';
import { SERVER_MODULES } from '../../modules/registry.server.js';
import { findModuleMeta } from '../../modules/registry.meta.js';
import type { ModuleMeta } from '../../modules/types.js';
import type { ModuleMigration } from '../../modules/server-types.js';
import crypto from 'crypto';

export const MODULE_FLAGS_COLLECTION = 'moduleFlags';

interface FlagRecord { id: string; enabled: boolean; updatedAt: string; updatedBy?: string }

// ── Hak akses: halaman modul -> modul kasar; kunci izin -> halaman ───────────
for (const { meta } of SERVER_MODULES) {
  PAGE_MODULE[meta.page] = meta.permissionModule;
  COLLECTION_PAGE[meta.permissionKey] = [meta.page];
}

export function forcedOffModules(): Set<string> {
  return new Set((process.env.MODULES_FORCE_OFF || '').split(',').map(s => s.trim()).filter(Boolean));
}

let cache: { at: number; flags: Map<string, FlagRecord> } | null = null;
async function flags(): Promise<Map<string, FlagRecord>> {
  if (cache && Date.now() - cache.at < 5000) return cache.flags;
  const rows = await getAll<FlagRecord>(MODULE_FLAGS_COLLECTION).catch(() => [] as FlagRecord[]);
  cache = { at: Date.now(), flags: new Map(rows.map(r => [r.id, r])) };
  return cache.flags;
}
export function invalidateModuleFlags() { cache = null; }

/** Modul yang skema/migrasinya gagal saat start: dimatikan sampai diperbaiki. */
const brokenModules = new Map<string, string>();

/** Alasan prasyarat yang belum terpenuhi (kosong = boleh dinyalakan). */
export function unmetRequirements(meta: ModuleMeta): string[] {
  const out: string[] = [];
  const broken = brokenModules.get(meta.id);
  if (broken) out.push(`Pembaruan database modul gagal: ${broken}. Hubungi pengembang.`);
  for (const r of meta.requires) {
    if (r === 'postgres' && isUsingInMemoryStore()) out.push('Butuh database PostgreSQL (server sedang mode in-memory).');
    if (r === 'otp') {
      const why = otpUnavailableReason();
      if (why) out.push(`Butuh login jemaat via OTP: ${why}`);
    }
  }
  return out;
}

export async function isModuleEnabled(id: string): Promise<boolean> {
  const meta = findModuleMeta(id);
  if (!meta || forcedOffModules().has(id)) return false;
  if (unmetRequirements(meta).length) return false;
  const f = (await flags()).get(id);
  return f ? f.enabled === true : meta.defaultEnabled;
}

export async function enabledModuleIds(): Promise<string[]> {
  const out: string[] = [];
  for (const { meta } of SERVER_MODULES) if (await isModuleEnabled(meta.id)) out.push(meta.id);
  return out;
}

export async function moduleStatusList() {
  const forced = forcedOffModules();
  const f = await flags();
  const list = [];
  for (const { meta } of SERVER_MODULES) {
    const rec = f.get(meta.id);
    list.push({
      ...meta,
      enabled: await isModuleEnabled(meta.id),
      chosen: rec ? rec.enabled : meta.defaultEnabled,
      forcedOff: forced.has(meta.id),
      unmet: unmetRequirements(meta),
      updatedAt: rec?.updatedAt ?? null,
      updatedBy: rec?.updatedBy ?? null,
      schemaVersion: appliedVersions.get(meta.id) ?? 0,
      latestSchemaVersion: latestVersion(meta.id),
    });
  }
  return list;
}

export class ModuleToggleError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function setModuleEnabled(id: string, enabled: boolean, by: string): Promise<FlagRecord> {
  const meta = findModuleMeta(id);
  if (!meta) throw new ModuleToggleError(404, 'Modul tidak dikenal');
  if (enabled) {
    if (forcedOffModules().has(id)) throw new ModuleToggleError(409, 'Modul ini dimatikan paksa lewat MODULES_FORCE_OFF di server.');
    const unmet = unmetRequirements(meta);
    if (unmet.length) throw new ModuleToggleError(409, unmet.join(' '));
  }
  const prev = await getOne<FlagRecord>(MODULE_FLAGS_COLLECTION, id).catch(() => null);
  const rec: FlagRecord = { ...(prev ?? {}), id, enabled, updatedAt: new Date().toISOString(), updatedBy: by };
  await upsert(MODULE_FLAGS_COLLECTION, id, rec);
  invalidateModuleFlags();
  return rec;
}

/** 404 kalau modul mati -- dari luar, modul yang mati seolah tidak ada. */
export function requireModuleEnabled(id: string) {
  return async (_req: Request, res: Response, next: NextFunction) => {
    if (await isModuleEnabled(id)) { next(); return; }
    res.status(404).json({ error: 'Fitur ini tidak aktif', code: 'MODULE_DISABLED' });
  };
}

// ── Skema & migrasi modul ───────────────────────────────────────────────────
const MIGRATIONS_TABLE_SQL = `
CREATE SCHEMA IF NOT EXISTS gemas_modules;
CREATE TABLE IF NOT EXISTS gemas_modules.migrations (
  module_id  TEXT NOT NULL,
  version    INT  NOT NULL,
  name       TEXT NOT NULL,
  checksum   TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (module_id, version)
);`;

const appliedVersions = new Map<string, number>();

function latestVersion(id: string): number {
  const m = SERVER_MODULES.find(x => x.meta.id === id)?.part.migrations ?? [];
  return m.reduce((max, x) => Math.max(max, x.version), 0);
}

export function migrationChecksum(m: ModuleMigration): string {
  return crypto.createHash('sha256').update(m.sql).digest('hex').slice(0, 16);
}

/** Versi harus 1..n berurutan tanpa duplikat -- kesalahan pengembang, ditolak keras. */
export function validateMigrations(moduleId: string, list: ModuleMigration[]): ModuleMigration[] {
  const sorted = [...list].sort((a, b) => a.version - b.version);
  sorted.forEach((m, i) => {
    if (!Number.isInteger(m.version) || m.version !== i + 1) {
      throw new Error(`Migrasi modul ${moduleId}: versi harus 1..${sorted.length} berurutan (ditemukan ${m.version})`);
    }
    if (!m.sql?.trim()) throw new Error(`Migrasi modul ${moduleId} v${m.version}: SQL kosong`);
  });
  return sorted;
}

type Db = { query: (s: string, p?: any[]) => Promise<any>; connect: () => Promise<any> };

/**
 * Jalankan migrasi satu modul yang belum tercatat. Tiap versi = satu transaksi
 * dengan advisory lock per modul, jadi dua container yang start bersamaan tidak
 * menjalankan migrasi yang sama dua kali. Mengembalikan versi terakhir yang
 * tercatat. Melempar error kalau satu versi gagal (versi sebelumnya tetap).
 */
export async function runModuleMigrations(pool: Db, moduleId: string, list: ModuleMigration[]): Promise<number> {
  const migrations = validateMigrations(moduleId, list);
  await pool.query(MIGRATIONS_TABLE_SQL);
  const done = await pool.query(
    `SELECT version, checksum FROM gemas_modules.migrations WHERE module_id = $1`, [moduleId]
  );
  const applied = new Map<number, string>(done.rows.map((r: any) => [r.version, r.checksum]));
  for (const [v, sum] of applied) {
    const m = migrations.find(x => x.version === v);
    if (m && migrationChecksum(m) !== sum) {
      logger.warn('Migrasi modul yang sudah jalan telah diubah -- tidak dijalankan ulang', { module: moduleId, version: v });
    }
  }
  let current = applied.size ? Math.max(...applied.keys()) : 0;
  for (const m of migrations) {
    if (applied.has(m.version)) continue;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['gemas_module:' + moduleId]);
      const again = await client.query(
        'SELECT 1 FROM gemas_modules.migrations WHERE module_id = $1 AND version = $2', [moduleId, m.version]
      );
      if (!again.rows.length) {
        await client.query(m.sql);
        await client.query(
          `INSERT INTO gemas_modules.migrations (module_id, version, name, checksum) VALUES ($1, $2, $3, $4)`,
          [moduleId, m.version, m.name, migrationChecksum(m)]
        );
        logger.info('Migrasi modul dijalankan', { module: moduleId, version: m.version, name: m.name });
      }
      await client.query('COMMIT');
      current = Math.max(current, m.version);
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      throw new Error(`v${m.version} (${m.name}): ${err?.message ?? err}`);
    } finally {
      client.release();
    }
  }
  return current;
}

/**
 * DDL + migrasi semua modul (dijalankan saat start, walau modul mati).
 * Kegagalan satu modul tidak menghentikan aplikasi: modul itu ditandai rusak
 * dan otomatis mati (lihat unmetRequirements).
 */
export async function initModuleSchemas(): Promise<void> {
  if (isUsingInMemoryStore()) return;
  const pool = getPool() as unknown as Db;
  for (const { meta, part } of SERVER_MODULES) {
    try {
      if (part.schemaSql) await pool.query(part.schemaSql);
      const version = part.migrations?.length ? await runModuleMigrations(pool, meta.id, part.migrations) : 0;
      appliedVersions.set(meta.id, version);
      brokenModules.delete(meta.id);
      logger.info('Skema modul siap', { module: meta.id, version });
    } catch (err: any) {
      brokenModules.set(meta.id, err?.message ?? String(err));
      logger.error('Skema modul gagal disiapkan -- modul dimatikan sementara', { module: meta.id, error: err?.message });
    }
  }
}

/** Pasang rute pengurus semua modul di /api/m/<id>. */
export function mountStaffModuleRoutes(app: Express) {
  for (const { meta, part } of SERVER_MODULES) {
    if (part.router) app.use(`/api/m/${meta.id}`, requireAuth, requireModuleEnabled(meta.id), part.router);
  }
}

/** Pasang rute jemaat semua modul di /api/v2/jemaat/m/<id>. */
export function mountJemaatModuleRoutes(app: Express, requireJemaat: (req: any, res: Response, next: NextFunction) => any) {
  for (const { meta, part } of SERVER_MODULES) {
    if (part.jemaatRouter) app.use(`/api/v2/jemaat/m/${meta.id}`, requireModuleEnabled(meta.id), requireJemaat, part.jemaatRouter);
  }
}

// ── Backup: tabel modul ikut file backup sebagai koleksi `mod:<schema.table>` ─
export const MODULE_BACKUP_PREFIX = 'mod:';

export function moduleBackupTables(): string[] {
  return SERVER_MODULES.flatMap(({ part }) => part.backupTables ?? []);
}

export async function moduleExportRows(db: { query: (s: string, p?: any[]) => Promise<any> }) {
  const rows: { collection: string; id: string; data: string }[] = [];
  for (const table of moduleBackupTables()) {
    const r = await db.query(`SELECT id::text AS id, to_jsonb(t) AS data FROM ${table} t ORDER BY id`);
    for (const row of r.rows) rows.push({ collection: MODULE_BACKUP_PREFIX + table, id: row.id, data: JSON.stringify(row.data) });
  }
  return rows;
}

export function isModuleBackupCollection(collection: string): boolean {
  return collection.startsWith(MODULE_BACKUP_PREFIX) && moduleBackupTables().includes(collection.slice(MODULE_BACKUP_PREFIX.length));
}

/** Pulihkan satu baris tabel modul (kolom dicocokkan dengan jsonb_populate_record). */
export async function moduleRestoreRow(db: { query: (s: string, p?: any[]) => Promise<any> }, collection: string, data: unknown) {
  const table = collection.slice(MODULE_BACKUP_PREFIX.length);
  if (!moduleBackupTables().includes(table)) throw new Error(`Tabel modul tidak dikenal: ${table}`);
  const cols = await db.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
    table.split('.')
  );
  const names = cols.rows.map((c: any) => `"${c.column_name}"`);
  const updates = names.filter((n: string) => n !== '"id"').map((n: string) => `${n} = EXCLUDED.${n}`).join(', ');
  await db.query(
    `INSERT INTO ${table} (${names.join(', ')})
     SELECT ${names.join(', ')} FROM jsonb_populate_record(NULL::${table}, $1::jsonb)
     ON CONFLICT (id) DO UPDATE SET ${updates}`,
    [JSON.stringify(data)]
  );
}

export async function moduleDeleteAllBackupTables(db: { query: (s: string, p?: any[]) => Promise<any> }) {
  for (const table of moduleBackupTables()) await db.query(`DELETE FROM ${table}`);
}

export type { AuthRequest };
