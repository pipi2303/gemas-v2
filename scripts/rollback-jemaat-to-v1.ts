// ============================================================
// Jalan mundur cutover v2 -> v1: kembalikan data jemaat ke format v1.
// Lihat server/lib/jemaatRollback.ts untuk detail.
//
// Di container gemas_v2 (Portainer -> Console):
//   npx tsx scripts/rollback-jemaat-to-v1.ts            # lihat rencana saja
//   npx tsx scripts/rollback-jemaat-to-v1.ts --confirm  # jalankan
//
// Urutan mundur yang aman:
//   1. Backup dulu (menu Backup & Restore, atau pg_dump).
//   2. Hentikan container aplikasi v2 (DB tetap jalan) supaya tidak ada input
//      baru selama proses -- atau jalankan saat jemaat/pengurus tidak memakai.
//   3. Jalankan skrip ini dengan --confirm.
//   4. Ganti image stack kembali ke v1, deploy.
// ============================================================
import pg from 'pg';
import { planJemaatRollback, rollbackJemaatToStore } from '../server/lib/jemaatRollback.js';

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL belum diset');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const plan = await planJemaatRollback(pool);
    console.log('Rencana migrasi balik (tabel relasional -> gemas_store):');
    console.table(plan);
    if (!process.argv.includes('--confirm')) {
      console.log('\nBelum ada yang diubah. Pastikan sudah backup, lalu jalankan lagi dengan --confirm.');
      return;
    }
    const done = await rollbackJemaatToStore(pool);
    console.log('Selesai. Baris dikembalikan ke gemas_store:', done);
    console.log('Sekarang image stack boleh dikembalikan ke v1.');
  } finally {
    await pool.end();
  }
}

main().catch(err => { console.error('GAGAL:', err.message); process.exit(1); });
