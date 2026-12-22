#!/bin/sh
set -eu
umask 077
export RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-/vault}"
case "$RESTIC_REPOSITORY" in /vault|s3:https://*) ;; *) exit 2;; esac
case "$1" in
 init) exec restic init;;
 check) exec restic check --read-data;;
 list) exec restic snapshots --tag gemas-v2;;
 backup) ;;
 *) exit 2;;
esac
restic cat config >/dev/null
mkdir -p /bundle/keys /bundle/snapshots /bundle/backups
for key in registry bootstrap master replication owner cert key; do
  cp "/run/secrets/$key" /bundle/keys/
done
# Copy before and after the database backup to cover concurrent rotation.
cp -a /input/snapshots/. /bundle/snapshots/
export PGPASSWORD="$(cat /run/secrets/replication)"
pg_basebackup -d 'host=db user=gemas_replica application_name=gemas_archive' -w -X stream -c fast -D /bundle/db
unset PGPASSWORD
pg_verifybackup /bundle/db
cp -a /input/snapshots/. /bundle/snapshots/
find /bundle/snapshots -name '*.tmp' -type f -delete
cp -a /input/backups/. /bundle/backups/
date -u '+%Y-%m-%dT%H:%M:%SZ' >/bundle/time
restic backup --host gemas-v2 --tag gemas-v2 /bundle
