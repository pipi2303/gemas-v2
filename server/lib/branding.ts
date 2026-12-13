// ============================================================
// GEMAS v2 — Manifest & judul halaman sesuai gereja (satu image, banyak gereja)
// ============================================================
// Hasil build (dist/) memakai nama generik "GEMAS"/"Jemaat". Saat menyajikan,
// server menimpa nama aplikasi di manifest PWA (nama ikon di layar HP) dan
// <title> index.html dengan identitas gereja deployment ini.
// ============================================================
import fs from 'fs';
import path from 'path';
import { churchIdentity } from './churchConfig.js';

const fileCache = new Map<string, string>();
function readCached(file: string): string {
  let s = fileCache.get(file);
  if (s === undefined) { s = fs.readFileSync(file, 'utf-8'); fileCache.set(file, s); }
  return s;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

export function jemaatNameOf(name: string): string {
  return name.replace(/^GPIB\s+(Jemaat\s+)?/i, '').trim() || name;
}

export type AppKind = 'staff' | 'jemaat';

export function brandedManifest(file: string, kind: AppKind, churchName: string): string {
  const m = JSON.parse(readCached(file));
  const short = churchIdentity().shortName;
  if (kind === 'staff') {
    m.name = `GEMAS - ${churchName}`;
    m.short_name = short;
    m.description = `GEMAS untuk manajemen data jemaat, pelayanan, dan administrasi ${churchName}`;
  } else {
    m.name = `Jemaat ${jemaatNameOf(churchName)}`;
    m.short_name = `Jemaat ${short}`.slice(0, 24);
    m.description = `Data diri, keluarga, dan informasi untuk jemaat ${churchName}`;
  }
  return JSON.stringify(m);
}

export function brandedHtml(file: string, kind: AppKind, churchName: string): string {
  const title = kind === 'staff' ? `GEMAS - ${churchName}` : `Jemaat ${jemaatNameOf(churchName)}`;
  return readCached(file).replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`);
}

export function distFile(distPath: string, ...p: string[]) {
  return path.join(distPath, ...p);
}
