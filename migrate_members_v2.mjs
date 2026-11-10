#!/usr/bin/env node
// ============================================================================
// UPDATE DATA JEMAAT v2 — GPIB Bahtera Kasih (gemas-bk)
// Sumber: "GeMas - DATABASE JEMAAT GPIB BK.xlsx" (4 sheet SEKTOR 1..4)
// ============================================================================
// Beda dengan migrate_members.mjs (v1):
//   - v1: data existing MENANG (Excel hanya mengisi field kosong) & cuma ~10
//     field yg dibawa.
//   - v2: Excel MENANG untuk field yg terisi (bukan kosong/"-"/"Tidak
//     diketahui"), dan SEMUA kolom Excel yg punya field di tipe Member ikut
//     dibawa (baptis/sidi/nikah, pendidikan, pekerjaan, kompetensi, Pelkat,
//     status aktif, jabatan, catatan, dst).
//
// TIDAK PERNAH diubah (kunci & relasi):
//   id, memberNumber (No Induk), familyCode, familyId, createdAt.
//   sectorId hanya berubah kalau ada KEPUTUSAN "Selesai" di file Daftar Masalah.
// TIDAK PERNAH menambah / menghapus anggota. Baris Excel yg tidak ketemu
// pasangannya hanya dilaporkan.
//
// Integrasi dengan file Daftar_Masalah_Data_Jemaat_GPIB_BK.xlsx (opsional,
// --keputusan):
//   Sheet "Daftar Masalah"
//     Status = Selesai  + Keputusan diisi  -> nilai Keputusan yg dipakai
//     Status = Selesai  + Keputusan kosong -> nilai Excel yg dipakai
//     Status = Diabaikan                   -> field itu TIDAK diubah
//     Status = Belum/Proses (kategori "Beda dengan data existing", "Tanggal",
//       "Pelkat vs Usia")                  -> field DITAHAN (tidak diubah,
//                                             masuk laporan) kecuali --trust-excel
//   Sheet "Update dari Excel"
//     Setujui? = Tidak                     -> field itu TIDAK diubah
//
// CARA PAKAI:
//   1. Taruh file Excel jemaat & file Daftar Masalah di folder repo (atau
//      sebut path-nya).
//   2. DRY-RUN dulu (default, tidak menulis apa pun):
//        node migrate_members_v2.mjs --url http://localhost:8093 \
//          --username admin --password *** \
//          --excel "GeMas - DATABASE JEMAAT GPIB BK.xlsx" \
//          --keputusan "Claude outputs/Daftar_Masalah_Data_Jemaat_GPIB_BK.xlsx"
//   3. Periksa folder laporan_update_v2_<waktu>/ :
//        ringkasan.txt, perubahan.csv, ditahan.csv, dilewati.csv,
//        tidak_cocok.csv, pratinjau.json
//   4. Backup database (menu Backup Data & Aplikasi), lalu jalankan ulang
//      dengan --apply. Skrip juga menyimpan backup_members_sebelum.json
//      (snapshot semua anggota sebelum ditulis) di folder laporan.
//
// Opsi lain:
//   --trust-excel   jangan tahan field yg masih "Belum" di Daftar Masalah
//   --sektor 2      batasi ke satu sektor (uji bertahap)
//   --token <jwt>   pakai token, bukan username/password
//
// SENGAJA tidak memanggil /api/admin/sync (bug: menimpa Peran "Anak" -> "AN").
// Rekonsiliasi keluarga & jumlah anggota sektor dilakukan sendiri (sama
// seperti v1).
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';

// ---------------------------------------------------------------- argumen
function parseArgs(argv) {
  const out = { apply: false, trustExcel: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') out.apply = true;
    else if (a === '--trust-excel') out.trustExcel = true;
    else if (a === '--url') out.url = argv[++i];
    else if (a === '--username') out.username = argv[++i];
    else if (a === '--password') out.password = argv[++i];
    else if (a === '--token') out.token = argv[++i];
    else if (a === '--excel') out.excel = argv[++i];
    else if (a === '--keputusan') out.keputusan = argv[++i];
    else if (a === '--sektor') out.sektor = Number(argv[++i]);
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
args.excel ||= 'GeMas - DATABASE JEMAAT GPIB BK.xlsx';
if (!args.url) { console.error('Wajib isi --url <alamat aplikasi>, mis. --url http://localhost:8093'); process.exit(1); }
if (!args.token && (!args.username || !args.password)) { console.error('Wajib isi --username & --password (atau --token).'); process.exit(1); }
if (!fs.existsSync(args.excel)) { console.error('File Excel tidak ditemukan:', args.excel, '\nSebut path-nya dengan --excel "<path>"'); process.exit(1); }
if (args.keputusan && !fs.existsSync(args.keputusan)) { console.error('File keputusan tidak ditemukan:', args.keputusan); process.exit(1); }
const BASE = args.url.replace(/\/+$/, '');
const DRY_RUN = !args.apply;

// ---------------------------------------------------------------- util
const normName = s => String(s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
const str = v => (v === null || v === undefined) ? '' : String(v).trim();
const isEmpty = v => { const s = str(v); return s === '' || s === '-' || s.toLowerCase() === 'tidak diketahui'; };
const pad = n => String(n).padStart(2, '0');

// Tanggal: serial Excel (angka), Date, "yyyy-mm-dd", "dd-mm-yyyy", "dd/mm/yyyy".
// Dikonversi lewat UTC supaya tidak geser karena zona waktu/LMT tahun lama.
function toISODate(v) {
  if (v === null || v === undefined || v === '') return null;
  let y, m, d;
  if (typeof v === 'number' && Number.isFinite(v)) {
    const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    y = dt.getUTCFullYear(); m = dt.getUTCMonth() + 1; d = dt.getUTCDate();
  } else if (v instanceof Date) {
    y = v.getFullYear(); m = v.getMonth() + 1; d = v.getDate();
  } else {
    const s = String(v).trim();
    let r;
    if ((r = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [y, m, d] = [+r[1], +r[2], +r[3]];
    else if ((r = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) [y, m, d] = [+r[3], +r[2], +r[1]];
    else if ((r = s.match(/^(\d{1,2})\s+([A-Za-z]+)\.?\s+(\d{4})$/)) && monthFromName(r[2])) [y, m, d] = [+r[3], monthFromName(r[2]), +r[1]];
    else return null;
  }
  if (y < 1900 || y > new Date().getFullYear() + 1 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const chk = new Date(Date.UTC(y, m - 1, d));
  if (chk.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
// "10 SEPT 1995", "27 Februuari 1979", "5 Agustus 2001", "3 Oct 1990"
const MONTHS = [['jan'], ['feb'], ['mar'], ['apr'], ['mei', 'may'], ['jun'], ['jul'], ['agu', 'aug'], ['sep'], ['okt', 'oct'], ['nov', 'nop'], ['des', 'dec']];
function monthFromName(n) { const k = n.toLowerCase(); const i = MONTHS.findIndex(ps => ps.some(p => k.startsWith(p))); return i >= 0 ? i + 1 : null; }
const yearsBetween = (a, b) => { // a,b ISO; usia penuh
  const [ya, ma, da] = a.split('-').map(Number), [yb, mb, db] = b.split('-').map(Number);
  return yb - ya - ((mb < ma || (mb === ma && db < da)) ? 1 : 0);
};
const todayISO = () => { const t = new Date(); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; };

function normPhone(v, { home = false } = {}) {
  if (isEmpty(v)) return null;
  let s = String(v).replace(/\.0+$/, '').replace(/\D/g, '');
  if (!s) return null;
  if (home) { // telp rumah: format lokal 0xx
    if (s.startsWith('62')) s = '0' + s.slice(2);
    else if (!s.startsWith('0')) s = '0' + s;
    return s.length >= 7 && s.length <= 13 ? s : null;
  }
  if (s.startsWith('0')) s = '62' + s.slice(1);
  else if (s.startsWith('8')) s = '62' + s;
  if (/^62\d{8,13}$/.test(s)) return s;
  return /^[1-9]\d{9,14}$/.test(s) ? s : null; // nomor luar negeri (mis. 61… Australia)
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normEmail = v => (!isEmpty(v) && EMAIL_RE.test(str(v))) ? str(v).toLowerCase() : null;
const normSudahBelum = v => { const s = str(v).toLowerCase(); return s === 'sudah' ? 'Sudah' : s === 'belum' ? 'Belum' : null; };
const MARITAL = ['Belum Menikah', 'Menikah', 'Duda', 'Janda'];
const normMarital = v => MARITAL.find(x => x.toLowerCase() === str(v).toLowerCase()) || null;
const STATUS_AKTIF = ['Aktif', 'Pindah', 'Meninggal', 'Tidak Aktif'];
const normStatusAktif = v => STATUS_AKTIF.find(x => x.toLowerCase() === str(v).toLowerCase()) || null;
const BLOOD = ['A', 'B', 'AB', 'O', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const normBlood = v => BLOOD.find(x => x === str(v).toUpperCase().replace(/\s/g, '')) || null;
const PELKAT = ['PELKAT-PA', 'PELKAT-PT', 'PELKAT-GP', 'PELKAT-PKB', 'PELKAT-PKP', 'PELKAT-PKLU'];
const normPelkat = v => { const s = str(v).toUpperCase().replace(/\s/g, ''); const k = s.startsWith('PELKAT-') ? s : 'PELKAT-' + s; return PELKAT.includes(k) ? k : null; };
const JABATAN_GEREJAWI = { 'PENATUA': 'PENATUA', 'DIAKEN': 'DIAKEN', 'KETUA SEKTOR': 'KETUA SEKTOR', 'WAKIL KETUA SEKTOR': 'WAKIL KETUA SEKTOR', 'KETUA MAJELIS JEMAAT': 'KETUA MAJELIS JEMAAT', 'ANGGOTA MAJELIS': 'ANGGOTA MAJELIS' };
const normJabatan = v => JABATAN_GEREJAWI[normName(v)] || null;
const FIX_CASE = { 'pekerja swasta': 'Pekerja Swasta' };
const normText = v => { if (isEmpty(v)) return null; const s = str(v).replace(/\s+/g, ' '); return FIX_CASE[s.toLowerCase()] || s; };
const normPlace = v => { if (isEmpty(v)) return null; return str(v).replace(/\d+$/, '').trim() || null; };

// Peran keluarga baku aplikasi: KK / Istri / Anak / Orang Tua / Lainnya (+familyRoleOther)
function normRole(peran, hubungan) {
  const h = normName(hubungan), p = normName(peran);
  const lain = other => ({ familyRole: 'Lainnya', familyRoleOther: other });
  const byHub = {
    'KEPALA KELUARGA': { familyRole: 'KK' }, 'ANAK': { familyRole: 'Anak' }, 'ISTRI': { familyRole: 'Istri' },
    'ORANG TUA': { familyRole: 'Orang Tua' }, 'CUCU': lain('Cucu'), 'KAKAK': lain('Kakak'), 'ADIK': lain('Adik'), 'PONAKAN': lain('Ponakan'),
  };
  const byPeran = { KK: { familyRole: 'KK' }, AN: { familyRole: 'Anak' }, ANAK: { familyRole: 'Anak' }, IS: { familyRole: 'Istri' }, ISTRI: { familyRole: 'Istri' },
    OT: { familyRole: 'Orang Tua' }, 'ORANG TUA': { familyRole: 'Orang Tua' }, CU: lain('Cucu'), FA: lain('Famili Lain'), KA: lain('Kakak'), KAKAK: lain('Kakak'), ADIK: lain('Adik') };
  const fromP = byPeran[p] || (p === 'LAINNYA' ? { familyRole: 'Lainnya' } : null);
  const fromH = byHub[h] || (h === 'LAINNYA' ? { familyRole: 'Lainnya' } : null);
  if (fromP && fromH && fromP.familyRole !== fromH.familyRole) return { ...fromH, conflict: true };
  return fromH || fromP || null;
}

// ---------------------------------------------------------------- baca Excel
function readSheetRows(ws) {
  const range = XLSX.utils.decode_range(ws['!ref']);
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, blankrows: true, raw: true });
  const headers = (aoa[0] || []).map(h => str(h));
  const rows = [];
  for (let i = 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!r || r.every(v => v === null || v === '')) continue;
    const o = {}; headers.forEach((h, j) => { if (h) o[h] = r[j] ?? null; });
    o.__row = range.s.r + i + 1; // nomor baris asli di Excel
    rows.push(o);
  }
  return rows;
}

const wbJemaat = XLSX.read(fs.readFileSync(args.excel), { type: 'buffer', cellDates: false });
const excelRows = [];
for (const name of wbJemaat.SheetNames) {
  const m = name.match(/SEKTOR\s*(\d+)/i);
  if (!m) continue;
  const sek = Number(m[1]);
  if (args.sektor && sek !== args.sektor) continue;
  for (const r of readSheetRows(wbJemaat.Sheets[name])) { r.__sheet = name; r.__sek = sek; excelRows.push(r); }
}

// Keputusan dari file Daftar Masalah
const HOLD_CATS = new Set(['Beda dengan data existing', 'Tanggal', 'Pelkat vs Usia']);
const decisions = new Map();   // key sheet#row -> [{kolom, status, keputusan, kategori, nilaiExisting}]
const rejected = new Set();    // key sheet#row#kolom (Setujui? = Tidak)
if (args.keputusan) {
  const wbK = XLSX.read(fs.readFileSync(args.keputusan), { type: 'buffer', cellDates: false });
  const dm = wbK.Sheets['Daftar Masalah'];
  if (dm) for (const r of readSheetRows(dm)) {
    const key = `${normName(r['Sheet Asal'])}#${r['Baris Excel']}`;
    if (!decisions.has(key)) decisions.set(key, []);
    decisions.get(key).push({ kolom: str(r['Kolom']), status: str(r['Status']) || 'Belum', keputusan: r['Keputusan / Nilai Benar'], kategori: str(r['Kategori']), nilaiExisting: r['Nilai Existing'] });
  }
  const up = wbK.Sheets['Update dari Excel'];
  if (up) for (const r of readSheetRows(up)) {
    if (normName(r['Setujui? (Ya/Tidak)']) === 'TIDAK') rejected.add(`SEKTOR ${r['Sektor']}#${r['Baris Excel']}#${str(r['Kolom'])}`);
  }
}

// ---------------------------------------------------------------- API
let token = args.token;
async function api(method, urlPath, body) {
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json; try { json = await res.json(); } catch { json = null; }
  return { status: res.status, body: json };
}

// ---------------------------------------------------------------- pemetaan kolom Excel -> field Member
// norm(nilaiExcel, row) -> nilai baku | null (null = kosong/tidak valid -> tidak diubah)
const FIELD_MAP = [
  { kolom: 'Nama Lengkap',    field: 'fullName',          norm: v => isEmpty(v) ? null : str(v).replace(/\s+/g, ' '), onlyByDecision: true },
  { kolom: 'Nama Pertama',    field: 'firstName',         norm: normText, fillOnly: true },
  { kolom: 'Nama Belakang',   field: 'lastName',          norm: normText, fillOnly: true },
  { kolom: 'Nama Keluarga',   field: 'familyName',        norm: normText },
  { kolom: 'Gelar',           field: 'degree',            norm: normText },
  { kolom: 'Gender',          field: 'gender',            norm: v => ['Laki-laki', 'Perempuan'].find(x => x.toLowerCase() === str(v).toLowerCase()) || null },
  { kolom: 'Tempat Lahir',    field: 'birthPlace',        norm: normPlace },
  { kolom: 'Tgl Lahir',       field: 'birthDate',         norm: toISODate },
  { kolom: 'Gol. Darah',      field: 'bloodType',         norm: normBlood },
  { kolom: 'Status Nikah',    field: 'maritalStatus',     norm: normMarital },
  { kolom: 'Tgl Nikah Gereja',field: 'marriageDateChurch',norm: toISODate },
  { kolom: 'Tgl Nikah Sipil', field: 'marriageDateCivil', norm: toISODate },
  { kolom: 'Status Baptis',   field: 'baptismStatus',     norm: normSudahBelum },
  { kolom: 'Tempat Baptis',   field: 'baptismPlace',      norm: normPlace },
  { kolom: 'Tgl Baptis',      field: 'baptismDate',       norm: toISODate },
  { kolom: 'Status Sidi',     field: 'sidiStatus',        norm: normSudahBelum },
  { kolom: 'Tempat Sidi',     field: 'sidiPlace',         norm: normPlace },
  { kolom: 'Tgl Sidi',        field: 'sidiDate',          norm: toISODate },
  { kolom: 'Pendidikan',      field: 'education',         norm: normText },
  { kolom: 'Jurusan',         field: 'major',             norm: normText },
  { kolom: 'Pekerjaan',       field: 'occupation',        norm: normText },
  { kolom: 'Profesi',         field: 'profession',        norm: normText },
  { kolom: 'Tempat Kerja',    field: 'workplace',         norm: normText },
  { kolom: 'Penguasaan Bahasa', field: 'languageSkills',  norm: normText },
  { kolom: 'Kompetensi',      field: 'skills',            norm: (_, r) => { const k = ['Kompetensi 1', 'Kompetensi 2', 'Kompetensi 3'].map(c => normText(r[c])).filter(Boolean); return k.length ? k.join('; ') : null; } },
  { kolom: 'Pengalaman Organisasi', field: 'organizationExperience', norm: normText },
  { kolom: 'Pengalaman Gerejawi',   field: 'churchExperience',       norm: normText },
  { kolom: 'Telp Rumah',      field: 'homePhone',         norm: v => normPhone(v, { home: true }) },
  { kolom: 'HP',              field: 'phone',             norm: v => normPhone(v) },
  { kolom: 'Email',           field: 'email',             norm: normEmail },
  { kolom: 'Alamat',          field: 'address',           norm: v => (isEmpty(v) || /^\s*sektor\b/i.test(str(v))) ? null : str(v).replace(/\s+/g, ' ') },
  { kolom: 'Status Keanggotaan', field: 'membershipType', norm: normText },
  { kolom: 'Jabatan',         field: 'position',          norm: normJabatan, fillOnly: true }, // jangan timpa jabatan PHMJ/Ketua Sektor yg lebih spesifik
  { kolom: 'Status Pelkat',   field: 'pelkatStatus',      norm: normPelkat },
  { kolom: 'Status Aktif',    field: 'membershipStatus',  norm: normStatusAktif },
  { kolom: 'Catatan',         field: 'notes',             norm: normText, fillOnly: true },
];
// "Kompetensi 1/2/3" di laporan Daftar Masalah/Update dipetakan ke "Kompetensi"
const kolomAlias = k => /^Kompetensi/.test(k) ? 'Kompetensi' : k;

const PHONE_FIELDS = new Set(['phone', 'homePhone']);
const same = (a, b, field) => {
  if (PHONE_FIELDS.has(field)) { const d = x => String(x ?? '').replace(/\D/g, '').replace(/^(62|0)/, ''); return d(a) === d(b); }
  return normName(a) === normName(b);
};
const DATE_KOLOM = new Set(['Tgl Lahir', 'Tgl Nikah Gereja', 'Tgl Nikah Sipil', 'Tgl Baptis', 'Tgl Sidi']);
const show = (kolom, v) => (DATE_KOLOM.has(kolom) && typeof v === 'number') ? (toISODate(v) || String(v)) : str(v);

// ---------------------------------------------------------------- main
async function main() {
  console.log(DRY_RUN ? '=== MODE DRY-RUN (pratinjau — TIDAK ADA data yang ditulis) ===' : '=== MODE APPLY (perubahan AKAN ditulis ke database) ===');
  console.log('Excel:', args.excel, '|', excelRows.length, 'baris', args.sektor ? `(hanya Sektor ${args.sektor})` : '');
  console.log('Keputusan:', args.keputusan || '(tidak dipakai)', '| baris keputusan:', [...decisions.values()].flat().length, '| update ditolak:', rejected.size);
  if (args.trustExcel) console.log('Opsi --trust-excel aktif: field yang masih "Belum" di Daftar Masalah TIDAK ditahan.');

  if (!token) {
    const r = await api('POST', '/api/auth/login', { username: args.username, password: args.password });
    if (r.status !== 200) { console.error('Login GAGAL:', r.status, r.body); process.exit(1); }
    token = r.body.token;
    console.log('Login sebagai:', r.body.user?.username, '(role:', r.body.user?.role + ')');
    if (r.body.user?.role !== 'Admin') console.error('PERINGATAN: bukan Admin — sebagian data bisa tersaring per sektor / ditolak.');
  }

  const memRes = await api('GET', '/api/data/members');
  if (memRes.status !== 200) { console.error('Gagal ambil anggota:', memRes.status, memRes.body); process.exit(1); }
  const members = memRes.body;
  const secRes = await api('GET', '/api/data/sectors');
  const sectors = secRes.status === 200 ? secRes.body : [];
  const sectorIdByNum = new Map();
  for (const s of sectors) { const m = str(s.name).match(/(\d+)/); if (m) sectorIdByNum.set(Number(m[1]), s.id); }
  console.log('Anggota di aplikasi:', members.length, '| sektor:', sectors.length);

  const kkByFamily = new Map();
  for (const m of members) if (m.familyRole === 'KK' && m.familyId) { if (!kkByFamily.has(m.familyId)) kkByFamily.set(m.familyId, []); kkByFamily.get(m.familyId).push(m.id); }
  // indeks pencocokan
  const byNameDob = new Map(), byName = new Map();
  for (const m of members) {
    const n = normName(m.fullName);
    byNameDob.set(`${n}|${toISODate(m.birthDate) || ''}`, m);
    if (!byName.has(n)) byName.set(n, []);
    byName.get(n).push(m);
  }

  const outDir = path.join(process.cwd(), `laporan_update_v2_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`);
  fs.mkdirSync(outDir, { recursive: true });

  const changes = [], held = [], skipped = [], unmatched = [], plan = [];
  const usedIds = new Map();
  const today = todayISO();

  for (const row of excelRows) {
    const key = `${normName(row.__sheet)}#${row.__row}`;
    const decs = decisions.get(key) || [];
    const nama = str(row['Nama Lengkap']);
    const dob = toISODate(row['Tgl Lahir']);

    // --- cocokkan ke anggota aplikasi
    let target = byNameDob.get(`${normName(nama)}|${dob || ''}`);
    let cara = 'nama+tgl lahir';
    if (!target) { const c = byName.get(normName(nama)) || []; if (c.length === 1) { target = c[0]; cara = 'nama'; } }
    if (!target) { // nama beda ejaan: pakai "Nilai Existing" dari Daftar Masalah
      const d = decs.find(x => x.kolom === 'Nama Lengkap' && !isEmpty(x.nilaiExisting));
      const c = d ? (byName.get(normName(d.nilaiExisting)) || []) : [];
      if (c.length === 1) { target = c[0]; cara = 'nama existing (Daftar Masalah)'; }
    }
    if (!target) { unmatched.push({ sheet: row.__sheet, baris: row.__row, nama, tglLahir: dob || str(row['Tgl Lahir']), alasan: 'Tidak ada anggota dengan nama (+tgl lahir) ini di aplikasi' }); continue; }
    if (usedIds.has(target.id)) { unmatched.push({ sheet: row.__sheet, baris: row.__row, nama, tglLahir: dob, alasan: `Anggota aplikasi ${target.fullName} sudah dicocokkan ke baris ${usedIds.get(target.id)}` }); continue; }
    usedIds.set(target.id, `${row.__sheet}#${row.__row}`);

    const patch = {};
    const rec = (field, kolom, baru, sumber) => {
      changes.push({ sheet: row.__sheet, baris: row.__row, nama: target.fullName, noInduk: target.memberNumber || '', field, kolom, lama: target[field] ?? '', baru, sumber });
      patch[field] = baru;
    };
    const decFor = kolom => decs.filter(d => kolomAlias(d.kolom) === kolom);
    // Ambil nilai efektif: keputusan > ditahan > excel
    const resolve = (kolom, excelVal) => {
      const ds = decFor(kolom);
      const done = ds.find(d => d.status === 'Selesai' && !isEmpty(d.keputusan));
      if (done) return { val: done.keputusan, sumber: 'keputusan' };
      if (ds.some(d => d.status === 'Diabaikan')) return { skip: 'Diabaikan di Daftar Masalah' };
      if (ds.some(d => d.status === 'Selesai')) return { val: excelVal, sumber: 'excel (masalah Selesai)' };
      const open = ds.find(d => HOLD_CATS.has(d.kategori));
      if (open && !args.trustExcel) return { hold: `${open.kategori} — status "${open.status}"` };
      if (rejected.has(`${normName(row.__sheet)}#${row.__row}#${kolom}`)) return { skip: 'Setujui? = Tidak di sheet Update dari Excel' };
      return { val: excelVal, sumber: 'excel' };
    };

    // --- field biasa
    for (const f of FIELD_MAP) {
      const raw = f.kolom === 'Kompetensi' ? row : row[f.kolom];
      if (f.kolom !== 'Kompetensi' && !(f.kolom in row)) continue;
      const r = resolve(f.kolom, raw);
      if (f.onlyByDecision && r.sumber !== 'keputusan') {
        if (r.hold) held.push({ sheet: row.__sheet, baris: row.__row, nama: target.fullName, kolom: f.kolom, nilaiExcel: str(row[f.kolom]), nilaiAplikasi: str(target[f.field]), alasan: r.hold });
        continue;
      }
      if (r.skip) { if (!isEmpty(raw)) skipped.push({ sheet: row.__sheet, baris: row.__row, nama: target.fullName, kolom: f.kolom, nilai: f.kolom === 'Kompetensi' ? '' : str(raw), alasan: r.skip }); continue; }
      if (r.hold) {
        const v = f.kolom === 'Kompetensi' ? null : f.norm(raw, row);
        if (v !== null && !same(v, target[f.field], f.field)) held.push({ sheet: row.__sheet, baris: row.__row, nama: target.fullName, kolom: f.kolom, nilaiExcel: show(f.kolom, raw), nilaiAplikasi: str(target[f.field]), alasan: r.hold });
        continue;
      }
      const v = f.norm(r.val, row);
      if (v === null) {
        if (!isEmpty(r.val) && f.kolom !== 'Kompetensi' && f.kolom !== 'Alamat' && f.kolom !== 'Jabatan')
          if (str(r.val) !== '0') skipped.push({ sheet: row.__sheet, baris: row.__row, nama: target.fullName, kolom: f.kolom, nilai: show(f.kolom, r.val), alasan: 'Nilai tidak valid / tidak baku' });
        if (f.kolom === 'Jabatan' && !isEmpty(r.val)) skipped.push({ sheet: row.__sheet, baris: row.__row, nama: target.fullName, kolom: f.kolom, nilai: str(r.val), alasan: 'Bukan jabatan gerejawi (pindahkan ke Pekerjaan/Profesi manual)' });
        continue;
      }
      if (f.fillOnly && !isEmpty(target[f.field])) continue;
      if (same(v, target[f.field], f.field)) continue;
      rec(f.field, f.kolom, v, r.sumber);
    }

    // --- validasi tanggal baptis/sidi terhadap tgl lahir (kecuali dari keputusan)
    const birth = patch.birthDate || toISODate(target.birthDate);
    for (const [field, minAge, label] of [['baptismDate', 0, 'Tgl Baptis'], ['sidiDate', 12, 'Tgl Sidi']]) {
      const c = changes.filter(x => x.sheet === row.__sheet && x.baris === row.__row && x.field === field).pop();
      if (!c || c.sumber === 'keputusan' || !birth) continue;
      if (patch[field] < birth || yearsBetween(birth, patch[field]) < minAge) {
        delete patch[field];
        changes.splice(changes.indexOf(c), 1);
        skipped.push({ sheet: row.__sheet, baris: row.__row, nama: target.fullName, kolom: label, nilai: c.baru, alasan: minAge ? `Sidi pada usia < ${minAge} th (lahir ${birth})` : `Sebelum tgl lahir (${birth})` });
      }
    }

    // --- peran keluarga
    const rr = resolve('Peran Keluarga', null);
    if (rr.skip) { /* biarkan */ }
    else if (rr.sumber === 'keputusan') {
      const role = normRole(rr.val, rr.val);
      if (role) { if (role.familyRole !== target.familyRole) rec('familyRole', 'Peran Keluarga', role.familyRole, 'keputusan'); if ((role.familyRoleOther || '') !== (target.familyRoleOther || '')) rec('familyRoleOther', 'Peran Keluarga', role.familyRoleOther || '', 'keputusan'); }
    } else {
      const role = normRole(row['Peran Keluarga'], row['Hubungan']);
      // Jaga struktur keluarga: jangan sampai keluarga jadi tanpa KK / KK ganda
      const kkLain = (kkByFamily.get(target.familyId) || []).filter(id => id !== target.id).length;
      const holdRole = why => { held.push({ sheet: row.__sheet, baris: row.__row, nama: target.fullName, kolom: 'Peran Keluarga', nilaiExcel: `${str(row['Peran Keluarga'])} / ${str(row['Hubungan'])}`, nilaiAplikasi: target.familyRole, alasan: why }); };
      if (role && rr.hold) { if (role.familyRole !== target.familyRole) holdRole(rr.hold); }
      else if (role?.conflict) { if (role.familyRole !== target.familyRole) holdRole('Kolom Peran Keluarga & Hubungan di Excel saling bertentangan'); }
      else if (role && target.familyRole === 'KK' && role.familyRole !== 'KK' && kkLain === 0) holdRole('Keluarga akan kehilangan KK — tentukan KK lewat Keputusan / menu Keluarga');
      else if (role && role.familyRole === 'KK' && target.familyRole !== 'KK' && kkLain > 0) holdRole('Keluarga sudah punya KK — akan jadi KK ganda');
      else if (role) {
        if (role.familyRole !== target.familyRole) rec('familyRole', 'Peran Keluarga', role.familyRole, 'excel');
        if (role.familyRoleOther && role.familyRoleOther !== target.familyRoleOther) rec('familyRoleOther', 'Peran Keluarga', role.familyRoleOther, 'excel');
        if (role.familyRole !== 'Lainnya' && target.familyRoleOther) rec('familyRoleOther', 'Peran Keluarga', '', 'excel');
      }
    }

    // --- sektor: HANYA lewat keputusan Selesai
    const sd = decFor('Sektor').find(d => d.status === 'Selesai' && !isEmpty(d.keputusan));
    if (sd) {
      const n = Number(str(sd.keputusan).match(/\d+/)?.[0]);
      const sid = sectorIdByNum.get(n);
      if (sid && sid !== target.sectorId) rec('sectorId', 'Sektor', sid, 'keputusan');
      else if (!sid) skipped.push({ sheet: row.__sheet, baris: row.__row, nama: target.fullName, kolom: 'Sektor', nilai: str(sd.keputusan), alasan: 'Sektor tidak ditemukan di aplikasi' });
    } else {
      const appSek = [...sectorIdByNum.entries()].find(([, id]) => id === target.sectorId)?.[0];
      if (appSek && appSek !== row.__sek) held.push({ sheet: row.__sheet, baris: row.__row, nama: target.fullName, kolom: 'Sektor', nilaiExcel: row.__sheet, nilaiAplikasi: `Sektor ${appSek}`, alasan: 'Pindah sektor hanya lewat Keputusan di Daftar Masalah' });
    }
    // Kode Keluarga: dilindungi — hanya dilaporkan bila beda
    const kx = str(row['Kode Keluarga']);
    if (/^13\.02-0\d-\d{4}$/.test(kx) && target.familyCode && kx !== target.familyCode)
      held.push({ sheet: row.__sheet, baris: row.__row, nama: target.fullName, kolom: 'Kode Keluarga', nilaiExcel: kx, nilaiAplikasi: target.familyCode, alasan: 'Kode Keluarga dilindungi — ubah manual lewat menu Keluarga bila memang perlu' });

    // usia ikut tgl lahir
    if (patch.birthDate) patch.age = yearsBetween(patch.birthDate, today);

    if (Object.keys(patch).length) plan.push({ id: target.id, nama: target.fullName, cara, sheet: row.__sheet, baris: row.__row, patch });
  }

  // anggota aplikasi yg tidak ada di Excel
  const notInExcel = members.filter(m => !usedIds.has(m.id) && (!args.sektor || m.sectorId === sectorIdByNum.get(args.sektor)));

  // ---------------------------------------------------------------- laporan
  const csv = (file, rows) => {
    if (!rows.length) { fs.writeFileSync(path.join(outDir, file), '(kosong)\n'); return; }
    const cols = Object.keys(rows[0]);
    const esc = v => { const s = v === null || v === undefined ? '' : String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    fs.writeFileSync(path.join(outDir, file), '﻿' + [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n'));
  };
  csv('perubahan.csv', changes);
  csv('ditahan.csv', held);
  csv('dilewati.csv', skipped);
  csv('tidak_cocok.csv', [...unmatched, ...notInExcel.map(m => ({ sheet: '(aplikasi)', baris: '', nama: m.fullName, tglLahir: m.birthDate, alasan: 'Ada di aplikasi, tidak ada di Excel' }))]);
  fs.writeFileSync(path.join(outDir, 'pratinjau.json'), JSON.stringify(plan, null, 2));

  const perField = {};
  for (const c of changes) { perField[c.kolom] ||= { isiBaru: 0, ganti: 0 }; perField[c.kolom][isEmpty(c.lama) ? 'isiBaru' : 'ganti']++; }
  const lines = [
    `UPDATE DATA JEMAAT v2 — ${DRY_RUN ? 'DRY-RUN' : 'APPLY'} — ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`,
    `Baris Excel            : ${excelRows.length}`,
    `Cocok ke aplikasi      : ${usedIds.size}`,
    `Anggota akan diupdate  : ${plan.length}`,
    `Total perubahan field  : ${changes.length}`,
    `Field ditahan          : ${held.length}  (lihat ditahan.csv)`,
    `Nilai dilewati         : ${skipped.length}  (lihat dilewati.csv)`,
    `Excel tidak cocok      : ${unmatched.length}`,
    `Aplikasi tidak di Excel: ${notInExcel.length}`,
    '',
    'Perubahan per kolom (isi baru = sebelumnya kosong | ganti = menimpa nilai lama):',
    ...Object.entries(perField).sort((a, b) => (b[1].isiBaru + b[1].ganti) - (a[1].isiBaru + a[1].ganti))
      .map(([k, v]) => `  ${k.padEnd(24)} isi baru ${String(v.isiBaru).padStart(4)} | ganti ${String(v.ganti).padStart(4)}`),
  ];
  fs.writeFileSync(path.join(outDir, 'ringkasan.txt'), lines.join('\n') + '\n');
  console.log('\n' + lines.join('\n'));
  console.log('\nLaporan:', outDir);

  if (DRY_RUN) { console.log('\nDRY-RUN selesai. Periksa laporan, backup database, lalu jalankan ulang dengan --apply.'); return; }

  // ---------------------------------------------------------------- apply
  fs.writeFileSync(path.join(outDir, 'backup_members_sebelum.json'), JSON.stringify(members, null, 2));
  console.log('\nSnapshot anggota sebelum update disimpan: backup_members_sebelum.json');
  const byId = new Map(members.map(m => [m.id, m]));
  let ok = 0; const errors = [];
  for (const p of plan) {
    const cur = byId.get(p.id);
    const data = { ...cur, ...p.patch, updatedAt: new Date().toISOString() };
    for (const k of Object.keys(p.patch)) if (data[k] === '') delete data[k];
    const r = await api('PUT', `/api/data/members/${p.id}`, data);
    if (r.status === 200) ok++; else errors.push({ id: p.id, nama: p.nama, status: r.status, body: r.body });
  }
  console.log(`Diupdate: ${ok} | gagal: ${errors.length}`);
  if (errors.length) fs.writeFileSync(path.join(outDir, 'error_apply.json'), JSON.stringify(errors, null, 2));

  const needReconcile = changes.some(c => ['familyRole', 'sectorId', 'address', 'familyName'].includes(c.field));
  if (needReconcile) await reconcileFamiliesAndSectors();
  console.log('\nSELESAI.');
}

// Sama dengan v1: sinkron families (KK, anggota, sektor, alamat) & memberCount sektor
// TANPA /api/admin/sync.
async function reconcileFamiliesAndSectors() {
  console.log('\n--- REKONSILIASI KELUARGA & SEKTOR ---');
  const members = (await api('GET', '/api/data/members')).body;
  const families = (await api('GET', '/api/data/families')).body || [];
  const groups = new Map();
  for (const m of members) { if (!m.familyId) continue; if (!groups.has(m.familyId)) groups.set(m.familyId, []); groups.get(m.familyId).push(m); }
  let created = 0, updated = 0;
  for (const [fid, g] of groups) {
    const head = g.find(m => m.familyRole === 'KK') || g[0];
    const ids = g.map(m => m.id).sort();
    const ex = families.find(f => f.id === fid);
    const desired = {
      ...(ex || {}), id: fid,
      headOfFamily: head.familyName || head.fullName || ex?.headOfFamily || '(Tanpa nama)',
      headMemberId: head.id,
      sectorId: head.sectorId || ex?.sectorId || '',
      address: head.address || ex?.address || '(Alamat belum diisi)',
      memberCount: ids.length, members: ids,
      createdAt: ex?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    const unchanged = ex && [...(ex.members || [])].sort().join(',') === ids.join(',') && ex.headMemberId === desired.headMemberId
      && ex.sectorId === desired.sectorId && ex.address === desired.address && ex.headOfFamily === desired.headOfFamily;
    if (unchanged) continue;
    if (!desired.sectorId) { console.warn('Lewati keluarga (sectorId kosong):', fid); continue; }
    const r = await api('PUT', `/api/data/families/${fid}`, desired);
    if (r.status === 200) ex ? updated++ : created++; else console.error('Gagal simpan keluarga', fid, r.status, r.body);
  }
  console.log('Keluarga dibuat:', created, '| diperbarui:', updated);
  const sectors = (await api('GET', '/api/data/sectors')).body || [];
  const cnt = {}; for (const m of members) if (m.sectorId) cnt[m.sectorId] = (cnt[m.sectorId] || 0) + 1;
  let su = 0;
  for (const s of sectors) if (s.memberCount !== (cnt[s.id] || 0)) { await api('PUT', `/api/data/sectors/${s.id}`, { ...s, memberCount: cnt[s.id] || 0 }); su++; }
  console.log('Sektor diperbarui (memberCount):', su);
}

main().catch(e => { console.error('ERROR TAK TERDUGA:', e); process.exit(1); });
