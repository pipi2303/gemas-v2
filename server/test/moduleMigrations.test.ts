import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import { runModuleMigrations, validateMigrations, migrationChecksum } from '../lib/modules.js';

const url = process.env.DATABASE_URL;
const d = url ? describe : describe.skip;

describe('validasi migrasi modul', () => {
  it('versi harus 1..n berurutan', () => {
    expect(validateMigrations('x', [{ version: 2, name: 'b', sql: 'SELECT 1' }, { version: 1, name: 'a', sql: 'SELECT 1' }]).map(m => m.version)).toEqual([1, 2]);
    expect(() => validateMigrations('x', [{ version: 1, name: 'a', sql: 'SELECT 1' }, { version: 3, name: 'c', sql: 'SELECT 1' }])).toThrow(/berurutan/);
    expect(() => validateMigrations('x', [{ version: 1, name: 'a', sql: 'SELECT 1' }, { version: 1, name: 'a2', sql: 'SELECT 1' }])).toThrow(/berurutan/);
    expect(() => validateMigrations('x', [{ version: 1, name: 'a', sql: '  ' }])).toThrow(/kosong/);
  });
});

d('migrasi modul di PostgreSQL', () => {
  let pool: pg.Pool;
  const mod = 'uji-migrasi-' + Date.now().toString(36);
  const schema = 'mod_uji_' + Date.now().toString(36);

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query(`CREATE SCHEMA ${schema}; CREATE TABLE ${schema}.items (id TEXT PRIMARY KEY, title TEXT)`);
    await pool.query(`INSERT INTO ${schema}.items VALUES ('a', 'Satu')`);
  });
  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await pool.query(`DELETE FROM gemas_modules.migrations WHERE module_id = $1`, [mod]).catch(() => {});
    await pool.end();
  });

  const v1 = () => ({ version: 1, name: 'kolom ikon', sql: `ALTER TABLE ${schema}.items ADD COLUMN icon TEXT DEFAULT 'tautan'` });
  const v2 = () => ({ version: 2, name: 'isi urutan', sql: `ALTER TABLE ${schema}.items ADD COLUMN sort_order INT; UPDATE ${schema}.items SET sort_order = 10` });

  it('menjalankan versi baru sekali saja, urut, dan mencatatnya', async () => {
    expect(await runModuleMigrations(pool, mod, [v1()])).toBe(1);
    expect(await runModuleMigrations(pool, mod, [v1()])).toBe(1); // start ulang: tidak jalan lagi
    expect(await runModuleMigrations(pool, mod, [v2(), v1()])).toBe(2);
    const row = (await pool.query(`SELECT icon, sort_order FROM ${schema}.items WHERE id = 'a'`)).rows[0];
    expect(row).toEqual({ icon: 'tautan', sort_order: 10 });
    const log = await pool.query(`SELECT version, name, checksum FROM gemas_modules.migrations WHERE module_id = $1 ORDER BY version`, [mod]);
    expect(log.rows.map(r => r.version)).toEqual([1, 2]);
    expect(log.rows[0].checksum).toBe(migrationChecksum(v1()));
  });

  it('dua start bersamaan tidak menjalankan migrasi dua kali', async () => {
    const m3 = { version: 3, name: 'hitung', sql: `UPDATE ${schema}.items SET sort_order = sort_order + 1` };
    const list = [v1(), v2(), m3];
    const [a, b] = await Promise.all([runModuleMigrations(pool, mod, list), runModuleMigrations(pool, mod, list)]);
    expect([a, b]).toEqual([3, 3]);
    expect((await pool.query(`SELECT sort_order FROM ${schema}.items WHERE id = 'a'`)).rows[0].sort_order).toBe(11);
  });

  it('migrasi gagal di-rollback utuh dan tidak tercatat; versi sebelumnya tetap', async () => {
    const bad = { version: 4, name: 'rusak', sql: `ALTER TABLE ${schema}.items ADD COLUMN extra TEXT; SELECT * FROM tabel_tidak_ada` };
    await expect(runModuleMigrations(pool, mod, [v1(), v2(), { version: 3, name: 'hitung', sql: 'SELECT 1' }, bad])).rejects.toThrow(/v4 \(rusak\)/);
    const cols = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'items'`, [schema]);
    expect(cols.rows.map(r => r.column_name)).not.toContain('extra');
    const max = await pool.query(`SELECT max(version) AS v FROM gemas_modules.migrations WHERE module_id = $1`, [mod]);
    expect(max.rows[0].v).toBe(3);
  });
});
