import type { Router } from 'express';

/** Bagian server sebuah modul (modules/<id>/server.ts). */
export interface ServerModulePart {
  /** DDL idempoten (CREATE ... IF NOT EXISTS). Dijalankan saat start, walau modul mati. */
  schemaSql?: string;
  /** Rute pengurus, dipasang di /api/m/<id> (login + sakelar modul dicek otomatis). */
  router?: Router;
  /** Rute aplikasi jemaat, dipasang di /api/v2/jemaat/m/<id> (sesi jemaat dicek otomatis). */
  jemaatRouter?: Router;
  /** Tabel yang ikut backup/restore. Wajib punya kolom primary key `id`. */
  backupTables?: string[];
  /**
   * Perubahan skema SETELAH modul pernah rilis (tambah kolom, index, isi data).
   * Dijalankan sekali per database, urut versi, masing-masing dalam satu
   * transaksi; versi yang sudah jalan dicatat di gemas_modules.migrations.
   * Jangan pernah mengubah atau menghapus migrasi yang sudah rilis -- tambahkan
   * versi baru. Kalau satu migrasi gagal, modul itu dimatikan sementara (aplikasi
   * lain tetap jalan) dan alasannya tampil di Admin Sistem -> Modul & Fitur.
   */
  migrations?: ModuleMigration[];
}

export interface ModuleMigration {
  /** 1, 2, 3, ... naik tanpa lompat. */
  version: number;
  /** Ringkasan singkat, mis. 'kolom ikon'. */
  name: string;
  sql: string;
}
