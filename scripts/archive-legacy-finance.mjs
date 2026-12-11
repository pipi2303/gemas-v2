#!/usr/bin/env node
// Arsipkan lalu (opsional) hapus data modul keuangan KLASIK yang sudah dipensiunkan.
//
// Pemakaian (di server/container yang punya akses ke database):
//   DATABASE_URL=postgres://... node scripts/archive-legacy-finance.mjs            # arsip saja (aman)
//   DATABASE_URL=postgres://... node scripts/archive-legacy-finance.mjs --delete   # arsip + hapus
//
// File arsip ditulis ke ./archive/legacy-finance-<timestamp>.json berisi seluruh
// record per koleksi + jumlahnya. Penghapusan HANYA dijalankan kalau arsip berhasil
// ditulis dan dibaca ulang dengan jumlah record yang sama, dalam satu transaksi.
// Simpan file arsip di luar server (mis. drive bendahara/sekretariat).
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const COLLECTIONS = [
  'financialRecords', 'bankAccounts', 'budgets', 'pettyCash', 'liabilities',
  'financialCategories', 'pettyCashTopUps', 'buildingProjects', 'financeDocuments',
  'financialTransactions', 'pettyAccounts',
];

const doDelete = process.argv.includes('--delete');
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL belum diset.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const res = await client.query(
    'SELECT collection, id, data, updated_at FROM gemas_store WHERE collection = ANY($1) ORDER BY collection, id',
    [COLLECTIONS]
  );
  const archive = { createdAt: new Date().toISOString(), note: 'Arsip modul keuangan klasik GEMAS (dipensiunkan)', counts: {}, collections: {} };
  for (const c of COLLECTIONS) { archive.counts[c] = 0; archive.collections[c] = []; }
  for (const row of res.rows) {
    archive.collections[row.collection].push({ id: row.id, updatedAt: row.updated_at, data: JSON.parse(row.data) });
    archive.counts[row.collection]++;
  }
  const total = res.rows.length;

  const dir = path.resolve('archive');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `legacy-finance-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(archive, null, 2));
  const reread = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rereadTotal = Object.values(reread.counts).reduce((s, n) => s + n, 0);
  if (rereadTotal !== total) throw new Error(`Verifikasi arsip gagal: ${rereadTotal} != ${total}`);

  console.log(`Arsip ditulis: ${file}`);
  console.table(archive.counts);
  console.log(`Total record: ${total}`);

  if (!doDelete) {
    console.log('Mode arsip saja. Jalankan ulang dengan --delete untuk menghapus data dari database.');
  } else if (total === 0) {
    console.log('Tidak ada data untuk dihapus.');
  } else {
    await client.query('BEGIN');
    const del = await client.query('DELETE FROM gemas_store WHERE collection = ANY($1)', [COLLECTIONS]);
    if (del.rowCount !== total) {
      await client.query('ROLLBACK');
      throw new Error(`Jumlah terhapus (${del.rowCount}) berbeda dengan arsip (${total}) — dibatalkan, tidak ada yang dihapus.`);
    }
    await client.query('COMMIT');
    console.log(`Dihapus dari database: ${del.rowCount} record.`);
  }
} finally {
  await client.end();
}
