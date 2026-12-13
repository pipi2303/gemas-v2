// ============================================================
// GEMAS v2 — Migrasi BALIK data jemaat ke format v1 (jalan mundur cutover)
// ============================================================
// Saat pertama kali menyala di database v1, v2 memindahkan members/families/
// sectors dari gemas_store ke tabel jemaat.* dan mengganti nama baris lama
// menjadi _legacy_* (server/lib/jemaatStore.ts). Image v1 tidak mengenal tabel
// jemaat.*, jadi kalau stack dikembalikan ke v1 tanpa langkah ini, v1 melihat
// database TANPA data jemaat.
//
// rollbackJemaatToStore() mengembalikan data TERKINI (termasuk yang diinput
// selama memakai v2) ke gemas_store dalam satu transaksi:
//   1. salin semua baris jemaat.* -> gemas_store (collection asli)
//   2. cocokkan jumlah; batal kalau beda
//   3. hapus salinan _legacy_* (sudah usang) dan kosongkan tabel jemaat.*
// Setelah itu image v1 bisa langsung dipakai. Kalau v2 dinyalakan lagi, migrasi
// maju berjalan ulang seperti biasa.
//
// Yang TIDAK ikut kembali (memang tidak ada di v1): sesi/OTP portal jemaat,
// kolom phone_norm, tabel modul v2. Datanya tetap ada di database, hanya
// tidak dipakai v1.
//
// Jalankan di container: npx tsx scripts/rollback-jemaat-to-v1.ts [--confirm]
// ============================================================
import { RELATIONAL_COLLECTIONS, LEGACY_PREFIX } from './jemaatStore.js';

const TABLE: Record<string, string> = { members: 'jemaat.members', families: 'jemaat.families', sectors: 'jemaat.sectors' };

export interface RollbackPlan {
  collection: string;
  relationalRows: number;
  storeRowsNow: number;
  legacyRows: number;
}

type PoolLike = { connect: () => Promise<any>; query: (s: string, p?: any[]) => Promise<any> };

async function tableExists(db: { query: PoolLike['query'] }, qualified: string): Promise<boolean> {
  const r = await db.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [qualified]);
  return r.rows[0].ok;
}

/** Ringkasan apa yang akan dilakukan (tanpa mengubah apa pun). */
export async function planJemaatRollback(pool: PoolLike): Promise<RollbackPlan[]> {
  const out: RollbackPlan[] = [];
  for (const c of RELATIONAL_COLLECTIONS) {
    const rel = (await tableExists(pool, TABLE[c]))
      ? (await pool.query(`SELECT COUNT(*)::int AS n FROM ${TABLE[c]}`)).rows[0].n : 0;
    const store = (await pool.query(`SELECT COUNT(*)::int AS n FROM gemas_store WHERE collection = $1`, [c])).rows[0].n;
    const legacy = (await pool.query(`SELECT COUNT(*)::int AS n FROM gemas_store WHERE collection = $1`, [LEGACY_PREFIX + c])).rows[0].n;
    out.push({ collection: c, relationalRows: rel, storeRowsNow: store, legacyRows: legacy });
  }
  return out;
}

export async function rollbackJemaatToStore(pool: PoolLike): Promise<Record<string, number>> {
  const client = await pool.connect();
  const restored: Record<string, number> = {};
  try {
    await client.query('BEGIN');
    // Kunci yang sama dengan migrasi maju: tidak bisa berjalan bersamaan.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('gemas-v2-jemaat-migration'))`);
    for (const c of RELATIONAL_COLLECTIONS) {
      if (!(await tableExists(client, TABLE[c]))) { restored[c] = 0; continue; }
      const rows = await client.query(`SELECT id, data, updated_at FROM ${TABLE[c]}`);
      // Tabel relasional adalah sumber kebenaran selama memakai v2: baris lama di
      // gemas_store (kalau ada) dibuang supaya data yang dihapus tidak hidup lagi.
      await client.query(`DELETE FROM gemas_store WHERE collection = $1`, [c]);
      for (const r of rows.rows) {
        await client.query(
          `INSERT INTO gemas_store (collection, id, data, updated_at) VALUES ($1, $2, $3, $4)
           ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
          [c, r.id, JSON.stringify(r.data), r.updated_at]
        );
      }
      const check = await client.query(
        `SELECT COUNT(*)::int AS n FROM gemas_store WHERE collection = $1 AND id = ANY($2)`,
        [c, rows.rows.map((r: any) => r.id)]
      );
      if (check.rows[0].n !== rows.rows.length) {
        throw new Error(`Jumlah ${c} di gemas_store (${check.rows[0].n}) tidak sama dengan tabel relasional (${rows.rows.length}) -- dibatalkan`);
      }
      await client.query(`DELETE FROM gemas_store WHERE collection = $1`, [LEGACY_PREFIX + c]);
      await client.query(`DELETE FROM ${TABLE[c]}`);
      restored[c] = rows.rows.length;
    }
    await client.query('COMMIT');
    return restored;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
