# GEMAS v2 • Lab multitenant lokal

Gunakan data simulasi saja. Jalankan dari root repo dengan Node 24, Docker Compose dan dependensi npm terpasang.

1. Jalankan `npm run lab:db` untuk membuat secret acak dan menyalakan PostgreSQL khusus lab.
2. Jalankan `npm run lab:build` untuk membangun aplikasi pengurus dan jemaat. Ulangi sesudah mengubah frontend tenant.
3. Jalankan `npm run lab`. Buka http://admin.localhost:3195 di Chrome. Masuk sebagai `owner`. Ambil kata sandi awal dengan `grep '^LAB_ADMIN=' .gemas-local/local.env`. Gunakan nilai sesudah tanda sama dengan. Setelah pemilik mengganti kata sandi di aplikasi, nilai awal tidak berlaku lagi. Sesi Super Admin berlaku dua jam dan berakhir saat gateway dimulai ulang.
4. Tambah gereja dengan subdomain unik, misalnya `damai`. Buka http://damai.localhost:3195 dengan akun `admin` dan kata sandi sementara yang baru dibuat. Ganti kata sandi saat login pertama.
5. Untuk berhenti, tekan Ctrl+C di terminal gateway, lalu jalankan `docker compose --env-file .gemas-local/local.env -f platform/compose.yml stop`. Volume tetap tersimpan. Simpan local.env bersama cadangan privat lab karena kunci database dan JWT diturunkan dari LAB_MASTER.

## Keamanan Super Admin

Akun platform terpisah dari pengguna gereja. Halaman **Keamanan** menampilkan sesi, pengaturan 2FA dan penggantian kata sandi. Pemilik dapat menambahkan akun atau mengubah status dan peran. Semua akun platform dapat membaca data operasional lintas gereja, termasuk rincian tagihan, pengurus dan audit. Berikan akses hanya kepada tim platform. Setiap akun mengelola kata sandi, 2FA, sesi dan status baca notifikasinya sendiri.

| Peran | Izin tambahan |
|---|---|
| Pemilik (`owner`) | Semua tindakan, termasuk mengatur tim, mencabut sesi akun lain dan memulihkan database |
| Admin | Mengatur gereja, paket, penagihan, membuat backup |
| Keuangan | Memulai atau menghentikan langganan dan mencatat pembayaran |
| Auditor | Membaca data platform |

Kata sandi baru memerlukan minimal 12 karakter dan maksimal 72 byte. Pemilik membuat kata sandi awal akun baru. Sampaikan secara pribadi dan minta penerima menggantinya. Mengubah peran atau menonaktifkan akun mencabut semua sesinya. Perubahan kata sandi atau 2FA mencabut sesi lain. Sesi berada di memori gateway dengan batas dua jam sejak login dan 30 menit tanpa aktivitas. Pemeriksaan otomatis notifikasi, sumber daya dan infrastruktur tidak memperpanjang sesi. Login keenam mengakhiri sesi terlama akun yang sama. Restart mengakhiri semua sesi. Login dan permintaan perubahan keamanan membatasi kegagalan per alamat IP.

### Menyiapkan dan memulihkan 2FA

1. Di **Keamanan → Aktifkan 2FA**, konfirmasi kata sandi. Masukkan kunci secara manual di aplikasi autentikator dengan pengaturan TOTP, SHA-1, enam digit, 30 detik.
2. Masukkan kode dari aplikasi dalam lima menit. Simpan kode pemulihan yang muncul sekali di tempat aman terpisah. Kode autentikator yang sudah digunakan tidak diterima lagi. Tunggu kode berikutnya sebelum masuk.
3. Jika perangkat hilang, masukkan kode pemulihan sekali pakai pada kolom kode login. Tetap masuk, pilih **Nonaktifkan 2FA**, konfirmasi kata sandi dan segera pasang autentikator baru. Jika perangkat dan kode hilang, belum tersedia pengaturan ulang 2FA melalui dashboard.
4. Simpan cadangan konfigurasi lokal secara aman. Kunci autentikator dienkripsi dengan kunci turunan LAB_MASTER. Mengganti LAB_ADMIN di file konfigurasi tidak mengatur ulang akun yang sudah ada.

**Keamanan → Buka audit** memfilter peristiwa Platform. Catatan mencakup login, perubahan akun, 2FA, pencabutan sesi, dan permintaan tulis administratif. Riwayat lama tetap menggunakan nama pelaku sebelumnya.

Jalankan `node --test platform/security.test.mjs` di lab aktif. Tes memakai akun simulasi yang dinonaktifkan setelah pengujian. Tes ini dan `npm run lab:test` menerima GEMAS_TEST_PASSWORD untuk kata sandi pemilik yang telah diubah dan GEMAS_TEST_CODE untuk kode 2FA baru pada tiap eksekusi. Jangan menyimpan nilai ini di repositori.

## Batas isolasi

Gateway hanya mendengarkan 127.0.0.1 pada port 3195. Host admin memiliki sesi terpisah. Host lain harus cocok dengan slug terdaftar. Registry berada di gemas_v2_lab pada port lokal 55495. Setiap tenant mendapat database, role PostgreSQL, kunci JWT, direktori backup, dan proses Node dengan socket Unix sendiri. Konfigurasi worker menggunakan daftar variabel eksplisit dan tidak membaca .env proyek. OTP portal jemaat dinonaktifkan di lab. 2FA pengurus platform diatur terpisah. Proses dibuat per gereja aktif sehingga konsumsi memori naik bersama jumlah gereja.

Menonaktifkan gereja memblokir permintaan baru dan menghentikan worker termasuk cron. Data dan kunci tetap ada. Token lama yang masih berlaku dapat digunakan lagi setelah aktivasi. Saat provisioning gagal, status failed memblokir akses. Periksa log dan resource lab sebelum mencoba slug baru. Tidak ada penghapusan otomatis database yang gagal dibuat.

## Pengujian

Dengan gateway berjalan, jalankan `npm run lab:test`. Tes membuat dua gereja acak baru dan meninggalkannya nonaktif untuk inspeksi. Tes mencakup login, penggantian kata sandi, konflik slug, sektor dengan ID sama, token lintas tenant, suspend, aktivasi ulang, dan logout. Kata sandi admin gereja uji tidak disimpan untuk penggunaan manual.

Lab memakai satu akun platform, HTTP lokal dan role provisioning berhak tinggi. Jangan arahkan proxy publik ke lab. Sebelum staging, perlukan TLS, pemisahan hak provisioning, manajemen secret, pembatasan resource, pemulihan provisioning, dan pengujian backup/restore serta OTP lintas tenant. Workflow deployment lama tidak menjalankan gateway lab.

## Pendaftaran gereja

Pilih **Tambah gereja** dari Ringkasan atau Gereja. Masukkan nama dan subdomain lokal, lalu pilih paket dan sesuaikan pengecualian fitur. Mengganti paket dalam wizard menghapus pengecualian yang belum disimpan. Penagihan manual tidak menerbitkan invoice otomatis. Paket berbayar juga mendukung langganan bulanan dengan uji coba 0–90 hari. Jika memilih nol hari, invoice langsung terbit dan akses menunggu pembayaran.

Isi nama administrator dan kata sandi sementara untuk akun `admin`. Periksa ringkasan sebelum menekan **Buat gereja**. Sampaikan kredensial secara pribadi. Sistem tidak mengirim kata sandi lewat email. Aktivasi dan pendaftaran langganan berlangsung dalam satu transaksi setelah database dan akun dibuat. Jika persiapan gagal, periksa status gereja sebelum mencoba lagi.

## Paket layanan dinamis

Buka **Paket layanan → Buat paket**. Pilih kode unik permanen, nama, harga bulanan dalam rupiah, kuota jemaat dan pengurus, serta akses fitur. Harga digunakan untuk invoice berikutnya jika gereja mengikuti penagihan bulanan. Invoice yang sudah terbit mempertahankan harga saat diterbitkan.

- Starter dan Plus adalah paket awal yang dapat diubah. Keduanya dimulai dari Rp0 tanpa batas jumlah. Plus awalnya menyertakan Tautan Penting dan branding.
- **Ubah paket** berlaku untuk seluruh gereja yang memakainya. Perubahan fitur atau kuota memulai ulang worker aktif yang terdampak. Pengarsipan tidak mencabut akses pelanggan lama. Buka arsip dan hapus centang pengarsipan untuk memulihkan paket.
- Di **Gereja → Detail**, pilih paket, lihat penggunaan dan ukuran database, atur izin modul, dan tentukan tanggal akhir. Akses gateway berlaku sampai akhir hari yang dipilih dalam WIB. Tanggal kosong berarti tanpa kedaluwarsa. Kedaluwarsa memblokir permintaan baru. Proses dan pekerjaan terjadwal masih berjalan. Gunakan Nonaktifkan untuk menghentikannya.
- Jika paket mendukung branding, isi nama singkat dan unggah logo PNG maksimal 64 KiB. Logo tampil pada halaman login. Branding lama tersimpan saat paket tidak mengizinkannya.
- Izin Tautan Penting tetap membutuhkan aktivasi oleh admin gereja dan hak akses pengguna. Pembatasan menggunakan MODULES_FORCE_OFF.
- Kuota menghitung semua baris jemaat dan semua akun pengurus termasuk admin dan akun nonaktif. Kolom kosong berarti tanpa batas. Pemakaian di atas kuota setelah downgrade tidak menghapus data. Trigger PostgreSQL membatasi penambahan baru dan tetap mengizinkan pembaruan data. Restore atau impor yang melebihi kuota dibatalkan dalam transaksi.
- Tes integrasi membuat paket uji unik dan mengarsipkannya setelah selesai. Cakupan termasuk persaingan slot kuota, pemulihan gagal, downgrade, arsip, kedaluwarsa dan pengaktifan kembali.

### Manajemen fitur

Matriks di **Paket layanan** membandingkan akses tiap paket aktif. Buka **Ubah paket → Atur fitur & pratinjau**. Cari fitur, centang pilihan, lalu periksa prasyarat. Pilih **Terapkan ke formulir** dan **Simpan paket**. Paket lama mempertahankan pengaturan Tautan Penting dan branding. Fitur lain aktif secara bawaan.

Di **Gereja → Detail → Atur pengecualian & pratinjau**, pilih **Ikuti** untuk mengikuti paket, **Izinkan** atau **Batasi** untuk membuat pengecualian khusus gereja. Simpan perubahan gereja. Pengecualian bertahan saat berganti paket. Prasyarat tetap berlaku. Pratinjau menunjukkan akses gereja sebelum pemeriksaan peran pengguna, aktivasi modul lokal dan konfigurasi OTP portal.

Worker lab menolak rute yang dibatasi dengan HTTP 403 dan kode FEATURE_DISABLED. Halaman yang menggunakan sumber data bersama dapat tetap menampilkan data melalui fitur lain yang diizinkan. Menonaktifkan fitur tidak menghapus data. Ekspor pengurus mengecualikan koleksi yang dibatasi dan melewatkan bagian keuangan jika akses keuangan tidak lengkap. Backup database Super Admin tetap tersedia.

Jalankan `npm run lab:features` untuk memeriksa katalog dan prasyarat, lalu `npm run lab:test` dengan server lab aktif untuk memeriksa isolasi.

## Langganan dan tagihan

1. Tentukan harga paket di atas Rp0. Daftarkan atau aktifkan gereja dengan paket tersebut. Data lama tidak otomatis ditagih.
2. Pilih **Tagihan → Langganan per gereja → Mulai langganan**. Untuk akses tanpa batas waktu atau yang sudah berakhir, pilih uji coba sekali selama 1–90 hari (bawaan 14, termasuk hari ini). Memilih 0 hari tanpa masa akses tersisa langsung memblokir akses hingga pembayaran. Gereja dengan tanggal akhir yang belum lewat mempertahankan sisa aksesnya.
3. Periksa pengingat di tab **Tagihan**. Scheduler memeriksa saat startup dan setiap menit selama gateway berjalan. Secara bawaan invoice dibuat mulai H-7, paling banyak satu yang belum lunas per gereja. Jika gateway baru hidup setelah masa akses habis, invoice baru jatuh tempo pada hari penerbitan. Tekan **Perbarui** untuk melihat data terbaru.
4. Buka **Detail** invoice untuk mencetak atau mencatat pembayaran penuh yang telah diverifikasi secara manual. Masukkan nominal tepat dalam rupiah dan referensi transaksi unik. Tidak ada penarikan dana, integrasi bank, pengiriman pesan atau pengembalian dana otomatis. Tidak ada koreksi transaksi lunas dari UI. Gunakan data simulasi saja.
5. Perpanjangan dimulai sehari setelah akses terakhir atau pada hari pembayaran jika terlambat. Periode berakhir sehari sebelum tanggal awal ditambah satu bulan kalender menurut PostgreSQL. Pembayaran dan perubahan akses disimpan dalam transaksi yang sama. Grafik menampilkan penerimaan berdasarkan waktu pencatatan WIB selama enam bulan, bukan nilai invoice terbuka.
6. **Hentikan perpanjangan** membatalkan invoice terbuka tanpa menghapus pembayaran atau memperpendek tanggal akses. Lakukan ini sebelum mengubah paket atau tanggal akses manual. Menonaktifkan gereja menjeda penerbitan baru dan pencatatan pembayaran. Invoice terbuka tetap tersimpan.

Jalankan `npm run lab:billing` dengan PostgreSQL lab aktif. Tes menggunakan tabel sementara terpisah agar transaksi uji tidak muncul di dashboard. Tes mencakup batas H-7, harga lama, pembayaran ganda, referensi duplikat, pembatalan, keterlambatan dan total bulanan.

## Ringkasan dan operasi Super Admin

Setelah login, **Ringkasan** menampilkan kondisi gereja, paket aktif, pembayaran bulan berjalan, tagihan terbuka, dan aktivitas terbaru. Jumlah gereja termasuk data simulasi. Kartu masalah membuka daftar terkait. Tekan **Perbarui** untuk mengambil data terkini.

### Kesehatan gereja

Halaman memeriksa gereja saat dibuka dan setiap menit saat tab terlihat tanpa dialog. Gunakan **Perbarui** untuk memeriksa langsung. Filter berdasarkan nama, subdomain, tingkat keparahan atau jenis masalah. Angka pada kartu mengikuti pencarian. Klik kartu yang dipilih lagi untuk menghapus filter status.

Berikut ambang bawaan yang dapat diubah di Pengaturan platform.

- **Kritis** mencakup penyiapan gagal, aplikasi terputus, sinyal terakhir minimal 45 detik lalu, pemeriksaan database gagal, kuota penuh atau akses kedaluwarsa.
- **Perlu perhatian** mencakup pemakaian mulai 80%, akses tersisa 0–7 hari WIB, invoice terlambat, backup belum tersedia atau berusia minimal tujuh hari.
- **Sehat** berarti tidak ada kondisi di atas pada pemeriksaan terakhir. Gereja nonaktif atau sedang dibuat tidak dipantau.
- Pemeriksaan menghitung jemaat dan pengurus dari maksimal tiga database secara bersamaan. Status aplikasi memakai sinyal proses. Status backup memakai waktu pencatatan terakhir. Keduanya belum menguji login atau pemulihan. Peringatan hanya tampil di dashboard. Jalankan `node --test platform/health.test.mjs` untuk memeriksa ambang.

**Kesehatan gereja** menampilkan ukuran PostgreSQL dan jumlah koneksi tiap gereja. Memori adalah RSS proses aplikasi yang dilaporkan sekitar setiap 15 detik. Angka tersebut tidak mencakup memori PostgreSQL atau Docker. Kapasitas di ringkasan menghitung database gereja saat ini dan berkas snapshot terdaftar secara terpisah, tanpa database platform, salinan lama yang dinonaktifkan atau backup terjadwal worker.

**Audit** menyediakan pencarian subdomain, aktivitas dan pelaku, filter kegagalan, serta halaman 50 entri. Catatan mencakup login, logout, perubahan status dan paket, penagihan, backup serta pemulihan. Kegagalan login dan pemulihan dicatat. Event lama tanpa pelaku ditandai sebagai riwayat lama. Log ini belum mencatat semua permintaan yang ditolak dan belum memiliki penyimpanan eksternal yang tahan perubahan.

### Pemulihan database gereja

1. Di **Kesehatan gereja**, pilih gereja lalu **Backup → Buat backup**. Backup manual dapat dibuat saat aplikasi berjalan. PostgreSQL menggunakan pg_dump di container khusus lab agar versinya cocok. Docker Compose dan akses ke container tersebut wajib tersedia bagi gateway.
2. Di tab **Gereja**, nonaktifkan gereja yang akan dipulihkan. Tunggu worker berhenti. Di **Kesehatan gereja**, pilih backup, periksa waktu WIB, lalu ketik subdomain gereja yang sama. Pemulihan mengganti seluruh database gereja termasuk akun dan kata sandi saat backup. Paket, tagihan dan konfigurasi platform tidak diganti.
3. Gateway memeriksa identitas dan autentikasi arsip, memulihkannya ke database sementara, memeriksa admin aktif, menghapus sesi portal dan OTP serta menerapkan kuota terbaru. Gateway membuat salinan pengaman sebelum menukar nama database dalam transaksi dan membatalkan token pengurus lama.
4. Setelah berhasil, gereja tetap nonaktif. Aktifkan kembali lewat tab **Gereja**, lalu masuk ulang dan periksa data. Bila diperlukan, nonaktifkan lagi dan pilih salinan pengaman.
5. Berkas terenkripsi disimpan di `.gemas-local/snapshots`. Kunci diturunkan dari LAB_MASTER per gereja. Metadata enkripsi dan pemetaan tenant ada di PostgreSQL platform. Untuk pemulihan setelah kerusakan mesin, berkas saja tidak cukup. Pertahankan juga konfigurasi privat dan database platform. Saat restore, salinan sementara didekripsi dalam direktori privat dan dihapus setelah proses normal selesai.

Lab menyimpan database lama sebagai `retired_*` dengan koneksi dinonaktifkan. Rotasi otomatis hanya berlaku pada backup terjadwal. Belum ada salinan luar mesin atau pembersihan database lama. Sediakan ruang untuk database sementara dan salinan pengaman. Fitur ini terpisah dari ekspor JSON aplikasi gereja.

Tes `npm run lab:test` juga membuat backup, menguji penolakan lintas gereja, memulihkan data simulasi, memeriksa sesi dan audit, serta meninggalkan data uji dalam keadaan nonaktif.

## Navigasi dashboard

- Gunakan sidebar di desktop atau tombol menu di ponsel. Pencarian cepat dengan ⌘ K atau Ctrl K membuka menu atau detail gereja berdasarkan nama dan subdomain.
- Grafik pendaftaran menunjukkan jumlah kumulatif gereja yang masih tercatat, termasuk simulasi dan gereja nonaktif. Periode awal otomatis dua jam bila ada pendaftaran baru dalam rentang tersebut, atau 30 hari jika tidak. Tanggal mengikuti WIB. Grafik penerimaan mengambil pembayaran yang tercatat dalam enam bulan terakhir.
- Arahkan penunjuk ke grafik, sentuh titik, atau gunakan Tab lalu tombol panah untuk melihat nilai. Klik legenda status untuk membuka daftar yang terfilter. Daftar gereja ditampilkan per 10 baris.
- Tombol lonceng memperbarui ringkasan dan membuka bagian Perlu perhatian. Setiap baris membuka daftar terkait.
- Ikon disajikan dari sprite lokal berbasis Lucide. Lisensi tersedia di platform/ui/lucide-license.txt. Aset dashboard dilayani langsung dari platform/ui.

## Detail gereja 360°

Buka **Gereja → Detail** atau cari nama gereja lewat pencarian global. Ringkasan menampilkan paket tersimpan, status akses, pemakaian kuota, jumlah fitur, tagihan terbuka dan backup terakhir. Buka kembali detail untuk memperbarui informasi.

- **Pengurus** menampilkan daftar baca saja. Cari berdasarkan nama, username atau peran. Daftar tidak menyertakan kredensial.
- **Paket & fitur** mengatur paket, masa akses manual, pengecualian dan branding. Simpan perubahan sebelum bertransaksi di tab Tagihan.
- **Tagihan** menampilkan invoice gereja, pencatatan pembayaran dan kendali langganan. Langganan otomatis memerlukan paket berbayar.
- **Backup** menampilkan waktu, jenis dan ukuran salinan. Pilih **Kelola backup** untuk membuat atau memulihkan salinan. Pemulihan membutuhkan gereja nonaktif.
- **Aktivitas** menampilkan maksimal 50 peristiwa platform terbaru untuk gereja ini. Gunakan Audit untuk menelusuri riwayat lebih lama.

## Pusat notifikasi

Klik lonceng atau **Operasional → Pusat notifikasi**. Angka di lonceng menghitung peringatan aktif yang belum dibaca. Status baca tersimpan per akun Super Admin. **Tandai halaman ini dibaca** hanya mengubah 15 item atau kurang yang ditampilkan setelah pencarian dan filter. Membaca tidak menutup masalah.

Server lab memeriksa setiap menit selama berjalan. Buka pusat notifikasi atau tekan **Perbarui** untuk pemeriksaan langsung. Halaman aktif memperbarui tampilan setiap menit saat tidak ada dialog. Peringatan tersedia di aplikasi saja.

- Sumber meliputi sinyal aplikasi, database, kuota per jenis, masa akses, trial, invoice, usia backup dan kegagalan proses backup atau pemulihan. Gunakan tombol di baris notifikasi untuk membuka tab terkait di Detail 360°.
- Satu kondisi aktif memakai satu entri. Kuota penuh atau perubahan fase jatuh tempo membuat entri baru. Kondisi yang hilang dari pemeriksaan berikutnya berpindah ke riwayat. Filter Selesai menampilkan 100 entri terakhir.
- Kegagalan proses backup atau pemulihan sejak versi ini tetap aktif hingga operasi sejenis berhasil. Penolakan validasi dan kejadian lama tanpa klasifikasi tetap tersedia di Audit.
- Uji logika dengan `node --test platform/notifications.test.mjs platform/health.test.mjs`. Uji sesi, status baca dan penyelesaian invoice dengan `npm run lab:test`.

## Analitik SaaS

Buka **Analitik SaaS** untuk melihat ringkasan posisi hari ini dan tren 3, 6 atau 12 bulan termasuk bulan berjalan. Periode memakai WIB. Pilih metrik dan tekan batang grafik untuk melihat nilai tepat. **Ekspor CSV** memuat posisi hari ini, data bulanan periode terpilih dan kontribusi paket. Semua peran platform memiliki akses baca ke laporan agregat ini. Data lab termasuk simulasi.

- MRR menjumlahkan nilai invoice bulanan lunas yang mencakup hari ini untuk gereja aktif dengan perpanjangan aktif dan akses berlaku. ARR adalah MRR dikali 12. Rata-rata per pelanggan memakai jumlah langganan yang masuk ke MRR.
- Penerimaan mengikuti tanggal pembayaran. Kontribusi paket dikelompokkan berdasarkan nama saat penerbitan invoice. Paket berbeda yang memakai nama sama akan tergabung.
- Pendaftaran menghitung gereja aktif dan nonaktif berdasarkan tanggal pembuatan. Jumlah pelanggan berbayar historis mengikuti cakupan invoice pada akhir bulan, termasuk sisa periode lunas ketika perpanjangan berhenti. Perubahan status operasional historis tidak direkonstruksi.
- Pertumbuhan bersih adalah selisih pelanggan berbayar di akhir dan awal rentang. Churn bulanan tertimbang membagi total kehilangan pelanggan dengan jumlah pelanggan awal seluruh bulan. Gereja yang kembali dihitung sebagai masuk. Perubahan di antara dua titik akhir bulan tidak tercatat jika status pada kedua titik sama.
- Konversi trial mengikuti bulan berakhirnya trial. Pembilang menghitung gereja dengan periode layanan lunas yang sudah dimulai setelah trial selesai. Pembayaran berikutnya dapat memperbarui angka historis.

Uji rumus dengan `node --test platform/analytics.test.mjs` dan integrasi PostgreSQL dengan `npm run lab:billing`.

## Pengaturan platform

Masuk sebagai Pemilik. Di **Pengaturan platform**, tinjau daftar perubahan, konfirmasikan kata sandi lalu simpan. **Gunakan nilai awal** mengisi seluruh tab dengan nilai awal tanpa menyimpan. **Muat ulang** mengambil versi terbaru. Penyimpanan dari versi lama ditolak. Audit mencatat pelaku, versi dan nama kolom yang diubah. Konfigurasi disimpan di database platform lab.

- **Identitas & sistem** mengatur nama Super Admin dan email bantuan yang terlihat di login. Jeda pendaftaran hanya menghentikan pembuatan gereja baru.
- **Trial & tagihan** mengatur lama trial bawaan dan maksimum (0–90 hari), serta awal penerbitan invoice (0–28 hari sebelum akhir akses). Nilai awal 14, 90 dan 7 hari. Trial yang sudah berjalan dan invoice yang telah terbit tidak diubah. Perubahan jendela penerbitan berlaku pada pemeriksaan berikutnya untuk semua langganan bulanan.
- **Peringatan** mengatur ambang kuota (1–100%), sisa akses (0–90 hari), usia backup (1–365 hari) dan sinyal aplikasi (30–600 detik).
- **Email lab** membuat pesan uji dari identitas tersimpan. Pratinjau bawaan tidak menghubungi SMTP. Mode Mailpit hanya menggunakan 127.0.0.1 pada port 11025. Tidak ada pengiriman otomatis atau SMTP eksternal.

Untuk menjalankan kotak masuk uji opsional, gunakan `docker compose --env-file .gemas-local/local.env -f platform/compose.yml --profile mail up -d mailpit`. Pilih Mailpit, simpan, lalu klik **Uji konfigurasi tersimpan**. Buka http://127.0.0.1:18025 untuk memeriksa pesan.

Tes validasi dengan `node --test platform/config.test.mjs`. Tes `npm run lab:billing` memakai tabel sementara untuk memeriksa versi konfigurasi, ambang invoice dan batas trial.

## Domain khusus dan white label

**Paket layanan → Ubah paket → Atur fitur & pratinjau** menyediakan dua izin terpisah pada bagian Administrasi. Domain khusus nonaktif secara bawaan. White label mengikuti izin branding yang sudah ada. Pengecualian per gereja tersedia di **Gereja → Detail → Paket & fitur**.

1. Aktifkan izin yang diperlukan. Masukkan nama host tanpa protokol, port, atau path. Misalnya, masukkan `portal.damai.localhost` untuk membuka http://portal.damai.localhost:3195 di Chrome. Alamat utama `damai.localhost:3195` tetap tersedia untuk gereja dengan slug damai.
2. Isi nama aplikasi hingga 24 karakter dan pesan sambutan hingga 80 karakter. Pilih warna gelap agar teks putih terbaca. Logo PNG (maksimal 64 KiB, dimensi hingga 4096 × 4096) dipakai juga sebagai favicon dan ikon manifest. Gunakan gambar persegi. Periksa pratinjau lalu simpan. Tunggu aplikasi dimulai ulang dan muat ulang halaman pengurus atau jemaat.
3. Buka tautan alias di Ringkasan gereja. Setiap alamat memiliki penyimpanan browser terpisah. Gereja yang dinonaktifkan atau kedaluwarsa tidak dapat diakses lewat alias. Pencabutan izin menyimpan konfigurasi lama tetapi menonaktifkan penerapannya. Mengosongkan kolom domain melepas alias. Host tersebut tetap dicadangkan untuk gereja asal.
4. Host satu label sebelum `.localhost` dicadangkan untuk alamat utama. Lab menerima alias bertingkat berakhiran `.localhost` dan nama berakhiran `.test`. Untuk nama domain sendiri yang telah diverifikasi secara terpisah, pemilik lab dapat mengisi `LAB_CUSTOM_DOMAINS` di `.gemas-local/local.env` dengan daftar host lengkap dipisahkan koma, lalu memulai ulang gateway. Nama di luar `.localhost` memerlukan pemetaan lokal ke 127.0.0.1 untuk uji browser. Jangan memetakan layanan produksi.

Gateway tetap lokal di 127.0.0.1 port 3195. Pendaftaran ini tidak mengubah DNS publik, memverifikasi kepemilikan domain publik, atau menerbitkan sertifikat TLS. Pengujian memakai alias lokal dan tidak memerlukan akses ke deployment lain.

## Portal layanan mandiri gereja

Masuk ke aplikasi pengurus gereja sebagai **Admin**. Selesaikan penggantian kata sandi awal, lalu buka **Admin Sistem → Paket & Tagihan**. Menu ini tersedia untuk gereja aktif yang masih memiliki akses di lab. Jika akses sudah kedaluwarsa atau gereja dinonaktifkan, hubungi pengelola platform. Akun jemaat dan pengurus tanpa peran Admin tidak dapat membuka portal ini.

- Ringkasan menampilkan masa akses, paket, fitur yang diizinkan dan penggunaan kuota. Buka invoice untuk memeriksa tanggal, nominal, referensi pembayaran dan periode layanan. Filter **Riwayat pembayaran** menampilkan invoice lunas.
- **Ajukan upgrade** menampilkan paket nonarsip dengan harga bulanan lebih tinggi. Tinjau perubahan kuota, selisih harga dan perubahan fitur termasuk pengecualian gereja. Pengajuan tidak langsung memindahkan paket. Satu gereja bisa memiliki satu permintaan tertunda. Admin gereja dapat membatalkannya sebelum keputusan. Tiga puluh pengajuan terakhir dan tanggapan pengelola ditampilkan di portal.
- Pada Super Admin, buka **Tagihan → Pengajuan upgrade** atau ikuti pemberitahuan di **Pusat notifikasi**. Pemilik dan Admin platform dapat menyetujui atau menolak dan memberikan tanggapan. Keuangan dan Auditor dapat melihat antrean. Jika harga atau isi penawaran berubah, tolak permintaan lama dan minta pengajuan baru.
- Persetujuan mengganti paket saat itu juga dan memulai ulang aplikasi gereja. Pengecualian fitur, masa akses, status langganan dan invoice lama tetap berlaku. Tidak ada prorata, pembayaran otomatis atau aktivasi langganan baru. Untuk pelanggan bulanan, harga baru berlaku mulai invoice berikutnya yang belum diterbitkan. Untuk pelanggan manual, kelola penagihan secara terpisah. Tekan **Perbarui** setelah keputusan.
- Permintaan memakai sesi aplikasi pengurus. Gateway menentukan gereja dari proses yang terdaftar dan hanya mengirim data gereja terkait. Perubahan tercatat di Audit. Tes integrasi memakai `npm run lab:test`, `npm run lab:billing` dan `node --test platform/security.test.mjs`.

### Pembayaran langganan di lab GEMAS v2

Mode bawaan `local` tidak menghubungi penyedia pembayaran. Di **Paket & Tagihan**, admin gereja memilih **Mulai simulasi pembayaran** pada invoice terbuka. Di **Super Admin → Tagihan → Detail**, Pemilik atau Keuangan dapat memulai checkout, menyimulasikan kegagalan atau mengonfirmasi simulasi lunas. Simulasi lunas memperpanjang akses dan masuk ke laporan pendapatan lab. Gunakan data uji.

Untuk menguji [Midtrans Snap](https://docs.midtrans.com/docs/snap-snap-integration-guide), selesaikan checkout yang aktif sebelum berganti mode. Isi dua variabel di `.gemas-local/local.env` dengan Server Key khusus akun sandbox GEMAS v2 dan jalankan ulang `npm run lab`. Jangan simpan kunci di frontend atau Git.

```dotenv
LAB_PAYMENT_MODE=midtrans-sandbox
LAB_MIDTRANS_SERVER_KEY=<server-key-sandbox>
```

1. Pilih **Bayar via Midtrans Sandbox** lalu buka tautan pembayaran. Pemilik atau Keuangan juga dapat membuat checkout lewat detail invoice jika akses gereja sudah kedaluwarsa. Server mengirim ID pesanan acak dan nominal invoice dalam IDR.
2. Setelah transaksi uji, pilih **Cek status pembayaran** atau **Perbarui** setelah pemeriksaan otomatis. Server memeriksa hingga 20 pesanan per putaran setiap menit selama lab berjalan dan gereja aktif. Status diambil melalui [API status transaksi](https://docs.midtrans.com/reference/get-transaction-status). Halaman kembali dari checkout tidak mengubah akses.
3. Sistem menunggu settlement dengan kode 200, ID transaksi, pesanan, nominal dan mata uang yang sesuai serta status fraud accept jika tersedia. Pembayaran dan perpanjangan hanya dicatat sekali. Status capture masih menunggu settlement.
4. Checkout aktif mengunci pembayaran manual dan penghentian langganan. Gunakan kembali tautan untuk pesanan yang sama. Jika status belum tersedia (404), tagihan tetap menunggu tanpa batas waktu otomatis. Periksa dashboard merchant apabila tautan kedaluwarsa dan status tetap belum tersedia. Setelah gagal, checkout baru dapat dibuat.

Integrasi ini hanya untuk lab. Belum ada webhook, debit otomatis, pengembalian dana otomatis atau mode produksi.

### Siklus langganan dan pengingat otomatis

Pemilik mengatur masa tenggang 0–14 hari di konfigurasi platform. Nilai awal 3 hari. Saat invoice perpanjangan terbit, sistem menyimpan batas tenggang jika tanggal akhir akses sama dengan akhir periode yang pernah dilunasi. Perubahan kebijakan berlaku untuk invoice baru. Trial, pembayaran pertama, akses manual, dan invoice lama tidak mendapat tambahan waktu otomatis.

Tanggal menggunakan WIB. Contohnya, periode berbayar hingga 10 Januari dengan tenggang 3 hari mengizinkan akses hingga akhir 13 Januari. Mulai 14 Januari gateway memblokir akses. Status operasional gereja tetap terpisah. Pembayaran yang sah memulihkan akses melalui tanggal baru tanpa mengaktifkan gereja yang dinonaktifkan manual. Pembayaran setelah periode berbayar habis memulai periode baru pada hari pembayaran. Penghentian perpanjangan mengakhiri tenggang dan mempertahankan sisa periode berbayar.

- Buka **Tagihan** untuk melihat jumlah akses dibatasi, masa tenggang dan checkout tertunda. **Detail** menyediakan PDF, teks WhatsApp yang bisa disalin, riwayat pengingat dan transaksi beserta referensi gateway. Gunakan referensi untuk mencocokkan pembayaran dengan dashboard merchant. Riwayat upaya lengkap tersedia dari daftar invoice utama.
- Scheduler memeriksa setiap menit dan membuat satu entri per tahap yang tercapai untuk tiap invoice. Tahap meliputi penerbitan, H−3, H−1, jatuh tempo, tenggang, pembatasan akses, dan pembayaran. Jika tahap bersamaan atau lab sempat mati, sistem mengambil tahap terkini. Pengingat yang telah tergantikan dilewati.
- Pengiriman menggunakan pengaturan email platform. Mode preview hanya membuat pratinjau lokal. Mailpit menampung email untuk penerima internal platform di 127.0.0.1 port 11025. Antrean memproses maksimal 20 per putaran dengan tiga percobaan berjarak 10 menit jika transport gagal. Periksa status di riwayat invoice. Tidak ada pengiriman eksternal atau penarikan dana otomatis.

### Pusat komunikasi

Pemilik membuka **Super Admin → Pusat komunikasi** untuk membuat templat, memilih satu gereja atau semua gereja aktif, meninjau personalisasi, lalu mengantrekan pesan. Variabel `{gereja}`, `{kode}` dan `{paket}` menggunakan nilai saat penjadwalan. Judul menjadi kunci templat. Jadwal memakai WIB. Kosongkan untuk segera memproses. Riwayat menampilkan 50 pengiriman terakhir beserta hasil tiap gereja. Pembatalan hanya berlaku pada penerima yang masih menunggu.

Admin gereja membuka **Paket & Tagihan → Pesan platform → Preferensi komunikasi gereja**. Portal aktif secara bawaan dan menampilkan 30 pesan terbaru. Matikan pilihan portal atau kosongkan kontak uji untuk berhenti menerima pengumuman baru pada kanal terkait. Preferensi ini tidak mengubah pengingat tagihan internal platform. Akses dan preferensi diperiksa ulang ketika antrean diproses.

- **Email** menerima alamat berakhiran .test. Ikuti pengaturan email platform untuk pratinjau atau SMTP Mailpit lokal.
- **WhatsApp** menerima nomor uji internasional. Bawaan hanya pratinjau. Untuk menghubungkan simulator lokal, setel `LAB_WHATSAPP_MODE=local` di `.gemas-local/local.env` lalu mulai ulang lab. Sediakan penerima HTTP lokal di `127.0.0.1:11026/messages` yang menerima POST JSON dengan kolom id, to dan text. Gunakan header Idempotency-Key untuk mencegah duplikasi saat percobaan ulang. Respons 2xx berarti simulator menerima permintaan. Tidak ada koneksi langsung ke Meta.
- Setiap 15 detik pekerja mengambil hingga 20 tujuan. Gangguan transport dicoba ulang setelah dua menit hingga tiga percobaan. Pekerjaan yang terputus dapat diproses kembali setelah sepuluh menit. Email dapat terduplikasi bila proses berhenti setelah SMTP menerima pesan sebelum hasil tersimpan. Status pratinjau tidak berarti pesan dikirim.

### Meja bantuan

- Di **Paket & Tagihan → Bantuan & tiket**, Admin gereja dengan akses portal aktif dapat membaca FAQ, membuat tiket, memeriksa percakapan dan membalas. Seluruh admin dalam gereja yang sama berbagi tiket. Identitas gereja berasal dari proses tenant.
- Di **Super Admin → Meja bantuan**, Pemilik dan Admin platform dapat mencari tiket, menugaskan petugas aktif dari kedua peran itu, membalas, menyelesaikan dan membuka kembali tiket. Penugasan menunjukkan penanggung jawab. Semua petugas yang berwenang tetap bisa membantu. Keuangan dan Auditor tidak mendapat akses.
- SLA respons pertama dihitung sejak pembuatan dalam jam kalender, termasuk akhir pekan. Kritis 1 jam, Tinggi 4 jam dan Normal 24 jam. Balasan pertama petugas menghentikan hitungan. Penugasan dan pembukaan kembali tidak memulai ulang SLA. Gunakan **Perbarui tiket** untuk melihat status terbaru. Belum ada eskalasi otomatis.
- Setelah petugas menjawab dan menyelesaikan tiket, gereja dapat membuka kembali atau memberi nilai 1–5 sekali untuk menutup tiket. Statistik kepuasan memakai rata-rata seluruh tiket bernilai. Rerata respons memakai tiket yang sudah dijawab.
- **Basis pengetahuan** menerbitkan FAQ ke semua gereja. Pilih judul yang sudah ada untuk memperbarui jawabannya. Jangan masukkan data pribadi, isi tiket atau kredensial ke FAQ.
- Jalankan `node --test platform/support.test.mjs` dengan PostgreSQL lab aktif untuk menguji alur dan isolasi menggunakan tabel sementara.

### Pusat backup dan pemulihan

Buka **Super Admin → Backup & pemulihan**. Pemilik dan Admin platform dapat memantau kapasitas disk, membuat backup manual dan memverifikasi file. Pemilik mengatur jadwal, menjalankan simulasi serta memulihkan database. Status disk adalah kapasitas volume penyimpanan file, bukan kapasitas volume PostgreSQL di Docker.

1. Di **Atur jadwal**, pilih jam harian dalam WIB serta jumlah salinan otomatis yang dipertahankan (2–90). Jadwal awal nonaktif. Usulan awal pukul 02.00 dan 7 salinan. Simpan untuk mengaktifkan. Gateway memeriksa jadwal saat mulai dan setiap menit. Gereja nonaktif dilewati. Setelah layanan kembali berjalan, jadwal yang terlewat dijalankan sekali. Kegagalan dicoba ulang satu jam kemudian.
2. **Jalankan sekarang** menjalankan jadwal beserta retensi. Setelah verifikasi salinan baru berhasil, sistem menghapus file dan entri backup otomatis terverifikasi di luar batas, kecuali salinan otomatis valid yang paling baru diuji pulih. Backup manual, pengaman, belum terverifikasi dan gagal verifikasi dikecualikan. Jumlah file dapat melebihi batas.
3. **Kelola backup → Verifikasi** membaca seluruh file dan memeriksa autentikasi AES-GCM. **Simulasi** juga mengimpor data ke database sementara, memeriksa keberadaan Admin aktif, membersihkan sesi pada salinan dan menerapkan batas paket. Database sementara dihapus tanpa mengganti database aktif. Verifikasi file saja tidak menjamin data dapat dipulihkan.
4. Untuk pemulihan nyata di lab, nonaktifkan gereja, pilih **Pulihkan** dan konfirmasikan subdomain. Sistem membuat salinan pengaman, mengganti database dan membatalkan sesi. Gereja tetap nonaktif sampai diaktifkan kembali. Lihat **Audit** dan **Pusat notifikasi** untuk riwayat serta kegagalan.
5. Simpan registry, konfigurasi dan kunci lab secara aman bersama strategi cadangan terpisah. Backup tenant hanya berisi database gereja. Tagihan, konfigurasi platform, metadata enkripsi dan tiket dukungan berada di registry. Kehilangan disk atau kunci tidak dapat dipulihkan hanya dari salinan lokal ini. Setelah penghentian paksa, periksa sisa file sementara dan database staging sebelum memulai pemulihan baru.

### Infrastruktur dan pemantauan sistem

**Super Admin → Infrastruktur** tersedia bagi Pemilik dan Admin. Pengambilan sampel berjalan setiap 10 detik selama gateway hidup. Dashboard memperbarui data saat tab terlihat. Tren menyimpan 90 sampel terakhir dalam memori gateway, sekitar 15 menit. Jika pembaruan gagal, lihat waktu sampel terakhir sebelum mengambil keputusan.

- CPU dan RAM mencerminkan mesin host yang menjalankan gateway. RAM terpakai dihitung dari total dikurangi memori bebas menurut OS dan dapat mencakup cache. Disk mengacu pada volume lokal .gemas-local. CPU proses gereja diukur tiap 15 detik terhadap satu inti dan dapat melebihi 100%. RAM proses menggunakan RSS.
- PostgreSQL menampilkan koneksi klien pada klaster lab, koneksi aktif, waktu kueri pemantauan dari gateway dan laju transaksi gabungan registry serta database gereja. Persentase cache hit dan jumlah deadlock per database menggunakan statistik kumulatif PostgreSQL.
- Metrik API memakai jendela lima menit. Durasi meliputi waktu sampai respons ditutup. Rasio kesalahan menggunakan respons 5xx dibagi semua permintaan API yang selesai atau terputus, selain pemantauan itu sendiri. Status 499 menunjukkan koneksi terputus. Log menyimpan maksimal 100 permintaan lambat atau bermasalah dalam memori tanpa URL atau isi permintaan. Gunakan **Lihat log operasi gagal** untuk membuka Audit.
- Peringatan muncul pada CPU atau RAM mulai 90%, disk atau koneksi mulai 85%, database tenant aktif hilang, atau sinyal proses melewati batas konfigurasi platform. Ambang API adalah rasio 5xx mulai 5% atau waktu rata-rata minimal satu detik dengan sedikitnya 20 permintaan.
- Riwayat di registry mencatat pembukaan dan pemulihan insiden. Dashboard menampilkan hingga 100 catatan dengan prioritas insiden aktif. Jika gateway atau registry mati sepenuhnya, diperlukan pemantau eksternal untuk mendeteksi gangguan tersebut. Tidak ada pengiriman telemetri ke layanan luar.

### Audit dan tata kelola data

Pemilik platform membuka **Super Admin → Tata kelola data** untuk melihat cakupan 2FA akun platform aktif, kegagalan operasi 24 jam terakhir, status permintaan, izin metadata, verifikasi backup dan simulasi pemulihan. Ini merupakan pemeriksaan kontrol internal. Tidak ada penilaian atau sertifikasi hukum otomatis.

1. **Admin gereja** memilih **Paket & Tagihan → Privasi & data gereja → Kelola privasi**. Izin berbagi metadata audit awalnya nonaktif. Izin berlaku untuk gereja tersebut dan dapat dicabut. File yang sudah diunduh atau tampilan yang sudah dibuka tidak ditarik kembali.
2. **Pemilik** dapat memilih aktivitas platform atau satu gereja aktif yang memberi izin. Server memeriksa izin saat membaca data gereja dan sebelum mengembalikan hasil. Laporan aktivitas gereja mengambil waktu pencatatan di penyimpanan, area, kategori tindakan dan tingkat sensitivitas dari activityLogs dan audit_logs. Nama, alamat IP, isi data, dan rincian perubahan tidak ikut diambil. Aksi di luar daftar dikenali sebagai Operasi modul. Catatan platform berasal dari events dan terpisah dari izin audit gereja.
3. Pilih periode 7, 30 atau 90 hari. Filter membatasi hasil ke kegagalan platform atau aktivitas gereja sensitif dan kritis. Tampilan, PDF, dan Excel masing-masing menjalankan kueri baru, maksimal 200 catatan terkini. Pembacaan dan pembuatan laporan dicatat di audit.
4. Admin gereja dapat meminta ekspor atau penghapusan kontak komunikasi, tiket bantuan atau data gereja. Permintaan baru dapat dibatalkan sebelum peninjauan. Pemilik memeriksa kewenangan dan lingkup terlebih dahulu. Keputusan akhir memerlukan tanggapan. Pelaksanaan ekspor, penyerahan file dan penghapusan dilakukan terpisah. Menandai selesai hanya mencatat hasil. Jangan masukkan data pribadi atau kredensial ke tanggapan.
5. Teks tanggapan terakhir dibersihkan saat startup dan setiap jam setelah kasus ditutup lebih lama dari masa retensi. Bawaan 180 hari, dapat diatur 30–730 hari. Mengurangi masa retensi juga memengaruhi kasus lama. Kebijakan tidak membersihkan status, audit, backup, atau data sumber tenant.

Uji retensi dan format laporan dengan `node --test platform/governance.test.mjs`. Uji akses lintas gereja melalui `npm run lab:test` dan akses per peran dengan `node --test platform/security.test.mjs`.

### Pemeriksaan kesiapan rilis

Pemilik membuka **Keamanan → Kesiapan produksi SaaS** atau menjalankan `npm run lab:ready` setelah registry diinisialisasi. Kode keluar 0 berarti seluruh pemeriksaan lulus, 1 berarti pemeriksaan tidak dapat diselesaikan, dan 2 berarti rilis masih ditahan. Pemeriksaan ini tidak mengaktifkan layanan publik, mengubah 2FA, atau mengubah hak PostgreSQL.

- Periksa identitas registry lab, izin direktori 700 dan file 600, serta kunci berbeda. Master dan password database memakai 64 karakter heksadesimal. Jangan membuat ulang file konfigurasi instalasi yang sudah memiliki data. Pulihkan kunci asli dari penyimpanan rahasia bila diperlukan.
- Pemeriksaan izin memeriksa pemilik database, peran berprivilege, dan hak CONNECT ke registry serta database gereja lain untuk tenant aktif dan nonaktif. Tetap jalankan `npm run lab:test` untuk pemeriksaan perilaku aplikasi dan `node --test platform/security.test.mjs` untuk peran dan sesi. Uji tersebut meninggalkan data simulasi nonaktif.
- Estimasi koneksi menghitung 10 slot registry dan empat slot pool per proses gereja aktif. Batas perencanaan 80% menyediakan ruang untuk koneksi sementara. Angka ini bukan pengukuran beban puncak.
- `npm run lab:load` menguji GET identitas publik lokal dengan satu pemanasan dan tiga putaran masing-masing 60 permintaan, paralelisme 1, 3 dan 6. Gunakan lingkungan staging khusus dengan data sintetis untuk beban penulisan, pekerjaan latar belakang dan pemulihan serentak sebelum memperkirakan kapasitas riil.
- `node --test platform/hardening.test.mjs` menguji kebijakan sesi, konfigurasi privat dan penolakan startup produksi tanpa database. CI juga menolak error tipe baru terhadap baseline.
- Untuk menguji image satu gereja, jalankan `docker build -t gemas-v2-readiness:local .` kemudian `bash platform/image-smoke.sh` dengan image postgres:16-alpine tersedia lokal. Skrip membuat proyek terpisah, PostgreSQL sementara, jaringan internal dan tidak menerbitkan port. Pembersihan hanya mencakup proyek uji tersebut. Bundle server untuk npm start kini berada di build-server, di luar dist.

**Batas rilis multitenant.** Rancangan lab mengunci tiga kontrol arsitektur pada status tertahan. Implementasikan dan uji terminasi TLS beserta cookie Secure, pemulihan registry dan kunci di luar host, serta deployment gateway dan worker terisolasi sebelum mengganti status tetap tersebut dengan bukti otomatis. Pisahkan akun provisioning dari runtime. Lengkapi 2FA untuk setiap akun aktif dan simpan kode pemulihan secara terpisah. Jangan mengarahkan proxy publik ke gateway lab. Workflow staging aplikasi satu gereja tetap terpisah dari pemeriksaan ini.

Untuk arsitektur Docker SaaS yang terpisah dari lab, lihat [panduan deployment multitenant](deploy/README.md).
