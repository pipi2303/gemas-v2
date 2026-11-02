// Format angka ke Rupiah ("Rp 1.250.000"). Nilai kosong/null/NaN-able dianggap 0.
export function formatRp(n: unknown): string {
  const v = Number(n ?? 0);
  return `Rp ${v.toLocaleString('id-ID')}`;
}
