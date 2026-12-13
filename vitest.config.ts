import { defineConfig } from 'vitest/config';

// Suite ini adalah test INTEGRASI terhadap PostgreSQL asli (bukan mock/in-memory),
// sengaja meniru metodologi yang dipakai untuk memverifikasi modul Finance secara
// manual sebelumnya (lihat server/test/README.md) — beberapa file test berbagi satu
// skema database finance yang sama (organization_id konstan FINANCE_ORG), jadi
// dijalankan SATU FILE PADA SATU WAKTU (bukan paralel) supaya tidak saling
// menimpa data satu sama lain.
export default defineConfig({
  test: {
    include: ['server/**/*.test.ts', 'src/**/*.test.ts', 'modules/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 20000,
    // Bug fix (2026-09-15): sebelumnya mengasumsikan Vitest otomatis men-set
    // NODE_ENV=test -- ternyata TIDAK konsisten di runner CI ini, sempat
    // menyebabkan server/middleware/auth.ts salah mendeteksi environment dan
    // gagal auto-provision user test (lihat komentar di sana). Set eksplisit
    // di sini supaya `npm test` selalu benar apa pun cara/tempat dijalankan
    // (CI, lokal), tidak cuma bergantung pada env var dari .github/workflows/deploy.yml.
    env: {
      NODE_ENV: 'test',
    },
  },
});
