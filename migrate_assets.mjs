#!/usr/bin/env node
// ============================================================================
// MIGRASI DATA ASET GEREJA — GPIB Bahtera Kasih (gemas-bk)
// ============================================================================
// Sumber data: Aset-GPIB-29-9-2026.xlsx (589 baris "Daftar Aset" + 12 baris
// "Pemeliharaan"), sudah dianalisa & diringkas ke aset_migration_data.json
// (WAJIB berada di folder yang sama dengan skrip ini) lewat proses berikut:
//
//   1. 23 baris pertama (kode AST-001 s/d AST-023) DILEWATI -- ini adalah
//      data contoh/demo yang SUDAH otomatis ada di aplikasi (INITIAL_ASSETS
//      di AppContext.tsx), termasuk 12 baris "Pemeliharaan" yang SEMUANYA
//      merujuk ke 23 kode ini. Memigrasikan lagi akan membuat duplikat.
//      -> Keputusan Bapak (2026-09-29): "Lewati saja saat migrasi".
//   2. Dari 490 aset sisanya berkategori "Lainnya", 402 berhasil
//      direklasifikasi otomatis berdasarkan nama aset (mis. "AC"/"Dispenser"
//      -> Elektronik, "Meja"/"Kursi" -> Inventaris, "Kain Perjamuan"/"Stola"
//      -> Peralatan Ibadah) -- lihat Usulan_Reklasifikasi_Aset.csv utk daftar
//      lengkapnya. 88 sisanya (kebanyakan ATK & perlengkapan acara: lem,
//      kertas, pensil, gunting, seragam, dsb) TIDAK cocok kategori aset tetap
//      manapun.
//      -> Keputusan Bapak (2026-09-29): "Keluarkan dari migrasi" (88 baris
//      ini TIDAK ada di aset_migration_data.json).
//   3. Nilai Perolehan = Rp 0 utk 91% aset (535/589) -- kebanyakan furnitur/
//      elektronik kecil yang tidak dicatat harganya saat pendataan.
//      -> Keputusan Bapak (2026-09-29): "Migrasi apa adanya, Rp 0".
//      Catatan: skrip ini menulis lewat endpoint generik /api/data/churchAssets
//      (BUKAN lewat form "Tambah Aset" di aplikasi), jadi tidak memicu
//      kapitalisasi otomatis Finance Add-on (lihat addChurchAsset() di
//      AppContext.tsx, baris ~2386) -- aman, tidak akan membuat jurnal
//      akuntansi Rp 0 secara otomatis.
//
// Hasil akhir: 478 aset akan dimigrasi (dari 589 baris asli), 0 log
// pemeliharaan (semua log yang ada merujuk ke aset seed yg dilewati).
//
// CARA PAKAI (sama seperti migrate_members.mjs):
//   1. Pastikan aplikasi gemas-bk berjalan & Bapak punya akun Admin.
//   2. WAJIB jalankan dulu MODE DRY-RUN (default, tanpa --apply):
//        node migrate_assets.mjs --url http://localhost:8093 --username admin --password ***
//   3. Periksa pratinjau di layar (dan file laporan yang dihasilkan).
//   4. Kalau semua terlihat benar, ulangi dengan --apply:
//        node migrate_assets.mjs --url http://localhost:8093 --username admin --password *** --apply
//
// CATATAN PENTING:
//   - Skrip ini TIDAK PERNAH menghapus data. Aset yang sudah ada di database
//     (dicocokkan lewat assetCode) HANYA diperbarui kalau ada field yang
//     beda -- id, createdAt, riwayat pinjam, dsb TIDAK diubah/dihapus.
//   - Aman dijalankan berkali-kali (idempotent): baris yang sama tidak akan
//     bikin data dobel, dicocokkan lewat assetCode yang unik per baris.
//   - Selalu backup database sebelum menjalankan --apply.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const out = { apply: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') out.apply = true;
    else if (a === '--url') out.url = argv[++i];
    else if (a === '--username') out.username = argv[++i];
    else if (a === '--password') out.password = argv[++i];
    else if (a === '--token') out.token = argv[++i];
    else if (a === '--data') out.data = argv[++i];
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (!args.url) {
  console.error('Wajib isi --url <alamat aplikasi>, mis. --url http://localhost:8093');
  process.exit(1);
}
if (!args.token && (!args.username || !args.password)) {
  console.error('Wajib isi --username & --password (atau --token kalau sudah punya token login).');
  process.exit(1);
}
const BASE = args.url.replace(/\/+$/, '');
const DRY_RUN = !args.apply;
const DATA_FILE = args.data || path.join(__dirname, 'aset_migration_data.json');

console.log(DRY_RUN
  ? '=== MODE DRY-RUN (pratinjau saja — TIDAK ADA data yang ditulis) ==='
  : '=== MODE APPLY (perubahan akan BENAR-BENAR ditulis ke database) ===');

let token = args.token;
async function api(method, urlPath, body) {
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, body: json };
}

function newAssetId() { return `a${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; }

// Bandingkan hanya field yang benar-benar dikirim skrip ini (bukan seluruh
// objek) -- supaya field lain yang mungkin sudah diisi manual di aplikasi
// (mis. foto, catatan, riwayat pinjam terbaru) TIDAK pernah tertimpa balik.
const MANAGED_FIELDS = [
  'name', 'category', 'location', 'condition', 'acquisitionDate',
  'acquisitionValue', 'acquisitionMethod', 'usefulLifeYears',
  'responsiblePerson', 'ministryUnit', 'serialNumber', 'vendor',
  'loanStatus', 'borrowedByName', 'loanDate', 'expectedReturnDate',
];

function diffFields(existing, incoming) {
  const changes = {};
  for (const f of MANAGED_FIELDS) {
    const a = existing[f] ?? undefined;
    const b = incoming[f] ?? undefined;
    if (a !== b) changes[f] = { from: a, to: b };
  }
  return changes;
}

async function main() {
  const records = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
  console.log(`Data migrasi dimuat: ${records.length} aset (dari aset_migration_data.json)`);

  if (!token) {
    const loginRes = await api('POST', '/api/auth/login', { username: args.username, password: args.password });
    if (loginRes.status !== 200) { console.error('Login GAGAL:', loginRes.status, loginRes.body); process.exit(1); }
    token = loginRes.body.token;
    console.log('Login berhasil sebagai:', loginRes.body.user?.username, '(role:', loginRes.body.user?.role + ')');
    if (loginRes.body.user?.role !== 'Admin') {
      console.error('PERINGATAN: akun ini bukan role Admin — beberapa operasi mungkin ditolak (403).');
    }
  }

  const existingRes = await api('GET', '/api/data/churchAssets');
  if (existingRes.status !== 200) { console.error('Gagal mengambil data aset:', existingRes.status, existingRes.body); process.exit(1); }
  const existing = Array.isArray(existingRes.body) ? existingRes.body : [];
  console.log(`Total aset yang SUDAH ada di database: ${existing.length}`);

  const byCode = new Map();
  for (const a of existing) if (a.assetCode) byCode.set(a.assetCode, a);

  const toInsert = [];
  const toUpdate = [];
  let unchanged = 0;

  for (const rec of records) {
    const found = byCode.get(rec.assetCode);
    if (!found) { toInsert.push(rec); continue; }
    const changes = diffFields(found, rec);
    if (Object.keys(changes).length === 0) { unchanged++; continue; }
    toUpdate.push({ existing: found, rec, changes });
  }

  console.log(`\nRingkasan:`);
  console.log(`  Aset BARU akan ditambahkan : ${toInsert.length}`);
  console.log(`  Aset SUDAH ADA, akan diperbarui: ${toUpdate.length}`);
  console.log(`  Aset sudah sama persis (dilewati): ${unchanged}`);

  const catCount = {};
  for (const r of toInsert) catCount[r.category] = (catCount[r.category] || 0) + 1;
  console.log('\nDistribusi kategori aset BARU yang akan ditambahkan:', catCount);

  if (!DRY_RUN) {
    console.log('\n--- MENERAPKAN MIGRASI ---');
    let inserted = 0, updated = 0, failed = 0;
    for (const rec of toInsert) {
      const now = new Date().toISOString();
      const newAsset = { id: newAssetId(), ...rec, createdAt: now, updatedAt: now };
      const r = await api('PUT', `/api/data/churchAssets/${newAsset.id}`, newAsset);
      if (r.status >= 200 && r.status < 300) inserted++;
      else { failed++; console.error(`  Gagal menambah ${rec.assetCode} (${rec.name}):`, r.status, r.body); }
    }
    for (const { existing: ex, rec } of toUpdate) {
      const merged = { ...ex, ...rec, id: ex.id, createdAt: ex.createdAt, updatedAt: new Date().toISOString() };
      const r = await api('PUT', `/api/data/churchAssets/${ex.id}`, merged);
      if (r.status >= 200 && r.status < 300) updated++;
      else { failed++; console.error(`  Gagal memperbarui ${rec.assetCode} (${rec.name}):`, r.status, r.body); }
    }
    console.log(`\nSELESAI. Ditambahkan: ${inserted}, diperbarui: ${updated}, gagal: ${failed}.`);
    console.log('Silakan muat ulang halaman Manajemen Aset untuk memastikan datanya sudah benar.');
  } else {
    console.log('\nContoh 5 aset BARU yang akan ditambahkan:');
    for (const r of toInsert.slice(0, 5)) {
      console.log(`  - [${r.assetCode}] ${r.name} (${r.category}, ${r.location}, Rp${r.acquisitionValue.toLocaleString('id-ID')})`);
    }
    if (toUpdate.length > 0) {
      console.log('\nContoh 5 aset yang akan DIPERBARUI (field yang berubah):');
      for (const { rec, changes } of toUpdate.slice(0, 5)) {
        console.log(`  - [${rec.assetCode}] ${rec.name}:`, changes);
      }
    }
    console.log('\nIni baru pratinjau. Jalankan ulang dengan --apply untuk benar-benar menulis data di atas.');
  }
}

main().catch(e => { console.error('ERROR TAK TERDUGA:', e); process.exit(1); });
