import pg from 'pg';
import bcrypt from 'bcryptjs';
import { initFinanceSchema } from './financeSchema.js';
import { handleFinanceInMemoryQuery, initFinanceInMemorySeed } from './financeInMemory.js';
import { isRelationalCollection, relGetAll, relGetOne, relUpsert, relRemove, relCounts, relDeleteAll, JEMAAT_SCHEMA_SQL, migrateJemaatFromStore, RELATIONAL_COLLECTIONS, backfillContactNorm } from './jemaatStore.js';
import { JEMAAT_AUTH_SCHEMA_SQL } from './jemaatAuth.js';
import { JEMAAT_OFFERING_SCHEMA_SQL } from './jemaatOffering.js';
import { JEMAAT_CONSENT_SCHEMA_SQL } from './jemaatConsent.js';
import { SERVICE_SCHEDULING_SCHEMA_SQL } from './serviceScheduling.js';

const { Pool } = pg;

// Kolom bertipe DATE (OID 1082, mis. voucher_date, transaction_date, start_date/
// end_date periode fiskal) secara default di-parse node-postgres jadi objek JS
// Date pada tengah malam LOKAL proses Node. Begitu objek itu diserialisasi lewat
// JSON.stringify() (res.json) -> toISOString() yang selalu UTC, tanggal
// kalendernya mundur 1 hari di server dengan timezone UTC+ (mis. Asia/Jakarta:
// "2027-01-01" -> "2026-12-31T17:00:00.000Z"). Nilai yang sudah bergeser itu lalu
// dikirim balik klien sebagai parameter (mis. transaction_date) dan gagal di
// validasi periode fiskal ("Tanggal transaksi di luar periode Tahun Fiskal").
// DATE adalah tanggal kalender tanpa jam/zona, jadi cukup dikembalikan sebagai
// string 'YYYY-MM-DD' apa adanya -- tidak ada konversi, tidak ada pergeseran.
// TIMESTAMPTZ/TIMESTAMP (OID 1184/1114) sengaja TIDAK diubah: itu instant
// absolut, representasi toISOString() memang benar untuk tipe tsb.
pg.types.setTypeParser(1082, (value: string) => value);

interface StoreRow {
  collection: string;
  id: string;
  data: string;
  updated_at: Date;
}

// In-memory fallback store
const inMemoryStore = new Map<string, Map<string, StoreRow>>();
let isUsingInMemory = false;
let pool: pg.Pool | null = null;

function getStoreCollection(collection: string) {
  if (!inMemoryStore.has(collection)) {
    inMemoryStore.set(collection, new Map());
  }
  return inMemoryStore.get(collection)!;
}

// Bug fix (QA pass 2026-09-15, finding F-2): sebelumnya SEMUA 15 akun seed
// ini (dev/fallback only, lihat gate H-1 di atas -- tidak pernah dibuat di
// production) diberi role 'Admin'. Karena kita tidak tahu peran nyata 13
// orang bernama di bawah ini (tidak boleh menebak jabatan mereka -- lihat
// catatan "jangan mengarang fakta"), yang diubah hanya PRINSIPNYA: akun
// generik yang namanya sendiri sudah menyatakan "administrator"
// (pipi/admin/admin_caps) tetap Admin, selebihnya default ke role
// ter-rendah ('Operator') mengikuti prinsip least-privilege-by-default utk
// data seed. Kalau orang2 ini punya peran sungguhan (mis. Majelis, Ketua
// Sektor), sesuaikan manual lewat menu List User setelah login.
function seedDefaultUsersInMemory() {
  const usersCol = getStoreCollection('users');
  const initialUsers: { name: string; username: string; password: string; role: 'Admin' | 'Operator' }[] = [
    { name: 'Pipi', username: 'pipi', password: 'pipi123', role: 'Admin' },
    { name: 'Administrator', username: 'admin', password: 'admin123', role: 'Admin' },
    { name: 'Admin', username: 'admin_caps', password: 'Admin123', role: 'Admin' },
    { name: 'Polii', username: 'polii', password: 'Poli123', role: 'Operator' },
    { name: 'Hendri', username: 'hendri', password: 'Hendri123', role: 'Operator' },
    { name: 'Edo', username: 'edo', password: 'Edo123', role: 'Operator' },
    { name: 'Julian', username: 'julian', password: 'Julian123', role: 'Operator' },
    { name: 'Krisni', username: 'krisni', password: 'Krisni123', role: 'Operator' },
    { name: 'Djimy', username: 'djimy', password: 'Djimy123', role: 'Operator' },
    { name: 'Meyke', username: 'meyke', password: 'Meyke123', role: 'Operator' },
    { name: 'Otrie', username: 'otrie', password: 'Otrie123', role: 'Operator' },
    { name: 'Gita', username: 'gita', password: 'Gita123', role: 'Operator' },
    { name: 'Emmy', username: 'emmy', password: 'Emmy123', role: 'Operator' },
    { name: 'Sine', username: 'sine', password: 'Sine123', role: 'Operator' },
    { name: 'Todo', username: 'todo', password: 'Todo123', role: 'Operator' },
    { name: 'Nikky', username: 'nikky', password: 'Nikky123', role: 'Operator' },
  ];

  const now = new Date().toISOString();
  for (const u of initialUsers) {
    const existing = Array.from(usersCol.values()).find(
      row => JSON.parse(row.data).username === u.username
    );
    if (!existing) {
      const id = `u_${u.username}`;
      const hashed = bcrypt.hashSync(u.password, 10);
      const dataObj = {
        id,
        name: u.name,
        username: u.username,
        password: hashed,
        role: u.role,
        email: '',
        isActive: true,
        // Audit gap fix: seluruh user awal ini pakai password default pola
        // "Nama123" yang tertulis di source code -- wajib ganti password saat
        // login pertama (ditegakkan lewat PUT /api/auth/change-password &
        // field ini di respons login/me, lihat server/routes/auth.ts).
        mustChangePassword: true,
        createdAt: now,
        updatedAt: now,
      };
      usersCol.set(id, {
        collection: 'users',
        id,
        data: JSON.stringify(dataObj),
        updated_at: new Date(),
      });
    }
  }
}

// Only development and tests can initialize a temporary store.
function seedDefaultUsersInMemoryIfAllowed() {
  if (process.env.NODE_ENV === 'production') {
    console.warn('[DB] Production tanpa koneksi PostgreSQL -- TIDAK membuat akun default (lihat security fix H-1). Perbaiki DATABASE_URL secepatnya.');
    return;
  }
  seedDefaultUsersInMemory();
}

// Mock query runner for in-memory operations
async function mockQuery<T = any>(sql: string, params: any[] = []): Promise<{ rows: T[] }> {
  const trimmed = sql.trim();

  // BEGIN / COMMIT / ROLLBACK
  if (/^(BEGIN|COMMIT|ROLLBACK)/i.test(trimmed)) {
    return { rows: [] };
  }

  // SELECT 1 (health check)
  if (/^SELECT\s+1/i.test(trimmed)) {
    return { rows: [{ '?column?': 1 } as any] };
  }

  // CREATE TABLE IF NOT EXISTS
  if (/^CREATE\s+TABLE/i.test(trimmed)) {
    return { rows: [] };
  }

  // Intercept finance schema operations for in-memory mode
  if (/finance\./i.test(trimmed)) {
    return handleFinanceInMemoryQuery(trimmed, params) as { rows: T[] };
  }

  // SELECT data FROM gemas_store WHERE collection = $1 AND id = $2
  if (/SELECT\s+data\s+FROM\s+gemas_store\s+WHERE\s+collection\s*=\s*\$1\s+AND\s+id\s*=\s*\$2/i.test(trimmed)) {
    const [col, id] = params;
    const map = inMemoryStore.get(col);
    if (!map) return { rows: [] };
    const row = map.get(id);
    if (!row) return { rows: [] };
    return { rows: [{ data: row.data } as any] };
  }

  // SELECT data FROM gemas_store WHERE collection = $1 ORDER BY updated_at ASC
  if (/SELECT\s+data\s+FROM\s+gemas_store\s+WHERE\s+collection\s*=\s*\$1/i.test(trimmed)) {
    const col = params[0];
    const map = inMemoryStore.get(col);
    if (!map) return { rows: [] };
    const sorted = Array.from(map.values()).sort(
      (a, b) => a.updated_at.getTime() - b.updated_at.getTime()
    );
    return { rows: sorted.map(r => ({ data: r.data }) as any) };
  }

  // SELECT collection, id, data FROM gemas_store ORDER BY collection, updated_at ASC
  if (/SELECT\s+collection,\s*id,\s*data\s+FROM\s+gemas_store/i.test(trimmed)) {
    const allRows: StoreRow[] = [];
    for (const [, map] of inMemoryStore) {
      for (const [, row] of map) {
        allRows.push(row);
      }
    }
    allRows.sort((a, b) => {
      if (a.collection !== b.collection) return a.collection.localeCompare(b.collection);
      return a.updated_at.getTime() - b.updated_at.getTime();
    });
    return {
      rows: allRows.map(r => ({ collection: r.collection, id: r.id, data: r.data }) as any),
    };
  }

  // SELECT collection, COUNT(*) as cnt FROM gemas_store GROUP BY collection
  if (/SELECT\s+collection,\s*COUNT\(\*\)\s+as\s+cnt/i.test(trimmed)) {
    const rows: { collection: string; cnt: string }[] = [];
    for (const [col, map] of inMemoryStore) {
      rows.push({ collection: col, cnt: String(map.size) });
    }
    return { rows: rows as any };
  }

  // INSERT INTO gemas_store ... ON CONFLICT (collection, id) DO UPDATE SET
  // data = jsonb_set(...lastNumber...) RETURNING data
  // Dipakai server/routes/letterNumbers.ts untuk penomoran surat atomik (satu
  // statement UPSERT yang increment lastNumber dari nilai TERBARU di baris,
  // meniru cara finance.voucher_sequences ditangani khusus di financeInMemory.ts).
  // HARUS dicek SEBELUM pola "INSERT INTO gemas_store" generik di bawah ini —
  // pola generik itu selalu menimpa dengan nilai awal ($3) dan tidak pernah
  // increment, sehingga counter nomor surat akan selalu balik ke 1 kalau baris
  // ini tidak ada di atasnya.
  if (/INSERT\s+INTO\s+gemas_store[\s\S]*ON CONFLICT[\s\S]*lastNumber/i.test(trimmed)) {
    const [col, id, initialData] = params;
    const map = getStoreCollection(col);
    const existing = map.get(id);
    let dataStr: string;
    if (existing) {
      const parsed = JSON.parse(existing.data);
      const lastNumber = (parsed.lastNumber || 0) + 1;
      dataStr = JSON.stringify({ ...parsed, lastNumber });
    } else {
      dataStr = typeof initialData === 'string' ? initialData : JSON.stringify(initialData);
    }
    map.set(id, { collection: col, id, data: dataStr, updated_at: new Date() });
    return { rows: [{ data: dataStr } as any] };
  }

  // INSERT INTO gemas_store (collection, id, data, updated_at) VALUES ($1, $2, $3, NOW()) ...
  if (/INSERT\s+INTO\s+gemas_store/i.test(trimmed)) {
    const [col, id, data] = params;
    const map = getStoreCollection(col);
    map.set(id, {
      collection: col,
      id,
      data: typeof data === 'string' ? data : JSON.stringify(data),
      updated_at: new Date(),
    });
    return { rows: [] };
  }

  // DELETE FROM gemas_store WHERE collection = $1 AND id = $2
  if (/DELETE\s+FROM\s+gemas_store\s+WHERE\s+collection\s*=\s*\$1\s+AND\s+id\s*=\s*\$2/i.test(trimmed)) {
    const [col, id] = params;
    const map = inMemoryStore.get(col);
    if (map) map.delete(id);
    return { rows: [] };
  }

  // DELETE FROM gemas_store WHERE collection = $1
  if (/DELETE\s+FROM\s+gemas_store\s+WHERE\s+collection\s*=\s*\$1/i.test(trimmed)) {
    const col = params[0];
    inMemoryStore.delete(col);
    return { rows: [] };
  }

  // DELETE FROM gemas_store (truncate all)
  if (/DELETE\s+FROM\s+gemas_store$/i.test(trimmed)) {
    inMemoryStore.clear();
    seedDefaultUsersInMemoryIfAllowed();
    return { rows: [] };
  }

  // DELETE FROM gemas_store WHERE collection = $1 AND data::jsonb->>'memberId' = $2
  if (/data::jsonb->>'memberId'/i.test(trimmed)) {
    const [col, memberId] = params;
    const map = inMemoryStore.get(col);
    if (map) {
      for (const [id, row] of map.entries()) {
        try {
          const parsed = JSON.parse(row.data);
          if (parsed.memberId === memberId) {
            map.delete(id);
          }
        } catch {
          // ignore
        }
      }
    }
    return { rows: [] };
  }

  return { rows: [] };
}

const mockPool = {
  query: mockQuery,
  connect: async () => ({
    query: mockQuery,
    release: () => {},
  }),
  on: () => {},
  end: async () => {},
} as unknown as pg.Pool;

export function isUsingInMemoryStore(): boolean {
  return isUsingInMemory;
}

export function getPool(): pg.Pool {
  if (isUsingInMemory) {
    return mockPool;
  }

  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      if (process.env.NODE_ENV === 'production') throw new Error('PostgreSQL wajib tersedia di produksi');
      console.warn('[DB] DATABASE_URL not set — using in-memory store fallback');
      isUsingInMemory = true;
      seedDefaultUsersInMemoryIfAllowed();
      return mockPool;
    }
    try {
      pool = new Pool({
        connectionString,
        max: process.env.GEMAS_LAB_SOCKET
          ? (/^[234]$/.test(process.env.GEMAS_POOL_MAX ?? '') ? Number(process.env.GEMAS_POOL_MAX) : 4)
          : 10,
        ...(process.env.GEMAS_LAB_SOCKET ? { idle_in_transaction_session_timeout: 60000 } : {}),
        idleTimeoutMillis: process.env.GEMAS_LAB_SOCKET ? 5000 : 30000,
        connectionTimeoutMillis: 5000,
      });
      pool.on('error', (err) => {
        console.error('[DB] Unexpected pool error:', err.message);
      });
    } catch {
      if (process.env.NODE_ENV === 'production') throw new Error('Pool PostgreSQL gagal diinisialisasi');
      console.warn('[DB] Failed to initialize PostgreSQL pool — using in-memory store fallback');
      isUsingInMemory = true;
      seedDefaultUsersInMemoryIfAllowed();
      return mockPool;
    }
  }
  return pool;
}

export async function initSchema() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    if (process.env.NODE_ENV === 'production') throw new Error('PostgreSQL wajib tersedia di produksi');
    console.log('[DB] Running with in-memory database store (fallback)');
    isUsingInMemory = true;
    seedDefaultUsersInMemoryIfAllowed();
    initFinanceInMemorySeed();
    return;
  }

  try {
    const p = getPool();
    await p.query(`
      CREATE TABLE IF NOT EXISTS gemas_store (
        collection TEXT NOT NULL,
        id         TEXT NOT NULL,
        data       TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (collection, id)
      )
    `);
    if (process.env.GEMAS_LAB_SOCKET) {
      await p.query(`CREATE INDEX IF NOT EXISTS gemas_audit_recent ON gemas_store(updated_at DESC)
        WHERE collection IN ('activityLogs','audit_logs')`);
    }
    console.log('[DB] PostgreSQL schema initialized successfully');

    try {
      await initFinanceSchema(p);
      console.log('[DB] Finance Add-on schema initialized successfully');
    } catch (financeErr: any) {
      if (process.env.GEMAS_LAB_SOCKET || process.env.NODE_ENV === 'production') throw financeErr;
      console.warn('[DB] Finance Add-on schema initialization failed: ' + financeErr.message);
    }
  } catch (err: any) {
    if (process.env.NODE_ENV === 'production') throw new Error('Koneksi atau inisialisasi skema PostgreSQL gagal');
    console.warn('[DB] Could not connect to PostgreSQL database (' + err.message + ') — falling back to in-memory store');
    isUsingInMemory = true;
    seedDefaultUsersInMemoryIfAllowed();
    return;
  }

  // GEMAS v2: data jemaat relasional (lihat server/lib/jemaatStore.ts). Sengaja DI
  // LUAR try/catch di atas: kalau skema/migrasi jemaat gagal, server harus gagal
  // start (terlihat di health check) -- BUKAN diam-diam jatuh ke mode in-memory
  // dan berjalan tanpa data jemaat.
  const p = getPool();
  await p.query(JEMAAT_SCHEMA_SQL);
  const moved = await migrateJemaatFromStore(p);
  if (Object.keys(moved).length > 0) {
    console.log('[DB] Migrasi data jemaat ke tabel relasional: ' + JSON.stringify(moved));
  }
  const filled = await backfillContactNorm(p);
  if (filled > 0) console.log(`[DB] phone_norm/email_norm diisi untuk ${filled} anggota`);
  await p.query(JEMAAT_AUTH_SCHEMA_SQL);
  await p.query(JEMAAT_OFFERING_SCHEMA_SQL);
  await p.query(JEMAAT_CONSENT_SCHEMA_SQL);
  await p.query(SERVICE_SCHEDULING_SCHEMA_SQL);
  // Tabel modul (modules/<id>/server.ts) -- dibuat walau modulnya mati.
  const { initModuleSchemas } = await import('./modules.js');
  await initModuleSchemas();
}

// Koleksi jemaat (members/families/sectors) disimpan di tabel relasional saat
// memakai PostgreSQL; mode in-memory tetap memakai gemas_store tiruan.
function useRelational(collection: string): boolean {
  return !isUsingInMemory && isRelationalCollection(collection);
}

export async function getAll<T = unknown>(collection: string): Promise<T[]> {
  if (useRelational(collection)) return relGetAll(getPool(), collection as any) as Promise<T[]>;
  const result = await getPool().query<{ data: string }>(
    'SELECT data FROM gemas_store WHERE collection = $1 ORDER BY updated_at ASC',
    [collection]
  );
  return result.rows.map(r => JSON.parse(r.data) as T);
}

/**
 * Versi terpaginasi dari getAll(). Diimplementasikan sebagai slice JS di atas
 * hasil getAll() yang sudah ada (BUKAN query SQL baru dengan LIMIT/OFFSET) —
 * ini penting karena mockQuery() (fallback in-memory) hanya mengenali pola SQL
 * yang sudah didaftarkan secara eksplisit; SQL baru akan diam-diam mengembalikan
 * rows kosong. Opsional & backward-compatible: caller lama yang masih memanggil
 * getAll() polos sama sekali tidak terpengaruh.
 */
export async function getAllPaged<T = unknown>(
  collection: string,
  page: number,
  pageSize: number,
  reverse = false
): Promise<{ items: T[]; total: number }> {
  const all = await getAll<T>(collection);
  if (reverse) all.reverse();
  const total = all.length;
  const offset = (page - 1) * pageSize;
  const items = all.slice(offset, offset + pageSize);
  return { items, total };
}

export async function getOne<T = unknown>(collection: string, id: string): Promise<T | null> {
  if (useRelational(collection)) return relGetOne(getPool(), collection as any, id) as Promise<T | null>;
  const result = await getPool().query<{ data: string }>(
    'SELECT data FROM gemas_store WHERE collection = $1 AND id = $2 LIMIT 1',
    [collection, id]
  );
  if (result.rows.length === 0) return null;
  return JSON.parse(result.rows[0].data) as T;
}

export async function upsert(collection: string, id: string, data: unknown) {
  if (useRelational(collection)) { await relUpsert(getPool(), collection as any, id, data); return; }
  await getPool().query(
    `INSERT INTO gemas_store (collection, id, data, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (collection, id)
     DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [collection, id, JSON.stringify(data)]
  );
}

export async function remove(collection: string, id: string) {
  if (useRelational(collection)) { await relRemove(getPool(), collection as any, id); return; }
  await getPool().query(
    'DELETE FROM gemas_store WHERE collection = $1 AND id = $2',
    [collection, id]
  );
}

export async function getAllCollectionCounts(): Promise<Record<string, number>> {
  const result = await getPool().query<{ collection: string; cnt: string }>(
    'SELECT collection, COUNT(*) as cnt FROM gemas_store GROUP BY collection ORDER BY collection'
  );
  const counts: Record<string, number> = {};
  result.rows.forEach(r => { counts[r.collection] = Number(r.cnt); });
  if (!isUsingInMemory) Object.assign(counts, await relCounts(getPool()));
  return counts;
}

export async function truncateAll(): Promise<void> {
  await getPool().query('DELETE FROM gemas_store');
  if (!isUsingInMemory) {
    for (const c of RELATIONAL_COLLECTIONS) await relDeleteAll(getPool(), c);
  }
}

/** Batch upsert dalam satu transaksi */
export async function batchUpsert(
  items: { collection: string; id: string; data: unknown }[]
): Promise<void> {
  if (items.length === 0) return;
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    for (const item of items) {
      if (useRelational(item.collection)) {
        await relUpsert(client, item.collection as any, item.id, item.data);
        continue;
      }
      await client.query(
        `INSERT INTO gemas_store (collection, id, data, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (collection, id)
         DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
        [item.collection, item.id, JSON.stringify(item.data)]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
