// ============================================================
// Regression test: kolom DATE Postgres harus kembali sebagai string
// 'YYYY-MM-DD' polos (bukan objek Date), apa pun timezone proses Node.
// ============================================================
// Bug asli (server/lib/db.ts, pg.types.setTypeParser(1082, ...)): node-postgres
// mem-parse DATE jadi Date di tengah malam LOKAL, lalu res.json() ->
// toISOString() (UTC) membuat tanggal mundur 1 hari di server UTC+ (mis.
// Asia/Jakarta). Nilai bergeser itu dikirim balik klien dan gagal di validasi
// periode fiskal. Test ini membuktikan jalur DB->JSON->parse tidak lagi
// menggeser tanggal. Jalankan dengan TZ=Asia/Jakarta untuk skenario produksi
// yang dicurigai (di TZ=UTC bug lama memang tidak kelihatan).
// ============================================================
import { describe, it, expect } from 'vitest';
import { getTestApp } from './helpers.js';
import { getPool } from '../lib/db.js';

describe('Kolom DATE Postgres', () => {
  it('dikembalikan sebagai string YYYY-MM-DD dan tidak bergeser setelah round-trip JSON', async () => {
    await getTestApp(); // memastikan pool/skema sudah terinisialisasi
    const res = await getPool().query(
      "SELECT DATE '2027-01-01' AS d, TIMESTAMPTZ '2027-01-01T00:00:00Z' AS ts"
    );
    const row = res.rows[0];

    expect(typeof row.d).toBe('string');
    expect(row.d).toBe('2027-01-01');

    const roundTripped = JSON.parse(JSON.stringify(row));
    expect(roundTripped.d).toBe('2027-01-01');

    // TIMESTAMPTZ sengaja tetap objek Date (instant absolut) -- tidak ikut berubah.
    expect(row.ts).toBeInstanceOf(Date);
    expect(roundTripped.ts).toBe('2027-01-01T00:00:00.000Z');
  });
});
