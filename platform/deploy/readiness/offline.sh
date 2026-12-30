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
    for key in bootstrap registry master owner cert.pem key.pem otp_smtp; do test -s "keys/$key"; done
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
    for item in demo-alpha:100:25:5 demo-beta:500:125:5; do
      slug=${item%%:*}
      database=$(psql -h /tmp -U gemas_bootstrap -d gemas_saas -XAt -v ON_ERROR_STOP=1 -c "SELECT 'lab_'||replace(id::text,'-','') FROM tenants WHERE slug='$slug' AND status='active'")
      test -n "$database"
      total=$(psql -h /tmp -U gemas_bootstrap -d "$database" -XAt -F ':' -v ON_ERROR_STOP=1 -c "SELECT (SELECT count(*) FROM jemaat.members),(SELECT count(*) FROM jemaat.families),(SELECT count(*) FROM jemaat.sectors),(SELECT count(*) FROM jemaat.members m LEFT JOIN jemaat.families f ON f.id=m.family_id LEFT JOIN jemaat.sectors s ON s.id=m.sector_id WHERE f.id IS NULL OR s.id IS NULL OR m.data->>'notes' IS DISTINCT FROM 'Data sintetis pilot $slug')")
      echo "pilot=$slug:$total"
      test "$slug:$total" = "$item:0"
    done
    pg_amcheck -h /tmp -U gemas_bootstrap --all --install-missing
    echo "Offline restore OK: $(cat /restore/bundle/time)"
    ;;
  *) exit 2;;
esac
