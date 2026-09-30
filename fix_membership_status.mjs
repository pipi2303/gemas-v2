#!/usr/bin/env node
// ============================================================
// Perbaikan: field Status Keanggotaan & Status Aktif tertukar
// ============================================================
// Ditemukan (2026-09-29, setelah user melapor kotak statistik "Aktif/
// Pindah/Meninggal/Tidak Aktif" di Database Anggota semuanya 0 padahal
// Total Anggota = 624): migrate_members.mjs SALAH memetakan 2 kolom
// master data ke field yang salah:
//
//   - row.statusKeanggotaan (isinya SELALU "Warga Jemaat" utk semua baris)
//     dipetakan ke field `membershipStatus` -- padahal field ini seharusnya
//     diisi 'Aktif' | 'Pindah' | 'Meninggal' | 'Tidak Aktif' (lihat
//     src/app/types/index.ts baris ~123: `membershipStatus?: 'Aktif' |
//     'Pindah' | 'Meninggal' | 'Tidak Aktif'; // Status Aktif`). Karena
//     "Warga Jemaat" tidak pernah cocok dgn salah satu dari 4 nilai itu,
//     SEMUA kotak statistik berbasis membershipStatus jadi 0.
//   - row.statusAktif (isinya justru 'Aktif'/'Pindah'/'Meninggal'/
//     'Tidak Aktif' yang benar) dipetakan ke field `activeStatus` --
//     field ini TIDAK ADA sama sekali di tipe Member, jadi datanya
//     tersimpan tapi tidak pernah dibaca/dipakai di mana pun.
//
// Nilai yang SEHARUSNYA dipakai (lihat types/index.ts baris ~65 & ~121):
//   - membershipType?: 'Warga Jemaat' | 'Warga Tamu' | 'Simpatisan';
//     // Status Keanggotaan (BARU) <- row.statusKeanggotaan masuk sini
//   - membershipStatus?: 'Aktif' | 'Pindah' | 'Meninggal' | 'Tidak Aktif';
//     // Status Aktif <- row.statusAktif masuk sini
//
// Skrip ini mencocokkan tiap anggota di database (lewat Nama Lengkap,
// sama seperti migrate_members.mjs) dengan baris master data, lalu:
//   - mengisi `membershipType` dgn nilai statusKeanggotaan yang benar
//   - memperbaiki `membershipStatus` dgn nilai statusAktif yang benar
//     (dinormalisasi -- ada 2 baris master data dgn typo "AKtif")
//   - menghapus field `activeStatus` yang tidak terpakai
// Field lain TIDAK disentuh (GET penuh -> ubah 3 hal di atas -> PUT penuh).
//
// Pakai:
//   node fix_membership_status.mjs --url http://localhost:8093 --username pipi --password pipi2303
//   (tambahkan --apply setelah pratinjau OK)

import { readFileSync } from 'fs';

function getArg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return def;
  return process.argv[i + 1];
}

const URL_BASE = (getArg('url', '') || '').replace(/\/$/, '');
const USERNAME = getArg('username', '');
const PASSWORD = getArg('password', '');
const TOKEN_ARG = getArg('token', '');
const APPLY = process.argv.includes('--apply');
const MASTER_FILE = getArg('master', 'master_members.json');

if (!URL_BASE || (!TOKEN_ARG && (!USERNAME || !PASSWORD))) {
  console.error('Wajib isi --url, dan (--username & --password) atau --token');
  process.exit(1);
}

function normName(s) { return String(s || '').trim().toUpperCase().replace(/\s+/g, ' '); }

const STATUS_AKTIF_CANON = ['Aktif', 'Pindah', 'Meninggal', 'Tidak Aktif'];
function normStatusAktif(v) {
  if (!v) return undefined;
  const s = String(v).trim();
  const found = STATUS_AKTIF_CANON.find(c => c.toLowerCase() === s.toLowerCase());
  return found || s; // kalau tidak ketemu (seharusnya tidak terjadi), pakai apa adanya
}

async function main() {
  console.log(`=== MODE ${APPLY ? 'APPLY (perubahan akan BENAR-BENAR ditulis)' : 'DRY-RUN (pratinjau saja -- TIDAK ADA data yang ditulis)'} ===`);

  const master = JSON.parse(readFileSync(MASTER_FILE, 'utf-8'));
  console.log(`Master data dimuat: ${master.length} baris`);

  let token = TOKEN_ARG;
  if (!token) {
    const loginRes = await fetch(`${URL_BASE}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
    });
    const loginBody = await loginRes.json();
    if (!loginRes.ok) { console.error('Login GAGAL:', loginRes.status, loginBody); process.exit(1); }
    token = loginBody.token;
    console.log(`Login berhasil sebagai: ${loginBody.user?.username} (role: ${loginBody.user?.role})`);
  }

  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const membersRes = await fetch(`${URL_BASE}/api/data/members`, { headers });
  if (!membersRes.ok) { console.error('Gagal mengambil data anggota:', membersRes.status, await membersRes.text()); process.exit(1); }
  const members = await membersRes.json();
  console.log(`Total anggota di database: ${members.length}`);

  const byName = new Map();
  for (const m of members) byName.set(normName(m.fullName), m);

  const toFix = [];
  let notMatched = 0;
  for (const row of master) {
    const existing = byName.get(normName(row.namaLengkap));
    if (!existing) { notMatched++; continue; }
    const correctType = row.statusKeanggotaan || undefined;
    const correctStatus = normStatusAktif(row.statusAktif);
    const needsFix = existing.membershipType !== correctType || existing.membershipStatus !== correctStatus || Object.prototype.hasOwnProperty.call(existing, 'activeStatus');
    if (needsFix) toFix.push({ existing, correctType, correctStatus });
  }

  console.log(`\nAnggota yang perlu diperbaiki (membershipType/membershipStatus): ${toFix.length}`);
  if (notMatched > 0) console.log(`(${notMatched} baris master data tidak ketemu anggotanya di database -- dilewati)`);

  // Pratinjau ringkasan status setelah perbaikan
  const preview = new Map();
  for (const { correctStatus } of toFix) preview.set(correctStatus, (preview.get(correctStatus) || 0) + 1);
  for (const m of members) {
    if (!toFix.find(f => f.existing.id === m.id)) {
      const s = m.membershipStatus;
      preview.set(s, (preview.get(s) || 0) + 1);
    }
  }
  console.log('Ringkasan Status Aktif SETELAH diperbaiki:', Object.fromEntries(preview));

  if (!APPLY) {
    console.log('\nContoh 5 anggota yang akan diperbaiki:');
    for (const f of toFix.slice(0, 5)) {
      console.log(`  - ${f.existing.fullName}: membershipType ${JSON.stringify(f.existing.membershipType)} -> ${JSON.stringify(f.correctType)}, membershipStatus ${JSON.stringify(f.existing.membershipStatus)} -> ${JSON.stringify(f.correctStatus)}`);
    }
    console.log('\nIni baru pratinjau. Jalankan ulang dengan --apply untuk benar-benar memperbaiki data di atas.');
    return;
  }

  console.log('\n--- MENERAPKAN PERBAIKAN ---');
  let fixed = 0, failed = 0;
  for (const { existing, correctType, correctStatus } of toFix) {
    const merged = { ...existing, membershipType: correctType, membershipStatus: correctStatus };
    delete merged.activeStatus;
    const putRes = await fetch(`${URL_BASE}/api/data/members/${existing.id}`, { method: 'PUT', headers, body: JSON.stringify(merged) });
    if (putRes.ok) fixed++; else { failed++; console.error(`  Gagal memperbaiki ${existing.fullName} (${existing.id}):`, putRes.status, await putRes.text()); }
  }
  console.log(`Diperbaiki: ${fixed} (gagal: ${failed})`);
  console.log('\nSELESAI. Silakan muat ulang halaman Database Anggota untuk memastikan kotak statistik sudah benar.');
}

main().catch(e => { console.error('ERROR TAK TERDUGA:', e); process.exit(1); });
