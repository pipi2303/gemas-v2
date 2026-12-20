// ============================================================
// Konfigurasi aplikasi dari server (/api/config): identitas gereja dan modul
// yang menyala. Dimuat sekali sebelum aplikasi dirender (src/main.tsx), disimpan
// juga di localStorage supaya aplikasi tetap bisa dibuka saat offline.
// Dipakai bersama aplikasi pengurus dan aplikasi jemaat.
// ============================================================
import { useSyncExternalStore } from 'react';

export interface AppConfig {
  plan?: string;
  disabledPages?: string[];
  disabledCollections?: string[];
  church: { slug: string; name: string; shortName: string; logoUrl: string };
  modules: string[]; // id modul yang menyala
}

const CACHE_KEY = 'gemas:app-config';
const FALLBACK: AppConfig = {
  church: { slug: 'gemas', name: 'GEMAS', shortName: 'GEMAS', logoUrl: '/logo-gemas.png' },
  modules: [],
};

function readCache(): AppConfig | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as AppConfig) : null;
  } catch {
    return null;
  }
}

let current: AppConfig = readCache() ?? FALLBACK;
const listeners = new Set<() => void>();

function set(cfg: AppConfig) {
  current = cfg;
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(cfg)); } catch { /* mode privat */ }
  listeners.forEach(l => l());
}

/** Ambil konfigurasi terbaru. Gagal/timeout -> tetap pakai cache/cadangan. */
export async function loadAppConfig(timeoutMs = 4000): Promise<AppConfig> {
  try {
    const res = await fetch('/api/config', { credentials: 'same-origin', signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) {
      const cfg = (await res.json()) as AppConfig;
      if (cfg?.church?.name) set({ church: cfg.church, plan: cfg.plan, disabledPages:cfg.disabledPages,
        disabledCollections:cfg.disabledCollections, modules: Array.isArray(cfg.modules) ? cfg.modules : [] });
    }
  } catch { /* offline */ }
  return current;
}

export function getAppConfig(): AppConfig {
  return current;
}

/** Nama gereja cadangan bila Pengaturan Surat -> Nama Gereja belum diisi. */
export function defaultChurchName(): string {
  return current.church.name;
}

/** "GPIB Bahtera Kasih" -> "Bahtera Kasih" (untuk kop "JEMAAT ..."). */
export function jemaatNameOf(churchName: string): string {
  return churchName.replace(/^GPIB\s+(Jemaat\s+)?/i, '').trim() || churchName;
}

export function featureEnabled(id: string): boolean {
  return !current.disabledPages?.includes(id);
}
export function collectionEnabled(id: string): boolean {
  return !current.disabledCollections?.includes(id);
}

export function isModuleEnabled(id: string): boolean {
  return current.modules.includes(id);
}

export function useAppConfig(): AppConfig {
  return useSyncExternalStore(
    cb => { listeners.add(cb); return () => listeners.delete(cb); },
    () => current,
    () => current,
  );
}
