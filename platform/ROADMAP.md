# Stabilisasi GEMAS v2 SaaS

Penambahan modul ditunda. Pengujian menggunakan data sintetis di proyek Docker QA terpisah. Hasil lokal tidak menyatakan kesiapan VPS.

| Urutan | Fokus | Bukti dan pekerjaan tersisa |
| --- | --- | --- |
| 1 | Sesi dan kredensial | Cookie HttpOnly terikat jalur tenant, token staf SaaS dihapus dari JSON dan penyimpanan browser. Skrip SSH lama memakai kunci. Koordinasikan rotasi sandi yang pernah masuk riwayat Git dan periksa pemakaiannya sebelum rilis. |
| 2 | Autentikasi dan pemulihan | Uji perubahan profil, reset oleh admin, pencabutan sesi lama dan wajib ganti sandi. TLS dan autentikasi SMTP Gmail di VPS lulus. Pengiriman dan penerimaan OTP setelah rilis belum diuji. Pastikan alur pengguna biasa, Owner dan Admin Tenant bebas OTP email. |
| 3 | Tenant pertama | Dua tenant sintetis lokal. Pilot VPS menunggu nama, kode dan persetujuan penggunaan data. |
| 4 | Backup dan restore | Jadwal tenant lokal lulus. Dua kali uji pemulihan Restic lokal berhasil. Saat sumber mati, 13 tenant QA dipulihkan dan diperiksa dalam 11,63 detik (226,529 MiB). Tetapkan tujuan terpisah, uji pemulihan pada host kedua dan catat durasi serta kehilangan data. |
| 5 | Isolasi modul | QA dua arah lulus untuk 59 koleksi RBAC, tahun fiskal, izin, modul dan jumlah data backup. Ekspor lintas tenant ditolak. QA Admin, Majelis, Ketua Sektor dan Operator lulus untuk skenario baca, pembatasan pengelolaan pengguna, ekspor dan logout. Perluas ke peran khusus, isi lampiran dan pekerjaan terjadwal. |
| 6 | Billing | Simulasi lokal. Uji sandbox penyedia untuk pembayaran, callback berulang, kegagalan dan rekonsiliasi. |
| 7 | UI/UX | Uji login, navigasi, formulir dan pemulihan kesalahan di desktop serta ponsel. |
| 8 | Beban | Ukur latensi p95, tingkat kesalahan dan dampak tenant sibuk terhadap tenant lain. |
| 9 | Kelangsungan layanan | Latih perpindahan dan pengembalian layanan dengan salinan terenkripsi di luar host. |
| 10 | Keputusan rilis | Tinjau bukti, status kontrol kesiapan, prosedur rollback dan persetujuan pilot. |

## Regresi satu domain

Gunakan hanya proyek QA lokal dengan sertifikat uji, dua tenant sintetis dan port 11443. Setel GEMAS_RECOVERED_KEYS ke direktori kunci proyek QA. Perintah berikut membuat tenant sementara dan menjalankan restore.

```sh
node --test platform/deploy/paths.test.mjs
node platform/deploy/smoke.mjs --single-domain-qa --create --wait
```

Di browser, masuk ke tenant A dan muat ulang halaman. Pastikan cookie memiliki satu jalur /g/<kode>/, formulir ganti sandi tetap terbuka bila diwajibkan, dan tenant B tetap meminta login. Sesi staf lama tanpa versi kredensial akan meminta login ulang saat rilis.

## Catatan rilis 23 Desember 2026

VPS menjalankan 77af3dc dengan lima layanan sehat dan nol tenant saat pemeriksaan. [Prosedur pemulihan offline](deploy/dr/README.md#uji-offline-untuk-satu-domain) lulus di QA dan VPS. Timer backup dan drill aktif setiap enam jam di VPS. Snapshot awal VPS 2026-12-23 07:21:15 UTC memulihkan nol tenant sesuai sumber. Salinan di luar VPS, penyimpanan kunci terpisah dan retensi masih perlu ditetapkan. Durasi simulasi mencakup pemeriksaan dan pemulihan database lokal, tanpa transfer antarhost, startup aplikasi, TLS publik, atau verifikasi login.
