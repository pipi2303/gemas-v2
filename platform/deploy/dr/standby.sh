#!/bin/sh
set -eu
umask 077
printf 'db:5432:replication:gemas_replica:%s\n' "$(cat /run/secrets/replication)" >/tmp/standby.pass
chown postgres:postgres /tmp/standby.pass
export PGPASSFILE=/tmp/standby.pass
if [ ! -s "$PGDATA/PG_VERSION" ]; then
  test -z "$(ls -A "$PGDATA")"
  pg_basebackup -d "host=db user=gemas_replica application_name=gemas_standby passfile=/tmp/standby.pass" -D "$PGDATA" -X stream -R -w -c fast
  chown -R postgres:postgres "$PGDATA"
fi
test -f "$PGDATA/standby.signal" || { echo 'Standby sudah dipromosikan. Jangan jalankan ulang sebagai replika.'; exit 1; }
exec docker-entrypoint.sh postgres -c hot_standby=on
