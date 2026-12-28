# Staging GEMAS dan status jalur rilis

Pada 28 Desember 2026, main a3978926 masih memuat workflow Portainer. Langkah autentikasi, redeploy dan pemeriksaan kesehatan dilewati pada push main terakhir yang diperiksa. Tidak ada secret repositori dengan awalan PORTAINER, webhook aktif, runner mandiri terdaftar atau variabel repositori GEMAS_V2_CD aktif. Audit ini tidak mencakup otomatisasi eksternal di luar repositori.

Pada kandidat lokal, deploy.yml hanya menjalankan pengujian integrasi. saas.yml membangun dan menguji image di runner GitHub tanpa publikasi atau deployment. Jangan menganggap CI sukses sebagai bukti deployment. Setelah merge, periksa kembali workflow pada main. Rilis KC74 tetap terpisah dan memerlukan verifikasi profil Compose, OTP, backup, identitas image, guard dan rollback.

## Staging terisolasi

Gunakan VM Linux khusus staging tanpa data produksi, Docker lokal kosong, 8 vCPU x86_64, RAM sekitar 16 GiB dan ruang disk cukup untuk build serta backup. Bandingkan jenis disk dan performa I/O secara terpisah. Host KC74 produksi tercatat memiliki disk root 98 GiB. Gunakan checkout bersih, Node 22, OpenSSL, Bash dan Docker Compose v2 atau lebih baru. Administrator staging harus menandai VM khusus ini dengan berkas /etc/gemas-staging-only berisi satu baris gemas-v2-ci. Jangan tandai host produksi.

Dari root repo jalankan pemeriksaan terlebih dahulu.

```sh
bash platform/deploy/dr/staging.sh check
bash platform/deploy/dr/staging.sh run
```

Mode run membangun image lokal, memakai 127.0.0.1 port 29443, mengisi dua tenant sintetis, membuat backup dengan checkpoint spread, lalu membandingkan pemulihan default dan polite. Sampel API saat backup hanya mencakup awal proses. Simpan durasi, P95 dan hasil verifikasi. Ulangi dengan pemantauan I/O sebelum mengambil keputusan produksi. Skrip menghapus volume proyek uji saat keluar. Image, kunci sintetis dan snapshot lokal tetap tersedia di host staging. Jangan publikasikan direktori .gemas-saas atau .gemas-recovery.
