import { storagePrefix } from '../lib/tenantPath';
// Salinan data terakhir untuk aplikasi jemaat, supaya tetap bisa dibuka saat
// sinyal lemah/offline. Disimpan di localStorage perangkat ini dan DIHAPUS saat
// jemaat menekan Keluar atau sesinya berakhir (401) -- disebut juga di
// pemberitahuan privasi (components/PrivacyNotice.tsx).
//
// Yang disimpan hanya jawaban /me dan /me/family yang memang sudah tampil di
// layar; tidak ada token (sesi tetap di cookie httpOnly).

const PREFIX = storagePrefix + 'gemas-jemaat:';

export interface Cached<T> { data: T; savedAt: string }

function storage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

export function saveCache<T>(key: string, data: T): void {
  try { storage()?.setItem(PREFIX + key, JSON.stringify({ data, savedAt: new Date().toISOString() })); }
  catch { /* penuh / mode privat: abaikan */ }
}

export function loadCache<T>(key: string): Cached<T> | null {
  try {
    const raw = storage()?.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as Cached<T>) : null;
  } catch {
    return null;
  }
}

/** Hapus SEMUA salinan data jemaat di perangkat ini. */
export function clearCache(): void {
  const s = storage();
  if (!s) return;
  try {
    for (const k of Object.keys(s)) if (k.startsWith(PREFIX)) s.removeItem(k);
  } catch { /* abaikan */ }
}

/** "Senin 10:48" / "14 Des 10:48" untuk label data terakhir. */
export function labelWaktu(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const jam = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? `hari ini ${jam}` : `${d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} ${jam}`;
}
