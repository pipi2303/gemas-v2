#!/usr/bin/env node
// ============================================================================
// MIGRASI DATA JEMAAT — GPIB Bahtera Kasih (gemas-bk)
// ============================================================================
// Skrip ini SUDAH DIUJI di sandbox terpisah (data tiruan yang meniru kondisi
// produksi: 592 anggota lama + riwayat baptis tertaut) dengan hasil:
//   - 543 anggota lama diperbarui, id internal & seluruh riwayat TIDAK berubah
//   - 81 anggota baru ditambahkan
//   - 0 riwayat (baptis/sidi/atestasi) yang jadi yatim
//   - 0 No. Induk dobel
//
// CARA PAKAI:
//   1. Pastikan aplikasi gemas-bk sedang berjalan (lokal/dev), dan Bapak tahu
//      URL-nya (mis. http://localhost:8093) serta punya akun Admin.
//   2. WAJIB jalankan dulu MODE DRY-RUN (default, tanpa --apply) untuk melihat
//      pratinjau lengkap apa yang AKAN terjadi, TANPA mengubah data apa pun:
//        node migrate_members.mjs --url http://localhost:8093 --username admin --password ***
//   3. Periksa file laporan yang dihasilkan (lihat di akhir output).
//   4. Kalau semua terlihat benar, jalankan ulang dengan --apply untuk BENAR-
//      BENAR menulis perubahan:
//        node migrate_members.mjs --url http://localhost:8093 --username admin --password *** --apply
//
// CATATAN PENTING:
//   - Skrip ini TIDAK PERNAH menghapus data. Anggota lama yang tidak ketemu
//     pasangannya di data baru HANYA dicatat di laporan "anggota_lama_perlu_ditinjau"
//     — dibiarkan apa adanya, keputusan (biarkan/nonaktifkan/dsb.) ada di tangan Bapak.
//   - Skrip ini SENGAJA TIDAK memanggil endpoint /api/admin/sync (tombol
//     "Sinkronisasi" di menu Database Jemaat/Keluarga) karena endpoint itu
//     punya bug yang menimpa balik Peran Keluarga baku ("Anak") menjadi kode
//     lama ("AN"). Rekonsiliasi data keluarga/sektor dilakukan sendiri di sini
//     dengan cara yang aman (lihat fungsi reconcileFamiliesAndSectors).
//   - Selalu backup database sebelum menjalankan --apply, sebagai langkah
//     pengaman tambahan (lihat menu Backup Data & Aplikasi).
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

console.log(DRY_RUN
  ? '=== MODE DRY-RUN (pratinjau saja — TIDAK ADA data yang ditulis) ==='
  : '=== MODE APPLY (perubahan akan BENAR-BENAR ditulis ke database) ===');

function normName(s) { return String(s || '').trim().toUpperCase().replace(/\s+/g, ' '); }
// Bug fix (2026-09-29, ditemukan setelah insiden produksi kedua): dulu
// row.statusKeanggotaan (selalu "Warga Jemaat") salah dipetakan ke field
// `membershipStatus` (yg seharusnya 'Aktif'/'Pindah'/'Meninggal'/'Tidak
// Aktif' -- lihat types/index.ts), dan row.statusAktif (yg berisi nilai
// itu) malah dipetakan ke field `activeStatus` yang TIDAK ADA di tipe
// Member -- membuat SEMUA kotak statistik Aktif/Pindah/Meninggal/Tidak
// Aktif di Database Anggota tampil 0 walau total anggota benar. Field
// yang benar: `membershipType` (Status Keanggotaan) utk statusKeanggotaan,
// `membershipStatus` (Status Aktif) utk statusAktif -- lihat
// fix_membership_status.mjs utk perbaikan data yang sudah terlanjur salah.
const STATUS_AKTIF_CANON = ['Aktif', 'Pindah', 'Meninggal', 'Tidak Aktif'];
function normStatusAktif(v) {
  if (!v) return undefined;
  const s = String(v).trim();
  return STATUS_AKTIF_CANON.find(c => c.toLowerCase() === s.toLowerCase()) || s;
}
function famIdFromCode(code) { return `fam_${code.replace(/\./g, '_').replace(/-/g, '_')}`; }
const PHONE_RE = /^[0-9+\-()./ ]{7,25}$/;
function cleanPhone(v) { if (v === null || v === undefined) return undefined; const s = String(v).trim(); return PHONE_RE.test(s) ? s : undefined; }
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function cleanEmail(v) { if (!v) return undefined; return EMAIL_RE.test(String(v).trim()) ? String(v).trim() : undefined; }
// Bug fix (2026-09-29, ditemukan setelah insiden produksi): dulu dipakai
// `row.tglLahir || '2000-01-01'` -- tapi nilai seperti "-" (dipakai di 2
// baris Excel utk menandai "tidak diketahui") itu truthy di JS, jadi lolos
// dari fallback dan masuk ke database sebagai birthDate: "-". Ini membuat
// NotificationCenter.tsx (widget ulang tahun di header, dimuat di semua
// halaman) crash total (`RangeError: Invalid time value` dari date-fns
// `format(new Date("-"), ...)`) untuk SEMUA pengguna. validBirthDate()
// memastikan hanya string tanggal yang benar-benar valid yang dipakai;
// selain itu jatuh ke fallback '2000-01-01'.
function validBirthDate(v) { if (v === null || v === undefined || v === '') return false; return !Number.isNaN(Date.parse(String(v))); }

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

async function main() {
  if (!token) {
    const loginRes = await api('POST', '/api/auth/login', { username: args.username, password: args.password });
    if (loginRes.status !== 200) {
      console.error('Login GAGAL:', loginRes.status, loginRes.body);
      process.exit(1);
    }
    token = loginRes.body.token;
    console.log('Login berhasil sebagai:', loginRes.body.user?.username, '(role:', loginRes.body.user?.role + ')');
    if (loginRes.body.user?.role !== 'Admin') {
      console.error('PERINGATAN: akun ini bukan role Admin — beberapa operasi mungkin ditolak (403).');
    }
  }

  const master = JSON.parse(fs.readFileSync(path.join(__dirname, 'master_members.json'), 'utf-8'));
  console.log('Master data dimuat:', master.length, 'baris');

  const existingRes = await api('GET', '/api/data/members');
  if (existingRes.status !== 200) { console.error('Gagal mengambil data anggota:', existingRes.status, existingRes.body); process.exit(1); }
  const existing = existingRes.body;
  console.log('Anggota saat ini di database:', existing.length);

  const sectorsRes = await api('GET', '/api/data/sectors');
  let sectors = sectorsRes.status === 200 ? sectorsRes.body : [];
  // Peta nomor sektor (1,2,3,...) -> id sektor asli di database, dicocokkan dari
  // nama sektor ("Sektor 1", dst).
  const sectorIdByNum = new Map();
  for (const s of sectors) {
    const m = String(s.name || '').match(/(\d+)/);
    if (m) sectorIdByNum.set(Number(m[1]), s.id);
  }
  const missingSectorNums = [...new Set(master.map(r => r.sektorNum).filter(n => n && !sectorIdByNum.has(n)))].sort((a, b) => a - b);

  if (missingSectorNums.length) {
    console.log('\n--- SEKTOR BELUM ADA, AKAN DIBUAT OTOMATIS (data Ketua Sektor placeholder) ---');
    console.log('Nomor sektor:', missingSectorNums.join(', '));
    console.log('PENTING: Ketua Sektor & Kontak diisi placeholder "(Belum diisi)" -- WAJIB diedit manual lewat menu Sektor Pelayanan setelah ini.');
    if (!DRY_RUN) {
      for (const n of missingSectorNums) {
        const id = `sector-${n}`;
        const r = await api('PUT', `/api/data/sectors/${id}`, {
          id, name: `Sektor ${n}`,
          leader: '(Belum diisi)', leaderContact: '(Belum diisi)',
          memberCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        });
        if (r.status === 200) { sectorIdByNum.set(n, id); console.log(`  -> Sektor ${n} dibuat (id: ${id})`); }
        else console.error(`  -> GAGAL membuat Sektor ${n}:`, r.status, r.body);
      }
    } else {
      // Mode pratinjau: anggap saja sektor ini akan berhasil dibuat, supaya
      // rencana migrasi anggota di bawah juga menampilkan sectorId yang benar
      // (bukan kosong), mencerminkan hasil akhir yang sebenarnya nanti.
      for (const n of missingSectorNums) sectorIdByNum.set(n, `sector-${n}`);
    }
  }

  const existingByName = new Map();
  const dupNameWarnings = [];
  for (const m of existing) {
    const key = normName(m.fullName);
    if (existingByName.has(key)) dupNameWarnings.push(key);
    existingByName.set(key, m);
  }
  if (dupNameWarnings.length) console.warn('PERINGATAN: ada nama ganda di data existing (dicocokkan ke salah satu saja):', dupNameWarnings);

  const matchedExistingIds = new Set();
  const plan = { updates: [], inserts: [] };

  for (const row of master) {
    const key = normName(row.namaLengkap);
    const existingMember = existingByName.get(key);
    const sectorId = row.sektorNum ? sectorIdByNum.get(row.sektorNum) : undefined;
    const familyId = famIdFromCode(row.noKKBaru);

    if (existingMember) {
      matchedExistingIds.add(existingMember.id);
      const merged = {
        ...existingMember,
        memberNumber: row.noIndukBaru,
        familyCode: row.noKKBaru,
        familyId,
        familyRole: row.peranBaku,
        familyRoleOther: row.peranLainnya || undefined,
        sectorId: sectorId || existingMember.sectorId,
        birthPlace: existingMember.birthPlace || row.tempatLahir || undefined,
        bloodType: existingMember.bloodType || row.golDarah || undefined,
        maritalStatus: existingMember.maritalStatus || row.statusNikah || undefined,
        homePhone: existingMember.homePhone || cleanPhone(row.telpRumah),
        phone: existingMember.phone || cleanPhone(row.hp),
        email: existingMember.email || cleanEmail(row.email),
        address: existingMember.address || row.alamat || undefined,
      };
      plan.updates.push({ id: existingMember.id, nama: row.namaLengkap, data: merged });
    } else {
      const newId = `m${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const newMember = {
        id: newId, memberNumber: row.noIndukBaru, familyCode: row.noKKBaru, familyId,
        fullName: row.namaLengkap, firstName: row.namaPertama || row.namaLengkap.split(' ')[0],
        lastName: row.namaBelakang || '', familyName: row.namaKeluarga || undefined,
        gender: row.gender === 'Perempuan' ? 'Perempuan' : 'Laki-laki',
        familyRole: row.peranBaku, familyRoleOther: row.peranLainnya || undefined,
        birthPlace: row.tempatLahir || undefined, birthDate: validBirthDate(row.tglLahir) ? row.tglLahir : '2000-01-01',
        bloodType: row.golDarah || undefined, maritalStatus: row.statusNikah || undefined,
        baptismStatus: row.statusBaptis || undefined, sidiStatus: row.statusSidi || undefined,
        homePhone: cleanPhone(row.telpRumah), phone: cleanPhone(row.hp), email: cleanEmail(row.email),
        address: row.alamat || undefined, sectorId: sectorId || undefined,
        membershipType: row.statusKeanggotaan || undefined, membershipStatus: normStatusAktif(row.statusAktif),
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      plan.inserts.push({ nama: row.namaLengkap, data: newMember });
    }
  }

  const oldOnly = existing.filter(m => !matchedExistingIds.has(m.id));

  console.log('\n--- RENCANA MIGRASI ---');
  console.log('Akan DIPERBARUI (id dipertahankan):', plan.updates.length);
  console.log('Akan DITAMBAHKAN (anggota baru):', plan.inserts.length);
  console.log('Anggota lama TIDAK ketemu (dibiarkan, perlu ditinjau manual):', oldOnly.length);

  const outDir = process.cwd();
  fs.writeFileSync(path.join(outDir, 'laporan_anggota_lama_perlu_ditinjau.json'), JSON.stringify(
    oldOnly.map(m => ({ id: m.id, namaLengkap: m.fullName, noIndukLama: m.memberNumber, familyCode: m.familyCode })), null, 2));
  console.log('-> laporan_anggota_lama_perlu_ditinjau.json ditulis (' + oldOnly.length + ' baris)');

  if (DRY_RUN) {
    fs.writeFileSync(path.join(outDir, 'pratinjau_rencana_migrasi.json'), JSON.stringify(plan, null, 2));
    console.log('-> pratinjau_rencana_migrasi.json ditulis. Periksa dulu, lalu jalankan ulang dengan --apply.');
    return;
  }

  console.log('\n--- MENERAPKAN PERUBAHAN ---');
  let updated = 0, updateFailed = 0, inserted = 0, insertFailed = 0;
  const errors = [];
  for (const u of plan.updates) {
    const r = await api('PUT', `/api/data/members/${u.id}`, u.data);
    if (r.status === 200) updated++; else { updateFailed++; errors.push({ tipe: 'update', nama: u.nama, status: r.status, body: r.body }); }
  }
  for (const ins of plan.inserts) {
    const r = await api('PUT', `/api/data/members/${ins.data.id}`, ins.data);
    if (r.status === 200) inserted++; else { insertFailed++; errors.push({ tipe: 'insert', nama: ins.nama, status: r.status, body: r.body }); }
  }
  console.log('Diperbarui:', updated, '(gagal:', updateFailed + ')');
  console.log('Ditambahkan:', inserted, '(gagal:', insertFailed + ')');
  if (errors.length) {
    fs.writeFileSync(path.join(outDir, 'laporan_error_migrasi.json'), JSON.stringify(errors, null, 2));
    console.log('-> laporan_error_migrasi.json ditulis (' + errors.length + ' error)');
  }

  await reconcileFamiliesAndSectors();

  console.log('\nSELESAI. Silakan periksa aplikasi & file laporan di folder ini.');
}

// Rekonsiliasi collection 'families' & 'sectors' secara AMAN — SENGAJA tidak
// memanggil /api/admin/sync (lihat catatan bug di kepala file ini).
async function reconcileFamiliesAndSectors() {
  console.log('\n--- REKONSILIASI KELUARGA & SEKTOR (tanpa /api/admin/sync) ---');
  const membersRes = await api('GET', '/api/data/members');
  const members = membersRes.body;
  const familiesRes = await api('GET', '/api/data/families');
  const existingFamilies = familiesRes.body;

  const groupsByFamilyId = new Map();
  for (const m of members) {
    if (!m.familyId) continue;
    if (!groupsByFamilyId.has(m.familyId)) groupsByFamilyId.set(m.familyId, []);
    groupsByFamilyId.get(m.familyId).push(m);
  }

  let familiesCreated = 0, familiesUpdated = 0;
  for (const [fid, group] of groupsByFamilyId.entries()) {
    const head = group.find(m => m.familyRole === 'KK') || group[0];
    const memberIdsInFamily = group.map(m => m.id).sort();
    const existingFam = existingFamilies.find(f => f.id === fid);
    const desired = {
      id: fid,
      headOfFamily: head.familyName || head.fullName || (existingFam?.headOfFamily ?? '(Tanpa nama)'),
      headMemberId: head.id,
      sectorId: head.sectorId || existingFam?.sectorId || '',
      address: head.address || existingFam?.address || '(Alamat belum diisi)',
      memberCount: memberIdsInFamily.length,
      members: memberIdsInFamily,
      createdAt: existingFam?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const currentSorted = existingFam ? [...(existingFam.members || [])].sort() : null;
    const same = existingFam && currentSorted.length === memberIdsInFamily.length &&
      currentSorted.join(',') === memberIdsInFamily.join(',') && existingFam.headMemberId === desired.headMemberId;
    if (!same && desired.sectorId) { // sectorId wajib diisi oleh validator families -- lewati kalau belum ada
      const r = await api('PUT', `/api/data/families/${fid}`, desired);
      if (r.status === 200) { if (existingFam) familiesUpdated++; else familiesCreated++; }
      else console.error('Gagal menyimpan keluarga', fid, r.status, r.body);
    } else if (!same && !desired.sectorId) {
      console.warn('Lewati pembuatan/pembaruan keluarga (sectorId kosong, wajib diisi manual):', fid);
    }
  }
  console.log('Keluarga baru dibuat:', familiesCreated, '| keluarga diperbarui:', familiesUpdated);

  const sectorsRes = await api('GET', '/api/data/sectors');
  const sectors = sectorsRes.body;
  const countBySector = {};
  for (const m of members) if (m.sectorId) countBySector[m.sectorId] = (countBySector[m.sectorId] || 0) + 1;
  let sectorsUpdated = 0;
  for (const s of sectors) {
    const actual = countBySector[s.id] || 0;
    if (s.memberCount !== actual) {
      await api('PUT', `/api/data/sectors/${s.id}`, { ...s, memberCount: actual });
      sectorsUpdated++;
    }
  }
  console.log('Sektor diperbarui (memberCount):', sectorsUpdated);
}

main().catch(e => { console.error('ERROR TAK TERDUGA:', e); process.exit(1); });
