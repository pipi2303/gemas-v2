# GEMAS v2 — Staging

Repo ini adalah jalur pengembangan **GEMAS v2.0**, terpisah dari production
(`gemas-bk` dan `gemas-trinitas`). Dibuat dari `gemas-bk` commit `56b533d`
(11 Des 2026).

## Arsitektur staging

| Komponen | Nilai |
| --- | --- |
| Stack Portainer | `gemas-v2` (Git: repo ini, branch `main`, file `docker-compose.yml`) |
| Container aplikasi | `gemas_v2` — image `ghcr.io/pipi2303/gemas-v2:<sha>`, port host **8094** |
| Container database | `gemas_v2_db` — volume `gemas_v2_postgres_data` |
| Backup | volume `gemas_v2_backups` |

Nama container, volume, network, port, dan image sengaja berbeda dari `gemas-bk`
supaya staging tidak pernah menyentuh data production.

## Setup awal (sekali)

1. Buat stack baru di Portainer dari repo ini (Git), nama `gemas-v2`, isi env:
   `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `JWT_SECRET` (baru, min 32
   karakter — **jangan** pakai milik production), `CLIENT_ORIGIN` (URL staging).
2. Di nginx-proxy-manager buat subdomain staging yang diarahkan ke port 8094.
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
| `POST /auth/request-otp` | `{phone}` — kirim kode 6 digit ke HP anggota aktif |
| `POST /auth/verify-otp` | `{phone, code}` — sesi 30 hari (cookie httpOnly + `token`) |
| `GET /me` | profil anggota aktif + daftar anggota yang memakai nomor yang sama |
| `GET /me/family` | anggota keluarga (nama, peran, jenis kelamin, tgl lahir, status) |
| `POST /me/switch` | `{memberId}` — pindah ke anggota lain yang memakai nomor yang sama |
| `POST /auth/logout` | cabut sesi |

Aturan: kode berlaku 5 menit, maksimal 5 kali salah, jeda kirim ulang 60 detik,
maksimal 3 kode per nomor per 15 menit, plus batas per IP. Hanya anggota berstatus
Aktif yang bisa masuk; akses hilang begitu status atau nomor HP-nya diubah pengurus.
Token jemaat tidak bisa membuka API pengurus.

**Menyalakan OTP** — isi GitHub Secrets (diteruskan ke stack oleh workflow deploy;
env yang diisi manual di Portainer akan tertimpa saat redeploy):

| Secret | Isi |
|---|---|
| `STACK_OTP_PROVIDER` | `console` (staging: kode ditulis ke log container), `fonnte`, atau `webhook`. Kosong = mati |
| `STACK_OTP_ALLOW_CONSOLE` | `true` hanya kalau provider `console` dipakai di staging |
| `STACK_FONNTE_TOKEN` | token perangkat Fonnte (WhatsApp) |
| `STACK_OTP_WEBHOOK_URL` / `STACK_OTP_WEBHOOK_SECRET` | gateway WA/SMS lain; server POST `{phone, message}` |
| `STACK_CHURCH_NAME` | nama di pesan OTP, mis. `GPIB Bahtera Kasih` |

Nomor HP dicocokkan setelah dinormalisasi ke `62…` (kolom `jemaat.members.phone_norm`).
Nomor yang tidak bisa dibaca (mis. `-`, `0`, telepon rumah) tidak bisa dipakai login.

## Aplikasi jemaat (PWA) — `/jemaat/`

Build terpisah dari aplikasi pengurus (`vite.jemaat.config.ts` → `dist/jemaat`), sudah
termasuk di `npm run build` dan Docker. Bundle ±60 KB gzip (aplikasi pengurus mem-precache
±4,5 MB), manifest dan service worker sendiri (scope `/jemaat/`), jadi bisa dipasang ke
layar utama HP sebagai aplikasi "Jemaat BK".

Fase 1: masuk dengan OTP, kartu anggota, sakramen, ulang tahun keluarga, daftar keluarga,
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

## Rencana v2

1. Data jemaat (anggota, keluarga, sektor) pindah dari `gemas_store` (JSON) ke
   tabel relasional, dengan skrip migrasi yang dilatih di staging — **selesai**.
2. API `/api/v2` berpaginasi + login jemaat (OTP) — **selesai**; role baru menyusul.
3. Aplikasi jemaat versi PWA — **Fase 1 selesai** (lihat di atas).
4. Satu image untuk banyak gereja + registri modul + jalan mundur — **Fase 0 selesai**.
5. Audit perbedaan Trinitas vs BK (105 file) → pengaturan / modul / bug.
6. Latihan cutover BK di staging (maju & mundur), lalu cutover BK, lalu Trinitas.
