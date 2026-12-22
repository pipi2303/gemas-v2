#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
target=.gemas-saas
if [[ ${1:-} =~ ^gemas-v2-ci-[a-f0-9]{10}$ ]]; then target=".gemas-saas/$1"; fi
if [[ -e "$target" ]]; then
  echo 'Direktori sudah ada. Kunci tidak diubah.'
  exit 1
fi
mkdir "$target"
cd "$target"
for key in bootstrap registry master owner; do openssl rand -hex 32 > "$key"; done
cat > cert.cnf <<'CONF'
[req]
prompt=no
distinguished_name=subject
x509_extensions=ext
[subject]
CN=*.gemas-v2.test
[ext]
subjectAltName=DNS:*.gemas-v2.test
basicConstraints=critical,CA:FALSE
extendedKeyUsage=serverAuth
CONF
openssl req -x509 -newkey rsa:3072 -nodes -days 30 -config cert.cnf -keyout key.pem -out cert.pem 2>/dev/null
echo 'Secret baru tersimpan di .gemas-saas. Sertifikat uji lokal berlaku 30 hari.'
