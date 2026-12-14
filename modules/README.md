# Modul GEMAS v2

Setiap menu baru dibuat sebagai modul: satu folder, bisa dinyalakan/dimatikan
per gereja di **Admin Sistem → Modul & Fitur**, tanpa mengubah file inti aplikasi.

## Isi folder `modules/<id>/`

| File | Isi | Wajib |
|---|---|---|
| `meta.ts` | Identitas, kelompok, prasyarat, menu, hak akses (`defineModuleMeta`) | Ya |
| `server.ts` | `schemaSql`, `router` (pengurus), `jemaatRouter`, `backupTables`, `migrations` | Bila ada data/API |
| `client.tsx` | Halaman di aplikasi pengurus | Bila ada menu |
| `jemaat.tsx` | Kartu di aplikasi jemaat | Opsional |

Contoh lengkap: `modules/tautan-penting/`.

## Mendaftarkan modul (satu baris per registri)

1. `registry.meta.ts` — `MODULE_METAS`
2. `registry.server.ts` — `PARTS`
3. `registry.client.tsx` — `CLIENT_PARTS` (komponen halaman + ikon)
4. `registry.jemaat.ts` — `JEMAAT_PARTS` (bila `jemaatWidget: true`)

## Aturan

- **`defaultEnabled: false`** untuk modul baru. Modul masuk production dalam keadaan mati.
- **`id` tidak pernah diganti** — menjadi bagian URL (`/api/m/<id>`), sakelar, dan backup.
- **Kelompok**: A = mandiri, B = butuh data jemaat relasional, C = butuh portal jemaat (OTP).
  Prasyarat ditulis di `requires` (`'postgres'`, `'otp'`) dan dicek saat Admin menyalakan.
- **Hak akses**: `permissionModule` menumpang modul kasar yang sudah ada di matriks
  (mis. `'Peribadahan & Kegiatan'`). Rute dijaga `requirePermission(meta.permissionKey)`.
- **Tabel sendiri** di skema `mod_<id_dengan_underscore>`, DDL idempoten
  (`CREATE ... IF NOT EXISTS`), kolom primary key `id`, dan didaftarkan di `backupTables`
  supaya ikut backup/restore.
- **Data diambil lewat API modul sendiri**, bukan lewat `AppContext`.
- **Mematikan modul tidak menghapus data.**
- Validasi input di server; tautan/URL hanya `http(s)`.
- Tulis tes di `server/test/` (lihat `modules.test.ts`).

## Rute yang otomatis dipasang

| Rute | Penjaga otomatis |
|---|---|
| `/api/m/<id>/*` | login pengurus + modul menyala (404 bila mati) |
| `/api/v2/jemaat/m/<id>/*` | modul menyala + sesi jemaat |

## Mengubah skema setelah rilis (`migrations`)

`schemaSql` hanya untuk bentuk awal tabel (`CREATE ... IF NOT EXISTS`). Perubahan
sesudah modul dipakai gereja (tambah kolom, index, isi ulang data) ditulis sebagai
migrasi bernomor di `server.ts`:

```ts
migrations: [
  { version: 1, name: 'index urutan tampil', sql: 'CREATE INDEX ...' },
  { version: 2, name: 'kolom ikon', sql: 'ALTER TABLE mod_x.items ADD COLUMN icon TEXT' },
]
```

- Versi 1, 2, 3, ... berurutan; tiap versi jalan sekali per database dalam satu
  transaksi dan dicatat di `gemas_modules.migrations`.
- Jangan mengubah/menghapus migrasi yang sudah rilis (server memberi peringatan bila
  isinya berubah); tambahkan versi baru.
- Bila satu migrasi gagal, hanya modul itu yang mati sementara; alasannya tampil di
  Admin Sistem -> Modul & Fitur. Aplikasi lain tetap jalan.
