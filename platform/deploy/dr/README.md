# High availability dan disaster recovery GEMAS v2

Lingkup perintah ini hanya proyek Docker gemas-v2-qa dan proyek pemulihan baru. Gunakan Docker context lokal. Jalankan dari root repo. Pastikan kapasitas cukup untuk salinan lengkap, arsip, dan dua volume database tambahan saat simulasi.

## Pemasangan sekali

Mulai stack QA sesuai [panduan deployment](../README.md). Jalankan urutan berikut hanya pada instalasi baru.

```sh
npm run saas:dr:build
npm run saas:dr -- setup
npm run saas:dr -- replica
npm run saas:dr -- status
npm run saas:dr -- init
npm run saas:dr -- backup
npm run saas:dr -- check
npm run saas:dr -- list
npm run saas:dr -- drill
```

Setup menolak direktori yang sudah ada. Simpan .gemas-recovery/password dan replication di brankas terpisah dari repository. Password diperlukan bahkan jika seluruh host hilang. Jangan regenerasi kunci untuk repository lama. Lindungi disk host dan akses Docker karena proses sementara menangani data asli dan kunci semua tenant. Arsip juga mencakup private key TLS dan kredensial aplikasi.

Setelah saas:stop jalankan saas:up lalu saas:dr -- replica. Pantau status setiap menit dan beri alarm bila kode keluar gagal atau lag terus naik. Dua instance PostgreSQL 16 memakai volume berbeda di satu host. Standby asinkron bisa tertinggal. Jika WAL yang dibutuhkan sudah hilang, buat ulang standby dari primary sehat ke volume baru. Jangan menghapus volume primary.

## Penyimpanan S3 opsional

Sediakan bucket khusus GEMAS v2 di wilayah dan akun terpisah. Aktifkan versioning, batasi akses per prefix, dan lindungi versi lama dari penghapusan akun backup. Salin platform/deploy/dr/cloud.env.example ke .gemas-recovery/cloud.env dengan mode 600 dan isi endpoint HTTPS, bucket, region serta kredensial khusus. AWS_SESSION_TOKEN opsional. Docker operator dapat melihat environment pekerjaan. Gunakan kredensial sementara jika tersedia.

```sh
npm run saas:dr -- cloud init
npm run saas:dr -- cloud backup
npm run saas:dr -- cloud check
npm run saas:dr -- cloud list
npm run saas:dr -- cloud drill
```

Jalankan cloud init sekali pada repository kosong. Tanpa kata cloud, operasi memakai repository lokal. Contoh cron setelah uji manual berhasil dan PATH Docker serta Node diatur pada host scheduler.

```cron
0 */6 * * * cd /srv/gemas-v2 && bash platform/deploy/dr/control.sh cloud backup
30 2 * * 0 cd /srv/gemas-v2 && bash platform/deploy/dr/control.sh cloud check
```

Teruskan kegagalan ke on-call. Alarm jika umur snapshot terakhir melebihi enam jam ditambah durasi backup normal. Kunci busy mencegah operasi bersamaan pada host yang sama. Setelah crash periksa job aktif sebelum melepas direktori busy kosong. Hindari prune saat restore karena pembacaan memakai --no-lock. Pantau ruang dan atur kebijakan retensi terpisah. Tidak ada penghapusan otomatis arsip.

## Simulasi dan insiden

Backup mengambil seluruh cluster melalui pg_basebackup dan memeriksanya dengan pg_verifybackup. Snapshot tenant disalin sebelum serta sesudah backup. Hindari rotasi dan perubahan berkas saat backup karena salinan filesystem dan database tidak atomik. Kehilangan host dapat menghilangkan perubahan sejak backup eksternal terakhir. Belum ada pengarsipan WAL kontinu untuk pemulihan ke waktu tertentu.

Drill memerlukan port loopback 9443 kosong, minimal dua tenant QA aktif dengan snapshot, serta kode 2FA yang berlaku bila diaktifkan. Drill memulihkan proyek acak, menguji HTTPS dan snapshot, menghentikan penulis, menunggu replay posisi WAL penanda, menghentikan primary salinan, mempromosikan standby lalu memulai db dengan volume hasil promosi. Pemeriksaan penanda dan HTTPS diulang sebelum proyek sementara dibersihkan. Jangan hubungkan salinan QA ke integrasi produksi.

Untuk kehilangan host, siapkan host terisolasi dengan versi kode dan image yang sama, direktori privat .gemas-recovery/repository, password dari brankas di .gemas-recovery/password dan cloud.env. Jangan jalankan init. Jalankan cloud list lalu pilih ID yang diketahui sehat.

```sh
npm run saas:dr -- cloud restore ID_SNAPSHOT
```

Restore mempertahankan proyek dan kunci di .gemas-recovery/NAMA_PROYEK termasuk saat pemeriksaan akhir gagal. Catat nama proyek dari output. Untuk mengelolanya gunakan nama persis dan konfigurasi berikut.

```sh
export GEMAS_HTTPS_PORT=9443
export GEMAS_RECOVERED_KEYS="$PWD/.gemas-recovery/$project"
export GEMAS_SAAS_KEYS="$GEMAS_RECOVERED_KEYS"
export GEMAS_REPLICATION_KEY="$GEMAS_RECOVERED_KEYS/replication"
docker compose -p "${project:?}" -f platform/deploy/compose.yml -f platform/deploy/dr/ha.yml ps
node platform/deploy/smoke.mjs --wait --verify-copies
```

Sebelum mengalihkan trafik, isolasi primary lama secara independen dan pastikan tidak bisa hidup kembali sebagai penulis. Rekonsiliasi transaksi sejak snapshot dengan catatan eksternal, validasi setiap tenant, rotasi rahasia bila host terkompromi dan siapkan ulang backup. Port 9443 serta domain .test hanya untuk validasi. Aktivasi publik memerlukan konfigurasi ingress, DNS dan sertifikat produksi. Jangan menyambungkan kembali primary lama tanpa resinkronisasi.

Untuk HA lintas zona gunakan primary dan standby pada domain kegagalan berbeda, endpoint penulis tunggal dan kontrol fencing independen. Rancang juga redundansi gateway, broker, worker, penyimpanan berkas dan ingress sebelum mengklaim HA layanan penuh. Promosi otomatis tidak diaktifkan.

Rujukan teknis [PostgreSQL failover](https://www.postgresql.org/docs/16/warm-standby-failover.html), [pg_verifybackup](https://www.postgresql.org/docs/16/app-pgverifybackup.html) dan [Restic S3](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html).

## Uji offline untuk satu domain

Gunakan Docker lokal pada host stack. Jalankan dari direktori proyek QA atau /opt/stacks/gemas-v2 di VPS. Pada VPS, gunakan direktori rilis yang memuat skrip terbaru sebagai nilai `ops`. Perintah ini hanya mendukung proyek QA dengan nama acak yang valid dan stack demo SaaS. Pastikan image dibangun dari sumber tepercaya.

```sh
ops=platform/deploy/dr
docker build -t gemas-v2:dr-check -f "$ops/Dockerfile" "$ops"
# Setel project ke nama proyek Docker Compose yang sudah diperiksa.
bash "$ops/offline.sh" "${project:?}" init
bash "$ops/offline.sh" "$project" backup
bash "$ops/offline.sh" "$project" drill
```

Jalankan init hanya sekali. Simpan salinan password Restic dari .gemas-recovery/<project>/password di brankas terpisah. Repositori terenkripsi berada di .gemas-recovery/<project>/repository. Jangan masukkan keduanya ke Git. Salin repositori ke host pemulihan setelah backup selesai dan ambil password melalui kanal terpisah. Drill menggunakan repositori hanya-baca dan tidak memerlukan container sumber.

Backup menjalankan pg_basebackup pada container database, memverifikasi manifest, lalu menyimpan klaster PostgreSQL, enam berkas kunci aplikasi dan TLS, snapshots, serta backups ke Restic. Jalankan di luar periode perubahan kunci dan pembersihan snapshot. Salinan berkas dan database diambil berurutan. Jika WAL terhapus saat penyalinan, backup harus diulang. Pantau ruang untuk data sementara dan pertumbuhan repositori. Tidak ada penghapusan otomatis.

Drill memeriksa seluruh data Restic, memulihkan snapshot terakhir, menjalankan pg_verifybackup, menyalakan PostgreSQL di container tanpa jaringan, membaca jumlah tenant dan menjalankan pg_amcheck. Cocokkan jumlah tenant dengan sumber pada waktu backup. Tidak ada penimpaan volume database aktif. Skrip ini tidak memulihkan aplikasi, konfigurasi SMTP, konfigurasi proxy atau berkas deployment. Simpan konfigurasi dan rahasia operasional tersebut di brankas lain serta uji pemulihan layanan lengkap sebelum menyatakan siap bencana.

### Jadwal VPS demo

Unit gemas-v2-backup.service menjalankan backup kemudian drill dari ops/dr-20261223 di direktori stack. Timer menjalankannya pukul 00.20, 06.20, 12.20 dan 18.20 WIB dengan jeda acak maksimal lima menit. Periksa status dan jurnal setelah restart atau perubahan konfigurasi.

```sh
systemctl list-timers gemas-v2-backup.timer
systemctl show gemas-v2-backup.service -p Result -p ExecMainStatus
journalctl -u gemas-v2-backup.service -n 40 --no-pager
```

Jika gagal, periksa ruang disk, log dan proses backup yang masih berjalan sebelum mengatasi kunci busy. Backup dan drill berjalan berurutan. Simulasi yang gagal tetap dapat meninggalkan snapshot baru. Evaluasi biaya pemeriksaan penuh saat data bertambah. Timer tidak mengirim salinan ke luar VPS dan tidak menghapus snapshot.

### Verifikasi salinan pada host lain

Gunakan host pemulihan tepercaya dengan image gemas-v2:dr-check dari Dockerfile ini. Salin direktori repository setelah pekerjaan berakhir. Jangan salin password ke lokasi penyimpanan arsip. Ambil berkas password dari brankas terpisah, lalu jalankan dari root repo pada host pemulihan.

```sh
bash platform/deploy/dr/verify-copy.sh /lokasi/repository /lokasi-terpisah/password
```

Cocokkan waktu UTC snapshot dan jumlah tenant dengan catatan sumber. Perintah tidak memerlukan akses VPS atau stack sumber. Gunakan hanya arsip tepercaya karena container akan menjalankan PostgreSQL dari data yang dipulihkan.

### Pemantauan dan simulasi retensi

Service backup mencatat waktu sukses di verified-at hanya setelah backup dan drill selesai. Kemudian Restic menjalankan forget --dry-run pada mount hanya-baca untuk host gemas-single, tag offline dan path /bundle. Kebijakan simulasi mempertahankan semua snapshot dalam tujuh hari dari snapshot terbaru serta 30 harian, 12 mingguan dan 12 bulanan. Periode ini dapat bertumpang tindih. Tidak ada prune atau penghapusan.

OnFailure memanggil gemas-v2-alert@failure.service. Timer gemas-v2-watch.timer mengecek bukti sukses setiap 15 menit. Bila bukti hilang atau berusia minimal delapan jam, peringatan lokal diulang paling sering setiap enam jam selama kondisi berlanjut. Jurnal lokal tidak menjangkau operator jika host mati. Perlu pengawasan eksternal untuk kondisi tersebut.

```sh
systemctl list-timers 'gemas-v2-*'
journalctl -t gemas-v2-backup --since yesterday
systemctl start gemas-v2-alert@test.service
```

Unit ini memakai backup-status.py dan offline.sh dari ops/dr-20261223. Jika memasang ulang, validasi file service dan timer dengan systemd-analyze verify. Jalankan service backup hingga sukses sebelum mengaktifkan watch.timer. Jangan mengubah verified-at secara manual.

### Penarikan dari host pemulihan

Setelah tujuan disetujui, jalankan dari komputer pemulihan tepercaya dengan akses SSH yang sudah dikonfigurasi untuk stack demo. Argumen pertama adalah lokasi kunci SSH deploy. Kedua adalah direktori tujuan yang sudah ada dan privat. Jangan gunakan penyimpanan di dalam Git.

```sh
python3 platform/deploy/dr/pull-copy.py "$SSH_IDENTITY" "$BACKUP_DESTINATION"
```

Script menolak backup yang belum terverifikasi atau lebih lama dari delapan jam. Script hanya mengambil berkas repositori Restic, termasuk kunci Restic terbungkus, tanpa berkas password. Setiap penarikan menghasilkan salinan penuh baru. Jalankan verify-copy.sh dengan password dari brankas terpisah untuk memeriksa hasil. Pemeriksaan checksum sendiri tidak membuktikan keberhasilan restore. Jadwal penarikan otomatis belum dipasang.

### Peringatan email opsional

Tanpa berkas .gemas-recovery/gemas-v2/email-enabled, peringatan hanya masuk jurnal VPS. Jika pengiriman disetujui, berkas ini berisi satu alamat Gmail Super Admin yang sama dengan akun pengirim SMTP. Batasi izin berkas ke pemilik. Proses membaca sandi aplikasi dari .gemas-saas/otp_smtp, memakai TLS di port 465, dan hanya mengirim pesan status tetap ke akun tersebut. Tidak ada log mentah, data tenant, atau OTP di pesan. Mode test juga mengirim email jika konfigurasi aktif. Kegagalan SMTP dicatat tanpa rincian rahasia dan tidak menandai peringatan sebagai terkirim.

Uji lokal tanpa jaringan dengan `python3 -B -m unittest discover -s platform/deploy/dr -p 'test_*.py'`.

### Kunci pemulihan Mac

store-recovery-key.swift menerima satu kunci Restic berbentuk 64 karakter heksadesimal melalui stdin dari koneksi SSH tepercaya. Kompilasi terlebih dahulu dengan swiftc. Program menambahkan entri lokal GEMAS v2 SaaS Restic dengan akun gemas-v2, membaca balik untuk membandingkan, dan menolak menimpa entri lama yang berbeda. Jangan memasukkan kunci ke argumen perintah, log, atau Git. Entri tidak disinkronkan ke iCloud. Salinan Mac dan Keychain lokal berada di perangkat yang sama. Siapkan pemulihan terpisah bila perangkat hilang.

## Pengukuran beban pada host bersama

Gunakan proyek CI sintetis yang sudah diisi oleh pilot.mjs dan memiliki snapshot offline yang valid. Jalankan dari root repo dan gunakan port loopback stack QA.

```sh
bash platform/deploy/dr/test-profile.sh
GEMAS_HTTPS_PORT=29443 bash platform/deploy/dr/benchmark.sh "$project"
```

Skrip melakukan pemanasan API dan empat pemulihan terisolasi dengan urutan default, shared, shared, default. Pengukuran API dimulai satu detik setelah perintah pemulihan. Bandingkan durasi dan P95 per tingkat paralel. Perhatikan bila pengujian API berlangsung lebih lama dari pemulihan. Jangan menjalankan benchmark di produksi.

Profil opsional `GEMAS_DR_PROFILE=shared` pada offline.sh membatasi container pembantu ke satu CPU dengan bobot relatif 256 dan GOMAXPROCS=1. Kuota mencakup PostgreSQL sementara saat pemulihan. Profil ini tidak membatasi proses pg_basebackup di container database aktif, I/O disk, atau skrip rotasi dan ekspor eksternal. Semua verifikasi tetap berjalan. Hapus variabel atau gunakan `default` untuk kembali ke pengaturan awal pada proses berikutnya.

KC74 menggunakan salinan khusus yang menyertakan otp_smtp dan direktori berbeda. Jangan menimpa skrip tersebut dengan offline.sh generik. Saat menyiapkan rilis, pindahkan hanya blok profil ke salinan khusus, periksa perubahan dan uji pemulihan lengkap sebelum mengaktifkannya pada timer.

Untuk membandingkan prioritas relatif tanpa kuota CPU tetap, tambahkan argumen kedua `polite` ke benchmark.sh. Profil `GEMAS_DR_PROFILE=polite` memberi container bobot CPU 128 dan membatasi paralelisme Go melalui GOMAXPROCS=2. Efek bobot bergantung pada persaingan CPU dan dukungan cgroup host.

Untuk memperpendek siklus QA pada data sintetis kecil, gunakan `GEMAS_DR_CHECKPOINT=fast bash platform/deploy/dr/offline.sh "$project" backup`. Mode ini meminta PostgreSQL segera menyelesaikan checkpoint sehingga penulisan disk dapat terkonsentrasi. Mode ini ditolak untuk proyek gemas-v2. Pengaturan bawaan tetap `spread`. Jalankan drill setelah backup.
