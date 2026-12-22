# Sourced by control.sh. Never stop or promote the source stack.
project="gemas-v2-dr-$(openssl rand -hex 5)"
export GEMAS_HTTPS_PORT=9443 GEMAS_RECOVERED_KEYS="$dir/$project"
mkdir "$GEMAS_RECOVERED_KEYS"
echo "Recovery project $project"
cleanup(){
  [[ $project =~ ^gemas-v2-dr-[a-f0-9]{10}$ && $GEMAS_RECOVERED_KEYS == "$dir/$project" ]] || return 1
  files=(-f platform/deploy/compose.yml -f platform/deploy/dr/ha.yml)
  dc down -v --remove-orphans || return 1
  rm -f "$GEMAS_RECOVERED_KEYS"/{bootstrap,registry,master,replication,owner,key.pem,cert.pem}
  rmdir "$GEMAS_RECOVERED_KEYS"
}
if [[ $1 == drill ]]; then trap 'result=$?; cleanup || result=1; rmdir "$dir/busy"; exit "$result"' EXIT; fi
point=${2:-latest}
[[ $point == latest || $point =~ ^[0-9a-f]{8,64}$ ]]
SECONDS=0
dc run --rm --no-deps -T recover "$point" "$(id -u)" "$(id -g)"
files=(-f platform/deploy/compose.yml -f platform/deploy/dr/ha.yml)
export GEMAS_SAAS_KEYS="$GEMAS_RECOVERED_KEYS" GEMAS_REPLICATION_KEY="$GEMAS_RECOVERED_KEYS/replication"
up(){ dc up -d --wait --wait-timeout 120 --no-build --pull never "$@"; }
sql(){ dc exec -T "$1" psql -X -v ON_ERROR_STOP=1 -Atq -U gemas_bootstrap -d gemas_saas -c "$2"; }
smoke(){ node platform/deploy/smoke.mjs --wait --expect-active --verify-copies; }
up db
startReplica
up edge
if [[ $1 == restore ]]; then
  node platform/deploy/smoke.mjs --wait
  echo "Restored $project on loopback 9443"
  return
fi
smoke
echo "Restore verified in ${SECONDS}s"
SECONDS=0
dc stop edge gateway workers broker
sql db "CREATE TABLE public.dr_probe AS SELECT '$project'::text AS marker"
lsn=$(sql db 'SELECT pg_current_wal_flush_lsn()')
[[ $lsn =~ ^[0-9A-F]+/[0-9A-F]+$ ]]
until [[ $(sql standby "SELECT pg_is_in_recovery() AND pg_last_wal_replay_lsn()>='$lsn'::pg_lsn") == t ]]; do
  (( SECONDS < 90 )) || exit 1
  sleep 1
done
dc stop db
running=$(dc ps -q --status running db)
[[ -z $running ]]
[[ $(sql standby 'SELECT pg_promote(true,30)') == t ]]
dc stop standby
files+=(-f platform/deploy/dr/promoted.yml)
up db
[[ $(sql db 'SELECT marker FROM public.dr_probe WHERE NOT pg_is_in_recovery()') == "$project" ]]
up edge
smoke
echo "Promotion verified in ${SECONDS}s"
