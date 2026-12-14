import { describe, it, expect } from 'vitest';
import { formatTanggal, hitungUsia, hariMenujuUlangTahun, labelUlangTahun, inisial, emailTerlihatValid } from './lib';

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);

describe('aplikasi jemaat — fungsi bantu', () => {
  it('formatTanggal', () => {
    expect(formatTanggal('1990-05-17')).toBe('17 Mei 1990');
    expect(formatTanggal('1990-05-17T00:00:00Z')).toBe('17 Mei 1990');
    expect(formatTanggal('')).toBe('-');
    expect(formatTanggal('17/05/1990')).toBe('-');
  });

  it('hitungUsia menghormati tanggal yang belum lewat', () => {
    expect(hitungUsia('1990-05-17', day(2026, 5, 16))).toBe(35);
    expect(hitungUsia('1990-05-17', day(2026, 5, 17))).toBe(36);
    expect(hitungUsia(undefined)).toBeNull();
  });

  it('hariMenujuUlangTahun, termasuk lintas tahun dan 29 Februari', () => {
    expect(hariMenujuUlangTahun('1990-05-17', day(2026, 5, 17))).toBe(0);
    expect(hariMenujuUlangTahun('1990-05-18', day(2026, 5, 17))).toBe(1);
    expect(hariMenujuUlangTahun('1990-01-02', day(2026, 12, 31))).toBe(2);
    expect(hariMenujuUlangTahun('2000-02-29', day(2027, 2, 1))).toBe(27); // 28 Feb 2027
    expect(hariMenujuUlangTahun('2000-02-29', day(2028, 2, 1))).toBe(28); // 29 Feb 2028
    expect(labelUlangTahun(0)).toBe('Hari ini');
    expect(labelUlangTahun(1)).toBe('Besok');
    expect(labelUlangTahun(9)).toBe('9 hari lagi');
  });

  it('inisial dan email', () => {
    expect(inisial('Yohanes Uji Coba')).toBe('YU');
    expect(inisial('maria')).toBe('M');
    expect(emailTerlihatValid('daniel@gmail.com')).toBe(true);
    expect(emailTerlihatValid(' Daniel.S@Gereja.or.id ')).toBe(true);
    expect(emailTerlihatValid('daniel@gmail')).toBe(false);
    expect(emailTerlihatValid('0812 3456 7890')).toBe(false);
  });
});

import { saveCache, loadCache, clearCache, labelWaktu } from './offlineCache';

describe('aplikasi jemaat — salinan offline', () => {
  it('menyimpan, membaca, dan menghapus semua salinan', () => {
    const mem = new Map<string, string>();
    const fake = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
      key: (i: number) => [...mem.keys()][i] ?? null,
      get length() { return mem.size; },
      clear: () => mem.clear(),
    };
    // Object.keys(localStorage) pada objek ini = kunci yang tersimpan.
    const proxy = new Proxy(fake, { ownKeys: () => [...mem.keys()], getOwnPropertyDescriptor: (_t, k) => (mem.has(String(k)) ? { enumerable: true, configurable: true, value: mem.get(String(k)) } : Reflect.getOwnPropertyDescriptor(fake, k)) });
    (globalThis as any).window = { localStorage: proxy };
    mem.set('lain', 'tidak boleh terhapus');
    saveCache('me', { nama: 'A' });
    saveCache('family:1', [1, 2]);
    expect(loadCache<{ nama: string }>('me')?.data.nama).toBe('A');
    expect(loadCache('tidak-ada')).toBeNull();
    clearCache();
    expect(loadCache('me')).toBeNull();
    expect(loadCache('family:1')).toBeNull();
    expect(mem.get('lain')).toBe('tidak boleh terhapus');
    delete (globalThis as any).window;
  });

  it('label waktu salinan', () => {
    const now = new Date(2026, 11, 14, 12, 0);
    expect(labelWaktu(new Date(2026, 11, 14, 10, 48).toISOString(), now)).toMatch(/^hari ini 10[.:]48$/);
    expect(labelWaktu('bukan tanggal', now)).toBe('');
  });
});
