# Guard rilis KC74

Gunakan `sudo python3 -I /usr/local/sbin/kc74-guard --app gemas` sebelum dan sesudah rilis GEMAS. Lanjutkan hanya bila kode keluar nol dan stdout kosong. Pilihan lain adalah `petcare`, `salesapp`, `sales-crm` dan `koscerdas`. Pemanggil lama tanpa argumen tetap memeriksa seluruh VPS dan melaporkan nama temuan melalui stdout. Jangan memakai status keluar saja untuk pemanggil lama.

Setiap aplikasi membandingkan ID image miliknya serta kc74-edge dan kc74-portainer. Daftar kontainer aktif, binding Portainer, integritas berkas, SSH, pemindaian malware dan CSP tetap diperiksa untuk semua rilis. Kontainer hilang atau tambahan tetap menahan rilis. Perubahan image aplikasi lain tetap terlihat di monitor global. Aplikasi lain perlu memakai argumen yang sesuai dalam alur rilis masing-masing.

## Pemasangan

Jalankan `python3 -B -m unittest discover -s platform/deploy/guard` sebelum pemasangan. Salin install.py dan scopes.py dari sumber tepercaya ke direktori privat root. Jalankan `sudo python3 -I install.py` sekali pada versi awal yang cocok. Installer memeriksa hash guard lama, mencadangkan dua berkas di /root, menguji calon guard dan mengubah hanya kode guard serta hash berkas itu di acuan. Installer menolak versi sumber berbeda. Jangan menjalankan ulang installer global lama karena dapat menghilangkan dukungan per aplikasi.

Jika perlu kembali ke versi lama, hentikan sementara penulisan acuan, ambil kunci eksklusif /run/lock/kc74-guard.lock dan periksa salinan cadangan. Kembalikan kode guard dengan mode dan pemilik semula. Pulihkan hanya hash berkas guard tersebut dari cadangan bila ada perubahan acuan lain setelah instalasi. Jalankan pemeriksaan global dan tinjau setiap temuan.

## Pembaruan image GEMAS

Gunakan release.py dari paket rilis tepercaya dengan direktori rilis milik root berisi old.id dan new.id yang telah dicocokkan dengan artefak. Setelah lima layanan baru sehat, jalankan `python3 -I release.py commit DIREKTORI_RILIS`, lalu periksa guard GEMAS. Jika perlu rollback, pulihkan layanan lama dahulu, jalankan `python3 -I release.py rollback DIREKTORI_RILIS` dan periksa ulang. Jangan menyalin seluruh guard.json lama untuk rollback aplikasi.

Semua penulis acuan harus mengambil kunci eksklusif /run/lock/kc74-guard.lock saat membaca, membandingkan dan mengganti acuan. Skrip ini hanya mengubah broker, workers, gateway, edge dan smtp GEMAS. Database dan aplikasi lain dipertahankan. Jangan simpan guard.json, cadangan atau kredensial di Git.

## Surat

Setelah migrasi, gunakan `sudo python3 -I /usr/local/sbin/kc74-guard --app surat` untuk memeriksa `dev-app.surat` dan `dev-app.surat-db`. Kedua image berada dalam cakupan Surat. Pemeriksaan integritas Caddyfile, inventaris layanan, komponen bersama dan kontrol keamanan tetap berlaku bagi semua aplikasi. Pemeriksaan global tetap menampilkan perubahan di aplikasi lain.

`register_surat.py` adalah migrasi satu kali dari versi guard yang diperiksa. Jalankan dari direktori privat root dengan `install.py` dan berkas JSON privat berisi kunci `caddy` (SHA-256 isi Caddyfile tanpa awalan) serta nama kedua container (ID image lengkap berawalan `sha256:`). Cocokkan perubahan rute dengan versi lama dan verifikasi asal image sebelum menetapkan nilai tersebut. Jangan mengisi acuan secara otomatis dari kondisi VPS atau menyimpan berkas JSON di Git.

Migrasi memeriksa identitas proyek Compose, kesehatan, port aplikasi di loopback dan database tanpa port publik. Migrasi menahan kunci guard dan membuat cadangan di /root sebelum menulis. Bila pemeriksaan gagal setelah penulisan, skrip memulihkan acuan dan kode sebelumnya. Skrip rilis GEMAS tetap khusus untuk lima layanan GEMAS. Jangan gunakan skrip itu untuk memperbarui image Surat.
