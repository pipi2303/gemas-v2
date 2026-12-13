// Fungsi murni untuk aplikasi jemaat (diuji di lib.test.ts).

const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

function parseYmd(s: unknown): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? ''));
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { y, m: mo, d };
}

/** "1990-05-17" -> "17 Mei 1990"; selain itu "-". */
export function formatTanggal(s: unknown): string {
  const p = parseYmd(s);
  return p ? `${p.d} ${BULAN[p.m - 1]} ${p.y}` : '-';
}

/** Usia dalam tahun pada tanggal `today`, atau null. */
export function hitungUsia(birth: unknown, today: Date = new Date()): number | null {
  const p = parseYmd(birth);
  if (!p) return null;
  const ty = today.getFullYear(), tm = today.getMonth() + 1, td = today.getDate();
  let age = ty - p.y;
  if (tm < p.m || (tm === p.m && td < p.d)) age--;
  return age >= 0 && age < 150 ? age : null;
}

/**
 * Berapa hari lagi ulang tahun berikutnya (0 = hari ini). Lahir 29 Februari
 * dirayakan 28 Februari di tahun bukan kabisat.
 */
export function hariMenujuUlangTahun(birth: unknown, today: Date = new Date()): number | null {
  const p = parseYmd(birth);
  if (!p) return null;
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  for (const year of [today.getFullYear(), today.getFullYear() + 1]) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const day = p.m === 2 && p.d === 29 && !leap ? 28 : p.d;
    const t = Date.UTC(year, p.m - 1, day);
    if (t >= start) return Math.round((t - start) / 86_400_000);
  }
  return null;
}

export function labelUlangTahun(days: number | null): string {
  if (days === null) return '';
  if (days === 0) return 'Hari ini';
  if (days === 1) return 'Besok';
  return `${days} hari lagi`;
}

/** Huruf awal untuk avatar: "Yohanes Uji Coba" -> "YU". */
export function inisial(name: unknown): string {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  return (parts[0]?.[0] ?? '?').toUpperCase() + (parts[1]?.[0] ?? '').toUpperCase();
}

/** Hanya digit, maksimal 15 -- untuk isian nomor HP. */
export function bersihkanNomor(input: string): string {
  return input.replace(/[^\d+]/g, '').slice(0, 16);
}

/** Validasi ringan di sisi klien; validasi sebenarnya di server. */
export function nomorTerlihatValid(input: string): boolean {
  let s = input.replace(/\D/g, '');
  if (s.startsWith('0')) s = '62' + s.slice(1);
  else if (s.startsWith('8')) s = '62' + s;
  return /^628\d{7,11}$/.test(s);
}
