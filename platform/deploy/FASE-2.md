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
