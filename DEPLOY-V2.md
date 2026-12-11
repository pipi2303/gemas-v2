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

## Rencana v2

1. Data jemaat (anggota, keluarga, sektor) pindah dari `gemas_store` (JSON) ke
   tabel relasional, dengan skrip migrasi yang dilatih di staging.
2. API `/api/v2` berpaginasi + login jemaat (OTP) + role baru.
3. Aplikasi jemaat versi PWA.
