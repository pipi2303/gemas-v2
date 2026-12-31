# Gereja pertama di GEMAS v2

Gunakan panduan ini untuk pilot terbatas. Biarkan harga publik kosong. Jangan mengubah harga, membuka pendaftaran umum atau mengaktifkan pembayaran untuk menjalankan panduan ini.

## Sebelum undangan

- [ ] Catat nama gereja, kode URL yang disepakati, penanggung jawab, kontak admin, paket, tujuan pilot, persetujuan pengurus dan tanggal evaluasi. Simpan data kontak di CRM. Jangan menyalinnya ke Git.
- [ ] Cocokkan fitur dan kuota dengan kebutuhan pengurus. Konfirmasi durasi trial yang tampil di halaman pendaftaran dan tanggal akhir bersama pengurus.
- [ ] Jelaskan bahwa backup platform terjadwal bulanan dengan retensi tiga bulan. Perubahan sejak backup terakhir berisiko hilang. Konfirmasi rencana pemulihan sebelum menerima data nyata.
- [ ] Jika trial dinonaktifkan atau belum disetujui, gunakan demo sintetis. Jangan mengubah konfigurasi global untuk satu gereja.

## Aktivasi

1. Gunakan halaman Jelajah melalui tautan kampanye aktif yang disetujui. Minta pengurus memilih Trial, paket dan menyatakan persetujuan.
2. Di Super Admin, buka **Marketing & Growth** → **Permintaan demo & trial**. Pastikan hanya ada satu permintaan untuk kontak dan gereja tersebut. Konfirmasi identitas melalui kontak yang telah dikenal.
3. Pilih **Buat undangan**. Tautan berlaku 24 jam dan hanya bisa digunakan sekali. Kirim secara privat setelah mendapat persetujuan. Jika penerima salah, cabut undangan dan periksa riwayat aktivasi. Pembuatan ulang membatalkan tautan lama.
4. Pengurus menentukan kode gereja dan membuat sandi unik minimal delapan karakter. Jangan meminta sandi, OTP atau tangkapan layar tautan. Buka URL gereja yang dihasilkan dan masuk sebagai admin. Ikuti permintaan penggantian sandi saat pertama masuk dan simpan sandi baru di pengelola sandi.
5. Verifikasi nama gereja, paket dan tanggal akhir. Aktifkan OTP admin gereja dan uji masuk ulang. OTP Super Admin tetap wajib. Hentikan proses bila ada data milik gereja lain.

## Sesi pendampingan pertama

- [ ] Mulai dengan data sintetis. Siapkan sektor, keluarga dan anggota. Cocokkan hasil pencarian Database Warga pada ponsel dan desktop.
- [ ] Di Laporan Sensus Jemaat, periksa jumlah anggota, keluarga, sektor dan ekspor Excel. Perbaiki anggota tanpa sektor. Bila data gagal dimuat, gunakan **Muat ulang data sensus**.
- [ ] Pastikan hak akses tiap pengurus sesuai tugas. Verifikasi backup dan simulasi pemulihan tenant dalam lingkungan terpisah sebelum impor data nyata. Dokumentasikan hasil dan persetujuan impor.
- [ ] Catat kendala, pemilik tindak lanjut dan tanggal evaluasi. Menjelang akhir trial, sepakati kelanjutan atau penutupan tertulis. Jangan menerbitkan tagihan tanpa persetujuan harga.

## Pesan untuk admin gereja

Selamat datang di GEMAS. Undangan untuk [nama gereja] berlaku sampai [tanggal dan jam WIB]. Buka [tautan privat] sekali untuk membuat akun admin. Simpan alamat gereja setelah aktivasi. Kami tidak akan meminta kata sandi atau kode OTP. Sesi pendampingan dijadwalkan [tanggal dan jam WIB]. Hubungi [kontak dukungan] bila tautan kedaluwarsa.

## Dari trial ke langganan

Selama harga belum ditetapkan, biarkan trial berakhir sesuai tanggal yang ditampilkan. Jangan menjanjikan perpanjangan atau menyebut nilai nol sebagai tarif permanen.

1. Buka **Admin Sistem → Paket & Tagihan** bersama admin gereja. Cocokkan nama gereja, paket, kuota dan tanggal akhir uji coba. Trial undangan tidak memperpanjang akses secara otomatis.
2. Sebelum mengaktifkan langganan, catat persetujuan tertulis pengurus atas paket, tarif, tanggal mulai dan cara pembayaran. Simpan referensinya di CRM. Pastikan pemilik telah mengesahkan tarif dan bagian keuangan siap mencocokkan pembayaran. Jangan memakai simulasi untuk melunasi transaksi nyata.
3. Di Super Admin, pilih gereja yang sesuai dan **Mulai langganan**. Jangan memberikan masa trial kedua. Periksa bahwa sisa waktu trial tetap utuh. Jika tombol tidak aktif, periksa harga dan status gereja.
4. Invoice diterbitkan mengikuti jadwal platform. Jangan menerbitkan tagihan pengganti hanya karena tanggal penerbitan belum tiba. Saat invoice tersedia, cocokkan ID, paket, nominal, jatuh tempo dan penerima dengan persetujuan.
5. Bila pembayaran gagal, cek status transaksi sebelumnya. Gunakan invoice yang sama untuk percobaan berikutnya. Bila transaksi masih menunggu, selesaikan pencocokan sebelum mencoba lagi, membatalkan, atau mengganti mode pembayaran.
6. Setelah pelunasan yang sah, pastikan hanya satu pembayaran tercatat. Untuk pembayaran saat trial, periode berbayar mulai sehari setelah trial berakhir. Cocokkan tanggal akses terbaru di kedua portal.
7. Jika pengurus berhenti, pilih **Hentikan perpanjangan** setelah memeriksa transaksi yang masih berjalan. Pastikan masa akses yang sudah dibayar tidak berkurang. Periksa tagihan API terpisah sebelum menutup kasus.

### Perubahan tanggal akses manual

Di **Gereja → Detail → Paket & fitur**, periksa tanggal lama dan baru pada konfirmasi. Mengosongkan tanggal memberi akses tanpa batas waktu. Pilih **Batal** untuk mempertahankan tanggal lama. Jika aplikasi melaporkan konflik, buka kembali detail gereja dan periksa perubahan terbaru.

Mengganti tanggal akhir trial dengan tanggal lain mengubah tampilan menjadi akses manual. Riwayat trial tetap tersimpan. Mengembalikan tanggal semula saat trial masih berlaku akan menampilkan kembali status trial tanpa memberikan trial kedua. Periksa riwayat aktivitas untuk melihat perubahan tanggal. Untuk langganan berulang, kelola akses dari **Tagihan**.

### Pesan sebelum akhir trial

Masa uji coba [nama gereja] berakhir pada [tanggal WIB]. Akses tidak diperpanjang otomatis. Untuk membahas kelanjutan layanan, hubungi [kontak dukungan]. Anda dapat melihat rincian paket di Admin Sistem → Paket & Tagihan.
