import { describe, it, expect } from 'vitest';
import { formatTanggal, hitungUsia, hariMenujuUlangTahun, labelUlangTahun, inisial, nomorTerlihatValid } from './lib';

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

  it('inisial dan nomor HP', () => {
    expect(inisial('Yohanes Uji Coba')).toBe('YU');
    expect(inisial('maria')).toBe('M');
    expect(nomorTerlihatValid('0812-3456-7890')).toBe(true);
    expect(nomorTerlihatValid('+62 812 3456 7890')).toBe(true);
    expect(nomorTerlihatValid('021 555 1234')).toBe(false);
  });
});
