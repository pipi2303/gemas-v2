> **Arsip prosedur lama.** Jangan gunakan target Portainer atau petunjuk rilis di bawah untuk KC74. Lihat [status staging dan CI](platform/deploy/STAGING.md).

# GEMAS v2 — Staging

Repo ini adalah jalur pengembangan **GEMAS v2.0**, terpisah dari production
(`gemas-bk` dan `gemas-trinitas`). Dibuat dari `gemas-bk` commit `56b533d`
(11 Des 2026).

## Arsitektur staging

| Komponen | Nilai |
| --- | --- |
| Stack Portainer | `gemas-v2` (Git: repo ini, branch `main`, file `docker-compose.yml`) |
| Container aplikasi | `gemas_v2` — image `ghcr.io/pipi2303/gemas-v2:<sha>`, port host **8095** (8093 = BK, 8094 = Trinitas — jangan dipakai) |
| Container database | `gemas_v2_db` — volume `gemas_v2_postgres_data` |
| Backup | volume `gemas_v2_backups` |

Nama container, volume, network, port, dan image sengaja berbeda dari `gemas-bk`
supaya staging tidak pernah menyentuh data production.

## Setup awal (sekali)

1. Buat stack baru di Portainer dari repo ini (Git), nama `gemas-v2`, isi env:
   `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `JWT_SECRET` (baru, min 32
   karakter — **jangan** pakai milik production), `CLIENT_ORIGIN` (URL staging).
2. Di nginx-proxy-manager buat subdomain staging yang diarahkan ke port 8095.
3. Isi GitHub Secrets repo ini (sama seperti gemas-bk, tetapi `PORTAINER_STACK_ID`,
   `STACK_*`, dan `STACK_CLIENT_ORIGIN` milik stack `gemas-v2`).
4. Isi data staging dari backup production BK (menu Backup & Restore → export di
   BK, restore di staging), lalu **ganti/anonimkan** data sensitif bila staging
   dipakai orang di luar tim.

## API v2 dan login jemaat (OTP)

**API pengurus** (`/api/v2`, login pengurus + izin modul yang sama dengan v1;
Ketua Sektor otomatis dibatasi ke sektor tugasnya):

| Endpoint | Keterangan |
|---|---|
| `GET /api/v2/members` | `?page&pageSize(≤200)&q&sectorId&familyId&status&gender&birthMonth&sort=name\|memberNumber\|birthDate\|updatedAt&order=asc\|desc` |
| `GET /api/v2/members/birthdays` | `?days(≤60)&from=YYYY-MM-DD&sectorId` — anggota aktif, urut terdekat |
| `GET /api/v2/members/:id` | satu anggota |
| `GET /api/v2/families` | `?page&pageSize&q&sectorId&sort=headName\|memberCount\|updatedAt` + `memberCount` |
| `GET /api/v2/families/:id` | keluarga + daftar anggotanya |
| `GET /api/v2/sectors` | sektor + jumlah keluarga, anggota, anggota aktif |
| `POST /api/v2/jemaat-sessions/revoke` | `{phone}` — cabut semua sesi jemaat untuk nomor itu |

Jawaban daftar: `{ data: [...], meta: { total, page, pageSize, totalPages } }`.

**Portal jemaat** (`/api/v2/jemaat`, untuk PWA jemaat):

| Endpoint | Keterangan |
|---|---|
| `POST /auth/request-otp` | `{email}` — kirim kode 6 digit ke email anggota aktif |
| `POST /auth/verify-otp` | `{email, code}` — sesi 30 hari (cookie httpOnly + `token`) |
| `GET /me` | profil anggota aktif + daftar anggota yang memakai email yang sama |
| `GET /me/family` | anggota keluarga (nama, peran, jenis kelamin, tgl lahir, status) |
| `POST /me/switch` | `{memberId}` — pindah ke anggota lain yang memakai email yang sama |
| `POST /auth/logout` | cabut sesi |

Aturan: kode berlaku 5 menit, maksimal 5 kali salah, jeda kirim ulang 60 detik,
maksimal 3 kode per email per 15 menit, plus batas per IP. Hanya anggota berstatus
Aktif yang bisa masuk; akses hilang begitu status atau email-nya diubah pengurus.
Token jemaat tidak bisa membuka API pengurus.

**Menyalakan OTP** — isi GitHub Secrets (diteruskan ke stack oleh workflow deploy;
env yang diisi manual di Portainer akan tertimpa saat redeploy):

| Secret | Isi |
|---|---|
| `STACK_OTP_PROVIDER` | `smtp` (email sungguhan) atau `console` (staging: kode ditulis ke log container). Kosong = mati |
| `STACK_OTP_ALLOW_CONSOLE` | `true` hanya kalau provider `console` dipakai di staging |
| `STACK_SMTP_HOST` / `STACK_SMTP_PORT` / `STACK_SMTP_SECURE` | server SMTP, mis. `smtp.gmail.com` / `587` / `false` (port 465 → `true`) |
| `STACK_SMTP_USER` / `STACK_SMTP_PASS` | akun pengirim; untuk Gmail pakai **App Password** (perlu verifikasi 2 langkah) |
| `STACK_OTP_EMAIL_FROM` | nama & alamat pengirim, mis. `Jemaat GPIB Bahtera Kasih <no-reply@domain>`; kosong = `SMTP_USER` |
| `STACK_CHURCH_NAME` | nama di subjek & isi email OTP, mis. `GPIB Bahtera Kasih` |

Email dicocokkan setelah dinormalisasi (huruf kecil, tanpa spasi; kolom
`jemaat.members.email_norm`). Alamat yang tidak valid tidak bisa dipakai login.
**Syarat peluncuran:** anggota aktif harus punya email valid di Database Warga.
Data BK per Desember 2026: baru 13 dari 353 anggota aktif (±4%). Halaman
Admin Sistem → **Login Jemaat** menampilkan persentase ini dan sesi yang aktif
(bisa dicabut bila HP/akun email jemaat hilang).

Kiriman email gagal/terlambat? Cek log container (`Gagal mengirim OTP jemaat`),
folder Spam/Promosi penerima, dan pasang SPF/DKIM untuk domain pengirim.

## Aplikasi jemaat (PWA) — `/jemaat/`

Build terpisah dari aplikasi pengurus (`vite.jemaat.config.ts` → `dist/jemaat`), sudah
termasuk di `npm run build` dan Docker. Bundle ±60 KB gzip (aplikasi pengurus mem-precache
±4,5 MB), manifest dan service worker sendiri (scope `/jemaat/`), jadi bisa dipasang ke
layar utama HP sebagai aplikasi "Jemaat BK".

Fase 1: masuk dengan kode OTP lewat email, kartu anggota, sakramen, ulang tahun keluarga, daftar keluarga,
data diri & kontak (baca saja), pindah antar anggota untuk HP keluarga, keluar.

Pengembangan lokal: `npm run dev` (API, port 3000) lalu `npm run dev:jemaat` (port 5174,
proxy `/api` ke 3000). Pakai `OTP_PROVIDER=console`: kode muncul di log server.

## Satu image untuk banyak gereja (Fase 0)

Tiga lapis pengaturan:

| Lapis | Tempat | Diubah oleh |
|---|---|---|
| Identitas deployment: `CHURCH_SLUG`, `CHURCH_NAME`, `CHURCH_SHORT_NAME`, `CHURCH_LOGO_URL`, `FINANCE_ORG_ID` | GitHub Secrets `STACK_*` → env stack | Developer, saat stack dibuat |
| Profil gereja: nama gereja, kop surat | Pengaturan Surat Menyurat (`orgLetterhead`) | Admin |
| Sakelar modul | Admin Sistem → Modul & Fitur (`moduleFlags`) | Admin, tercatat di Log Aktivitas |

- Nama tampil = Pengaturan Surat → Nama Gereja; kalau kosong, `CHURCH_NAME`.
- Nama aplikasi di HP (manifest) dan judul tab disajikan server sesuai gereja.
- **`FINANCE_ORG_ID` bukan nama tampilan** — kunci data keuangan. Biarkan kosong
  (= `gpib-bahtera-kasih`) untuk BK dan Trinitas.
- Sakelar darurat: secret `STACK_MODULES_FORCE_OFF=<id>,<id>`.
- Membuat menu baru: lihat `modules/README.md`.

Contoh secret untuk BK: `STACK_CHURCH_SLUG=gpib-bahtera-kasih`,
`STACK_CHURCH_NAME=GPIB Bahtera Kasih`, `STACK_CHURCH_SHORT_NAME=Bahtera Kasih`,
`STACK_CHURCH_LOGO_URL=/logo-gpib-bahtera-kasih.png`.

## Jalan mundur cutover (v2 → v1)

v2 memindahkan data jemaat ke tabel relasional saat pertama menyala. Sebelum
mengembalikan image ke v1, data harus dikembalikan ke format v1:

1. Backup (menu Backup & Restore).
2. Di console container `gemas_v2`: `npx tsx scripts/rollback-jemaat-to-v1.ts`
   (menampilkan rencana), lalu `npx tsx scripts/rollback-jemaat-to-v1.ts --confirm`.
3. Ganti image stack ke v1 dan deploy.

Data yang diinput selama memakai v2 ikut kembali; yang dihapus di v2 tidak hidup
lagi. Sudah diuji bolak-balik v1 → v2 → v1 → v2 (`server/test/jemaatRollback.test.ts`).

**Uji dengan data BK asli (14 Des 2026, salinan database lokal, bukan production):**
624 anggota, 244 keluarga, 4 sektor. Selama "memakai v2" disimulasikan 1 anggota
diubah, 1 dihapus, 1 ditambah. Hasil:

| Langkah | Hasil |
|---|---|
| Rollback (`rollbackJemaatToStore`) | 624/244/4 baris kembali ke `gemas_store` dalam 151 ms; baris `_legacy_*` dibersihkan |
| Image v1 (kode gemas-bk) membaca data | 624/244/4, isi identik dengan v2, perubahan v2 terbawa, yang dihapus tetap hilang |
| v2 dinyalakan lagi (migrasi maju ulang) | 624/244/4, isi identik, integritas relasi bersih |

Catatan data (bukan masalah rollback): 2 anggota punya tanggal lahir `-`
(mem-560, mem-623) — perbaiki di Database Warga.

## Audit Trinitas vs BK (Des 2026)

Kode **server identik**. Dari 105 file yang berbeda:

| Kelompok | Jumlah | Penanganan di v2 |
|---|---|---|
| Nama/logo gereja saja | 11 file | Selesai lewat identitas deployment (Fase 0) |
| Fitur BK yang belum ada di Trinitas: list view + Lihat=SideSheet/Edit=Modal (termasuk surat masuk/keluar) | 41 file | Sudah ada di v2 — Trinitas otomatis mendapatkannya |
| Notifikasi ulang tahun H-1 (BK) | 1 file | Sudah ada di v2 |
| `.gitignore` data pribadi (BK) | 1 file | Sudah ada di v2 |
| Label menu "Sakramen" (khusus Trinitas) | 1 file | Diputuskan: satu label "Sakramen (Baptis/Sidi/Nikah)" untuk semua gereja (lebih jelas bagi pengurus baru) |
| Infrastruktur (compose, DEPLOY.md) | 2 file | Lihat catatan cutover di bawah |
| File kerja lokal (skrip migrasi, backup, laporan) | 48 file | Bukan kode aplikasi |

Satu-satunya fitur Trinitas yang terlihat berbeda (grafik Perbandingan Sektor &
Sensus Tahunan di PDF) ternyata isinya sama dengan BK; yang beda hanya tabelnya.

**Catatan cutover (BK & Trinitas ke image v2):** jangan memakai `docker-compose.yml`
v2 apa adanya untuk stack production — nama volume di sana milik staging
(`gemas_v2_*`), sehingga stack akan menyala dengan **database kosong**. Stack BK dan
Trinitas tetap memakai compose dan nama volume masing-masing (`gemas_bk_*` di port
8093, `gemas_trinitas_*` di port 8094); yang diganti hanya `image:` ke
`ghcr.io/pipi2303/gemas-v2`, ditambah env identitas gereja. Dilatih di Fase 2.

## Rencana v2

1. Data jemaat (anggota, keluarga, sektor) pindah dari `gemas_store` (JSON) ke
   tabel relasional, dengan skrip migrasi yang dilatih di staging — **selesai**.
2. API `/api/v2` berpaginasi + login jemaat (OTP email) — **selesai**; Database Warga & Data Keluarga sudah memakai API berhalaman; role baru menyusul.
3. Aplikasi jemaat versi PWA — **Fase 1 selesai** (lihat di atas).
4. Satu image untuk banyak gereja + registri modul + jalan mundur — **Fase 0 selesai**.
5. Audit perbedaan Trinitas vs BK (105 file) — **selesai** (tabel di atas).
6. Latihan cutover BK di staging (maju & mundur), lalu cutover BK, lalu Trinitas.

## Uji lapangan sebelum aplikasi jemaat diumumkan

Dua hal ini tidak bisa diuji otomatis; lakukan di staging (port 8095) dengan
`STACK_OTP_PROVIDER=smtp`, lalu centang.

**A. Email OTP sungguhan**

- [ ] Secret `STACK_SMTP_*` dan `STACK_OTP_EMAIL_FROM` diisi; redeploy; Admin Sistem → Modul & Fitur tidak menampilkan "Login jemaat belum diaktifkan".
- [ ] Isi email Anda sendiri di satu data anggota Aktif (Database Warga).
- [ ] Minta kode dari `/jemaat/` → email masuk < 1 menit ke **Gmail**, **Yahoo** dan satu email kantor/domain lain.
- [ ] Email tidak masuk Spam/Promosi. Kalau masuk Spam: pasang SPF & DKIM domain pengirim, ulangi.
- [ ] Subjek berisi kode + nama gereja; nama pengirim sesuai `OTP_EMAIL_FROM`.
- [ ] Kode salah 5× → terkunci; kirim ulang < 60 detik ditolak; kode > 5 menit ditolak.
- [ ] Email yang tidak terdaftar → layar sama ("Jika email ini terdaftar…"), tidak ada email terkirim.
- [ ] Matikan SMTP sementara (sandi salah) → jemaat melihat "Kode gagal dikirim", log container berisi `Gagal mengirim OTP jemaat`.
- [ ] Admin Sistem → Login Jemaat: sesi Anda muncul (email disamarkan), tombol Cabut membuat HP keluar pada permintaan berikutnya.

**B. Pasang di HP sungguhan**

| Langkah | iPhone (Safari) | Android (Chrome) |
|---|---|---|
| Buka `https://<domain>/jemaat/`, masuk dengan email | [ ] | [ ] |
| Tambah ke Layar Utama (Safari: Bagikan → Tambah ke Layar Utama; Chrome: menu ⋮ → Instal aplikasi) | [ ] | [ ] |
| Ikon & nama "Jemaat <gereja>" benar, terbuka tanpa bilah alamat | [ ] | [ ] |
| Tetap masuk setelah aplikasi ditutup & dibuka lagi (cookie 30 hari) | [ ] | [ ] |
| Mode pesawat → data terakhir tampil dengan banner "Menampilkan data terakhir" | [ ] | [ ] |
| Keluar → mode pesawat → tidak ada data tampil | [ ] | [ ] |
| HP keluarga: dua anggota memakai email yang sama → bisa pindah anggota | [ ] | [ ] |
| Teks terbaca tanpa zoom (lansia), tombol mudah ditekan | [ ] | [ ] |

Uji minimal di satu iPhone (iOS 16+) dan satu Android kelas menengah, dengan
koneksi 4G biasa. Catat model HP & hasilnya di sini sebelum peluncuran.

**C. Data**

- [ ] Persentase "Anggota aktif dengan email valid" di Login Jemaat sudah cukup
      (BK Des 2026: 13 dari 353 ≈ 4%). Kumpulkan email lewat ketua sektor sebelum diumumkan.
