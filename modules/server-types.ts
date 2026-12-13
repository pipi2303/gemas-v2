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
}
