// ============================================================
// GEMAS v2 — Normalisasi alamat email (login jemaat via OTP email)
// ============================================================
// Email yang diketik jemaat dicocokkan dengan kolom email di data anggota.
// Keduanya dinormalisasi ke bentuk yang sama: spasi dibuang, huruf kecil.
// Validasi sengaja sederhana (ada satu @, domain bertitik) -- verifikasi
// sesungguhnya adalah kode OTP yang sampai ke kotak masuk.
// ============================================================

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Bentuk baku (huruf kecil, tanpa spasi) atau null kalau bukan alamat email. */
export function normalizeEmail(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  const s = String(input).trim().toLowerCase();
  if (!s || s.length > 254 || !EMAIL_RE.test(s)) return null;
  return s;
}

/** "daniel.santoso@gmail.com" -> "d***o@gmail.com" untuk ditampilkan tanpa membuka alamat lengkap. */
export function maskEmail(norm: string | null): string | null {
  if (!norm) return null;
  const at = norm.lastIndexOf('@');
  if (at < 1) return null;
  const local = norm.slice(0, at);
  const domain = norm.slice(at + 1);
  const shown = local.length <= 2 ? local[0] + '*' : `${local[0]}***${local[local.length - 1]}`;
  return `${shown}@${domain}`;
}
