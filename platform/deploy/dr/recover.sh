#!/bin/sh
set -eu
umask 077
export RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-/vault}"
case "$RESTIC_REPOSITORY" in /vault|s3:https://*) ;; *) exit 2;; esac
for dir in postgres snapshots backups keys; do
  test -z "$(ls -A /target/$dir)" || { echo 'Tujuan harus baru dan kosong'; exit 1; }
done
restic --no-lock restore "$1" --host gemas-v2 --tag gemas-v2 --verify --target /restore
cd /restore/bundle
pg_verifybackup db
test ! -e db/standby.signal
cp -a db/. /target/postgres/
chown -R postgres:postgres /target/postgres
chmod 700 /target/postgres
for dir in snapshots backups; do
  cp -a "$dir/." "/target/$dir/"
  chown -R 1001:1001 "/target/$dir"
done
for key in bootstrap registry master replication owner; do cp "keys/$key" /target/keys/; done
cp keys/cert /target/keys/cert.pem
cp keys/key /target/keys/key.pem
chmod 600 /target/keys/*
chown -R "$2:$3" /target/keys
echo "Recovery point UTC $(cat time)"
