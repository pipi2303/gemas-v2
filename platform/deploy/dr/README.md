# High availability dan disaster recovery GEMAS v2

Lingkup perintah ini hanya proyek Docker gemas-v2-saas-qa dan proyek pemulihan baru. Gunakan Docker context lokal. Jalankan dari root repo. Pastikan kapasitas cukup untuk salinan lengkap, arsip, dan dua volume database tambahan saat simulasi.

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
