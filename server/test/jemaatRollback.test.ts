// GEMAS v2 — migrasi balik data jemaat ke format v1 (jalan mundur cutover)
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import { migrateJemaatFromStore } from '../lib/jemaatStore.js';
import { rollbackJemaatToStore, planJemaatRollback } from '../lib/jemaatRollback.js';

// Database terpisah: skenario ini mengosongkan tabel jemaat.* dan tidak boleh
// mengganggu file tes lain yang berbagi database tes utama.
const ADMIN_URL = process.env.DATABASE_URL!;
const DB = 'gemas_rollback_' + Date.now().toString(36);

describe('GEMAS v2 — migrasi balik jemaat ke v1', () => {
  let pool: pg.Pool;
  const store = async (c: string) => (await pool.query(
    `SELECT id, data FROM gemas_store WHERE collection = $1 ORDER BY id`, [c])).rows.map(r => ({ id: r.id, data: JSON.parse(r.data) }));

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${DB}`);
    await admin.end();
    const url = new URL(ADMIN_URL); url.pathname = '/' + DB;
    pool = new pg.Pool({ connectionString: url.toString() });
    // Kondisi awal = database v1: data jemaat sebagai JSON di gemas_store.
    await pool.query(`CREATE TABLE gemas_store (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (collection, id))`);
    const { JEMAAT_SCHEMA_SQL } = await import('../lib/jemaatStore.js');
    await pool.query(JEMAAT_SCHEMA_SQL);
    const seed: [string, string, any][] = [
      ['sectors', 's1', { id: 's1', name: 'Sektor 1' }],
      ['families', 'f1', { id: 'f1', headOfFamily: 'Ayah', sectorId: 's1' }],
      ['members', 'a', { id: 'a', fullName: 'Ayah', familyId: 'f1', sectorId: 's1', phone: '081200000001' }],
      ['members', 'b', { id: 'b', fullName: 'Anak', familyId: 'f1', sectorId: 's1' }],
      ['members', 'c', { id: 'c', fullName: 'Akan Dihapus', familyId: 'f1', sectorId: 's1' }],
    ];
    for (const [c, id, d] of seed) {
      await pool.query(`INSERT INTO gemas_store (collection, id, data) VALUES ($1,$2,$3)`, [c, id, JSON.stringify(d)]);
    }
  });

  it('v1 -> v2 -> (ubah data di v2) -> v1: data terkini kembali utuh, yang dihapus tidak hidup lagi', async () => {
    expect(await migrateJemaatFromStore(pool)).toEqual({ sectors: 1, families: 1, members: 3 });
    expect((await store('members')).length).toBe(0);
    expect((await store('_legacy_members')).length).toBe(3);

    // Selama memakai v2: satu anggota diubah, satu dihapus, satu ditambah.
    await pool.query(`UPDATE jemaat.members SET data = data || '{"fullName":"Anak (diubah di v2)"}' WHERE id = 'b'`);
    await pool.query(`DELETE FROM jemaat.members WHERE id = 'c'`);
    await pool.query(`INSERT INTO jemaat.members (id, full_name, data) VALUES ('d', 'Baru di v2', '{"id":"d","fullName":"Baru di v2"}')`);

    const plan = await planJemaatRollback(pool);
    expect(plan.find(p => p.collection === 'members')).toMatchObject({ relationalRows: 3, storeRowsNow: 0, legacyRows: 3 });

    expect(await rollbackJemaatToStore(pool)).toEqual({ members: 3, families: 1, sectors: 1 });
    const members = await store('members');
    expect(members.map(m => [m.id, m.data.fullName])).toEqual([['a', 'Ayah'], ['b', 'Anak (diubah di v2)'], ['d', 'Baru di v2']]);
    expect(members[0].data.phone).toBe('081200000001'); // objek utuh, bukan hanya kolom terketik
    expect((await store('_legacy_members')).length).toBe(0);
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM jemaat.members')).rows[0].n).toBe(0);
    expect((await store('families'))[0].data).toEqual({ id: 'f1', headOfFamily: 'Ayah', sectorId: 's1' });

    // v2 dinyalakan lagi: migrasi maju berjalan ulang dengan data terkini.
    expect(await migrateJemaatFromStore(pool)).toEqual({ sectors: 1, families: 1, members: 3 });
    const again = await pool.query(`SELECT id, full_name FROM jemaat.members ORDER BY id`);
    expect(again.rows.map(r => r.full_name)).toEqual(['Ayah', 'Anak (diubah di v2)', 'Baru di v2']);
  });

  afterAll(async () => {
    await pool.end();
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });
});
