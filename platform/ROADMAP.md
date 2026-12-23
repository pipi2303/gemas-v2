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

### Pemeriksaan lanjutan pada 4efdf8e

Backup VPS yang dijalankan manual pada 23 Desember 2026 pukul 16.15 WIB lulus uji restore. Dua snapshot dipertahankan dalam simulasi retensi. Timer pemantauan 15 menit aktif dan pesan uji tercatat di jurnal VPS. Periksa hasil pemicu otomatis pertama, tujuan di luar VPS, penyimpanan password terpisah, pengiriman peringatan keluar dan persetujuan retensi sebelum mengaktifkan penghapusan.

### Salinan eksternal 23 Desember 2026

Dua snapshot terenkripsi telah disalin sekali dari VPS ke Mac di luar pelacakan Git. Pemeriksaan Restic membaca kedua snapshot tanpa kesalahan. Restore snapshot 46f91632 (16.15 WIB) di container lokal tanpa jaringan memulihkan 48,676 MiB dan nol tenant sesuai sumber. Password dialirkan sementara dari VPS. Pemulihan mandiri saat VPS hilang masih membutuhkan brankas kunci terpisah dan jadwal penyalinan eksternal. Peringatan jurnal aktif. Dukungan email telah dipasang dalam keadaan nonaktif dan diuji memakai SMTP simulasi.

### Keamanan kredensial dan persiapan pilot

Kunci Restic stack demo tersimpan dan berhasil diverifikasi pada Keychain lokal Mac. Hak akses file rahasia stack diperiksa, direktori 0700 dan berkas 0600. Rotasi kredensial VPS bersama masih perlu dikoordinasikan. Pilot yang disiapkan menggunakan Gereja Demo, kode gereja-demo, paket starter tanpa tagihan. Verifikasi login Super Admin dengan OTP sebelum menjalankan onboarding.

### Pilot Alpha dan Beta

Jalankan `npm run pilot` dari terminal interaktif untuk VPS demo. Skrip menggunakan API HTTPS aplikasi dan login email Super Admin dengan OTP. Login pertama mengakhiri penggunaan nama owner. Siapkan kata sandi sementara dan permanen yang berbeda untuk masing-masing akun admin tenant. Simpan kredensial produksi secara terpisah. Jika proses terhenti, gunakan kata sandi tenant yang sedang berlaku ketika melanjutkan.

Skrip hanya menerima paket aktif berharga nol untuk demo-alpha (Starter) dan demo-beta (Plus). Data sintetis tidak mencantumkan nomor telepon atau email anggota. Di QA lokal, dua kali eksekusi menghasilkan 100 dan 500 anggota, 25 dan 125 keluarga, dan lima sektor per tenant. Permintaan lintas tenant ditolak untuk anggota, keluarga dan sektor. Hasil QA tidak membuktikan provisioning VPS.

### UAT tenant pilot

- Jalankan `npm run pilot:uat` untuk demo VPS. Masukkan sandi permanen admin Alpha lalu Beta di Terminal. Tidak perlu kredensial Super Admin. Pengujian membuat dan mencabut sesi tanpa menulis data jemaat.
- Untuk QA yang sudah diisi pilot, gunakan `node platform/deploy/uat.mjs --qa .gemas-saas/gemas-v2-ci-<id>` pada stack lokal port 11443. Hanya mode ini menambah, membaca, mengubah, dan menghapus satu jemaat sintetis per tenant.
- Periksa identitas, paket, konfigurasi branding dan tautan, akses anonim, penolakan sesi silang, jumlah jemaat, keluarga, rekap sektor aktif, dan pencabutan sesi. Waktu baca satu permintaan hanya sampel.
- UAT antarmuka terpisah memerlukan pengecekan menu kedua paket, pencarian jemaat, dan kecocokan laporan yang diekspor dengan rekap sektor.

#### Uji antarmuka pilot di QA lokal

Jalankan `node platform/deploy/uat-ui.cjs .gemas-saas/gemas-v2-ci-<id>` dengan Chrome dan modul Playwright tersedia di Node. Gunakan direktori QA yang sama dengan UAT API. Skrip mencari anggota terakhir Alpha dan Beta lewat Database Warga, membuka Laporan Sensus Jemaat, lalu memeriksa lembar Per Sektor di unduhan Excel. Setiap sektor harus memuat 20 jiwa dan 5 keluarga untuk Alpha atau 100 jiwa dan 25 keluarga untuk Beta. Total laki-laki dan perempuan masing-masing setengah jumlah jemaat aktif. Pemeriksaan ini belum mencakup PDF dan navigasi seluler.

Untuk mengulang verifikasi VPS lewat Mac, buka `platform/deploy/uat.command`. Periksa status terakhir di `.gemas-saas/uat-result.log`. RUNNING berarti proses dimulai, PASS berarti kedua sesi selesai diuji dan dicabut. Jika FAILED, periksa tahap dan kategori kesalahan sebelum mengulang.
