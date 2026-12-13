// ============================================================
// GEMAS v2 — Kontrak modul
// ============================================================
// Setiap menu baru tinggal di satu folder modules/<id>/ :
//
//   meta.ts     data murni (tanpa import server/klien) -- dibaca semua pihak
//   server.ts   rute pengurus, rute jemaat (opsional), skema tabel, tabel backup
//   client.tsx  halaman di aplikasi pengurus (dimuat saat menu dibuka)
//   jemaat.tsx  kartu di aplikasi jemaat (opsional)
//
// lalu didaftarkan SEKALI di modules/registry.*.ts. File inti aplikasi
// (App.tsx, DashboardLayout.tsx, permissions, app.ts) tidak perlu diubah lagi.
//
// Aturan:
//   - Modul baru selalu defaultEnabled: false. Admin menyalakannya per gereja
//     di Admin Sistem -> Modul & Fitur.
//   - Mematikan modul TIDAK menghapus data. Tabelnya tetap dibuat walau mati,
//     supaya menyalakannya instan.
//   - Modul mengambil datanya sendiri lewat API-nya (bukan lewat AppContext).
//   - Hak akses menumpang modul kasar yang sudah ada (permissionModule), jadi
//     peran bawaan & Custom Role langsung berlaku tanpa mengubah matriks.
// ============================================================

/** A: mandiri · B: butuh data jemaat relasional · C: butuh portal jemaat (OTP) */
export type ModuleGroup = 'A' | 'B' | 'C';

/** Prasyarat yang dicek saat Admin menyalakan modul. */
export type ModuleRequirement = 'postgres' | 'otp';

/** Bagian menu pengurus tempat modul muncul (id section di DashboardLayout). */
export type MenuSectionId = 'jemaat' | 'peribadahan' | 'diakonia' | 'finance-addon' | 'fasilitas' | 'persuratan' | 'admin';

export interface ModuleMeta {
  id: string;                 // kebab-case, unik, tidak pernah diganti
  name: string;
  description: string;
  version: string;
  group: ModuleGroup;
  requires: ModuleRequirement[];
  defaultEnabled: boolean;
  /** id halaman di aplikasi pengurus, selalu diawali 'm-' */
  page: `m-${string}`;
  menu: { section: MenuSectionId; label: string };
  /** Modul kasar di matriks hak akses (mis. 'Peribadahan & Kegiatan'). */
  permissionModule: string;
  /** Kunci izin yang dipakai requirePermission() di rute modul. */
  permissionKey: `mod:${string}`;
  /** Punya kartu di aplikasi jemaat? */
  jemaatWidget?: boolean;
}

export function defineModuleMeta<T extends ModuleMeta>(meta: T): T {
  return meta;
}
