import { ChurchAsset } from '../types';

// Generator No. Aset, dibuat Sept 2026 setelah migrasi 478 aset dari Excel
// menemukan bug: AssetManagement.tsx punya nextCode() lama yang men-generate
// format pendek "AST-001" lepas dari format asli yang SUDAH dipakai di data
// ("AST-GPIB-KRG-BKS-000001" dst) -- karena nextCode() men-strip literal
// "AST-" lalu parseInt sisanya, kode format panjang gagal di-parse (NaN) jadi
// dibuang dari perhitungan nomor urut berikutnya, dan generator diam-diam
// mulai lagi dari 001 dengan format berbeda. File ini menggantikan nextCode()
// lama (lihat AssetManagement.tsx) dengan pendekatan yang sama seperti No.
// Induk/No. KK (attestationNumbering.ts): kode organisasi bisa diatur admin
// di Master Data > Sistem & Penomoran > No. Aset (MemberNumberingSettings.
// assetOrgCode), TAPI kalau belum diisi, generator menebak dari kode yang
// SUDAH dipakai di data -- bukan fallback string tetap -- supaya aset baru
// otomatis mengikuti format lama walau admin belum sempat mengisi setelan
// itu (menutup kelas bug yang sama tanpa memaksa migrasi/isi manual dulu).

// Dipakai HANYA kalau belum ada satu pun aset tercatat sama sekali (instalasi
// baru) DAN admin belum mengisi assetOrgCode -- begitu ada >=1 aset di data,
// suggestAssetOrgCode() selalu menang lewat deteksi otomatis di bawah.
export const FALLBACK_ASSET_ORG_CODE = 'AST';

// Kode aset asli selalu diakhiri "-{nomor urut >=6 digit}" (mis.
// "AST-GPIB-KRG-BKS-000001"). Grup 1 = seluruh bagian sebelum nomor urut itu
// (kode organisasi), grup 2 = nomor urutnya sendiri.
const ASSET_CODE_RE = /^(.+)-(\d{6,})$/;

function escapeForRegex(code: string): string {
  return code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Tebak kode organisasi aset dari data yang SUDAH ADA, dengan mengambil
 * prefix (bagian sebelum nomor urut) yang paling banyak dipakai. Kalau ada
 * campuran format lama & baru di data (mis. 23 aset seed lama format pendek
 * "AST-001".."AST-023" berdampingan dengan 478 aset migrasi format panjang
 * "AST-GPIB-KRG-BKS-NNNNNN"), yang menang adalah yang jumlahnya lebih banyak
 * -- pada kondisi data saat tulisan ini dibuat itu format panjang, sehingga
 * aset baru otomatis konsisten dengan mayoritas data real, bukan sisa data
 * seed/demo yang lebih lama.
 */
export function suggestAssetOrgCode(assets: ChurchAsset[]): string {
  const counts = new Map<string, number>();
  assets.forEach(a => {
    const match = a.assetCode?.match(ASSET_CODE_RE);
    if (match) counts.set(match[1], (counts.get(match[1]) || 0) + 1);
  });
  let best = '';
  let bestCount = 0;
  counts.forEach((count, prefix) => {
    if (count > bestCount) { best = prefix; bestCount = count; }
  });
  return best || FALLBACK_ASSET_ORG_CODE;
}

/**
 * Saran No. Aset berikutnya, format: {Kode Organisasi}-{nomor urut 6 digit}
 * (contoh nyata: AST-GPIB-KRG-BKS-000479 utk aset ke-479). Nomor urut diambil
 * dari nomor TERTINGGI yang sudah dipakai dgn kode organisasi yang SAMA + 1
 * (bukan dari total jumlah aset -- supaya tidak bentrok kalau ada aset yang
 * pernah dihapus/di-skip, sama seperti pola suggestNextFamilyNumber di
 * attestationNumbering.ts).
 *
 * @param orgCode Kode organisasi dari MemberNumberingSettings.assetOrgCode
 *   (Master Data > Sistem & Penomoran > No. Aset). Kalau admin belum
 *   mengisinya, kirim suggestAssetOrgCode(assets) di pemanggil supaya
 *   generator tetap menebak dari format yang sudah ada, bukan mulai ulang.
 */
export function suggestNextAssetCode(assets: ChurchAsset[], orgCode: string): string {
  const org = (orgCode || FALLBACK_ASSET_ORG_CODE).trim();
  const re = new RegExp(`^${escapeForRegex(org)}-(\\d{6,})$`);
  let max = 0;
  assets.forEach(a => {
    const match = a.assetCode?.match(re);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  });
  return `${org}-${String(max + 1).padStart(6, '0')}`;
}
