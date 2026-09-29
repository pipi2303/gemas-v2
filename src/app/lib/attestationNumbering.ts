import { Member, Sector } from '../types';

// Kode organisasi (klasis-jemaat GPIB), dipakai di format No. Induk & No.
// Kartu Keluarga di bawah. Sumber kebenarannya adalah pengaturan admin di
// menu Master Data > Sistem & Penomoran (kolom MemberNumberingSettings.orgCode,
// lihat src/app/components/MasterData.tsx & src/app/types/index.ts) -- BUKAN
// konstanta hardcoded lagi. Fallback di bawah ini HANYA dipakai kalau admin
// belum pernah mengisi pengaturan itu, supaya generator tetap menghasilkan
// sesuatu (bukan kosong/crash) alih-alih diam-diam salah. Segera cek/ganti
// lewat Master Data sebelum ada anggota di-input -- mengubah kode SESUDAH ada
// nomor terpakai akan membuat format nomor lama & baru tidak konsisten
// (nomor lama tidak otomatis di-migrasi).
//
// Sept 2026: diganti dari kode huruf (DEFAULT_CHURCH_CODE = 'TRIN'/'BK') ke
// kode angka klasis-jemaat GPIB, format "13.02", setelah audit data jemaat
// (592 baris) menemukan bahwa SELURUH data yang sudah ada memakai format
// "13.02-SS-FFFF-RR" (bukan format huruf "TRIN-S4-00000" yang sebelumnya
// jadi default generator ini) -- lihat catatan lengkap di komentar
// MemberNumberingSettings (types/index.ts). Skema lama ini SENGAJA
// dipertahankan (bukan diganti total) atas keputusan eksplisit, supaya tidak
// perlu migrasi besar-besaran & No. Induk yang sudah tercetak di dokumen
// fisik jemaat tidak berubah -- yang diperbaiki di sini hanya 2 cacat desain
// yang ditemukan waktu audit:
//   1. Nomor urut keluarga (FFFF) dulu di-reset per sektor -> ditemukan 6
//      nomor keluarga yang dipakai di 2 sektor berbeda sekaligus (tabrakan).
//      Sekarang selalu diambil dari counter GLOBAL lintas sektor.
//   2. Kode peran+urutan anggota (RR) dulu string bebas yang di-generate
//      terpisah dari field "Hubungan Keluarga" pada anggota (jadi bisa
//      "nyasar"/tidak sinkron kalau peran diedit belakangan -- 17 dari 592
//      baris data ditemukan tidak cocok). Sekarang SELALU diturunkan
//      langsung dari FAMILY_ROLE_CODE di bawah, tidak pernah diketik bebas.
export const DEFAULT_ORG_CODE = '13.02';

// Escape karakter regex spesial supaya kode organisasi custom (mis. ada tanda
// baca yang lolos dari validasi) tidak menyusup jadi sintaks regex saat
// disisipkan ke pola di bawah.
function escapeForRegex(code: string): string {
  return code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Ambil nomor sektor dari nama sektor, mis. "Sektor 4" -> 4. Sama seperti pola
// yang sudah dipakai di SectorDatabase.tsx utk mengurutkan kartu sektor.
export function sectorNumber(sector: Sector): number {
  return parseInt(sector.name.replace(/\D/g, ''), 10) || 0;
}

// Kode peran keluarga -> digit pertama suffix No. Induk (RR di
// "{No.KK}-{R}{urutan 2 digit}"). Daftar & urutan ini HARUS sinkron dengan
// opsi dropdown "Hubungan Keluarga" yang dipakai di form Tambah/Edit Anggota
// (MemberDatabase.tsx) & Tambah Keluarga (FamilyDatabase.tsx): kalau opsi itu
// berubah (ditambah/dihapus/di-rename), field ini WAJIB ikut diperbarui,
// supaya setiap kombinasi peran selalu punya kode & tidak pernah fallback ke
// 'Lainnya' secara tidak sengaja.
export const FAMILY_ROLE_CODE: Record<string, number> = {
  'KK': 1,
  'Istri': 2,
  'Anak': 3,
  'Orang Tua': 4,
  'Lainnya': 5,
};
export const FAMILY_ROLE_LABEL: Record<number, string> = {
  1: 'Kepala Keluarga', 2: 'Istri', 3: 'Anak', 4: 'Orang Tua', 5: 'Lainnya',
};

/**
 * Saran No. Kartu Keluarga (No. KK) berikutnya utk sektor tertentu, format:
 * {ORG}-{SS}-{FFFF} (contoh nyata: 13.02-04-0114). SS = nomor sektor 2 digit,
 * FFFF = nomor urut keluarga 4 digit. Nomor urut keluarga GLOBAL lintas
 * sektor (bukan reset per sektor) — diambil dari nomor urut TERTINGGI yang
 * sudah dipakai + 1 di SELURUH data anggota (mengecek SEMUA sektor, bukan
 * cuma sektor yang dipilih), supaya tidak pernah bentrok walau ada keluarga
 * pindah sektor -- ini yang menutup bug tabrakan nomor keluarga yang
 * ditemukan di audit data Sept 2026 (6 nomor keluarga terpakai di 2 sektor
 * sekaligus akibat counter lama yang di-reset per sektor).
 *
 * @param orgCode Kode organisasi dari MemberNumberingSettings (Master Data).
 *   Kalau belum diisi admin, dipakai DEFAULT_ORG_CODE.
 */
export function suggestNextFamilyNumber(members: Member[], sector: Sector, orgCode: string = DEFAULT_ORG_CODE): string {
  const org = (orgCode || DEFAULT_ORG_CODE).trim();
  const re = new RegExp(`^${escapeForRegex(org)}-\\d{2,}-(\\d{4,})$`);
  let max = 0;
  members.forEach(m => {
    const match = m.familyCode?.match(re);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  });
  const ss = String(sectorNumber(sector)).padStart(2, '0');
  return `${org}-${ss}-${String(max + 1).padStart(4, '0')}`;
}

/**
 * Saran No. Induk berikutnya utk SATU Kartu Keluarga (familyCode) + SATU
 * peran keluarga tertentu, format: {No.KK}-{R}{urutan 2 digit} (contoh nyata:
 * 13.02-04-0114-301 utk anak pertama keluarga 13.02-04-0114 -- R=3 dari
 * FAMILY_ROLE_CODE['Anak'], urutan=01). Urutan dihitung per (familyCode,
 * kode peran) supaya anak pertama selalu 301, anak kedua 302, dst -- dan
 * kalau ada 2 istri (keluarga campuran/pernikahan ulang) otomatis dapat 201 &
 * 202, bukan kode ambigu seperti sebelumnya ("02"/"021").
 *
 * SELALU turunkan No. Induk lewat fungsi ini, jangan pernah diketik manual --
 * ini yang menutup bug drift yang ditemukan di audit data Sept 2026 (17 dari
 * 592 baris ditemukan suffix No. Induk-nya tidak lagi cocok dengan field
 * "Hubungan Keluarga" milik anggota tsb, kemungkinan besar krn peran diedit
 * belakangan tanpa No. Induk ikut di-generate ulang).
 *
 * @param familyCode No. KK keluarga tujuan (dari suggestNextFamilyNumber, atau
 *   familyCode keluarga yang sudah ada kalau menambah anggota ke keluarga lama).
 * @param familyRole Salah satu key di FAMILY_ROLE_CODE (mis. 'KK','Istri','Anak',...).
 */
export function suggestNextMemberNumberForRole(members: Member[], familyCode: string, familyRole: string): string {
  const roleCode = FAMILY_ROLE_CODE[familyRole] ?? FAMILY_ROLE_CODE['Lainnya'];
  const prefix = `${familyCode}-${roleCode}`;
  const re = new RegExp(`^${escapeForRegex(prefix)}(\\d{2,})$`);
  let max = 0;
  members.forEach(m => {
    if (!m.familyCode || m.familyCode !== familyCode) return;
    const match = m.memberNumber?.match(re);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  });
  return `${prefix}${String(max + 1).padStart(2, '0')}`;
}
