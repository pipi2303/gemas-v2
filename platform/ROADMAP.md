# Stabilisasi GEMAS v2 SaaS

Penambahan modul ditunda. Pengujian menggunakan data sintetis di proyek Docker QA terpisah. Hasil lokal tidak menyatakan kesiapan VPS.

| Urutan | Fokus | Bukti dan pekerjaan tersisa |
| --- | --- | --- |
| 1 | Sesi dan kredensial | Cookie HttpOnly terikat jalur tenant, token staf SaaS dihapus dari JSON dan penyimpanan browser. Skrip SSH lama memakai kunci. Koordinasikan rotasi sandi yang pernah masuk riwayat Git dan periksa pemakaiannya sebelum rilis. |
| 2 | Autentikasi dan pemulihan | Uji perubahan profil, reset oleh admin, pencabutan sesi lama dan wajib ganti sandi. Verifikasi OTP email Super Admin di lingkungan SMTP terkontrol. Pastikan alur pengguna biasa, Owner dan Admin Tenant bebas OTP email. |
| 3 | Tenant pertama | Dua tenant sintetis lokal. Pilot VPS menunggu nama, kode dan persetujuan penggunaan data. |
| 4 | Backup dan restore | Jadwal dan pemulihan lokal diuji. Tetapkan tujuan terpisah, uji pemulihan pada host kedua dan catat durasi serta kehilangan data. |
| 5 | Isolasi modul | Perluas pengujian lintas tenant ke setiap modul, peran, ekspor, lampiran dan pekerjaan terjadwal. |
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
