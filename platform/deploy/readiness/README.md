# Pemeriksaan kesiapan GEMAS

Timer VPS berjalan setiap jam pada menit 00 dan 30. Layanan membaca status melalui modul readiness di gateway produksi dengan transaksi PostgreSQL baca saja. Hasil terakhir tersimpan di /var/lib/gemas-v2-readiness/status.json. Periksa status dengan `systemctl list-timers gemas-v2-readiness.timer` dan `journalctl -u gemas-v2-readiness.service`.

Agen macOS com.gemasv2.kc74-readiness membaca hasil lewat SSH setiap 1800 detik ketika pengguna login dan Mac aktif. Notifikasi lokal muncul saat kondisi berubah, termasuk ketika data VPS lebih lama dari 70 menit. Akses SSH yang terputus juga memicu peringatan. Izin notifikasi macOS diperlukan. Gangguan singkat yang hilang sebelum pembacaan berikutnya dapat terlewat. Pemeriksaan ini tidak mengirim email. Ringkasan backup dan jumlah insiden SOC dijadwalkan pukul 08.00 WIB.

## Siklus bukti

Setiap 24 jam setelah pengiriman terakhir atau saat tag image berubah, Mac menguji transport publik dan pemulihan dari arsip Pike terakhir yang berusia kurang dari 32 hari. UUID disk harus sesuai. Docker lokal harus aktif, Keychain harus mengizinkan kunci Restic, dan data pilot masih harus sesuai patokan Alpha dan Beta. Pemulihan menggunakan salinan terenkripsi yang dibandingkan dengan sumber, lalu dipasang baca saja pada container tanpa jaringan. Jika data pilot sengaja diubah, perbarui patokan setelah rekonsiliasi.

Agen menandatangani hasil yang lulus dengan kunci Ed25519 lokal dan mengunggahnya lewat SSH. VPS memeriksa tanda tangan, domain, rilis, waktu dan format bukti sebelum mengganti berkas secara atomik. Bukti lama tidak diperpanjang jika pengumpulan gagal. Batas berlaku HTTPS tujuh hari dan pemulihan 30 hari dari snapshot. Pantau juga hasil simulasi per tenant secara terpisah. Pemulihan fisik Pike tidak mengubah tanggal simulasi per tenant.

## Pemeliharaan

- Dari root proyek jalankan `bash platform/deploy/readiness/install-mac.sh prepare` untuk menyiapkan agen. Folder lokal berada di ~/Library/Application Support/GEMAS-KC74/readiness. Jangan kirim signing.pem ke VPS.
- Kirim public.pem, monitor.py, validate.mjs, check.mjs, install-vps.sh ke direktori privat. Siapkan ~/.gemas-readiness/inbox.json milik operator VPS dengan berkas kosong atau paket bertanda tangan. Jalankan install-vps.sh dari paket yang telah diverifikasi sebagai root. Pemasang menolak penggantian kunci publik yang berbeda.
- Aktifkan agen dengan `bash platform/deploy/readiness/install-mac.sh`. Periksa local.json, errors.log dan last-drill.log di folder lokal. Jalankan uji dari folder ini dengan `python3 -B -m unittest test_mac test_monitor`.
- Untuk menjeda jadwal gunakan `sudo systemctl disable --now gemas-v2-readiness.timer` di VPS dan `launchctl bootout "gui/$(id -u)/com.gemasv2.kc74-readiness"` di Mac. Ini tidak mematikan timer backup.
