// Daftar SEMUA modul. Menambah modul baru: buat folder modules/<id>/, lalu
// tambahkan satu baris di sini dan di registry.server.ts / registry.client.ts
// (dan registry.jemaat.ts bila punya kartu jemaat).
import tautanPenting from './tautan-penting/meta';
import type { ModuleMeta } from './types';

export const MODULE_METAS: ModuleMeta[] = [
  tautanPenting,
];

export function findModuleMeta(id: string): ModuleMeta | undefined {
  return MODULE_METAS.find(m => m.id === id);
}
