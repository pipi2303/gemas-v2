#!/usr/bin/env node
// ============================================================
// Perbaikan cepat: birthDate anggota yang tidak valid
// ============================================================
// Ditemukan (2026-09-29): 2 baris di master_members.json punya nilai
// tglLahir = "-" (bukan kosong/blank, tapi literal tanda strip, kemungkinan
// dari sel Excel yang diisi "-" untuk menandai "tidak diketahui"). Skrip
// migrate_members.mjs memetakan ini dengan `row.tglLahir || '2000-01-01'`
// -- tapi string "-" itu truthy di JavaScript, jadi TIDAK ketangkap oleh
// fallback tsb, dan langsung masuk ke database sebagai birthDate: "-".
//
// Akibatnya FATAL: NotificationCenter.tsx (widget notifikasi ulang tahun
// yang dimuat di header, jadi tampil di SEMUA halaman utk SEMUA user) punya
// baris:
//   if (format(new Date(member.birthDate), 'MM-dd') !== today) return;
// `new Date("-")` menghasilkan Invalid Date, dan date-fns `format()`
// langsung throw `RangeError: Invalid time value` begitu ada SATU SAJA
// anggota dgn birthDate tidak valid -- meng-crash seluruh aplikasi utk
// semua pengguna (bukan cuma halaman anggota tsb).
//
// Skrip ini: cari semua anggota dgn birthDate yang tidak bisa di-parse
// jadi tanggal valid, lalu perbaiki jadi '2000-01-01' (konvensi yang sama
// dipakai utk data yang memang kosong saat migrasi awal) -- field lain
// TIDAK disentuh (GET penuh -> ubah birthDate saja -> PUT penuh).
//
// Pakai:
//   node fix_birthdate.mjs --url http://localhost:8093 --username pipi --password pipi2303
//   (tambahkan --apply setelah pratinjau OK)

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

if (!URL_BASE || (!TOKEN_ARG && (!USERNAME || !PASSWORD))) {
  console.error('Wajib isi --url, dan (--username & --password) atau --token');
  process.exit(1);
}

function isValidDateString(v) {
  if (v === null || v === undefined) return true; // kosong = tidak masalah, dibiarkan
  if (typeof v !== 'string') return false;
  const t = Date.parse(v);
  return !Number.isNaN(t);
}

async function main() {
  console.log(`=== MODE ${APPLY ? 'APPLY (perubahan akan BENAR-BENAR ditulis)' : 'DRY-RUN (pratinjau saja -- TIDAK ADA data yang ditulis)'} ===`);

  let token = TOKEN_ARG;
  if (!token) {
    const loginRes = await fetch(`${URL_BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
    });
    const loginBody = await loginRes.json();
    if (!loginRes.ok) {
      console.error('Login GAGAL:', loginRes.status, loginBody);
      process.exit(1);
    }
    token = loginBody.token;
    console.log(`Login berhasil sebagai: ${loginBody.user?.username} (role: ${loginBody.user?.role})`);
  }

  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const membersRes = await fetch(`${URL_BASE}/api/data/members`, { headers });
  if (!membersRes.ok) {
    console.error('Gagal mengambil data anggota:', membersRes.status, await membersRes.text());
    process.exit(1);
  }
  const members = await membersRes.json();
  console.log(`Total anggota di database: ${members.length}`);

  const bad = members.filter(m => !isValidDateString(m.birthDate));

  if (bad.length === 0) {
    console.log('Tidak ditemukan birthDate yang tidak valid. Tidak ada yang perlu diperbaiki.');
    return;
  }

  console.log(`\nDitemukan ${bad.length} anggota dengan birthDate TIDAK VALID:`);
  for (const m of bad) {
    console.log(`  - ${m.fullName} (id: ${m.id}) -- birthDate saat ini: ${JSON.stringify(m.birthDate)} -> akan diperbaiki jadi "2000-01-01"`);
  }

  if (!APPLY) {
    console.log('\nIni baru pratinjau. Jalankan ulang dengan --apply untuk benar-benar memperbaiki data di atas.');
    return;
  }

  console.log('\n--- MENERAPKAN PERBAIKAN ---');
  let fixed = 0, failed = 0;
  for (const m of bad) {
    const merged = { ...m, birthDate: '2000-01-01' };
    const putRes = await fetch(`${URL_BASE}/api/data/members/${m.id}`, {
      method: 'PUT', headers, body: JSON.stringify(merged),
    });
    if (putRes.ok) { fixed++; } else { failed++; console.error(`  Gagal memperbaiki ${m.fullName} (${m.id}):`, putRes.status, await putRes.text()); }
  }
  console.log(`Diperbaiki: ${fixed} (gagal: ${failed})`);
  console.log('\nSELESAI. Silakan muat ulang aplikasi di browser untuk memastikan sudah normal.');
}

main().catch(e => { console.error('ERROR TAK TERDUGA:', e); process.exit(1); });
