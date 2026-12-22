#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
dir="$PWD/.gemas-recovery"
project=gemas-v2-saas-qa
unset GEMAS_REPLICATION_KEY GEMAS_RECOVERED_KEYS GEMAS_SAAS_KEYS GEMAS_ZONE GEMAS_HTTPS_PORT
files=(-f platform/deploy/compose.yml -f platform/deploy/dr/ha.yml)
dc(){ docker compose -p "$project" "${files[@]}" "$@"; }
if [[ ${1:-} == cloud ]]; then
  shift
  case ${1:-} in init|backup|check|list|restore|drill) ;; *) exit 2;; esac
  awk '!/^(AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|AWS_DEFAULT_REGION|RESTIC_REPOSITORY)=[A-Za-z0-9_+=.:\/-]+$/ || seen[substr($0,1,index($0,"=")-1)]++ {exit 1}' "$dir/cloud.env"
  grep -Eq '^RESTIC_REPOSITORY=s3:https://[A-Za-z0-9.-]+(:[0-9]+)?/[a-z0-9.-]+(/[A-Za-z0-9_.-]+)*$' "$dir/cloud.env"
  for field in AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do grep -q "^${field}=" "$dir/cloud.env"; done
  files+=(-f platform/deploy/dr/cloud.yml)
fi
startReplica(){
  dc exec -T -u postgres db sh -ec "$(cat platform/deploy/dr/authorize.sh)" < "${GEMAS_REPLICATION_KEY:-$dir/replication}"
  dc up -d --no-build --pull never --wait --wait-timeout 240 standby
}
case "${1:-}" in
 setup)
   mkdir "$dir"
   mkdir "$dir/repository"
   for key in password replication; do openssl rand -hex 32 > "$dir/$key"; done
   echo 'Kunci baru tersimpan di .gemas-recovery. Simpan salinan terpisah.'
   ;;
 replica) startReplica;;
 status)
   dc exec -T db psql -X -U gemas_bootstrap -d gemas_saas -c "SELECT application_name,state,sync_state,pg_wal_lsn_diff(pg_current_wal_lsn(),replay_lsn) AS lag_bytes FROM pg_stat_replication"
   dc exec -T standby psql -X -U gemas_bootstrap -d gemas_saas -c 'SELECT pg_is_in_recovery(),pg_last_wal_replay_lsn()'
   streaming=$(dc exec -T standby psql -X -Atq -U gemas_bootstrap -d gemas_saas -c "SELECT pg_is_in_recovery() AND EXISTS(SELECT FROM pg_stat_wal_receiver WHERE status='streaming')")
   [[ $streaming == t ]] || { echo 'Standby tidak streaming'; exit 1; }
   ;;
 drill|restore|init|backup|list|check)
   mkdir "$dir/busy" || { echo 'Operasi DR sedang berjalan atau kunci tertinggal'; exit 1; }
   trap 'rmdir "$dir/busy"' EXIT
   if [[ $1 == drill || $1 == restore ]]; then
     source platform/deploy/dr/drill.sh
     exit 0
   fi
   dc run --rm --no-deps -T archive "$1"
   ;;
 *) echo 'Pilih setup, replica, status, init, backup, list, check, restore atau drill'; exit 2;;
esac
