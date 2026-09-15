import { Member, Sector } from '../types';

// Kode singkat nama gereja, dipakai di format No. Induk & No. KK di bawah.
// Sumber kebenarannya adalah pengaturan admin di menu Master Data (kolom
// MemberNumberingSettings.churchCode, lihat src/app/components/MasterData.tsx
// & src/app/types/index.ts) -- BUKAN konstanta hardcoded lagi. Fallback di
// bawah ini HANYA dipakai kalau admin belum pernah mengisi pengaturan itu,
// supaya generator tetap menghasilkan sesuatu (bukan kosong/crash) alih-alih
// diam-diam salah. Segera ganti lewat Master Data sebelum ada anggota
// di-input -- mengubah kode SESUDAH ada nomor terpakai akan membuat format
// nomor lama & baru tidak konsisten (nomor lama tidak otomatis di-migrasi).
export const DEFAULT_CHURCH_CODE = 'TRIN';

// Escape karakter regex spesial supaya kode gereja custom (mis. ada tanda baca
// yang lolos dari validasi) tidak menyusup jadi sintaks regex saat disisipkan
// ke pola di bawah.
function escapeForRegex(code: string): string {
  return code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Ambil nomor sektor dari nama sektor, mis. "Sektor 4" -> 4. Sama seperti pola
// yang sudah dipakai di SectorDatabase.tsx utk mengurutkan kartu sektor.
export function sectorNumber(sector: Sector): number {
  return parseInt(sector.name.replace(/\D/g, ''), 10) || 0;
}

/**
 * Saran No. Induk berikutnya utk sektor tertentu, format: {KODE}-S{sektor}-{00000}
 * (contoh nyata: TRIN-S4-00740, atau BK-S4-00740 kalau churchCode='BK'). Nomor
 * urut GLOBAL lintas sektor (bukan reset per sektor) — diambil dari nomor urut
 * TERTINGGI yang sudah dipakai + 1 di SELURUH data anggota, supaya tidak pernah
 * bentrok walau anggota pindah sektor.
 *
 * @param churchCode Kode gereja dari MemberNumberingSettings (Master Data).
 *   Kalau belum diisi admin, dipakai DEFAULT_CHURCH_CODE.
 */
export function suggestNextMemberNumber(members: Member[], sector: Sector, churchCode: string = DEFAULT_CHURCH_CODE): string {
  const code = (churchCode || DEFAULT_CHURCH_CODE).toUpperCase();
  const re = new RegExp(`^${escapeForRegex(code)}-S\\d+-(\\d+)$`, 'i');
  let max = 0;
  members.forEach(m => {
    const match = m.memberNumber?.match(re);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  });
  return `${code}-S${sectorNumber(sector)}-${String(max + 1).padStart(5, '0')}`;
}

/**
 * Saran No. KK berikutnya utk sektor tertentu, format: FAM_KK_{KODE}_S{sektor}_{urut}
 * (contoh nyata: FAM_KK_TRIN_S4_227, tanpa zero-padding). Sumbernya adalah
 * field Kode Keluarga (Member.familyCode) yang sudah tersimpan — global lintas
 * sektor, sama seperti No. Induk.
 *
 * @param churchCode Kode gereja dari MemberNumberingSettings (Master Data).
 *   Kalau belum diisi admin, dipakai DEFAULT_CHURCH_CODE.
 */
export function suggestNextFamilyNumber(members: Member[], sector: Sector, churchCode: string = DEFAULT_CHURCH_CODE): string {
  const code = (churchCode || DEFAULT_CHURCH_CODE).toUpperCase();
  const re = new RegExp(`^FAM_KK_${escapeForRegex(code)}_S\\d+_(\\d+)$`, 'i');
  let max = 0;
  members.forEach(m => {
    const match = m.familyCode?.match(re);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  });
  return `FAM_KK_${code}_S${sectorNumber(sector)}_${max + 1}`;
}
