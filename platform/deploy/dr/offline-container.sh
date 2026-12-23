#!/bin/sh
set -eu
umask 077
case "$1" in
  backup)
    mkdir -p /bundle/db
    tar xf - -C /bundle/db
    pg_verifybackup /bundle/db
    cp -a /keys /bundle/keys
    cp -a /input/backups /input/snapshots /bundle/
    date -u +%FT%TZ >/bundle/time
    restic backup --host gemas-single --tag offline /bundle
    ;;
  drill)
    restic --no-lock check --read-data
    restic --no-lock restore latest --host gemas-single --tag offline --verify --target /restore
    cd /restore/bundle
    for key in bootstrap registry master owner cert.pem key.pem; do test -s "keys/$key"; done
    test -d backups && test -d snapshots
    pg_verifybackup db
    test ! -e db/standby.signal
    mv db /tmp/dr-db
    cd /tmp
    chown -R postgres:postgres dr-db
    chmod 700 dr-db
    gosu postgres pg_ctl -D /tmp/dr-db -o "-c listen_addresses='' -k /tmp" -l /tmp/dr.log -w start
    trap 'gosu postgres pg_ctl -D /tmp/dr-db -m fast -w stop' EXIT
    psql -h /tmp -U gemas_bootstrap -d gemas_saas -X -v ON_ERROR_STOP=1 -c 'SELECT count(*) AS restored_tenants FROM tenants'
    pg_amcheck -h /tmp -U gemas_bootstrap --all --install-missing
    echo "Offline restore OK: $(cat /restore/bundle/time)"
    ;;
  *) exit 2;;
esac
