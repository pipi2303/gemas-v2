# Hasil stabilisasi GEMAS v2 · 28 Desember 2026

Kandidat lokal 0023b57. Docker Desktop, domain uji demo.gemas-v2.test di loopback port 29443 karena 11443 sudah dipakai. Skrip pengujian diadaptasi ke port ini. Tidak ada impor data gereja asli atau perubahan pada layanan produksi.

## Pengujian fungsi

- Starter Alpha dengan 100 anggota dan Plus Beta dengan 500 anggota. Total 150 keluarga dan 10 sektor. Kedua tenant lulus pemeriksaan hak fitur, penolakan akses anonim dan lintas tenant, perubahan anggota beserta pembersihan, rekap dan pencabutan sesi.
- Playwright Chrome berhasil login, mencari anggota dan memeriksa isi Excel untuk kedua tenant. Simulasi ponsel 390 × 844 membuka formulir jemaat serta dashboard admin Alpha tanpa luapan horizontal. Login jemaat sebenarnya belum diuji.
- SMTP simulasi internal dengan TLS berhasil memproses pendaftaran OTP, login, reset dengan token sekali pakai, penolakan pemakaian ulang tautan, pencabutan sesi sebelumnya dan login dengan sandi baru serta OTP. Tidak ada email keluar.

## Latensi lokal

Permintaan HTTPS bergantian ke API v2 anggota Alpha dan Beta. Sebanyak 36 permintaan per baris, setiap respons diperiksa terhadap total anggota gereja. Semua 216 permintaan lulus.

| Pekerjaan backup QA | Paralel | Median (ms) | P95 (ms) | Permintaan/detik |
|---|---:|---:|---:|---:|
| Berjalan | 1 | 179 | 1863 | 2 |
| Berjalan | 3 | 82 | 248 | 25 |
| Berjalan | 6 | 333 | 2432 | 9 |
| Selesai | 1 | 16 | 63 | 41 |
| Selesai | 3 | 27 | 76 | 86 |
| Selesai | 6 | 97 | 224 | 56 |

Satu pengukuran per kondisi. Urutan, pemanasan cache dan aktivitas Mac juga bisa memengaruhi hasil. Ulangi pada staging setara VPS dengan beberapa siklus backup, beban representatif, metrik I/O dan anggaran latensi yang disepakati.

## Pemulihan dan pemantauan

Snapshot per tenant berhasil dipulihkan. Salinan fisik QA terenkripsi 958de24b di Pike 1TB dibaca lewat tar ke container tanpa jaringan setelah bind mount langsung ditolak Docker. macOS memperingatkan tentang atribut tambahan saat membaca. Restic memverifikasi 2.847 berkas, pg_verifybackup dan pg_amcheck lulus. Database hasil pemulihan berisi 2 tenant dengan 100 dan 500 anggota. Sumber dan container pemulihan memakai Mac yang sama. Salinan sintetis terpisah dari backup produksi dan memakai kunci QA sementara.

LaunchAgent Mac memeriksa produksi setiap 300 detik. Logika gagal dan pulih diuji dengan simulasi. Pemeriksaan HTTPS produksi berhasil. Belum ada pemadaman riil atau validasi penerimaan notifikasi desktop. Mac yang tidur atau offline menyisakan jeda pemantauan.

## Keputusan

Tunda migrasi nyata sampai kandidat dirilis melalui jalur yang terverifikasi, pengujian latensi diulang, serta rekonsiliasi data dan pemulihan pada host pengganti lulus. Sediakan pemantauan independen yang selalu menyala bila memerlukan cakupan 24 jam.

## Pengujian lanjutan backup lokal

Docker Desktop 8 CPU, proyek CI baru dengan 2 tenant dan 600 anggota sintetis. Backup awal dengan pengaturan standar memakan waktu sekitar 280 detik termasuk menunggu checkpoint PostgreSQL. Restic melaporkan 2 detik untuk 2.838 berkas (70,575 MiB). Inisialisasi repositori terpisah. Angka ini tidak mengukur waktu backup produksi.

Setiap seri diawali pemanasan. Tiap baris menguji 36 permintaan per tingkat paralel mulai satu detik setelah perintah pemulihan dijalankan. Semua pemulihan memakai snapshot yang sama. Angka latensi mewakili jendela pengujian singkat di awal proses.

| Seri | Profil | Pemulihan (detik) | P95 1 (ms) | P95 3 (ms) | P95 6 (ms) |
|---|---|---:|---:|---:|---:|
| 1 | default | 43 | 104 | 51 | 88 |
| 1 | shared | 33 | 359 | 122 | 186 |
| 1 | shared | 17 | 270 | 89 | 113 |
| 1 | default | 12 | 56 | 46 | 186 |
| 2 | default | 13 | 95 | 240 | 137 |
| 2 | polite | 11 | 65 | 58 | 482 |
| 2 | polite | 8 | 28 | 69 | 57 |
| 2 | default | 8 | 41 | 35 | 68 |

Seluruh 8 pemulihan dan 1.080 permintaan termasuk pemanasan lulus. Pembatasan CPU belum memberikan penurunan latensi konsisten. Pertahankan profil default dan ulangi pada staging setara VPS dengan data yang lebih besar.

### Checkpoint cepat khusus QA

Empat backup lanjutan memakai --checkpoint=fast pada stack yang sama. Default 6 detik, polite 5 dan 4 detik, default 3 detik. Semua 432 permintaan berhasil. P95 pada paralel 6 berturut-turut 209, 46, 54 dan 30 ms. Restic check --read-data lulus, snapshot terakhir dipulihkan dan 2.842 berkas terverifikasi. PostgreSQL membaca dua tenant dan pg_amcheck lulus. Ini bukan perbandingan langsung dengan backup pertama karena cache dan deduplikasi berbeda. Waktu ini tidak mencakup rotasi atau ekspor. Uji beban ini tidak mengukur I/O produksi.

Validasi akhir skrip dengan profil polite dan checkpoint cepat selesai dalam 4,595 detik tanpa beban API tambahan. Pemeriksaan keenam snapshot dan pemulihan snapshot terakhir lulus.
