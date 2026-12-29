# Deployment SaaS GEMAS v2

Profil ini menjalankan calon arsitektur produksi di satu host Docker. Profil pengujian hanya menerbitkan HTTPS pada 127.0.0.1 port 8443. Tidak diperlukan perubahan pada lab port 3195, basis data lama, DNS publik atau workflow staging aplikasi tunggal. Jangan memasang volume atau secret dari lingkungan lain.

## Topologi

```text
TLS *.gemas-v2.test
        │
      edge ── soket /edge/http ── gateway ── registry gemas_saas
                                     │
                  ┌──────────────────┴───────────────────┐
            /workers/control                       /broker/control
                  │                                      │
               workers                                broker
              ├─ gereja A ── DB A                    provisioning
              └─ gereja B ── DB B                    dan restore
```

- **edge** membatasi Host dan SNI ke satu label pada zona yang dipilih. Hanya layanan ini bergabung dengan jaringan ingress. Gateway memeriksa Origin dan memakai cookie admin Secure, HttpOnly dan SameSite Strict.
- **gateway** memegang akun registry tanpa hak superuser, CREATEDB atau CREATEROLE. Kunci master digunakan untuk menurunkan kredensial per tenant. Akun runtime tetap memiliki akses luas ke registry dan harus dipercaya. Koneksi ke worker, broker dan proxy melalui volume soket berbeda. Tidak ada mount Docker socket.
- **broker** memegang akun bootstrap PostgreSQL dan hanya menerima operasi pembuatan, staging, penggantian dan pembersihan database melalui soket privat. Backup dan simulasi memakai pg_dump dan pg_restore versi 16 dalam image. Penggantian database memerlukan gereja nonaktif dan salinan pengaman.
- **workers** membuat proses Node terpisah untuk tiap gereja, dengan koneksi dan kredensial sendiri. Setiap proses memiliki satu aliran IPC ke gateway untuk portal. Semua proses masih berbagi satu container, UID, volume backup dan batas sumber daya. Model ini tidak memberikan isolasi kernel per gereja.
- **db** adalah klaster PostgreSQL 16 baru di jaringan data internal. Registry, role dan database tenant berbeda dari stack lain. PostgreSQL tidak menerbitkan port host. Image dan volume QA hanya untuk host ini.

## Menjalankan di mesin baru

Gunakan Docker Compose, Node 22 atau 24 dan OpenSSL. Jalankan dari akar repo. Siapkan image postgres:16-alpine sebelum menjalankan mode tanpa pull. Gunakan direktori kerja bersih khusus satu lingkungan.

```sh
npm run saas:setup
npm run saas:build
npm run saas:up
npm run saas:status
npm run saas:check
```

Pada mesin yang telah memiliki .gemas-saas, lewati setup. Skrip menolak menimpa direktori yang ada. File owner berisi kata sandi awal akun owner. Jangan mencetaknya ke log. Ganti kata sandi dan daftarkan 2FA dari menu Keamanan. Perubahan file owner tidak mengganti kata sandi yang sudah disimpan di registry. Pemeriksaan setelah rotasi membaca GEMAS_SAAS_TEST_PASSWORD dan GEMAS_SAAS_TEST_CODE bila disediakan melalui lingkungan proses.

Alamat admin adalah https://admin.gemas-v2.test:8443. Untuk browser, petakan admin.gemas-v2.test dan setiap subdomain gereja ke 127.0.0.1 melalui resolver uji. Gunakan sertifikat yang dipercaya oleh profil uji. Setup membuat sertifikat wildcard lokal 30 hari. Pemeriksaan CLI memverifikasi sertifikat itu secara langsung sambil memakai IP loopback, tanpa mengubah DNS atau trust store. Jangan menonaktifkan validasi TLS.

Gunakan `node platform/deploy/smoke.mjs --create` hanya di QA. Perintah membuat dua gereja simulasi, memeriksa penolakan token silang, menguji backup, simulasi dan restore pada tenant uji pertama, lalu menonaktifkan keduanya. Tambahkan --persist hanya bila kedua tenant uji perlu tetap aktif untuk pengujian restart. Setelah restart, jalankan `node platform/deploy/smoke.mjs --expect-active --wait` untuk memeriksa sekurangnya dua tenant aktif. Gunakan opsi --drill-qa untuk menguji pemulihan tenant simulasi aktif yang belum memiliki simulasi valid selama 30 hari terakhir. Worker diperiksa tiap 10 detik dan percobaan gagal dijeda 30 detik. Permintaan dapat menerima 503 selama penyambungan ulang.

## Perawatan dan pemulihan

- Gunakan `npm run saas:stop` untuk berhenti tanpa menghapus volume. Mulai lagi dengan `npm run saas:up`. Setelah kode berubah, bangun kembali image terlebih dahulu. Jangan menggunakan down -v pada lingkungan berisi data yang perlu dipertahankan.
- Amankan semua secret .gemas-saas di luar host. Simpan klaster PostgreSQL termasuk role, registry dan database tenant, volume snapshots, serta volume backups. Volume socket tidak memuat data bisnis. Snapshot tenant saja tidak memulihkan kunci atau metadata. Uji pemulihan di host kedua sebelum rilis. Buat cadangan konsisten sebelum migrasi. Rollback perubahan skema memerlukan pemulihan versi image, klaster, secret dan volume yang sesuai.
- Konfigurasi GEMAS_ZONE dan GEMAS_HTTPS_PORT mengatur otoritas yang diharapkan. Pemetaan tetap loopback. Untuk lingkungan berizin, siapkan direktori dan secret terpisah, sertifikat wildcard berikut rantainya dan key yang sesuai. CLI smoke hanya menargetkan profil QA bawaan. Alihkan akses publik hanya setelah memverifikasi DNS, TLS, sumber IP, firewall, rotasi sertifikat, backup di luar host, pengawasan dan 2FA.
- Satu gateway memegang advisory lock, satu supervisor menangani worker dan satu PostgreSQL menyimpan semua database. Belum tersedia failover otomatis lintas host. Mode ini belum mengaktifkan alias domain tambahan, pembayaran nyata atau layanan pesan eksternal. Profil QA tidak membagikan kunci maupun data lab lama.

## Replikasi dan pemulihan lintas host

Ikuti [panduan HA dan DR](dr/README.md) untuk standby PostgreSQL, arsip Restic lokal atau S3, dan simulasi promosi pada salinan QA.

## CI/CD dan pergantian image

Workflow [GEMAS v2 SaaS](../../.github/workflows/saas.yml) terpisah dari staging aplikasi tunggal. PR dan push ke main menjalankan lint, pemeriksaan tipe relatif terhadap baseline, unit test, build, simulasi rilis, dan audit kritis produksi. Hanya workflow_dispatch dari main yang membuat artefak CD. Job deploy memerlukan variabel GEMAS_V2_CD bernilai enabled, environment gemas-v2-qa dan runner Linux x64 khusus berlabel gemas-v2-qa. Pasang persetujuan reviewer serta batasan branch main di environment sebelum aktivasi. Jangan izinkan runner menerima job PR tak tepercaya. Runner memerlukan Docker Compose, Node 22, checkout bersih commit yang sama di /srv/gemas-v2 dan stack QA lokal dengan backup DR siap.

### Pengujian lokal

```sh
docker build -f platform/deploy/Dockerfile -t gemas-v2:candidate .
npm run saas:release -- test gemas-v2:candidate
# Opsional, uji dari versi lain yang sudah mendukung kontrol edge
npm run saas:release -- test gemas-v2:candidate gemas-v2:previous
```

Uji memakai port 10443, sertifikat baru, dua tenant sintetis dan proyek Docker acak. Pengujian memeriksa isolasi, backup, restore, respons HTTPS admin dan tenant saat pergantian, lalu memaksa penolakan kandidat untuk menguji rollback. Tanpa argumen baseline, uji memakai image yang sama untuk kedua versi.

### Operasi pada QA

Untuk instalasi lama, jadwalkan satu kali pemeliharaan untuk memasang edge baru melalui saas:build dan saas:up. Pastikan saas:dr -- replica, saas:dr -- status dan saas:dr -- backup berhasil. Simpan tag image sebelumnya. Gunakan hanya kandidat yang sudah diuji dan migrasi yang kompatibel dengan versi sebelumnya. Jalankan dari root repo dengan Docker context lokal.

```sh
npm run saas:release -- status
npm run saas:release -- deploy gemas-v2:candidate
# Bila ingin kembali ke image terakhir
npm run saas:release -- rollback
```

Controller mencadangkan database sebelum perubahan. Edge tetap menerima TLS, menunggu maksimal 10 detik agar permintaan aktif selesai dan menahan hingga 256 permintaan baru. Permintaan tambahan menerima 503. Watchdog membuka antrean setelah 90 detik jika controller gagal. Jangan menjalankan restart, DR atau perubahan skema lain secara bersamaan. Jika controller mati, periksa container, status edge dan image aktual sebelum melepas direktori kunci .gemas-saas/releasing yang tertinggal.

Gateway, broker dan worker diganti bersama. Hanya satu gateway boleh memegang kunci registry dan menjalankan scheduler. Pemeriksaan internal menguji registry dan semua tenant aktif. Kegagalan startup atau probe memicu rollback image sebelum antrean dibuka. Smoke test HTTPS sesudah rilis melaporkan kegagalan untuk ditinjau operator. File current dan previous dalam .gemas-saas mencatat tag berbasis ID image. Gunakan saas:up untuk membaca current saat menyalakan kembali stack. Perubahan edge sendiri membutuhkan jadwal pemeliharaan.

Migrasi aplikasi berjalan saat startup. Tambahkan kolom atau tabel kompatibel dahulu, migrasikan data bertahap, lalu hapus struktur lama sesudah periode rollback selesai. Rollback image tidak membatalkan perubahan data. Uji pemulihan DR sebelum migrasi yang tidak kompatibel. Antrean mengurangi kegagalan saat pergantian, tetapi klien dengan timeout pendek tetap bisa gagal. Pengujian ini belum membuktikan SLA tanpa downtime di bawah beban produksi.

### Persetujuan Rilis & DevOps

Buka Super Admin → Rilis & DevOps pada **stack yang dituju**. Lab 3195 dan QA 8443 menggunakan registry berbeda. Riwayat dimulai setelah gateway yang menyertakan platform_releases terpasang. Instalasi lama perlu pembaruan awal melalui jalur pemeliharaan di atas. Dashboard membaca status runner yang masuk ke registry, bukan seluruh proses GitHub Actions. Build yang gagal sebelum pengajuan tidak tercatat di sini.

1. Jalankan `npm run saas:release -- propose gemas-v2:candidate` untuk mendaftarkan kandidat dari image lokal. Perintah deploy juga mendaftarkan kandidat jika belum ada.
2. Pemilik memeriksa ID image asal dan tujuan, commit dan nomor run bila tersedia. Isi catatan lalu setujui atau tolak. Admin memiliki akses baca. Persetujuan dapat dicabut sebelum eksekusi.
3. Jalankan deploy dengan tag yang sama. Job CD otomatis menunggu sampai delapan menit sejak pengajuan. Jika waktu habis, jalankan ulang job deploy dengan artefak yang sama setelah disetujui. Persetujuan berlaku 24 jam dan dikonsumsi sekali. Bila image asal berubah, tolak pengajuan lama dan ajukan kembali.
4. Untuk rollback manual, jalankan perintah rollback untuk mendaftarkan permintaan, setujui di panel lalu ulangi perintah rollback. Pemulihan otomatis karena probe gagal merupakan bagian dari eksekusi yang disetujui.
5. Perbarui panel setelah eksekusi. Login ulang jika sesi gateway berakhir. Status belum terverifikasi memerlukan pemeriksaan HTTPS dan tenant. Jika runner terputus paksa, periksa image aktual dan log sebelum operator merekonsiliasi entri running yang tertinggal. Jangan memicu rilis paralel.

Simulasi CI satu image memakai proyek sementara dan menguji penolakan, persetujuan, validasi identitas, konsumsi satu kali serta pencatatan rollback. Pengujian dua image tetap mendukung baseline lama tanpa tabel rilis.

## Kinerja multi-tenant

Di Super Admin → Infrastruktur, periksa pool registry, pool worker, koneksi menunggu, RSS, cache dan permintaan yang ditolak. Metrik worker dikirim setiap 15 detik, sampel infrastruktur diperbarui setiap 10 detik. Penghitung cache dan batas trafik dimulai ulang bersama gateway.

- Image SaaS membundel kode worker dengan esbuild saat build. Lab pengembangan tetap memakai tsx. Setiap tenant aktif tetap memiliki proses dan kredensial sendiri. Maksimal dua worker mulai bersamaan saat startup gateway.
- Pool tenant tetap maksimal empat koneksi. Koneksi idle dilepas setelah lima detik. Koneksi pertama setelah jeda bisa membutuhkan waktu tambahan. Periksa antrean dan waktu respons saat beban tinggi.
- Gateway membatasi 32 permintaan yang diteruskan bersamaan per tenant. Kelebihan menerima HTTP 429 dan Retry-After dua detik. Batas ini tidak mencakup pencarian status tenant di registry. Cache 15 detik hanya berisi nama dan kontak publik platform serta dibatalkan saat pengaturan disimpan.
- Simulasi 100–1.000 tenant memakai rata-rata RSS terukur dan asumsi semua pool penuh. Anggaran mengurangi max_connections dengan maksimum pool registry dan cadangan 15% (minimal 10). Ini estimasi perencanaan, bukan reservasi PostgreSQL. Anggaran tidak menjamin kapasitas CPU, RAM, I/O atau jumlah proses. Periksa juga pids_limit worker dan thread Node sebelum menambah tenant.

Untuk membandingkan dua image lokal yang mendukung kontrol edge, sediakan port 10443 kosong dan image postgres:16-alpine.

```sh
npm run saas:release -- test gemas-v2:scale-test gemas-v2:release-center --scale
```

Pengujian membuat dua tenant sintetis di proyek sementara. Setiap image menerima 240 GET HTTPS /api/health dengan 12 permintaan paralel dan koneksi keep-alive. Pengukuran memakai kueri SELECT 1 di tiap database. Setelah jeda 21 detik, catat RSS dan koneksi dari sampel monitor. Kedua fase dipisahkan oleh pergantian versi dan simulasi rollback. Ulangi dengan urutan terbalik dan beban transaksi representatif sebelum menetapkan target SLA. Perintah npm run lab:load hanya mengukur identitas publik lab di port 3195.

## Worker & Auto Scaling

Buka **Super Admin → Worker & Auto Scaling**. Pemilik dapat menyimpan kebijakan, mengistirahatkan worker dan membangunkannya. Admin hanya melihat kondisi. Pengaturan disimpan di registry untuk masing-masing lingkungan. Gunakan Perbarui untuk mendapatkan sampel baru.

- Default idle 15 menit dan target 12 proses siap. Rentang pengaturan 1–1.440 menit dan 0–200 proses. Saat startup, gateway memulai paling banyak sejumlah target menurut harga paket, sisanya menunggu akses pertama. Target 0 memulai seluruh tenant aktif dalam keadaan istirahat.
- Evaluasi berjalan tiap 15 detik. Saat jumlah proses melebihi target, worker tanpa aktivitas selama satu menit dapat diistirahatkan lebih awal. Paket gratis didahulukan untuk istirahat, kemudian proses yang paling lama tidak digunakan. Tidak ada target minimum. Seluruh worker boleh istirahat. Target merupakan batas lunak, proses dengan permintaan atau tugas yang sedang berjalan dilindungi.
- Tenant yang istirahat tetap aktif. Gateway memeriksa status dan masa berlangganan sebelum meneruskan HTTP. Beberapa permintaan ke slug yang sama berbagi satu proses startup. Dua startup dari antrean bangun dapat berjalan bersamaan dan 64 dapat menunggu. Paket berbayar mendapat keunggulan lima detik dalam pengurutan. Apabila antrean penuh, gateway mengembalikan 503 dengan Retry-After. Batas 32 permintaan bersamaan per tenant tetap berlaku.
- Pencabutan token staf baru tersimpan di database tenant dan dimuat saat worker dimulai. Daftar lama yang hanya ada di memori sebelum peningkatan versi tidak ikut berpindah. Saat upgrade awal, pertimbangkan rotasi sesi staf sesuai kebijakan operasi.
- Worker SaaS maupun lab menerima perintah melalui IPC privat. Gateway pemegang kunci registry memasukkan tugas ke worker_jobs di PostgreSQL. Aplikasi tunggal tetap memakai cron lokal. Jadwal WIB meliputi backup pukul 02.00, retensi autentikasi pukul 02.30, penyusutan tanggal 1 pukul 03.00 dan pengingat pukul 09.00. Pekerjaan yang hanya membangunkan worker untuk menjalankan tugas akan melepasnya sesudah selesai.
- Operator perlu memeriksa tugas gagal dan terputus. Antrean memproses dua tugas per batch dan menunda percobaan 30 detik jika tenant sibuk (maksimum 10 percobaan). Kunci unik tenant, tugas dan hari mencegah enqueue ganda. Pekerjaan yang sudah dikirim lalu kehilangan konfirmasi tidak otomatis diulang untuk menghindari efek ganda. Saat gateway mati tepat pada waktu jadwal, pemicu cron yang terlewat tidak dibuat secara retroaktif.
- Gunakan saas:release untuk deployment. Probe internal memeriksa keberadaan database untuk tenant yang istirahat tanpa membangunkannya. Pemeriksaan penuh melalui saas:check dan drill DR bisa membangunkan semua tenant. Semua pemeriksaan HTTP biasa ke /api/health pada host tenant juga dihitung sebagai aktivitas. Gunakan panel pusat untuk pemantauan rutin.

Skala ini mengatur proses dalam satu stack. Belum ada penambahan mesin, penyeimbang antarhost, atau pembatasan CPU/RAM per proses di kernel. Pekerjaan menggunakan PostgreSQL dan tidak memerlukan Redis. Pastikan image gateway dan workers diperbarui bersamaan karena pemilik jadwal berubah.

### Uji otomatis di lingkungan sementara

```sh
docker build -f platform/deploy/Dockerfile -t gemas-v2:worker-test .
npm run saas:release -- test gemas-v2:worker-test "" --idle
```

Mode --idle menambah waktu tunggu hingga 85 detik. Pengujian memakai dua tenant sintetis, memeriksa logout, delapan permintaan bersamaan, antrean retensi, siklus idle, pemulihan database dan rollback. Pengaturan lab dan QA yang sudah ada tetap terpisah.

## Kuota sumber daya dan pemakaian wajar

Owner atau admin dapat membuka **Paket layanan → Ubah paket → Kuota sumber daya & pemakaian wajar**. Pengaturan berlaku untuk semua gereja pada paket tersebut. Buka **Kuota & Pemakaian** untuk melihat tenant aktif, menyaring peringatan dan menelusuri sembilan metrik per gereja. Portal mandiri memperlihatkan kebijakan paket saat ini dan calon upgrade. Paket lama tidak memperoleh ambang tambahan secara otomatis.

| Metrik | Jika kosong | Perilaku |
| --- | --- | --- |
| API per menit | Tanpa batas tambahan dari paket | 1–100.000 permintaan per menit kalender, berlaku lintas domain milik satu slug |
| Permintaan serentak | 32 | 1–32 permintaan HTTP per tenant, termasuk berkas statis |
| Pool worker PostgreSQL | 4 | 2–4 koneksi per proses tenant. Pengukuran menunjukkan koneksi yang dipinjam. Koneksi registry, backup dan administrasi terpisah |
| Jemaat dan pengurus | Tanpa batas paket | Penambahan di luar kuota ditolak oleh trigger database |
| CPU dan RAM | Tanpa ambang | Peringatan CPU proses (100% per inti) dan RSS dalam MiB |
| Database dan snapshot | Tanpa ambang | Peringatan untuk ukuran database dan total snapshot platform yang tercatat, masing-masing dalam MiB |

Permintaan API dihitung saat diterima gateway sebelum diteruskan ke worker, termasuk respons aplikasi yang gagal. GET/HEAD health dan POST logout dikecualikan dari hitungan per menit. Batas konkurensi tetap berlaku. Penolakan kuota mengembalikan HTTP 429 dengan Retry-After dan kode rpm atau parallel. Pembatasan lain seperti rate limit login dan per-IP tetap berlaku. Hitungan API per menit dimulai ulang setiap pergantian menit. Penghitung berada di memori gateway tunggal dan kembali nol ketika gateway dimulai ulang. Angka ini tidak digunakan untuk penagihan.

Batas API dan ambang pemantauan berlaku tanpa restart. Batas pool, jumlah jemaat atau pengurus dan pengaturan fitur dapat memerlukan restart worker. Saat ada permintaan aktif, perubahan yang memerlukan restart ditolak dengan 409. Jadwalkan perubahan itu pada waktu sepi karena permintaan baru selama konfigurasi ulang dapat menerima 503. Worker yang istirahat akan mengambil kebijakan terbaru saat dibangunkan.

Pusat notifikasi memakai persentase peringatan dari pengaturan platform (bawaan 80%). Nilai mencapai 100% atau penolakan dalam lima menit terakhir menjadi kritis. Statistik worker mengikuti heartbeat. CPU dan memori worker yang sedang istirahat tidak memiliki sampel. Pemindaian berkala dapat melewatkan lonjakan singkat. Angka penyimpanan tidak mencakup salinan Restic, berkas backup harian worker atau disk host lain. Ambang CPU, RAM dan penyimpanan tidak membatasi sistem operasi, menghapus data, atau menghentikan backup.

## Biaya pemakaian dan kelebihan API

Fitur ini mengikuti mode simulasi GEMAS v2. Pemilik memilih **Super Admin → Biaya Pemakaian**, memilih paket dan mengisi kuota dasar, jumlah panggilan per blok, tarif kelebihan dan harga blok tambahan. Seluruh nominal dalam rupiah bulat. Admin dan keuangan dapat membaca laporan. Semua paket lama mulai tanpa tarif. Menonaktifkan tarif menghentikan persetujuan baru, sementara kontrak bulan berjalan memakai tarif yang telah disetujui.

Admin gereja membuka **Paket & Tagihan**. Persetujuan eksplisit diperlukan setiap bulan kalender WIB, termasuk pada paket yang sebelumnya pernah disetujui. Tidak ada biaya retroaktif. Batas blok berbayar dipilih oleh admin gereja (1–100). Tarif dan plafon disimpan bersama periode. Biaya bisa dihentikan untuk sisa bulan. Blok tambahan hanya bisa dibeli sebelum terjadi kelebihan, dihitung penuh walau tidak terpakai dan tidak dibawa ke bulan berikutnya. Pembelian memakai satu slot plafon dan tidak menaikkan batas teknis API per menit.

- Satu unit berarti satu respons 2xx dari API staf yang melewati pemeriksaan autentikasi worker. Jalur auth, health, self-service dan lab-logo serta metode HEAD dan OPTIONS dikecualikan. Permintaan ulang yang berhasil merupakan unit baru. Penghitung berada di registry PostgreSQL per slug dan bulan. Cache atau restart worker tidak meresetnya.
- Setelah persetujuan, kuota efektif adalah kuota dasar ditambah jumlah blok yang dibeli dikali isi blok. Kelebihan dibulatkan ke atas per blok. Blok kelebihan yang ditagih dibatasi sisa slot plafon. Di luar plafon tidak ada biaya tambahan. Contoh kuota dasar 100, isi blok 10, harga tambahan Rp300, harga kelebihan Rp500 dan plafon tiga blok. Jika membeli satu blok dan memakai 121 panggilan setelah persetujuan, totalnya Rp1.300.
- Scheduler memproses maksimal 250 periode lampau per putaran. Periode bernilai nol ditutup tanpa invoice. Periode berbiaya menghasilkan invoice API terpisah dengan jatuh tempo tujuh hari sejak terbit. Pembayaran tidak mengubah tanggal langganan. Pembatalan perpanjangan langganan tidak membatalkan invoice API. Pelunasan memakai prosedur pembayaran invoice biasa.
- Pilih bulan di panel untuk membandingkan estimasi, blok yang dibeli, kelebihan dan invoice akhir. Penghitung mencatat panggilan sampai penghentian. Angka sebelum persetujuan tidak ikut dikenai biaya. CSV, metering CPU/RAM dan tarif penyimpanan belum tersedia.
- Jika penyimpanan penghitung gagal, respons bisnis tetap diteruskan dan gateway mencatat kesalahan. Sebelum penagihan riil, sediakan rekonsiliasi dari sumber peristiwa independen, tinjau tarif dan uji pemulihan. Tidak ada pemrosesan dana riil yang diaktifkan oleh fitur ini.

Jalankan `npm run lab:billing` untuk menguji tutup bulan, persetujuan, penguncian tarif, pembelian berulang, pembayaran dan PDF menggunakan tabel sementara. Simulasi satu image saas:release menguji metering melalui HTTPS pada tenant sintetis.

Catatan kompatibilitas rilis. Migrasi memisahkan indeks invoice langganan yang belum lunas dari invoice API. Setelah invoice API pertama terbit, gunakan versi yang memahami usage_detail untuk pemulihan dan rollback. Versi lama mengasumsikan hanya satu invoice terbuka per tenant dan bisa salah menafsirkan pembayaran API sebagai perpanjangan akses. Uji rilis satu image tidak membuktikan kompatibilitas dengan versi lama.

## Keuangan SaaS

Panel **Super Admin → Keuangan SaaS** memakai data invoice platform GEMAS v2. Catatan pengeluaran, pencocokan bukti dan refund merupakan simulasi internal. Panel ini tidak mengakses rekening, melakukan transfer, mengirim instruksi refund ke penyedia pembayaran atau menerbitkan dokumen pajak.

- Pemilik dan keuangan bisa melihat laporan, mengunduh CSV arus kas bulan pilihan dan mencocokkan bukti. Hanya pemilik dapat menerbitkan voucher, menyesuaikan invoice, mencatat pengeluaran atau refund. Tindakan dicatat pada log peristiwa. Hak akses menu Tagihan yang sudah ada tetap berlaku.
- Pilihan bulan WIB mengatur arus kas dan CSV. Penerimaan bruto berasal dari invoice yang dibayar pada bulan tersebut. Arus kas bersih sama dengan penerimaan dikurangi refund dan pengeluaran berdasarkan tanggal pencatatan. Diskon dan pajak simulasi sudah tercermin dalam penerimaan. Laporan ini tidak menghitung saldo awal, akrual atau laba. Analytics tetap menampilkan penerimaan bruto dan menggunakan harga dasar langganan untuk MRR.
- Piutang dan daftar rekonsiliasi mencakup semua periode hingga sekarang. Piutang mengabaikan invoice batal atau lunas. Umur dihitung dari tanggal jatuh tempo dalam WIB. Pada tab rekonsiliasi, masukkan referensi dan nominal penuh dari bukti eksternal. Pembayaran yang cocok ditandai sekali. Pencocokan tidak menambah penerimaan kedua kali.
- Pada tab Piutang, pemilik dapat menyesuaikan satu kali invoice langganan terbuka tanpa checkout aktif. Pilih potongan langsung atau satu kode voucher, kemudian masukkan persentase pajak simulasi jika dibutuhkan. Persentase awal nol. Dasar perhitungan adalah nilai setelah diskon, dibulatkan ke rupiah terdekat. Total harus positif. Voucher sekali pakai berlaku sampai akhir tanggal pilihan WIB dan tetap terpakai jika invoice kemudian dibatalkan. Gunakan rincian invoice dan PDF terbaru setelah penyesuaian.
- Refund sebagian atau penuh hanya bisa dicatat pada pembayaran yang telah diterima. Setiap pengeluaran dan refund memerlukan referensi unik serta alasan. Refund tidak mengubah masa akses atau mengaktifkan ulang invoice. Catatan menggunakan tanggal saat disimpan. Periksa nilai dan referensi sebelum konfirmasi karena formulir tidak menyediakan penghapusan.

Pengujian `npm run lab:billing` memakai tabel sementara PostgreSQL. Skenario HTTPS satu image pada saas:release juga menjalankan simulasi keuangan hanya di proyek Docker CI sementara.

### Akuntansi & laporan

Buka Keuangan SaaS, pilih bulan WIB lalu pilih Laba rugi, Neraca, Arus kas, Jurnal atau Buku besar. Ekspor CSV mengikuti laporan dan akun terpilih. Pemilik dan staf keuangan memiliki akses baca. Hanya pemilik dapat menutup bulan yang telah berakhir. Penutupan menyimpan salinan laporan dan jurnal permanen di finance_periods serta mencatatnya di events. Periksa saldo sebelum mengonfirmasi. Tidak ada fitur buka kembali.

Laporan manajemen simulasi berbasis kas dimulai dari nol. Pembayaran setelah diskon masuk ke kas, pendapatan dan utang pajak simulasi. Retur membalik pajak secara proporsional berdasarkan refund kumulatif. Pencocokan pembayaran tidak menghasilkan jurnal kedua. Saldo laba awal dihitung dari kas dikurangi utang pajak sebelum awal bulan. Piutang terbuka, aset di luar platform, setoran modal, pembayaran pajak dan jurnal manual belum tercakup. Penutupan membekukan laporan akuntansi bulan pilihan saja. Ringkasan operasional dan saldo awal periode berikutnya tetap dihitung dari transaksi sumber.

### Perencanaan Keuangan

Pemilik dan staf keuangan dapat melihat anggaran, realisasi pengeluaran dan estimasi laba platform. Pemilik dapat mengisi nominal per bulan atau membagi total tahunan ke bulan terbuka setelah mengurangi anggaran bulan tutup buku. Sisa pembagian rupiah diberikan mulai bulan terbuka pertama. Tinjau draf dan pilih Simpan perubahan. Seluruh perubahan dalam satu penyimpanan menggunakan transaksi bersama dan pemeriksaan revisi per bulan. Anggaran nol berarti tidak ada alokasi, sedangkan nilai kosong berarti belum diatur. Peringatan pada panel menandai realisasi di atas anggaran tersimpan.

Realisasi memakai pengeluaran yang dicatat di Keuangan SaaS, berdasarkan bulan WIB. Estimasi laba tenant mengurangi pendapatan neto setelah refund dan pajak simulasi dengan bagian pengeluaran bersama berdasarkan proporsi pendapatan positif tahunan. Jika tidak ada pendapatan positif, biaya tetap di tingkat platform.

Proyeksi selalu dimulai bulan depan dengan saldo kas saat ini. Pertumbuhan bulanan diterapkan pada MRR aktif lalu dibulatkan ke rupiah. ARR sama dengan 12 kali MRR bulan proyeksi. Penerimaan mengikuti persentase MRR yang diatur di layar. Bulan tanpa anggaran menggunakan rata-rata biaya tiga bulan kalender penuh sebelumnya termasuk bulan kosong. Kebutuhan dana adalah selisih antara nol dan saldo terendah bila negatif. Skenario bersifat sementara, tidak menerbitkan invoice dan tidak mengubah transaksi.

### Customer Success

Menu ini tersedia bagi Owner dan Admin. Gunakan filter risiko, onboarding, evaluasi paket, reaktivasi atau tugas jatuh tempo. Buka Aktivitas & tindak lanjut untuk memeriksa bukti, membuka Tenant 360° atau menyimpan satu tindakan internal per gereja. Revisi mencegah penimpaan oleh operator yang membuka data lama. Riwayat perubahan dicatat pada audit. Penjadwalan tidak mengirim pesan, mengubah akses, atau melakukan pembelian.

Gateway menghitung respons API pengurus terverifikasi yang berhasil dan cocok dengan kelompok rute di platform/success.mjs. Agregat memakai slug, tanggal WIB, kelompok modul, jumlah panggilan serta jumlah POST/PUT/PATCH/DELETE. Agregat tidak menyimpan URL, isi permintaan atau identitas pengurus. Pemuatan latar belakang dapat ikut dihitung dan operasi tulis tidak menjamin data berubah. Pengukuran dimulai saat skema dibuat tanpa rekonstruksi riwayat. Empat indikator onboarding adalah penyiapan tenant, penggunaan modul, permintaan tulis, dan aktivitas di lebih dari satu hari.

Skor awal 100 dikurangi 55 untuk gangguan akses atau kegagalan penyiapan, 30 untuk tunggakan, 20 untuk tiket belum dijawab yang melampaui SLA, dan 15 untuk akses nonberulang yang akan berakhir dalam tujuh hari. Setelah 14 hari pengamatan, tenant aktif kehilangan 40 poin jika belum pernah aktif atau 30 jika sudah 14 hari tidak aktif, ditambah 10 bila belum pernah ada permintaan tulis. Setelah 28 hari, penurunan minimal 50% dari minimal empat hari aktif dalam periode pembanding mengurangi 20 poin jika masih aktif. Batas bawah skor nol. Risiko tinggi sampai 60, perhatian sampai 85. Skor bukan prediksi statistik.

Evaluasi kapasitas membandingkan panggilan API bulan berjalan dengan kuota dasar paket saat ini. Mulai 80% pemakaian, sistem mencari paket aktif dengan harga lebih tinggi dan kapasitas lebih besar yang cukup untuk pemakaian saat ini. Tinjau fitur, kuota tambahan dan biaya aktual sebelum menyarankan perpindahan.

### CRM & Penjualan

Owner dan Admin dapat mengelola prospek platform. Masukkan gereja, narahubung, email atau telepon dan sumber. Gunakan data kontak yang diperlukan saja. Penanggung jawab awal adalah pembuat prospek. Gunakan Edit untuk mengambil alih, menjadwalkan demo dalam WIB, menetapkan tanggal tindak lanjut atau mencatat hasil. Menggeser kartu membuka formulir untuk dikonfirmasi. Tahap Kalah memerlukan catatan dan dapat dibuka kembali.

Pada tahap Penawaran atau Negosiasi, pilih paket aktif dan tanggal berlaku. Harga dasar bulanan diambil dari katalog. Dokumen TXT dapat diunduh dari kartu dan tidak dikirim otomatis. Penerbitan ulang mengganti penawaran saat ini. Perubahan nama gereja atau paket membatalkan penawaran lama. Untuk harga berubah atau penawaran kedaluwarsa, terbitkan ulang sebelum konversi.

Pilih Konversi lalu tinjau pengaturan wizard. Nama kontak menjadi usulan administrator yang dapat disunting. Paket berbayar diawali dengan pilihan langganan bulanan, yang dapat diubah sebelum konfirmasi. Subdomain dan kata sandi administrator diisi saat onboarding. CRM tidak menyimpan kata sandi. Prospek berstatus Diproses saat penyiapan. Setelah berhasil, kartu Menang membuka Tenant 360°. Bila penyiapan gagal, periksa penyebab dan ulangi dengan subdomain yang belum dipakai.

Statistik mengikuti pencarian dan filter. Konversi adalah jumlah prospek menang dibagi seluruh prospek yang ditampilkan, termasuk yang masih terbuka. Perincian memakai sumber dan penanggung jawab saat ini. Nilai penawaran aktif menjumlahkan harga bulanan penawaran terbuka yang masih berlaku. Pembayaran aktual tercatat di Keuangan SaaS. Agenda internal tidak menyinkronkan kalender eksternal.

### Marketing & Growth

Halaman publik berada di /jelajah/ pada host admin GEMAS v2. Tautan /jelajah/?ref=kode mengatribusikan pendaftaran ke satu kampanye. Tanpa parameter, kode direct dipakai. Owner mengatur kampanye, referral, mitra afiliasi, biaya kumulatif dan status penerimaan. Menjeda program menghentikan pendaftaran baru lewat kode tersebut. Admin dan Owner dapat melihat permintaan serta membuat atau mencabut undangan.

Formulir meminta persetujuan kontak. Prospek baru masuk ke CRM dengan tindak lanjut esok hari WIB. Gereja dan email yang sama pada prospek selain Kalah tidak membuat prospek baru atau menimpa atribusi. Respons publik tetap sama untuk menjaga privasi. Verifikasi email dan identitas gereja secara manual sebelum membagikan undangan melalui kanal yang sesuai. Undangan hanya ditampilkan saat dibuat. Tautan sekali pakai berlaku 24 jam. Penerbitan ulang, pencabutan atau revisi prospek membuat tautan sebelumnya tidak berlaku. Jika halaman aktivasi dimuat ulang, buka kembali tautan asli. Bila penyiapan gagal, periksa tenant sebelum menerbitkan ulang dengan subdomain lain.

Trial mengikuti paket yang dipilih dan kebijakan onboarding, trialDays serta maxTrial. Durasi nol menonaktifkan trial. Trial tidak memulai perpanjangan atau invoice otomatis. Nama pengguna awal admin. Pengguna menentukan kata sandi dan diminta menggantinya saat masuk pertama. Permintaan demo masuk ke antrean CRM untuk dijadwalkan. Tidak ada email atau pesan yang dikirim otomatis oleh modul ini.

Kunjungan adalah jumlah pemuatan halaman yang tercatat, bukan pengunjung unik. Funnel menghitung prospek teratribusi, trial yang berhasil diaktifkan, tenant yang berhasil dibuat dan pelanggan dengan penerimaan neto positif. Jumlah trial kumulatif termasuk yang sudah berakhir. Biaya dan metrik uang hanya untuk Owner. Insentif estimasi berlaku satu kali per tenant dengan total penerimaan positif setelah pembalikan pajak dan refund. CAC = (biaya kampanye + estimasi insentif) / pelanggan berbayar. LTV historis adalah rata-rata penerimaan neto kumulatif pelanggan tersebut. Keduanya kosong bila belum ada pelanggan berbayar. Biaya kampanye dan insentif bersifat analitis, tanpa pencatatan jurnal atau pembayaran otomatis.

### Mitra, reseller dan afiliasi

Buka /mitra/ pada host admin untuk mendaftar. Program Mitra dan Reseller menggunakan kampanye Referral, sedangkan Afiliasi menggunakan kampanye Afiliasi. Ketiganya memakai atribusi referral dan tidak memperoleh akses administrasi tenant. Sesi portal terpisah dari Super Admin, berlaku dua jam, dan digantikan saat masuk lagi. Portal hanya menampilkan subdomain tenant yang diatribusikan pada kode mitra dan status berbayar, tanpa kontak prospek atau rincian invoice.

Owner memeriksa identitas dan kepemilikan email secara manual sebelum menyetujui di Mitra & Reseller. Tetapkan wilayah, kode dan komisi. Gunakan kode baru atau tautkan kode Referral/Afiliasi yang belum dimiliki akun lain dengan nilai insentif dasar yang sama. Penautan kode lama memberi akses ke seluruh riwayat atribusi kode tersebut. Cek kewajiban sebelumnya sebelum menautkan. Setiap akun memiliki satu kode unik. Penangguhan mencabut sesi dan menutup penerimaan referral baru. Kampanye yang sebelumnya dijeda tetap dijeda ketika akun dipulihkan.

Komisi dihitung satu kali per tenant dengan penerimaan kumulatif positif setelah pajak simulasi dan refund. Untuk N tenant, nilai = N × tarif dasar + max(0, N − batas tingkat pertama) × bonus. Tarif dan batas ditetapkan saat persetujuan. Saldo tersedia mengurangi pembayaran tercatat dan pengajuan tertunda. Refund penuh dapat mengurangi jumlah tenant berbayar dan menghasilkan kekurangan saldo yang harus ditutup oleh komisi berikutnya. Marketing & Growth memakai rumus yang sama untuk estimasi insentif.

Mitra dapat mengajukan sebagian atau seluruh saldo tersedia dengan satu pengajuan tertunda. Owner dapat menolak dengan alasan atau mencatat pembayaran eksternal dengan referensi unik. Pencatatan meninjau ulang saldo dan status mitra serta membuat satu pengeluaran Keuangan SaaS dalam transaksi yang sama. Jika saldo berubah sehingga tidak cukup, tolak pengajuan dan minta nominal baru. Pencatatan tidak melakukan transfer bank dan tidak membutuhkan data rekening di portal.

### Executive Center

Hanya Owner dapat membuka menu dan API /api/executive. Panel membaca satu snapshot transaksi PostgreSQL untuk ringkasan terkini. Sistem memeriksa arsip saat server aktif dan setiap 15 menit, menyimpan ringkasan pertama yang berhasil pada setiap tanggal WIB. Jika server mati sepanjang hari, tidak ada pengisian mundur. Pilihan tanggal berlaku untuk baca dan unduh TXT, dengan 31 arsip terbaru tersedia di layar. Grafik dan tabel tetap menampilkan data terkini. Tidak ada pengiriman otomatis ke pihak luar.

MRR dan ARR memakai perhitungan Analitik SaaS. Grafik memakai transaksi kas setelah penyesuaian pajak dan refund. Bulan berjalan ditampilkan terpisah. Peringatan anomali membandingkan penerimaan, beban dan refund bulan penuh terakhir dengan enam bulan sebelumnya, termasuk bulan bernilai nol. Ambang selisih absolut adalah nilai terbesar dari Rp1, 25% besar median, atau 3 × 1,4826 × simpangan absolut median. Data awal yang jarang dapat memunculkan peringatan. Tinjau bukti di Keuangan sebelum mengambil tindakan.

Dua model Naive Bayes lokal memakai penghalusan Laplace dan data platform hingga 730 hari. Risiko tidak lanjut memakai nama paket dan urutan periode berbayar. Satu contoh mewakili satu siklus. Tidak ada periode berikutnya yang mulai dalam tujuh hari setelah akhir periode dianggap tidak lanjut. Kandidat adalah langganan aktif berulang yang berakhir hari ini hingga 29 hari ke depan tanpa periode lanjutan. Estimasi jumlah adalah penjumlahan probabilitas. Angka ini tidak mengukur pembatalan permanen.

Konversi memakai sumber CRM dan jenis permintaan awal. Keberhasilan berarti tenant yang kini aktif atau ditangguhkan dibuat dalam 30 hari dari pendaftaran prospek. Estimasi ditampilkan untuk prospek baru per segmen yang memiliki setidaknya lima contoh. Perubahan sumber CRM atau status tenant dapat memengaruhi riwayat. Pemisahan data berdasarkan waktu memakai sekitar 20% contoh terbaru untuk pengujian dan jeda sesuai jendela hasil. Sistem memerlukan 30 contoh lengkap, setidaknya enam data uji dan lima contoh latih per kelas. Bila skor Brier model tidak lebih rendah dari pembanding rata-rata data latih, panel menahan angka prediksi. Skor Customer Success dihitung terpisah berdasarkan aturan.

Saran harga memakai aturan pemakaian dan tunggakan. Simulasi terbatas pada paket dengan pelanggan berulang berbayar, memakai harga katalog saat ini dan jumlah pelanggan tersisa yang dibulatkan. Tidak ada perubahan otomatis pada harga atau langganan. Kinerja mitra dan kampanye merupakan angka kumulatif dari Marketing & Growth.

### AI Copilot

Owner dapat membuka AI Copilot dari menu utama atau tombol Tanya Copilot di Executive Center. Pertanyaan diproses di server GEMAS v2 dalam transaksi PostgreSQL read-only. Model pencocokan lokal menggunakan kemiripan kosinus TF-IDF atas kata dan trigram dari contoh bahasa Indonesia. Tidak ada layanan LLM eksternal, eksekusi SQL bebas, atau tindakan perubahan data bisnis. Middleware keamanan tetap mencatat jalur dan status permintaan. Teks percakapan disimpan di memori halaman untuk 12 pertanyaan terakhir, dibersihkan saat keluar, memuat ulang, atau memilih Percakapan baru. Unduhan TXT tetap ada pada perangkat pengguna.

Contoh pertanyaan yang didukung meliputi pendapatan, laba, beban, kas, refund, MRR dan ARR, ringkasan bisnis, paket paling menguntungkan, tunggakan, prioritas gereja, konversi prospek, CRM, mitra, kampanye, anomali dan saran harga. Ajukan satu indikator utama per pertanyaan. Untuk keuangan, sebutkan bulan ini, bulan lalu, nama bulan dengan tahun atau YYYY-MM. Bulan sebelumnya mengacu pada periode jawaban terakhir. Bulan lalu selalu mengacu pada kalender WIB. Perbandingan menggunakan bulan sebelumnya secara penuh. Kueri yang tidak dikenali atau ambigu dapat meminta klarifikasi.

Sumber keuangan memakai buku kas dan arsip periode tertutup. Peringkat paket adalah estimasi berdasarkan nama paket pada transaksi sumber. Beban bersama dialokasikan menurut proporsi penerimaan neto positif termasuk API, dengan daftar peringkat terbatas pada langganan. Mitra dan kampanye diurutkan berdasarkan pelanggan berbayar kumulatif. Ringkasan transaksi dan prospek menggunakan periode WIB. Estimasi risiko dan konversi mengikuti syarat model Executive Center. Saat estimasi risiko belum tersedia, daftar pendampingan menggunakan skor aturan Customer Success. Maksimal 20 baris ditampilkan per jawaban.

### Workflow & Aturan Bisnis

Menu khusus Owner. Pilih Buat aturan, isi nama, pemicu, batas, paket opsional, tindakan dan cara pelaksanaan. Pratinjau menghitung calon eksekusi baru beserta maksimal sepuluh contoh tanpa membuat pekerjaan. Semua aturan mulai sebagai draf. Setelah diaktifkan, aturan diperiksa setiap menit dalam WIB atau melalui Jalankan sekarang. Semua kecocokan termasuk data lama dipertimbangkan. Jeda sebelum mengedit. Perubahan definisi membatalkan antrean persetujuan, pengulangan, dan kegagalan aturan tersebut. Tindakan yang sudah berhasil tetap tercatat.

| Pemicu | Kondisi | Pilihan tindakan |
| --- | --- | --- |
| Invoice mendekati jatuh tempo | Antara hari ini dan H+N | Pengingat portal, bantuan tagihan, tugas Owner |
| Invoice tertunggak | Terlambat minimal N hari | Bantuan tagihan, pengingat portal, tugas Owner |
| Prospek tanpa jadwal | Belum punya tenant dan umur minimal N hari | Isi tanggal tindak lanjut CRM atau tugas Owner |
| Agenda CRM jatuh tempo | Jadwal terlewati minimal N hari | Tugas Owner |
| Tenant baru | Umur maksimal N hari | Onboarding, sambutan portal, tugas Owner |
| Risiko pelanggan | Skor Customer Success mencapai atau di bawah batas | Retensi, tugas Owner |
| Akses segera berakhir | Tanggal akhir antara hari ini dan H+N | Pengingat portal, retensi, tugas Owner |

Penjadwalan CRM melewati undangan trial aktif dan hanya mengisi tanggal kosong. Jadwal Customer Success dihitung dari tanggal eksekusi dan tidak mengganti tugas yang belum selesai. Pesan memakai templat tetap, hanya masuk ke portal tenant aktif yang izinnya sesuai dan aksesnya belum berakhir. Aturan tidak mengirim email, menagih kartu, mengaktifkan perpanjangan atau mengubah paket. Penagihan berulang tetap memakai siklus langganan yang sudah ada.

Kunci deduplikasi menggabungkan pemicu, jenis tindakan, sasaran dan siklus. Risiko berulang per bulan, agenda CRM per tanggal tindak lanjut, perpanjangan per tanggal akhir akses. Invoice memakai satu kejadian per fase per invoice. Tenant baru dan prospek tanpa jadwal diproses sekali. Kunci berlaku lintas aturan. Penolakan Owner menutup kejadian. Persetujuan dan percobaan ulang memeriksa kembali kondisi. Ketidakcocokan ditandai Dilewati.

Penjadwal memproses maksimal 25 kejadian baru dan 10 pengulangan per aturan per pemeriksaan. Efek dan status disimpan dalam satu transaksi PostgreSQL. Kegagalan efek dikembalikan ke savepoint dan dijadwalkan ulang setelah lima menit sampai tiga percobaan otomatis. Setelah itu Owner dapat memilih Coba lagi. Kegagalan pemeriksaan ditandai pada aturan dan diperiksa pada siklus berikutnya. Riwayat menampilkan 100 eksekusi terakhir dan antrean terpisah untuk pekerjaan terbuka.

### Integration Hub

Owner membuka **Integration Hub** pada host Super Admin. Buat satu kunci untuk setiap aplikasi dan tenant, pilih izin minimum, lalu simpan rahasia sekali tampil di pengelola rahasia. Rotasi mempertahankan waktu kedaluwarsa dan kuota. Cabut saat akses berakhir. Hanya digest dan awalan kunci API yang disimpan.

- Akses GET melalui HTTPS dengan header `Authorization: Bearer <kunci>`. Buka `/api/v1/openapi.json` untuk daftar operasi. Semua respons data memakai array `data`. Gunakan ID terakhir sebagai `before` untuk halaman invoice berikutnya.
- Batas per kunci berlaku per menit kalender, ditambah batas 1.200 permintaan per menit per IP. Penggunaan integrasi tidak menambah tagihan API aplikasi tenant. Status tenant harus aktif dan belum melewati masa berlaku termasuk masa tenggang.
- Daftarkan tujuan `local:ok` atau `local:fail` untuk simulasi 204 atau 503. Klik **Uji kirim** lalu **Perbarui** di Pengiriman. Event invoice.issued, invoice.paid, invoice.cancelled dan subscription.changed hanya dibuat sejak webhook aktif. Jeda menghentikan pengambilan antrean berikutnya. Permintaan yang sudah berjalan dapat selesai. Tenant nonaktif menahan antrean hingga aktif kembali.
- Untuk HTTPS eksternal, operator perlu menambahkan variabel `GEMAS_WEBHOOK_HOSTS` berisi nama host persis dipisah koma ke gateway dan menyediakan akses keluar DNS serta TCP 443 yang dibatasi ke penerima tepercaya. Stack internal bawaan tetap terisolasi. Gunakan URL HTTPS tanpa kredensial, query, fragmen atau port eksplisit. Jangan menyisipkan rahasia pada URL. Hanya IPv4 publik, tanpa redirect.
- Verifikasi `X-Gemas-Signature` menggunakan pembandingan waktu konstan dengan HMAC SHA-256 hex memakai rahasia UTF-8 atas nilai `X-Gemas-Time` (detik Unix), titik dan byte asli body JSON. Tolak selisih waktu lebih dari 300 detik dan simpan ID unik untuk mencegah pemrosesan ganda. Contoh struktur pesan `{"id":"uuid","event":"invoice.paid","tenant":"contoh","created":"2026-12-21T10:00:00Z","data":{"id":"42","amount":100000,"due":"2026-12-20"}}`. Balas 2xx dalam 5 detik. Urutan tidak dijamin. Percobaan ulang otomatis setelah 1, 5 dan 25 menit memakai ID sama. Kirim ulang manual membuka siklus baru setelah gagal. Rahasia webhook diturunkan dari master platform dan salt per webhook. Rotasi mengganti rahasia untuk pengiriman berikutnya, termasuk antrean lama.

### Integration Marketplace & Developer Portal

Owner membuka **Integration Hub → Marketplace** untuk menerbitkan atau menutup instalasi setiap aplikasi. Semua instalasi tertutup secara bawaan. Publikasi berlaku bagi semua tenant aktif. Penutupan tetap mengizinkan rotasi dan tidak mencabut akses yang sudah ada. Untuk penghentian akses, tutup instalasi lalu cabut kunci terkait melalui **Kunci API**.

Admin gereja membuka **Paket & Tagihan → Integration Marketplace → Buka katalog**. Tiga pilihan menyediakan akses baca untuk aplikasi milik tenant.

| Integrasi | Izin |
| --- | --- |
| Profil & Langganan | tenant, subscription |
| Rekonsiliasi Invoice | invoices |
| Analitik Pemakaian | usage |

Pemasangan menerbitkan satu kunci per aplikasi per tenant selama 90 hari dengan batas 60 permintaan per menit. Simpan rahasia saat ditampilkan. Tab **Terpasang** menyediakan statistik, rotasi dan pencabutan. Kunci yang kedaluwarsa dapat diterbitkan kembali selama instalasi terbuka. Tindakan tenant tercatat di events tanpa nilai kunci.

**Developer Portal** menampilkan URL host platform, contoh curl, respons simulasi dan tautan OpenAPI. Atur GEMAS_API_KEY hanya di lingkungan server aplikasi penerima. Aplikasi penerima mengambil data melalui API. Tidak ada koneksi otomatis ke penyedia eksternal.

### OAuth 2.0 untuk aplikasi pihak ketiga

Daftarkan klien publik melalui **Integration Hub → OAuth 2.0** setelah Owner memverifikasi pemilik domain dan izin baca. Redirect URI harus URL HTTPS kanonis yang persis sama, tanpa query atau fragmen. Gunakan host admin HTTPS untuk kedua endpoint di bawah. HTTP hanya untuk simulasi localhost.

1. Di backend aplikasi, buat state acak unik (16–256 karakter URL-safe) dan code_verifier acak per sesi (43–128 karakter unreserved). Simpan bersama slug tenant tujuan dan masa kedaluwarsa. Gunakan base64url tanpa padding dari SHA-256 atas verifier sebagai code_challenge.
2. Arahkan browser ke GET `/api/oauth/authorize` dengan response_type=code, tenant (slug), client_id, redirect_uri, scope (daftar dipisahkan spasi), state, code_challenge dan code_challenge_method=S256. Encode parameter URL. Hanya izin tenant, subscription, invoices, usage yang terdaftar untuk klien dapat diminta.
3. Admin gereja masuk di subdomain tenant dan memeriksa izin dalam 10 menit. Callback mengembalikan state bersama code atau error=access_denied. Verifikasi state sekali pakai terhadap sesi pemohon sebelum menukar kode. Jangan menulis parameter callback atau token ke log.
4. Kirim POST server-ke-server ke `/api/oauth/token` menggunakan application/x-www-form-urlencoded berisi grant_type=authorization_code, client_id, redirect_uri, code dan code_verifier. Kode berlaku dua menit dan hanya dapat ditukar sekali. Jangan mengirim cookie, header Origin atau Authorization.
5. Simpan access_token di backend dan gunakan Authorization Bearer pada /api/v1. Token berlaku 3.600 detik, batas 60 permintaan per menit per token. Tidak ada refresh token atau akses tulis. Ajukan persetujuan baru ketika akses berakhir.

Admin tenant dapat mencabut seluruh token dan kode aplikasi untuk gerejanya melalui **Paket & Tagihan → Aplikasi terhubung**. Penonaktifan permanen oleh Owner membatalkan seluruh akses klien lintas tenant. Rotasi kunci API tidak berlaku untuk token OAuth.

Rujukan implementasi mencakup [PKCE RFC 7636](https://www.rfc-editor.org/rfc/rfc7636.html) dan [OAuth Security BCP RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html).

### SSO staf melalui OpenID Connect

Di **Super Admin → Integration Hub → SSO Enterprise**, Owner memilih penyedia untuk setiap tenant. Fitur berlaku untuk staf di subdomain kanonis HTTPS. Login jemaat dan login Owner tidak berubah. Lab HTTP menonaktifkan kedua penyedia. Tidak ada koneksi ke IdP saat startup.

**Konfigurasi gateway**

1. Buat aplikasi web untuk [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) atau [Microsoft Entra ID](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc). Daftarkan URL persis yang ditampilkan per tenant, misalnya `https://gereja.example.org/api/auth/sso/callback`. Gunakan scope openid, email dan profile.
2. Suntikkan pasangan `GEMAS_SSO_GOOGLE_CLIENT_ID`, `GEMAS_SSO_GOOGLE_CLIENT_SECRET` atau `GEMAS_SSO_MICROSOFT_CLIENT_ID`, `GEMAS_SSO_MICROSOFT_CLIENT_SECRET` melalui pengelola rahasia ke lingkungan proses gateway saja. Microsoft juga memerlukan `GEMAS_SSO_MICROSOFT_TENANT_ID` berupa UUID direktori. Satu konfigurasi Google dan satu direktori Entra dibagi oleh tenant yang mengaktifkannya. Gunakan ID aplikasi khusus GEMAS v2. Mengubah client ID atau issuer mengharuskan penautan ulang.
3. Stack bawaan memakai jaringan internal. Siapkan DNS dan jalur HTTPS keluar yang dibatasi dari gateway untuk pertukaran token dan kunci publik di oauth2.googleapis.com, www.googleapis.com dan login.microsoftonline.com sesuai penyedia. Terapkan konfigurasi dengan penggantian gateway. Jangan mencatat query callback, cookie, kode pencocokan atau token.
4. Aktifkan penyedia untuk tenant dalam mode opsional. Staf memilih tombol masuk di halaman login. Permintaan OIDC memakai state terikat cookie host, nonce dan PKCE, berlaku lima menit. Gateway memverifikasi ID token bertanda tangan RS256. Identitas dipisahkan menurut tenant, penyedia, issuer, client ID dan sub. Token penyedia tidak disimpan.
5. Saat login pertama, staf menyerahkan kode pencocokan 12 karakter ke Owner melalui jalur tepercaya. Verifikasi orang dan username secara independen. Alamat email hanya petunjuk. Kode terbaru menggantikan kode sebelumnya. Owner memasukkan username aktif dan kode lalu memilih **Tautkan**. Hapus permintaan meragukan. Permintaan tanpa tautan dibersihkan setelah tujuh hari.
6. Staf mengulangi login. Tiket sekali pakai 90 detik membentuk sesi staf GEMAS yang memakai peran lokal. Akun harus aktif dan sudah menyelesaikan penggantian kata sandi awal. Uji setiap kelompok staf sebelum mengaktifkan kewajiban SSO karena kebijakan memblokir semua login kata sandi non-Admin untuk tenant tersebut. Admin tetap dapat memakai kata sandi untuk pemulihan. Nonaktifkan kewajiban bila penyedia bermasalah.
7. Pencabutan tautan memblokir login berikutnya. Perubahan kebijakan membatalkan transaksi dan tiket yang tertunda. Menonaktifkan penyedia mempertahankan tautan untuk aktivasi kembali. Keluar dari GEMAS mengakhiri sesi aplikasi saja. Untuk penghentian segera, nonaktifkan akun lokal dan cabut sesi tenant.

Uji lokal `npm run lab:billing` memakai tabel sementara dan respons IdP bertanda tangan simulasi untuk kedua penyedia. Verifikasi end-to-end dengan akun uji resmi pada staging HTTPS sebelum mewajibkan SSO.

### OTP email Super Admin dan Admin gereja

Admin gereja dapat mengaktifkan OTP lewat profil setelah mengganti password awal. Aktivasi dan penonaktifan memerlukan password serta kode email. Setiap perubahan mengakhiri seluruh sesi staf gereja itu. Saat aktif, gunakan password dan kode email untuk masuk. SSO tidak tersedia untuk akun tersebut. Pendaftaran tenant lama tetap diabaikan dan endpoint verifikasi lama tetap mengembalikan HTTP 410. Uji lokal dengan `bash platform/deploy/admin-otp-qa.sh NAMA_IMAGE`.

Kode enam digit berlaku 5 menit, maksimal 5 percobaan, dan hanya dapat dipakai sekali. Penerbitan ulang untuk tantangan aktif memerlukan jeda 60 detik dan menggantikan kode lama. Kegagalan pengiriman tidak menghasilkan sesi. Jangan mencatat isi email, kode, atau data permintaan autentikasi.

**Lab GEMAS v2** hanya mengirim ke Mailpit lokal dengan alamat berdomain .test. Nyalakan dengan `docker compose --env-file .gemas-local/local.env -f platform/compose.yml --profile mail up -d --no-deps mailpit` lalu buka [kotak masuk lab](http://127.0.0.1:18025). Siapa pun yang dapat membuka kotak masuk lab dapat membaca email pengujian. Gunakan data sintetis. Uji dengan `node --test platform/security.test.mjs` dan `npm run lab:billing`.

**Gateway HTTPS** memerlukan konfigurasi khusus OTP. Pasok GEMAS_OTP_SMTP_HOST, GEMAS_OTP_SMTP_USER, GEMAS_OTP_SMTP_PASSWORD dan GEMAS_OTP_FROM melalui pengelola rahasia hanya ke proses gateway. Izinkan DNS dan koneksi TLS keluar port 465 menuju SMTP yang disetujui. Jaringan internal Compose standar tidak menyediakan akses tersebut. Validasi pengiriman dan akses kotak masuk di staging sebelum mengaktifkan MFA. Jaga akses pemulihan operasional ke kotak masuk Owner. Kanal preview, WhatsApp dan SMS tidak dipakai untuk OTP ini.

### Enterprise Security Operations Center

Owner membuka **Pusat Keamanan · SOC**. Pemantauan dimulai saat gateway dengan skema SOC berjalan. Angka login mengacu pada 24 jam terakhir. Insiden dan blokir aktif ditampilkan selama masih berlaku. Halaman mengambil data setiap 30 detik saat terlihat tanpa memperpanjang masa menganggur sesi. Daftar menampilkan 150 aktivitas dan maksimal 200 insiden dengan prioritas blokir aktif dan insiden terbuka. Pencarian menyaring data yang dimuat.

**Deteksi** mencakup POST login Super Admin, login kata sandi staf, verifikasi OTP staf, dan penyelesaian SSO staf. Tantangan OTP, sesi terbit, penolakan, pembatasan laju, blokir dan gangguan dipisahkan. Lima respons penolakan dalam jendela sepuluh menit dari IP dan lingkup yang sama membuka satu insiden. Tidak ada penggabungan lintas tenant. Angka penolakan merupakan sinyal untuk ditinjau, termasuk kesalahan input. SOC tidak menyimpan body permintaan, nama pengguna, token atau OTP. Data lama tidak diimpor. Retensi otomatis per jam membersihkan riwayat login setelah 30 hari dan insiden tertutup setelah 90 hari.

**Respons** dimulai dengan memeriksa IP dan kemungkinan penggunaan jaringan bersama. Edge mengganti X-Forwarded-For dengan alamat koneksi langsung. Pastikan IP yang teramati sesuai topologi jaringan sebelum bertindak. Owner dapat memblokir IP publik dari insiden selama 15 menit, satu jam atau 24 jam. Blokir berlaku pada login baru di lingkup tersebut dan mengembalikan HTTP 429 dengan Retry-After. Alamat lokal dan IP Owner saat bertindak dilindungi. Di lab loopback, tombol blokir tidak tersedia. Gunakan menu Keamanan untuk mencabut sesi platform yang sudah aktif. Buka blokir atau tunggu kedaluwarsa sebelum menutup insiden dengan catatan. Tindakan Owner tercatat di Audit.

**Peringatan email** nonaktif secara bawaan. Aktifkan melalui tombol di dasbor apabila kanal email Owner terverifikasi telah dikonfigurasi. Di lab, kanal memakai Gmail Owner. Di deployment, kanal memakai SMTP khusus OTP dan tujuan email MFA Owner. Hanya insiden baru yang diantrekan. Surat memuat lingkup, IP dan ID insiden. Antrean diperiksa setiap 30 detik, maksimal satu percobaan per menit untuk seluruh platform. Pengiriman yang gagal dicoba ulang setelah lima menit hingga tiga percobaan total. Penonaktifan membatalkan antrean yang belum diproses. Pengiriman yang telanjur berjalan dapat selesai.

### Deteksi ancaman dan respons otomatis SOC

**Pusat Keamanan · SOC** memulai pemantauan dalam mode simulasi. Owner dapat meninjau **Risiko tinggi**, **Karantina**, dan **Riwayat respons**. Simulasi menyimpan keputusan tetapi tidak membatasi akses. Aktivasi dan penghentian memerlukan catatan dan berlaku bagi seluruh tenant. Alur ini tidak mengubah opsi email Owner.

Skor merupakan aturan operasional, bukan probabilitas kompromi. Untuk setiap insiden terbuka, sistem menilai penolakan dari pasangan tenant dan IP yang sama selama sepuluh menit sejak penutupan terakhir, dan menyimpan skor tertinggi.

| Sinyal | Penilaian |
| --- | --- |
| Penolakan berulang | 10 poin per penolakan, maksimum 90 |
| Lima penolakan dalam satu menit | Tambahan 10 |
| Tiga penolakan pada tahap OTP | Tambahan 10 |
| Login berhasil setelah sedikitnya lima penolakan | 100 dan perlu diperiksa Owner |

Skor maksimum 100. Mulai 80, insiden mendapat waktu eskalasi, prioritas tampilan dan prioritas antrean email jika diaktifkan. Email yang telah dikirim tidak dikirim ulang karena peningkatan skor. Login berhasil tidak memicu blokir baru. Jika respons otomatis aktif saat eskalasi pertama, IP publik tenant dapat diblokir untuk login baru selama 15 menit. Lingkup platform, IP internal dan IP yang berhasil login ke Super Admin dalam dua jam terakhir dilindungi dari tindakan otomatis. Keputusan berlaku sekali per insiden. Keputusan simulasi terdahulu tidak diterapkan secara retroaktif. Setelah verifikasi, buka blokir dan tutup insiden agar kejadian baru dinilai terpisah.

Karantina staf lama tetap berlaku sampai dicabut atau kedaluwarsa. Pengguna biasa tidak lagi menerima tantangan OTP.

**Kembali ke simulasi** melepaskan blokir otomatis dan karantina semua tenant, mempertahankan blokir manual, dan tidak mengembalikan kepercayaan perangkat. Riwayat respons menampilkan 100 entri terakhir dengan retensi 90 hari. Catatan tindakan Owner tersedia melalui Audit. Periksa IP gateway dan potensi NAT bersama sebelum beralih ke mode otomatis.

### Zero Trust & Kepatuhan

Owner dapat mengatur tenant aktif dan ditangguhkan. Lima indikator internal mencakup batas sesi dua jam, pengikatan browser, pembatasan risiko, kewajiban SSO dan insiden risiko tinggi yang terbuka. Hasilnya tidak menyatakan sertifikasi kepatuhan.

Sesi staf SaaS dibatasi 480 menit secara bawaan. Pengikatan browser dan pembatasan risiko dimatikan secara bawaan. Pengikatan membandingkan hash User-Agent yang dapat berubah atau ditiru. Dalam mode pembatasan risiko, insiden terbuka dengan skor minimal 80 untuk IP dan tenant yang sama dengan aktivitas terkini dalam 15 menit membatasi akses staf ke GET, HEAD dan OPTIONS. POST untuk membaca data juga tertahan. Cakupan pemeriksaan ini adalah rute autentikasi staf, di luar API publik dan akses jemaat.

Untuk menangani insiden, pilih Cabut sesi staf pada tenant terkait dan catat alasannya. Semua sesi staf tenant tersebut akan ditolak pada permintaan berikutnya. Perangkat tepercaya dan proses masuk tertunda juga terdampak. Minta staf masuk kembali.

Akun platform dengan MFA email aktif harus memverifikasi tindakan sensitif seperti perubahan kebijakan, akun, konfigurasi, SSO, integrasi, respons SOC, rilis dan pemulihan tenant. Akun tanpa MFA email belum mendapat lapisan ini. Aktifkan MFA email sebelum penggunaan produksi. Saat API mengembalikan HTTP 428 dengan step dan challenge, ulangi permintaan identik dengan X-Gemas-Step berisi challenge dan X-Gemas-OTP berisi kode email. Pertahankan sesi, alamat IP dan User-Agent. Kode berlaku lima menit dengan maksimal lima percobaan dan jeda permintaan 60 detik. Jangan mencatat kode atau header tersebut.

### Akses sementara · PAM

Admin mengajukan satu izin untuk satu tenant aktif dengan alasan atau nomor tiket. Pilihan tindakan meliputi membaca kebijakan sesi dan SSO atau mencabut seluruh sesi staf. Pencabutan berdampak pada semua staf tenant tersebut. Owner meninjau permintaan dalam 30 menit dan menyetujui dengan OTP email atau menolak. Owner tanpa MFA email tidak bisa menyetujui. Sesi hasil pemulihan akun tidak bisa melakukan tindakan PAM.

Admin membuka kembali panel atau menekan Perbarui di sesi yang sama. Izin berlaku 5, 15 atau 30 menit sejak persetujuan, sampai dipakai sekali, dicabut, atau sesi berakhir. Owner bisa mencabut izin aktif. Admin bisa membatalkan dari sesi asal. Berakhirnya sesi atau restart proses membatalkan kemampuan memakai izin karena sesi platform tersimpan di memori. Masa berlaku diperiksa di server setiap tindakan. Panel menampilkan maksimal 200 permintaan dengan prioritas permintaan terbuka. Perubahan dicatat di events menggunakan ID permintaan. Hak permanen tiap peran tetap berlaku.

### Satu domain

Atur GEMAS_SINGLE_DOMAIN=1, GEMAS_ZONE ke hostname publik tanpa awalan admin dan GEMAS_HTTPS_PORT=443. Edge memvalidasi SNI dan Host. Jika Nginx menangani TLS di depan edge, hilangkan publikasi port host dengan override Compose `ports: !reset []` pada edge. Hubungkan Nginx saja ke jaringan ingress. Tetapkan alamat IP tetap Nginx melalui GEMAS_PROXY_IP dan timpa X-Real-IP dengan alamat klien langsung. Nginx harus memverifikasi sertifikat upstream dengan nama domain yang sama. Muat ulang edge dan Nginx ketika sertifikat diperbarui.

Gunakan / untuk halaman utama, /admin untuk operator platform, /register untuk permintaan demo atau trial, /login untuk memasukkan kode gereja, /jemaat untuk memilih portal dan /forgot-password untuk bantuan reset melalui pengelola. /g/kode/ membuka gereja langsung. Dashboard berada di /g/kode/app/dashboard. /app/dashboard tanpa kode meminta pengguna memilih gereja. Callback SSO menjadi /g/kode/api/auth/sso/callback. Sesuaikan pendaftaran penyedia sebelum mengaktifkan SSO. Domain tambahan yang diverifikasi dapat diarahkan dengan redirect HTTPS ke /g/kode/ pada proxy.

Cookie tenant memakai path /g/kode/ dan token ditandatangani dengan kunci database tenant masing-masing. Cache aplikasi memakai awalan kode gereja. Pendaftaran service worker dinonaktifkan pada mode path. Semua halaman berbagi origin sehingga pemisahan ini tidak melindungi dari skrip berbahaya pada origin tersebut. Jangan menyajikan HTML atau skrip pengguna dari domain aplikasi.

Konfigurasi OTP hanya di gateway. Mount secret otp_smtp sebagai berkas /run/secrets/otp_smtp dan sediakan variabel SMTP selain kata sandi sesuai bagian OTP. Jangan menyalin secret dari lab saat rilis biasa.

### Profil KC74 — Caddy dan Gmail

Gunakan Node 22 atau 24 dan Docker Compose yang mendukung `!override`. Pakai `platform/deploy/compose.yml` dari repo bersama `-f platform/deploy/kc74.yml` sebagai berkas kedua. Profil ini untuk stack satu domain dengan Caddy di host. Jangan menumpuknya di atas definisi relay inline lama. Pertahankan nama proyek, volume, jaringan yang diperlukan, kunci lama, dan direktori data saat memperbarui instalasi. Jangan menjalankan setup ulang.

- Tetapkan GEMAS_APP_IMAGE ke image kandidat yang memuat probe, GEMAS_SINGLE_DOMAIN=1, GEMAS_ZONE ke domain, GEMAS_HTTPS_PORT=443, GEMAS_PROXY_IP ke alamat gateway ingress yang diverifikasi dan GEMAS_OWNER_EMAIL ke pengirim Gmail. Pertahankan secret otp_smtp dalam direktori kunci privat.
- Pastikan Caddy menetapkan satu header Strict-Transport-Security pada HTTPS dan memvalidasi sertifikat upstream di 127.0.0.1:8443. Hanya aktifkan GEMAS_HSTS_AT_PROXY=1 dengan syarat itu. Profil lain tetap mengirim HSTS dari edge.
- Relay meneruskan TCP ke smtp.gmail.com port 465 dan memakai resolver 1.1.1.1 serta 8.8.8.8 untuk menghindari alias Docker lokal. Health check memeriksa TLS dan respons SMTP 220 tanpa login atau pengiriman email. Periksa status setelah 30 detik pertama, lalu setiap 5 menit. Setelah tiga kegagalan Docker menandai relay unhealthy. Uji OTP terpisah diperlukan untuk membuktikan autentikasi dan penerimaan pesan.
- Sebelum pengalihan, periksa hasil Compose, izin volume, snapshot terakhir, dan mekanisme persetujuan hash image monitor. Setelah pengalihan, cek status container, satu header HSTS, login OTP, serta dashboard tenant. Jika gagal kembalikan image, konfigurasi dan acuan monitor sebelumnya tanpa menghapus volume.
- Override npm terbatas pada glob milik workbox-build dan tar milik @tailwindcss/oxide. Evaluasi ulang ketika paket induk menerima versi aman. CI memeriksa advisory high dan critical pada pohon dependensi lengkap.

### Stabilisasi dan pemeriksaan dari luar VPS

Untuk QA satu domain yang dibuat khusus dari setup.sh pada port 11443, isi Alpha dan Beta dengan pilot.mjs --qa. Setelah itu jalankan perintah berikut dari akar repo. Gunakan proyek baru yang tidak berisi data riil. Ganti nilai project dengan nama proyek QA Anda.

```bash
project=gemas-v2-ci-0123456789
node platform/deploy/pilot-load.mjs ".gemas-saas/$project"
bash platform/deploy/qa-mail/run.sh "$project"
```

Pilot-load membaca 36 respons pada setiap tingkat konkurensi 1, 3 dan 6. Setiap respons harus mengandung total anggota sesuai tenant. P95 mencakup koneksi TLS baru setiap permintaan. Uji email harus terakhir karena mengganti password pemilik simulasi dengan nilai acak dan membatalkan sesi. Penampung SMTP hanya berada di jaringan internal Docker. Gunakan kedua file Compose ketika menghentikan stack agar mailtest juga berhenti. Jangan gunakan overlay email QA pada lingkungan nyata.

Pada Mac tepercaya, jalankan `bash platform/deploy/watch/install.sh` untuk memasang pemantauan HTTPS produksi per pengguna. LaunchAgent com.gemasv2.kc74-watch membaca /admin dan /api/identity setiap lima menit. Lihat status.json dan events.log di ~/Library/Application Support/GEMAS-KC74/watch. Notifikasi lokal setelah tiga kegagalan beruntun, pengingat setelah satu jam dan notifikasi pemulihan. Izinkan notifikasi macOS. Monitor memerlukan Mac menyala, pengguna login dan internet aktif. Gangguan internet Mac juga bisa memicu notifikasi. Untuk menghentikan pemantauan jalankan `launchctl bootout "gui/$(id -u)/com.gemasv2.kc74-watch"` dan pindahkan plist terkait dari ~/Library/LaunchAgents.
