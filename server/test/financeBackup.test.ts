// ============================================================
// FINANCE ADD-ON MODULE — Test: backup & restore skema relasional
// ============================================================
// Gap produksi yang diperbaiki (lihat server/lib/financeBackup.ts): backup
// harian otomatis & backup manual SEBELUMNYA tidak pernah menyertakan skema
// relasional finance.* sama sekali. Test ini membuktikan siklus penuh
// export -> "bencana" (data finance dihapus total) -> restore benar-benar
// memulihkan data finance dengan utuh, termasuk:
//  1. Baris di beberapa tabel finance.* (transaksi+voucher, baris jurnal,
//     pemasok) semuanya kembali seperti semula.
//  2. Kolom bertipe DATE (voucher_date/transaction_date) TIDAK bergeser
//     satu hari -- ini regression test langsung untuk bug yang dikonfirmasi
//     nyata di sandbox ini (lihat komentar besar di financeBackup.ts):
//     tanggal bisa mundur 1 hari kalau diserialisasi lewat toISOString()
//     alih-alih local-getters.
//  3. Restore lewat jalur TIDAK terenkripsi (`body.data` mentah) TIDAK
//     memulihkan data finance sama sekali -- ini keputusan keamanan yang
//     disengaja (lihat komentar di routes/backup.ts POST /restore), bukan
//     bug; regresi di sini berarti lapisan keamanan itu hilang.
//  4. Restore berjalan idempotent (dijalankan 2x tidak menggandakan baris).
// ============================================================
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, seedBaseFinanceData, uniqueCode } from './helpers.js';
import { getPool } from '../lib/db.js';
import { dumpFinanceSchema, restoreFinanceSchema } from '../lib/financeBackup.js';

describe('Finance — Backup & Restore skema relasional', () => {
  let app: any;
  let seed: Awaited<ReturnType<typeof seedBaseFinanceData>>;
  const admin = authHeader('user-admin-finbackup');

  beforeAll(async () => {
    app = await getTestApp();
    seed = await seedBaseFinanceData(app, request, admin, { uniqueFiscalYear: true });
  });

  it('export -> hapus total -> restore memulihkan transaksi, voucher, dan pemasok dengan tanggal yang tepat sama', async () => {
    // 1. Buat data finance yang akan diuji: transaksi berimbang (otomatis
    //    bikin baris di finance.vouchers, finance.transactions, finance.
    //    transaction_lines sekaligus) + satu pemasok.
    const txRes = await request(app).post('/api/v1/finance/transactions').set('Authorization', admin).send({
      voucher_type_id: seed.voucherTypeId,
      fiscal_year_id: seed.fiscalYearId,
      transaction_date: seed.transactionDate,
      description: `Transaksi backup-restore ${uniqueCode('BR')}`,
    });
    expect(txRes.status).toBe(201);
    const txId = txRes.body.data.id;
    await request(app).post(`/api/v1/finance/transactions/${txId}/lines`).set('Authorization', admin).send({
      account_id: seed.expenseAccountId, side: 'debit', amount: 77000,
    });
    await request(app).post(`/api/v1/finance/transactions/${txId}/lines`).set('Authorization', admin).send({
      account_id: seed.assetAccountId, side: 'credit', amount: 77000,
    });

    const vendorRes = await request(app).post('/api/v1/finance/vendors').set('Authorization', admin).send({
      code: uniqueCode('VND'), name: `Vendor Backup-Restore ${uniqueCode('V')}`,
    });
    expect(vendorRes.status).toBe(201);
    const vendorId = vendorRes.body.data.id;

    // Satu RKA + baris anggaran: budget_lines.available_amount adalah kolom
    // GENERATED -- regresi untuk restore yang dulu gagal 100% begitu ada RKA
    // (kolom hasil hitung ikut di-INSERT). Dibuat di sini supaya test ini tidak
    // bergantung pada isi database dari file test lain.
    const rkaCode = uniqueCode('RKABR');
    const rkaRes = await request(app).post('/api/v1/finance/budgets').set('Authorization', admin).send({
      fiscal_year_id: seed.fiscalYearId, code: rkaCode, name: `RKA backup-restore ${rkaCode}`,
    });
    expect(rkaRes.status).toBe(201);
    const rkaLineRes = await request(app).post(`/api/v1/finance/budgets/${rkaRes.body.data.id}/lines`).set('Authorization', admin).send({
      account_id: seed.expenseAccountId, period_id: seed.periods[0].id, budget_amount: 3000000,
    });
    expect(rkaLineRes.status).toBe(201);

    // Baca kondisi "sebelum" langsung dari Postgres -- jadi acuan dibanding
    // "sesudah restore", termasuk tanggalnya persis apa adanya (string
    // 'YYYY-MM-DD', bukan lewat JSON API yang mungkin ikut memproses ulang).
    const before = await getPool().query(
      'SELECT voucher_date::text AS voucher_date FROM finance.vouchers v JOIN finance.transactions t ON t.voucher_id = v.id WHERE t.id = $1',
      [txId]
    );
    const voucherDateBefore = before.rows[0].voucher_date;
    // seed.transactionDate datang dari respons JSON API (periods[0].start_date),
    // jadi bentuknya ISO lengkap ("2027-01-01T00:00:00.000Z"); voucher_date::text
    // langsung dari Postgres berupa tanggal polos ("2027-01-01") -- dua
    // representasi yang sama, dibandingkan lewat 10 karakter pertama saja.
    expect(voucherDateBefore).toBe(seed.transactionDate.slice(0, 10));

    const linesBefore = await getPool().query(
      'SELECT COUNT(*)::int AS n FROM finance.transaction_lines WHERE transaction_id = $1', [txId]
    );
    expect(linesBefore.rows[0].n).toBe(2);

    // 2. Export (backup terenkripsi) -- jalur yang sama dipakai tombol
    //    "JSON Backup" di BackupRestore.tsx.
    const exportRes = await request(app).get('/api/backup/export').set('Authorization', admin);
    expect(exportRes.status).toBe(200);
    const encrypted = exportRes.text;
    expect(encrypted.startsWith('GEMAS_ENC_V1:')).toBe(true);

    // 3. Simulasikan "bencana": seluruh isi tabel finance terkait dihapus
    //    langsung (bukan lewat API, supaya benar-benar meniru database yang
    //    datanya hilang/korup, bukan cuma di-soft-delete lewat endpoint).
    //    voucher_id diambil DULU sebelum baris transactions-nya dihapus --
    //    sesudahnya tidak bisa lagi dicari lewat join.
    const voucherIdRes = await getPool().query('SELECT voucher_id FROM finance.transactions WHERE id = $1', [txId]);
    const voucherId = voucherIdRes.rows[0].voucher_id;
    await getPool().query('DELETE FROM finance.transaction_lines WHERE transaction_id = $1', [txId]);
    await getPool().query('DELETE FROM finance.transactions WHERE id = $1', [txId]);
    await getPool().query('DELETE FROM finance.vouchers WHERE id = $1', [voucherId]);
    await getPool().query('DELETE FROM finance.vendors WHERE id = $1', [vendorId]);

    const afterDelete = await getPool().query(
      'SELECT COUNT(*)::int AS n FROM finance.transactions WHERE id = $1', [txId]
    );
    expect(afterDelete.rows[0].n).toBe(0);

    // 4. Restore dari backup terenkripsi yang tadi diambil.
    const restoreRes = await request(app).post('/api/backup/restore').set('Authorization', admin).send({
      encrypted, clearFirst: false, // clearFirst=false -- upsert ke data yang masih ada, bukan wipe seluruh gemas_store tiap test
    });
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.ok).toBe(true);
    expect(restoreRes.body.financeTables).toBeGreaterThan(0);
    expect(restoreRes.body.financeRestored).toBeGreaterThan(0);

    // 5. Verifikasi data finance benar-benar kembali, DAN tanggalnya persis
    //    sama (regression test bug pergeseran 1 hari).
    const after = await getPool().query(
      'SELECT voucher_date::text AS voucher_date FROM finance.vouchers v JOIN finance.transactions t ON t.voucher_id = v.id WHERE t.id = $1',
      [txId]
    );
    expect(after.rows.length).toBe(1);
    expect(after.rows[0].voucher_date).toBe(voucherDateBefore);

    const linesAfter = await getPool().query(
      'SELECT COUNT(*)::int AS n FROM finance.transaction_lines WHERE transaction_id = $1', [txId]
    );
    expect(linesAfter.rows[0].n).toBe(2);

    const vendorAfter = await getPool().query('SELECT name FROM finance.vendors WHERE id = $1', [vendorId]);
    expect(vendorAfter.rows.length).toBe(1);

    // 6. Idempotent: restore sekali lagi tidak menggandakan baris.
    const restoreRes2 = await request(app).post('/api/backup/restore').set('Authorization', admin).send({
      encrypted, clearFirst: false,
    });
    expect(restoreRes2.status).toBe(200);
    const linesAfterTwice = await getPool().query(
      'SELECT COUNT(*)::int AS n FROM finance.transaction_lines WHERE transaction_id = $1', [txId]
    );
    expect(linesAfterTwice.rows[0].n).toBe(2);
  });

  it('kolom DATE tidak bergeser lewat dumpFinanceSchema/restoreFinanceSchema, apa pun TZ proses Node saat ini', async () => {
    // Test unit murni terhadap financeBackup.ts, SENGAJA tanpa lewat endpoint
    // POST /fiscal-years (yang membuat periode lewat kode yang pernah
    // terbukti bermasalah di TZ selain UTC -- lihat komentar besar di kepala
    // file ini & financeBackup.ts) -- supaya hasil test ini murni membuktikan
    // dumpFinanceSchema()/restoreFinanceSchema() sendiri, bukan tercampur
    // dengan bug lain yang tidak terkait. Baris finance.fiscal_years dibuat
    // LANGSUNG lewat SQL dengan tanggal yang diketahui persis.
    const pool = getPool();
    const fyCode = uniqueCode('FYDATE');
    const startDate = '2025-03-15';
    const endDate = '2026-03-14';
    const insertRes = await pool.query(
      `INSERT INTO finance.fiscal_years (organization_id, code, name, start_date, end_date, created_by)
       VALUES ('gpib-bahtera-kasih', $1, $2, $3, $4, 'test-runner') RETURNING id`,
      [fyCode, `Tahun Fiskal Test Tanggal ${fyCode}`, startDate, endDate]
    );
    const fyId = insertRes.rows[0].id;

    const dump = await dumpFinanceSchema(pool);
    expect(dump.fiscal_years.find((r: any) => r.id === fyId).start_date).toBe(startDate);
    expect(dump.fiscal_years.find((r: any) => r.id === fyId).end_date).toBe(endDate);

    // "Bencana": hapus baris aslinya, lalu restore murni dari hasil dump di atas.
    await pool.query('DELETE FROM finance.fiscal_years WHERE id = $1', [fyId]);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await restoreFinanceSchema(client, { fiscal_years: dump.fiscal_years.filter((r: any) => r.id === fyId) }, { clearFirst: false });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const restored = await pool.query(
      'SELECT start_date::text AS start_date, end_date::text AS end_date FROM finance.fiscal_years WHERE id = $1',
      [fyId]
    );
    expect(restored.rows.length).toBe(1);
    expect(restored.rows[0].start_date).toBe(startDate);
    expect(restored.rows[0].end_date).toBe(endDate);
  });

  it('restore tetap berhasil kalau tabel tanpa kolom id (finance.asset_accounting_settings) berisi baris', async () => {
    // Regresi: restore memakai ON CONFLICT (id) untuk semua tabel, sehingga SATU baris
    // pengaturan mode integrasi aset (kunci primer organization_id, tanpa kolom id)
    // menggagalkan SELURUH restore (gemas_store ikut di-ROLLBACK).
    const pool = getPool();
    await pool.query(
      `INSERT INTO finance.asset_accounting_settings (organization_id, mode, updated_by)
       VALUES ('gpib-bahtera-kasih', 'SEPARATE', 'test-restore')
       ON CONFLICT (organization_id) DO UPDATE SET mode = 'SEPARATE', updated_by = 'test-restore'`
    );
    try {
      const exportRes = await request(app).get('/api/backup/export').set('Authorization', admin);
      expect(exportRes.status).toBe(200);

      // Ubah nilainya lalu pulihkan dari backup: nilai backup (SEPARATE) harus menang.
      await pool.query(`UPDATE finance.asset_accounting_settings SET mode = 'JOURNALED' WHERE organization_id = 'gpib-bahtera-kasih'`);
      const restoreRes = await request(app).post('/api/backup/restore').set('Authorization', admin).send({
        encrypted: exportRes.text, clearFirst: false,
      });
      expect(restoreRes.status).toBe(200);

      const after = await pool.query(`SELECT mode FROM finance.asset_accounting_settings WHERE organization_id = 'gpib-bahtera-kasih'`);
      expect(after.rows.length).toBe(1);
      expect(after.rows[0].mode).toBe('SEPARATE');

      // clearFirst=true (wipe lalu isi ulang) -- tabel tanpa id juga harus pulih, tanpa dobel.
      const dump = await dumpFinanceSchema(pool);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await restoreFinanceSchema(client, { asset_accounting_settings: dump.asset_accounting_settings }, { clearFirst: true });
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
      const again = await pool.query(`SELECT mode FROM finance.asset_accounting_settings`);
      expect(again.rows.length).toBe(1);
      expect(again.rows[0].mode).toBe('SEPARATE');
    } finally {
      await pool.query(`DELETE FROM finance.asset_accounting_settings WHERE organization_id = 'gpib-bahtera-kasih'`);
    }
  });

  it('restore lewat body.data mentah (tidak terenkripsi) TIDAK memulihkan data finance', async () => {
    const vendorRes = await request(app).post('/api/v1/finance/vendors').set('Authorization', admin).send({
      code: uniqueCode('VND'), name: `Vendor Jalur Tidak Aman ${uniqueCode('V')}`,
    });
    const vendorId = vendorRes.body.data.id;
    await getPool().query('DELETE FROM finance.vendors WHERE id = $1', [vendorId]);

    // Kirim body.data biasa (bukan `encrypted`) berisi key `financeSchema`
    // buatan sendiri -- mensimulasikan percobaan restore finance lewat jalur
    // yang tidak dienkripsi (lihat komentar keamanan di routes/backup.ts).
    const restoreRes = await request(app).post('/api/backup/restore').set('Authorization', admin).send({
      data: { announcements: [] },
      financeSchema: { vendors: [{ id: vendorId, code: uniqueCode('VND'), name: 'Harusnya Tidak Masuk' }] },
      clearFirst: false,
    });
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.financeTables ?? 0).toBe(0);

    const vendorAfter = await getPool().query('SELECT id FROM finance.vendors WHERE id = $1', [vendorId]);
    expect(vendorAfter.rows.length).toBe(0);
  });
});
