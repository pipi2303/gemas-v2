#!/bin/sh
set -eu
IFS= read -r REPL_PASSWORD
export REPL_PASSWORD
test "${#REPL_PASSWORD}" = 64
psql -X -v ON_ERROR_STOP=1 -U gemas_bootstrap -d gemas_saas <<'SQL'
\getenv secret REPL_PASSWORD
SELECT format('CREATE ROLE gemas_replica LOGIN REPLICATION PASSWORD %L', :'secret')
 WHERE NOT EXISTS(SELECT FROM pg_roles WHERE rolname='gemas_replica') \gexec
SQL
line='host replication gemas_replica samenet scram-sha-256'
grep -Fqx "$line" "$PGDATA/pg_hba.conf" || printf '\n%s\n' "$line" >>"$PGDATA/pg_hba.conf"
psql -X -v ON_ERROR_STOP=1 -U gemas_bootstrap -d gemas_saas -c 'SELECT pg_reload_conf()'
