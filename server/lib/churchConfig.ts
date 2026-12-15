// ============================================================
// GEMAS v2 — Identitas deployment (satu image untuk banyak gereja)
// ============================================================
// Satu image Docker dipakai oleh setiap gereja; yang membedakan adalah env di
// stack Portainer masing-masing. Tiga lapis pengaturan:
//
//   1. Identitas deployment (file ini, dari env; dikunci per stack):
//        CHURCH_SLUG        kode pendek, mis. 'gpib-bahtera-kasih'
//        CHURCH_NAME        nama resmi cadangan, mis. 'GPIB Bahtera Kasih'
//        CHURCH_SHORT_NAME  nama singkat (ikon aplikasi di HP), mis. 'Bahtera Kasih'
//        CHURCH_LOGO_URL    logo di halaman login, mis. '/logo-gpib-bahtera-kasih.png'
//        FINANCE_ORG_ID     kunci organisasi di skema finance.* -- lihat di bawah
//   2. Profil gereja (DB, diubah Admin): Pengaturan Surat Menyurat -> Nama Gereja
//      (koleksi orgLetterhead). Kalau terisi, nama ini yang tampil; CHURCH_NAME
//      hanya cadangan.
//   3. Sakelar modul (DB, diubah Admin): lihat server/lib/modules.ts.
//
// FINANCE_ORG_ID BUKAN nama tampilan. Ini kunci organization_id di seluruh
// tabel finance.* dan sejak awal bernilai 'gpib-bahtera-kasih' di SEMUA
// deployment (BK maupun Trinitas, karena kodenya disalin). Mengubahnya pada
// database yang sudah berisi transaksi membuat seluruh data keuangan "hilang"
// dari aplikasi. Biarkan default kecuali untuk database finance yang baru.
// ============================================================
// Sengaja TANPA import ke db.ts (dipakai oleh modul finance yang di-import db.ts).

export const LEGACY_FINANCE_ORG_ID = 'gpib-bahtera-kasih';

export function financeOrgId(): string {
  return process.env.FINANCE_ORG_ID?.trim() || LEGACY_FINANCE_ORG_ID;
}

export interface ChurchIdentity {
  slug: string;
  name: string;
  shortName: string;
  logoUrl: string;
}

export function churchIdentity(): ChurchIdentity {
  const name = process.env.CHURCH_NAME?.trim() || 'GEMAS';
  return {
    slug: process.env.CHURCH_SLUG?.trim() || 'gemas',
    name,
    shortName: process.env.CHURCH_SHORT_NAME?.trim() || name,
    logoUrl: process.env.CHURCH_LOGO_URL?.trim() || '/logo-gemas.png',
  };
}

/** URL gambar QRIS statis gereja — kosong = fitur persembahan online dimatikan. */
export function qrisUrl(): string {
  return process.env.CHURCH_QRIS_URL?.trim() || '';
}
