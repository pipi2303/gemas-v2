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

Kata sandi baru memerlukan minimal 12 karakter dan maksimal 72 byte. Pemilik membuat kata sandi awal akun baru. Sampaikan secara pribadi dan minta penerima menggantinya. Mengubah peran atau menonaktifkan akun mencabut semua sesinya. Perubahan kata sandi atau 2FA mencabut sesi lain. Sesi berada di memori gateway dan berlaku dua jam sejak login. Restart mengakhiri semua sesi. Login dan permintaan perubahan keamanan membatasi kegagalan per alamat IP.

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
3. Periksa pengingat di tab **Tagihan**. Scheduler memeriksa saat startup dan setiap menit selama gateway berjalan. Invoice dibuat mulai H-7, paling banyak satu yang belum lunas per gereja. Jika gateway baru hidup setelah masa akses habis, invoice baru jatuh tempo pada hari penerbitan. Tekan **Perbarui** untuk melihat data terbaru.
4. Buka **Detail** invoice untuk mencetak atau mencatat pembayaran penuh yang telah diverifikasi secara manual. Masukkan nominal tepat dalam rupiah dan referensi transaksi unik. Tidak ada penarikan dana, integrasi bank, pengiriman pesan atau pengembalian dana otomatis. Tidak ada koreksi transaksi lunas dari UI. Gunakan data simulasi saja.
5. Perpanjangan dimulai sehari setelah akses terakhir atau pada hari pembayaran jika terlambat. Periode berakhir sehari sebelum tanggal awal ditambah satu bulan kalender menurut PostgreSQL. Pembayaran dan perubahan akses disimpan dalam transaksi yang sama. Grafik menampilkan penerimaan berdasarkan waktu pencatatan WIB selama enam bulan, bukan nilai invoice terbuka.
6. **Hentikan perpanjangan** membatalkan invoice terbuka tanpa menghapus pembayaran atau memperpendek tanggal akses. Lakukan ini sebelum mengubah paket atau tanggal akses manual. Menonaktifkan gereja menjeda penerbitan baru dan pencatatan pembayaran. Invoice terbuka tetap tersimpan.

Jalankan `npm run lab:billing` dengan PostgreSQL lab aktif. Tes menggunakan tabel sementara terpisah agar transaksi uji tidak muncul di dashboard. Tes mencakup batas H-7, harga lama, pembayaran ganda, referensi duplikat, pembatalan, keterlambatan dan total bulanan.

## Ringkasan dan operasi Super Admin

Setelah login, **Ringkasan** menampilkan kondisi gereja, paket aktif, pembayaran bulan berjalan, tagihan terbuka, dan aktivitas terbaru. Jumlah gereja termasuk data simulasi. Kartu masalah membuka daftar terkait. Tekan **Perbarui** untuk mengambil data terkini.

### Kesehatan gereja

Halaman memeriksa gereja saat dibuka dan setiap menit saat tab terlihat tanpa dialog. Gunakan **Perbarui** untuk memeriksa langsung. Filter berdasarkan nama, subdomain, tingkat keparahan atau jenis masalah. Angka pada kartu mengikuti pencarian. Klik kartu yang dipilih lagi untuk menghapus filter status.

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

Lab menyimpan database lama sebagai `retired_*` dengan koneksi dinonaktifkan. Belum ada rotasi otomatis, salinan luar mesin, atau pembersihan database lama. Sediakan ruang untuk database sementara dan salinan pengaman. Fitur ini terpisah dari ekspor JSON aplikasi gereja.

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
