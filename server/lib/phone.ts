// ============================================================
// GEMAS v2 — Normalisasi nomor HP Indonesia
// ============================================================
// Data jemaat menyimpan nomor HP dalam berbagai bentuk: "0812-3456-789",
// "+62 812 3456 789", "62812...", bahkan angka tanpa nol depan (8123456789,
// hasil impor Excel yang membaca kolom HP sebagai angka). Login jemaat via OTP
// mencocokkan nomor yang diketik jemaat dengan data ini, jadi keduanya harus
// dinormalisasi ke bentuk yang sama: digit saja, berawalan 62.
// ============================================================

/** Bentuk baku "62xxxxxxxxx" atau null kalau bukan nomor HP yang masuk akal. */
export function normalizePhone(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  let s = String(input).replace(/\D/g, '');
  if (!s) return null;
  if (s.startsWith('0')) s = '62' + s.slice(1);
  else if (s.startsWith('8')) s = '62' + s;
  if (!s.startsWith('62')) return null;
  // Nomor seluler Indonesia: 62 + 8 + 8..11 digit -> total 10..14 digit.
  if (!/^628\d{7,11}$/.test(s)) return null;
  return s;
}

/** "6281234567890" -> "0812****7890" untuk ditampilkan tanpa membuka nomor lengkap. */
export function maskPhone(norm: string | null): string | null {
  if (!norm) return null;
  const local = '0' + norm.slice(2);
  if (local.length <= 8) return local;
  return local.slice(0, 4) + '*'.repeat(local.length - 8) + local.slice(-4);
}
