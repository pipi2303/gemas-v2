// ============================================================
// GEMAS v2 — Data jemaat relasional (anggota, keluarga, sektor)
// ============================================================
// Di v1 ketiga koleksi ini disimpan sebagai JSON di tabel generik gemas_store.
// Di v2 masing-masing punya tabel sendiri di skema `jemaat`:
//
//   - Kolom terketik + indeks untuk field yang dipakai mencari, menyaring dan
//     membatasi akses (keluarga, sektor, nama, jenis kelamin, tanggal lahir,
//     status, kontak, nomor induk). Inilah dasar untuk akun jemaat, akses per
//     sektor, API berpaginasi dan laporan di v2.
//   - Kolom `data jsonb` menyimpan objek lengkap persis seperti yang dikirim
//     aplikasi, supaya tidak ada field yang hilang dan API /api/data/* tetap
//     mengembalikan bentuk yang sama (frontend v1 tidak perlu diubah).
//
// Kolom terketik SELALU diturunkan dari `data` saat menulis (satu sumber
// kebenaran), lewat deriveColumns() di bawah.
//
// Relasi (family_id, sector_id) sengaja BELUM diberi FOREIGN KEY: data migrasi
// Excel BK masih punya referensi yang tidak konsisten (lihat
// Daftar_Masalah_Data_Jemaat_GPIB_BK.xlsx / PF-02 di BRD). Gunakan
// jemaatIntegrityReport() untuk melihat referensi yatim; FK ditambahkan
// setelah data dibersihkan.
// ============================================================

import { normalizePhone } from './phone.js';
import { normalizeEmail } from './emailAddress.js';

type Queryable = { query: (sql: string, params?: any[]) => Promise<any> };

export const RELATIONAL_COLLECTIONS = ['members', 'families', 'sectors'] as const;
export type RelationalCollection = typeof RELATIONAL_COLLECTIONS[number];

export function isRelationalCollection(collection: string): collection is RelationalCollection {
  return (RELATIONAL_COLLECTIONS as readonly string[]).includes(collection);
}

const TABLE: Record<RelationalCollection, string> = {
  members: 'jemaat.members',
  families: 'jemaat.families',
  sectors: 'jemaat.sectors',
};

export const JEMAAT_SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS jemaat;

CREATE TABLE IF NOT EXISTS jemaat.sectors (
  id            TEXT PRIMARY KEY,
  name          TEXT,
  leader_member_id TEXT,
  data          JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS jemaat.families (
  id              TEXT PRIMARY KEY,
  sector_id       TEXT,
  head_member_id  TEXT,
  head_name       TEXT,
  data            JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_jemaat_families_sector ON jemaat.families (sector_id);

CREATE TABLE IF NOT EXISTS jemaat.members (
  id                 TEXT PRIMARY KEY,
  family_id          TEXT,
  sector_id          TEXT,
  member_number      TEXT,
  family_code        TEXT,
  full_name          TEXT,
  gender             TEXT,
  birth_date         DATE,
  membership_status  TEXT,
  membership_type    TEXT,
  phone              TEXT,
  email              TEXT,
  data               JSONB NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_jemaat_members_family ON jemaat.members (family_id);
CREATE INDEX IF NOT EXISTS idx_jemaat_members_sector ON jemaat.members (sector_id);
CREATE INDEX IF NOT EXISTS idx_jemaat_members_status ON jemaat.members (membership_status);
CREATE INDEX IF NOT EXISTS idx_jemaat_members_name ON jemaat.members (lower(full_name));
CREATE INDEX IF NOT EXISTS idx_jemaat_members_phone ON jemaat.members (phone);
CREATE INDEX IF NOT EXISTS idx_jemaat_members_birth_md
  ON jemaat.members (EXTRACT(MONTH FROM birth_date), EXTRACT(DAY FROM birth_date));

-- Tanggal dari teks bebas di data JSON (mis. joinDate); NULL kalau tidak valid.
CREATE OR REPLACE FUNCTION jemaat.try_date(t TEXT) RETURNS DATE
LANGUAGE plpgsql IMMUTABLE AS $fn$
BEGIN
  IF t IS NULL OR t !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN RETURN NULL; END IF;
  RETURN substr(t, 1, 10)::date;
EXCEPTION WHEN others THEN RETURN NULL;
END $fn$;

-- v2 login jemaat: nomor HP baku (62xxxxxxxx) untuk pencocokan OTP. Diisi
-- otomatis oleh deriveColumns(); baris lama diisi backfillContactNorm().
ALTER TABLE jemaat.members ADD COLUMN IF NOT EXISTS phone_norm TEXT;
CREATE INDEX IF NOT EXISTS idx_jemaat_members_phone_norm ON jemaat.members (phone_norm);

-- v2 login jemaat via OTP email: email baku (huruf kecil) untuk pencocokan.
ALTER TABLE jemaat.members ADD COLUMN IF NOT EXISTS email_norm TEXT;
CREATE INDEX IF NOT EXISTS idx_jemaat_members_email_norm ON jemaat.members (email_norm);
`;

// ── Turunan kolom terketik dari objek JSON ───────────────────────────────────
function str(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

/** 'YYYY-MM-DD' (atau ISO dengan jam) yang valid -> 'YYYY-MM-DD'; selain itu null.
 *  Nilai asli tetap utuh di kolom `data`. */
export function safeDate(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1850 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null; // mis. 2026-02-30
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function deriveColumns(collection: RelationalCollection, d: any): Record<string, unknown> {
  if (collection === 'members') {
    return {
      family_id: str(d.familyId),
      sector_id: str(d.sectorId),
      member_number: str(d.memberNumber),
      family_code: str(d.familyCode),
      full_name: str(d.fullName) ?? str([d.firstName, d.lastName].filter(Boolean).join(' ')),
      gender: str(d.gender),
      birth_date: safeDate(d.birthDate),
      membership_status: str(d.membershipStatus),
      membership_type: str(d.membershipType),
      phone: str(d.phone),
      phone_norm: normalizePhone(d.phone),
      email: str(d.email),
      email_norm: normalizeEmail(d.email),
    };
  }
  if (collection === 'families') {
    return {
      sector_id: str(d.sectorId),
      head_member_id: str(d.headMemberId),
      head_name: str(d.headOfFamily),
    };
  }
  return {
    name: str(d.name),
    leader_member_id: str(d.leaderId),
  };
}

// ── Operasi CRUD (dipanggil dari server/lib/db.ts) ───────────────────────────
export async function relGetAll(db: Queryable, collection: RelationalCollection): Promise<any[]> {
  const r = await db.query(`SELECT data FROM ${TABLE[collection]} ORDER BY updated_at ASC, id ASC`);
  return r.rows.map((row: any) => row.data);
}

export async function relGetOne(db: Queryable, collection: RelationalCollection, id: string): Promise<any | null> {
  const r = await db.query(`SELECT data FROM ${TABLE[collection]} WHERE id = $1`, [id]);
  return r.rows[0]?.data ?? null;
}

export async function relUpsert(db: Queryable, collection: RelationalCollection, id: string, data: unknown): Promise<void> {
  const obj = (data && typeof data === 'object') ? data as Record<string, unknown> : {};
  const cols = deriveColumns(collection, obj);
  const names = Object.keys(cols);
  const values = Object.values(cols);
  // $1 = id, $2 = data, $3.. = kolom terketik
  const insertCols = ['id', 'data', ...names].join(', ');
  const placeholders = ['$1', '$2::jsonb', ...names.map((_, i) => `$${i + 3}`)].join(', ');
  const updates = ['data = EXCLUDED.data', 'updated_at = NOW()', ...names.map(n => `${n} = EXCLUDED.${n}`)].join(', ');
  await db.query(
    `INSERT INTO ${TABLE[collection]} (${insertCols}) VALUES (${placeholders})
     ON CONFLICT (id) DO UPDATE SET ${updates}`,
    [id, JSON.stringify(obj), ...values]
  );
}

export async function relRemove(db: Queryable, collection: RelationalCollection, id: string): Promise<void> {
  await db.query(`DELETE FROM ${TABLE[collection]} WHERE id = $1`, [id]);
}

export async function relDeleteAll(db: Queryable, collection: RelationalCollection): Promise<void> {
  await db.query(`DELETE FROM ${TABLE[collection]}`);
}

export async function relCounts(db: Queryable): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const c of RELATIONAL_COLLECTIONS) {
    const r = await db.query(`SELECT COUNT(*)::int AS n FROM ${TABLE[c]}`);
    out[c] = r.rows[0].n;
  }
  return out;
}

/** Baris semua koleksi relasional dalam bentuk {collection, id, data} -- dipakai
 *  backup/ekspor supaya isi file backup tetap sama seperti di v1. */
export async function relExportRows(db: Queryable): Promise<{ collection: string; id: string; data: string }[]> {
  const rows: { collection: string; id: string; data: string }[] = [];
  for (const c of RELATIONAL_COLLECTIONS) {
    const r = await db.query(`SELECT id, data FROM ${TABLE[c]} ORDER BY updated_at ASC, id ASC`);
    for (const row of r.rows) rows.push({ collection: c, id: row.id, data: JSON.stringify(row.data) });
  }
  return rows;
}

// ── Migrasi sekali jalan dari gemas_store ────────────────────────────────────
export const LEGACY_PREFIX = '_legacy_';

/**
 * Pindahkan members/families/sectors dari gemas_store ke tabel relasional.
 * Idempoten: hanya koleksi yang MASIH punya baris di gemas_store yang dipindah.
 * Satu transaksi: baris disalin, jumlahnya dicocokkan, lalu baris lama di
 * gemas_store diganti nama koleksinya menjadi `_legacy_<koleksi>` (bukan
 * dihapus) sebagai cadangan untuk rollback.
 */
export async function migrateJemaatFromStore(pool: { connect: () => Promise<any> }): Promise<Record<string, number>> {
  const client = await pool.connect();
  const moved: Record<string, number> = {};
  try {
    await client.query('BEGIN');
    // Kunci supaya dua instance server yang start bersamaan tidak memigrasi dua kali.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('gemas-v2-jemaat-migration'))`);
    for (const c of RELATIONAL_COLLECTIONS) {
      const src = await client.query(
        'SELECT id, data FROM gemas_store WHERE collection = $1 ORDER BY updated_at ASC, id ASC',
        [c]
      );
      if (src.rows.length === 0) continue;
      for (const row of src.rows) {
        let parsed: unknown;
        try { parsed = JSON.parse(row.data); } catch { throw new Error(`Data ${c}/${row.id} bukan JSON valid — migrasi dibatalkan`); }
        await relUpsert(client, c, row.id, parsed);
      }
      const check = await client.query(
        `SELECT COUNT(*)::int AS n FROM ${TABLE[c]} WHERE id = ANY($1)`,
        [src.rows.map((r: any) => r.id)]
      );
      if (check.rows[0].n !== src.rows.length) {
        throw new Error(`Jumlah ${c} setelah migrasi (${check.rows[0].n}) tidak sama dengan sumber (${src.rows.length}) — dibatalkan`);
      }
      await client.query(
        `INSERT INTO gemas_store (collection, id, data, updated_at)
         SELECT $2, id, data, updated_at FROM gemas_store WHERE collection = $1
         ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
        [c, LEGACY_PREFIX + c]
      );
      await client.query('DELETE FROM gemas_store WHERE collection = $1', [c]);
      moved[c] = src.rows.length;
    }
    await client.query('COMMIT');
    return moved;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Ringkasan referensi yang tidak konsisten (anggota/keluarga yang menunjuk
 *  keluarga/sektor yang tidak ada). Dipakai sebelum menambahkan FOREIGN KEY. */
export async function jemaatIntegrityReport(db: Queryable) {
  const q = async (sql: string) => (await db.query(sql)).rows;
  return {
    membersWithMissingFamily: await q(`SELECT m.id, m.full_name, m.family_id FROM jemaat.members m
      WHERE m.family_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jemaat.families f WHERE f.id = m.family_id)`),
    membersWithMissingSector: await q(`SELECT m.id, m.full_name, m.sector_id FROM jemaat.members m
      WHERE m.sector_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jemaat.sectors s WHERE s.id = m.sector_id)`),
    familiesWithMissingSector: await q(`SELECT f.id, f.head_name, f.sector_id FROM jemaat.families f
      WHERE f.sector_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jemaat.sectors s WHERE s.id = f.sector_id)`),
    membersWithInvalidBirthDate: await q(`SELECT id, full_name, data->>'birthDate' AS birth_date FROM jemaat.members
      WHERE birth_date IS NULL AND COALESCE(data->>'birthDate','') <> ''`),
  };
}

/** Isi phone_norm & email_norm untuk baris yang ditulis sebelum kolom itu ada. Idempoten. */
export async function backfillContactNorm(db: Queryable): Promise<number> {
  const r = await db.query(
    `SELECT id, phone, email FROM jemaat.members
      WHERE (phone IS NOT NULL AND phone_norm IS NULL) OR (email IS NOT NULL AND email_norm IS NULL)`
  );
  let n = 0;
  for (const row of r.rows) {
    const phone = normalizePhone(row.phone);
    const email = normalizeEmail(row.email);
    if (!phone && !email) continue;
    await db.query(
      `UPDATE jemaat.members SET phone_norm = COALESCE($2, phone_norm), email_norm = COALESCE($3, email_norm) WHERE id = $1`,
      [row.id, phone, email]
    );
    n++;
  }
  return n;
}
