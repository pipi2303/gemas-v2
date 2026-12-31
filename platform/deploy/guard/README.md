# Guard rilis KC74

Gunakan `sudo python3 -I /usr/local/sbin/kc74-guard --app gemas` sebelum dan sesudah rilis GEMAS. Lanjutkan hanya bila kode keluar nol dan stdout kosong. Pilihan lain adalah `petcare`, `salesapp`, `sales-crm` dan `koscerdas`. Pemanggil lama tanpa argumen tetap memeriksa seluruh VPS dan melaporkan nama temuan melalui stdout. Jangan memakai status keluar saja untuk pemanggil lama.

Setiap aplikasi membandingkan ID image miliknya serta kc74-edge dan kc74-portainer. Daftar kontainer aktif, binding Portainer, integritas berkas, SSH, pemindaian malware dan CSP tetap diperiksa untuk semua rilis. Kontainer hilang atau tambahan tetap menahan rilis. Perubahan image aplikasi lain tetap terlihat di monitor global. Aplikasi lain perlu memakai argumen yang sesuai dalam alur rilis masing-masing.

## Pemasangan

Jalankan `python3 -B -m unittest discover -s platform/deploy/guard` sebelum pemasangan. Salin install.py dan scopes.py dari sumber tepercaya ke direktori privat root. Jalankan `sudo python3 -I install.py` sekali pada versi awal yang cocok. Installer memeriksa hash guard lama, mencadangkan dua berkas di /root, menguji calon guard dan mengubah hanya kode guard serta hash berkas itu di acuan. Installer menolak versi sumber berbeda. Jangan menjalankan ulang installer global lama karena dapat menghilangkan dukungan per aplikasi.

Jika perlu kembali ke versi lama, hentikan sementara penulisan acuan, ambil kunci eksklusif /run/lock/kc74-guard.lock dan periksa salinan cadangan. Kembalikan kode guard dengan mode dan pemilik semula. Pulihkan hanya hash berkas guard tersebut dari cadangan bila ada perubahan acuan lain setelah instalasi. Jalankan pemeriksaan global dan tinjau setiap temuan.

## Pembaruan image GEMAS

Gunakan release.py dari paket rilis tepercaya dengan direktori rilis milik root berisi old.id dan new.id yang telah dicocokkan dengan artefak. Setelah lima layanan baru sehat, jalankan `python3 -I release.py commit DIREKTORI_RILIS`, lalu periksa guard GEMAS. Jika perlu rollback, pulihkan layanan lama dahulu, jalankan `python3 -I release.py rollback DIREKTORI_RILIS` dan periksa ulang. Jangan menyalin seluruh guard.json lama untuk rollback aplikasi.

Semua penulis acuan harus mengambil kunci eksklusif /run/lock/kc74-guard.lock saat membaca, membandingkan dan mengganti acuan. Skrip ini hanya mengubah broker, workers, gateway, edge dan smtp GEMAS. Database dan aplikasi lain dipertahankan. Jangan simpan guard.json, cadangan atau kredensial di Git.
