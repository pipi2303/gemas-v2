// ============================================================
// FINANCE ADD-ON MODULE — Backup & Restore skema relasional
// ============================================================
// Gap produksi (ditemukan lewat audit "apalagi yang kurang", 2026-10-02):
// backup harian otomatis (server/index.ts runBackup()) dan backup manual
// (GET /api/backup/export) SEBELUMNYA hanya mem-backup tabel gemas_store
// (JSON blob generik dipakai hampir semua modul GEMAS) -- skema relasional
// Finance Add-on (finance.* di Postgres: voucher/transaksi/jurnal/RKA/dst)
// TIDAK PERNAH ikut ter-backup sama sekali. Kalau database production
// hilang/korup, seluruh data keuangan double-entry hilang permanen walau
// backup "berhasil" setiap hari -- modul paling kritis justru yang diam-diam
// tidak ter-backup.
//
// Dibuat sebagai modul TERPISAH (bukan ditambahkan langsung di server/
// index.ts atau routes/backup.ts) supaya dipakai BERSAMA oleh backup
// otomatis (cron, server/index.ts) dan backup manual (routes/backup.ts),
// tanpa duplikasi logic dump/restore.
//
// DAFTAR TABEL DIAMBIL DINAMIS lewat information_schema (BUKAN daftar
// hardcoded) -- supaya tabel finance.* baru yang ditambahkan di masa depan
// (lihat financeSchema.ts) OTOMATIS ikut ter-backup tanpa perlu ingat
// mengubah file ini juga. Inilah akar masalah gap ini pertama kali terjadi:
// backup lama mengasumsikan "semua data ada di gemas_store", jadi tidak ada
// satu pun tempat yang ikut diperbarui saat skema finance ditambahkan
// belakangan.
//
// CATATAN PENTING soal kolom DATE (voucher_date, transaction_date,
// start_date/end_date Tahun Fiskal & Periode, dst): driver node-postgres
// mem-parse kolom bertipe DATE murni (BUKAN TIMESTAMPTZ) jadi objek JS Date
// pada TENGAH MALAM WAKTU LOKAL proses Node (constructor `new Date(year,
// month-1, day)`, bukan UTC). Kalau nilai itu di-serialize apa adanya lewat
// JSON.stringify() (yang otomatis memanggil .toISOString(), SELALU dalam
// UTC), tanggalnya bisa BERGESER MUNDUR SATU HARI setiap kali proses Node
// berjalan di timezone dengan offset positif dari UTC (mis. server ini yang
// pernah teramati berjalan dengan TZ=Asia/Jakarta/WIB UTC+7, sementara
// Postgres sendiri "timezone"-nya Etc/UTC) -- bug ini DIKONFIRMASI nyata
// lewat test (server/test/financeTransaction.test.ts & financeGlobalSearch.
// test.ts sempat gagal di sandbox CI ini dengan gejala "Tanggal transaksi di
// luar periode Tahun Fiskal yang dipilih" akibat pergeseran tanggal yang
// persis sama, hilang total begitu dijalankan dengan TZ=UTC). serializeRow()
// di bawah SENGAJA mendeteksi kolom DATE lewat OID tipe asli dari hasil
// query (1082 = date) dan membacanya pakai local-getters (getFullYear/
// getMonth/getDate -- BUKAN toISOString()) supaya tanggal kalender yang
// direkam Postgres terbaca balik dengan benar apa pun timezone proses Node
// yang menjalankannya, lalu disimpan sebagai teks 'YYYY-MM-DD' polos (bukan
// objek Date) di file backup, supaya tidak ada kesempatan round-trip lewat
// toISOString() lagi sama sekali. Kolom TIMESTAMPTZ (OID 1184) / TIMESTAMP
// (1114) TETAP memakai toISOString() seperti biasa -- untuk tipe itu,
// representasi UTC memang representasi yang benar & utuh (instant yang
// sama, bukan tanggal kalender lokal), jadi tidak ada bug di sana.
// ============================================================

const PG_OID_DATE = 1082;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Minimal shape dipakai supaya fungsi di file ini bisa menerima baik
 *  pg.Pool (dump, dipanggil di luar transaksi) maupun pg.PoolClient (restore,
 *  WAJIB dipanggil di dalam satu transaksi yang sama dgn pemanggil) tanpa
 *  bentrok tipe antara keduanya di @types/pg. */
type PgQueryable = {
  query: (text: string, params?: any[]) => Promise<{ rows: any[]; fields?: { name: string; dataTypeID: number }[] }>;
};

/** Ambil daftar semua base table di schema `finance` (bukan view/materialized
 *  view, mis. finance.v_general_ledger ikut terfilter keluar) -- dinamis,
 *  lihat catatan besar di atas kenapa ini sengaja bukan daftar hardcoded. */
export async function listFinanceTables(db: PgQueryable): Promise<string[]> {
  const res = await db.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'finance' AND table_type = 'BASE TABLE'
     ORDER BY table_name`
  );
  return res.rows.map(r => r.table_name as string);
}

/** Ambil daftar nama kolom ASLI (dari katalog Postgres, bukan dari isi
 *  backup) untuk satu tabel finance.* -- dipakai restoreFinanceSchema()
 *  sebagai whitelist supaya nama kolom yang dipakai menyusun SQL INSERT
 *  SELALU berasal dari skema live yang sudah ada, tidak pernah langsung
 *  dari isi file backup (defense-in-depth terhadap identifier yang aneh,
 *  walau jalur ini sudah dibatasi hanya untuk backup hasil enkripsi
 *  sendiri -- lihat komentar di routes/backup.ts). */
async function listTableColumns(db: PgQueryable, table: string): Promise<string[]> {
  const res = await db.query(
    // is_generated = 'NEVER': kolom hasil hitung (GENERATED ALWAYS AS ... STORED,
    // mis. budget_lines.available_amount) tidak boleh ikut di-INSERT/UPSERT --
    // Postgres menolak ("cannot insert a non-DEFAULT value") dan seluruh restore
    // gagal begitu ada satu baris RKA. Nilainya dihitung ulang otomatis.
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'finance' AND table_name = $1 AND is_generated = 'NEVER'
     ORDER BY ordinal_position`,
    [table]
  );
  return res.rows.map(r => r.column_name as string);
}

/** Kolom primary key ASLI satu tabel finance.* (dari katalog Postgres). Dipakai
 *  sebagai target ON CONFLICT saat restore -- BUKAN asumsi kolom `id`, karena
 *  ada tabel pengaturan (mis. finance.asset_accounting_settings) yang kuncinya
 *  organization_id dan tidak punya kolom `id` sama sekali. */
async function listPrimaryKeyColumns(db: PgQueryable, table: string): Promise<string[]> {
  const res = await db.query(
    `SELECT a.attname AS column_name
       FROM pg_index i
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
      WHERE i.indrelid = ('finance.' || quote_ident($1))::regclass AND i.indisprimary
      ORDER BY array_position(i.indkey::int2[], a.attnum)`,
    [table]
  );
  return res.rows.map(r => r.column_name as string);
}

/** Ubah satu baris hasil query jadi object yang aman di-JSON.stringify --
 *  lihat catatan DATE di kepala file. `fields` adalah metadata kolom dari
 *  node-pg (QueryResult.fields), dipakai untuk tahu OID tipe asli tiap
 *  kolom (DATE vs TIMESTAMPTZ sama-sama muncul sebagai instanceof Date,
 *  tidak bisa dibedakan dari nilainya saja). */
function serializeRow(row: Record<string, any>, fields: { name: string; dataTypeID: number }[]): Record<string, any> {
  const oidByColumn = new Map(fields.map(f => [f.name, f.dataTypeID]));
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value instanceof Date) {
      out[key] = oidByColumn.get(key) === PG_OID_DATE
        ? `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`
        : value.toISOString();
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** Dump seluruh isi schema finance.* sebagai { [namaTabel]: baris[] } --
 *  dipakai backup harian otomatis (server/index.ts) & backup manual
 *  (routes/backup.ts GET /export), supaya cuma ada SATU implementasi. */
export async function dumpFinanceSchema(db: PgQueryable): Promise<Record<string, any[]>> {
  const tables = await listFinanceTables(db);
  const out: Record<string, any[]> = {};
  for (const table of tables) {
    const res = await db.query(`SELECT * FROM finance.${table}`);
    out[table] = res.rows.map(row => serializeRow(row, res.fields ?? []));
  }
  return out;
}

/**
 * Restore schema finance.* dari hasil dumpFinanceSchema() -- WAJIB dipanggil
 * di dalam transaksi yang sudah di-BEGIN oleh pemanggil, lewat `client` yang
 * sama (pola atomicity sama seperti restore gemas_store di routes/backup.ts),
 * supaya kegagalan di tengah jalan (mis. 1 tabel korup) tidak meninggalkan
 * sebagian tabel finance kosong/setengah terisi secara permanen.
 *
 * Urutan dependensi FK antar ~36 tabel finance.* TIDAK dihitung manual (rawan
 * salah & gampang usang kalau skema berubah) -- sebagai gantinya trigger
 * (termasuk trigger internal penegak FK, yang di Postgres memang
 * diimplementasi sebagai trigger) dimatikan sementara per tabel (ALTER TABLE
 * ... DISABLE TRIGGER ALL) sebelum delete+insert, lalu dinyalakan lagi
 * sesudahnya. Ini aman karena: (1) seluruhnya ada di SATU transaksi yang sama
 * -- kalau gagal di tengah, ROLLBACK oleh pemanggil membatalkan juga
 * perubahan DISABLE/ENABLE TRIGGER-nya (DDL di Postgres transaksional), (2)
 * tidak butuh hak akses superuser (beda dari `SET session_replication_role`,
 * yang di banyak setup Postgres terkelola TIDAK diizinkan untuk role
 * aplikasi biasa) -- cukup jadi pemilik tabel, yang pasti dimiliki oleh role
 * yang sama yang menjalankan initSchema().
 *
 * Insert memakai INSERT ... ON CONFLICT (<primary key tabel>) DO UPDATE (upsert per-PK),
 * BUKAN asumsi tabel kosong -- konsisten dengan restore gemas_store yang
 * sudah ada (clearFirst opsional, bukan satu-satunya jalur aman).
 */
export async function restoreFinanceSchema(
  client: PgQueryable,
  data: Record<string, any[]>,
  opts: { clearFirst: boolean }
): Promise<{ restored: number; tables: number }> {
  const allTables = await listFinanceTables(client);
  const tablesToRestore = allTables.filter(t => Array.isArray(data[t]) && data[t].length >= 0);
  if (tablesToRestore.length === 0) return { restored: 0, tables: 0 };

  for (const table of tablesToRestore) {
    await client.query(`ALTER TABLE finance.${table} DISABLE TRIGGER ALL`);
  }

  let restored = 0;
  try {
    if (opts.clearFirst) {
      for (const table of tablesToRestore) {
        await client.query(`DELETE FROM finance.${table}`);
      }
    }

    for (const table of tablesToRestore) {
      const rows = data[table];
      if (!rows || rows.length === 0) continue;

      // Whitelist nama kolom dari katalog Postgres live (bukan dari isi
      // backup) -- lihat komentar listTableColumns(). Baris backup yang
      // punya kolom lebih sedikit dari skema sekarang (backup versi lama)
      // tetap bisa direstore: kolom yang tidak disebut cukup dibiarkan
      // terisi DEFAULT-nya oleh Postgres.
      const liveColumns = new Set(await listTableColumns(client, table));
      const columns = Object.keys(rows[0]).filter(c => liveColumns.has(c));
      if (columns.length === 0) continue;

      // Target konflik = primary key tabel itu sendiri (bukan selalu `id`).
      const pkColumns = await listPrimaryKeyColumns(client, table);
      const pkInBackup = pkColumns.length > 0 && pkColumns.every(c => columns.includes(c));
      const conflictTarget = pkInBackup ? `(${pkColumns.map(c => `"${c}"`).join(', ')})` : '';
      const updateSet = pkInBackup
        ? columns.filter(c => !pkColumns.includes(c)).map(c => `"${c}" = EXCLUDED."${c}"`).join(', ')
        : '';
      const colList = columns.map(c => `"${c}"`).join(', ');

      const CHUNK = 200;
      for (let i = 0; i < rows.length; i += CHUNK) {
        const chunk = rows.slice(i, i + CHUNK);
        const values: any[] = [];
        const tuples = chunk.map((row, ri) => {
          const placeholders = columns.map((c, ci) => {
            values.push(row[c] ?? null);
            return `$${ri * columns.length + ci + 1}`;
          });
          return `(${placeholders.join(', ')})`;
        });
        const sql = updateSet
          ? `INSERT INTO finance.${table} (${colList}) VALUES ${tuples.join(', ')} ON CONFLICT ${conflictTarget} DO UPDATE SET ${updateSet}`
          : `INSERT INTO finance.${table} (${colList}) VALUES ${tuples.join(', ')} ON CONFLICT ${conflictTarget} DO NOTHING`;
        await client.query(sql, values);
        restored += chunk.length;
      }
    }
  } finally {
    // SELALU dinyalakan lagi. Kalau terjadi error di atas, exception tetap
    // dilempar ke pemanggil (yang akan ROLLBACK transaksinya -- membatalkan
    // juga DISABLE TRIGGER-nya), tapi blok ini mencegah tabel tertinggal
    // dalam keadaan trigger mati kalau pemanggil karena suatu hal memilih
    // tidak rollback.
    for (const table of tablesToRestore) {
      await client.query(`ALTER TABLE finance.${table} ENABLE TRIGGER ALL`).catch(() => {});
    }
  }

  return { restored, tables: tablesToRestore.length };
}
