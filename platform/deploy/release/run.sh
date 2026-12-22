#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
unset GEMAS_SAAS_KEYS GEMAS_RECOVERED_KEYS GEMAS_ZONE GEMAS_HTTPS_PORT GEMAS_APP_IMAGE GEMAS_SAAS_TEST_PASSWORD
project=gemas-v2-saas-qa
source platform/deploy/release/ledger.sh
release=
kind=deploy
outcome=failed
dir="$PWD/.gemas-saas"
dc(){ docker compose -p "$project" -f platform/deploy/compose.yml "$@"; }
edge(){ dc exec -T edge node platform/deploy/release/control.mjs "$1"; }
probe(){ dc exec -T gateway node --input-type=module < platform/deploy/release/probe.mjs; }
switch_image(){
  export GEMAS_APP_IMAGE="$1"
  dc up -d --no-deps --no-build --pull never --force-recreate --wait --wait-timeout 35 broker workers gateway || return 1
  probe || return 1
  [[ ${2:-} != inject-failure ]]
}
roll(){
  local previous
  previous=$(docker inspect -f '{{.Image}}' "$(dc ps -q gateway)")
  [[ $previous =~ ^sha256:[a-f0-9]{64}$ ]]
  for role in broker workers; do
    [[ $(docker inspect -f '{{.Image}}' "$(dc ps -q "$role")") == "$previous" ]]
  done
  if [[ -n $release ]]; then [[ $previous == "$sourceImage" ]]; fi
  docker tag "$previous" "gemas-v2-saas:${previous#sha256:}"
  probe
  edge hold
  held=yes
  if ! switch_image "$@"; then
    echo 'Kandidat gagal, mengembalikan image sebelumnya' >&2
    switch_image "gemas-v2-saas:${previous#sha256:}" || return 2
    edge resume || return 2
    held=no
    outcome=reverted
    if [[ ${2:-} == inject-failure ]]; then probe; return 0; fi
    return 1
  fi
  outcome=unverified
  edge resume
  held=no
  printf '%s\n' "gemas-v2-saas:${previous#sha256:}" > "$dir/previous"
  printf '%s\n' "$1" > "$dir/current"
}
cleanup(){
  if [[ ${held:-no} == yes ]]; then edge resume || true; fi
  if [[ -n $release ]]; then finishRelease; fi
  if [[ -n ${monitor:-} ]]; then touch "$dir/done"; wait "$monitor" || true; fi
  if [[ $project =~ ^gemas-v2-ci-[0-9a-f]{10}$ && $dir == "$PWD/.gemas-saas/$project" ]]; then
    dc down -v --remove-orphans
    rm -f "$dir"/{bootstrap,registry,master,owner,key.pem,cert.pem,cert.cnf,ready,done,previous,current}
    rmdir "$dir"
  fi
  rmdir .gemas-saas/releasing
  if [[ ${temporary:-} == yes ]]; then rmdir .gemas-saas || true; fi
}
case ${1:-} in
 up)
   if [[ -f "$dir/current" ]]; then
     GEMAS_APP_IMAGE=$(cat "$dir/current")
     [[ $GEMAS_APP_IMAGE =~ ^gemas-v2-saas:[0-9a-f]{64}$ ]]
     export GEMAS_APP_IMAGE
   fi
   dc up -d --no-build --pull never --wait --wait-timeout 120
   exit;;
 status) dc ps; edge status; exit;;
 rollback) kind=rollback; candidate=$(cat "$dir/previous");;
 test|deploy|propose) candidate=${2:?Image GEMAS v2 diperlukan};;
 *) echo 'test IMAGE | deploy IMAGE | rollback | status'; exit 2;;
esac
[[ $candidate =~ ^gemas-v2-saas:[a-zA-Z0-9_.-]+$ ]]
id=$(docker image inspect -f '{{.Id}}' "$candidate")
candidate="gemas-v2-saas:${id#sha256:}"
docker tag "$id" "$candidate"
if [[ $1 == test && ! -d $dir ]]; then mkdir "$dir"; temporary=yes; fi
mkdir "$dir/releasing"
trap cleanup EXIT
if [[ $1 == test ]]; then
  project="gemas-v2-ci-$(openssl rand -hex 5)"
  dir="$dir/$project"
  bash platform/deploy/setup.sh "$project"
  baseline=${3:-$candidate}
  [[ $baseline =~ ^gemas-v2-saas:[a-zA-Z0-9_.-]+$ ]]
  export GEMAS_SAAS_KEYS="$dir" GEMAS_RECOVERED_KEYS="$dir" GEMAS_HTTPS_PORT=10443 GEMAS_APP_IMAGE="$baseline"
  dc up -d --no-build --pull never --wait --wait-timeout 120
  if [[ $baseline == "$candidate" ]]; then
    node platform/deploy/smoke.mjs --create --persist --workers-ci --quota-ci
    jobdb(){ dc exec -T db psql -X -Atq -v ON_ERROR_STOP=1 -U gemas_bootstrap -d gemas_saas -c "$1"; }
    jobdb "INSERT INTO worker_jobs(slug,task,day) SELECT slug,'purge',CURRENT_DATE FROM tenants WHERE right(slug,1)='b' ON CONFLICT DO NOTHING"
    for i in {1..45}; do
      [[ $(jobdb "SELECT count(*) FROM worker_jobs WHERE task='purge' AND state='done'") -ge 1 ]] && break
      sleep 1
    done
    [[ $(jobdb "SELECT count(*) FROM worker_jobs WHERE task='purge' AND state='done'") -ge 1 ]]
    echo 'Scheduled wake OK'
    if [[ ${4:-} == --idle ]]; then
      node platform/deploy/smoke.mjs --idle-ci
    fi
  else
    node platform/deploy/smoke.mjs --create --persist
  fi
  if [[ ${4:-} == --scale ]]; then node platform/deploy/smoke.mjs --scale-ci; fi
  tenants=$(dc exec -T db psql -X -Atq -U gemas_bootstrap -d gemas_saas -c "SELECT slug FROM tenants WHERE status='active' ORDER BY slug")
  if [[ $baseline == "$candidate" ]]; then
    propose
    node platform/deploy/smoke.mjs --review-ci --reject-ci
    if claim; then exit 1; fi
    propose
    node platform/deploy/smoke.mjs --review-ci
    claim
    [[ $(ledger <<<"SELECT count(*) FROM platform_releases WHERE state='approved'") == 0 ]]
  fi
  node platform/deploy/release/traffic.mjs $tenants &
  monitor=$!
  for i in {1..100}; do [[ ! -f $dir/ready ]] || break; sleep .1; done
  test -f "$dir/ready"
  roll "$candidate"
  if [[ -n $release ]]; then
    node platform/deploy/smoke.mjs --expect-active --wait
    outcome=verified
    finishRelease
    kind=rollback
    propose
    node platform/deploy/smoke.mjs --review-ci
    claim
  fi
  # Exercise rollback after an intentionally rejected candidate.
  roll "$baseline" inject-failure
  [[ $(docker inspect -f '{{.Image}}' "$(dc ps -q gateway)") == "$id" ]]
  if [[ -n $release ]]; then
    finishRelease
    [[ $(ledger <<<"SELECT string_agg(state,',' ORDER BY id) FROM platform_releases") == rejected,verified,reverted ]]
    if claim; then exit 1; fi
  fi
  touch "$dir/done"
  wait "$monitor"
  monitor=
  if [[ ${4:-} == --scale ]]; then node platform/deploy/smoke.mjs --scale-ci; fi
  node platform/deploy/smoke.mjs --expect-active --wait
else
  edge status
  propose
  if [[ $1 == propose ]]; then exit 0; fi
  if [[ ${3:-} == --wait-approval ]]; then
    for i in {1..48}; do
      state=$(ledger <<'SQL'
SELECT state FROM platform_releases WHERE image=:'image' AND kind=:'kind' ORDER BY id DESC LIMIT 1;
SQL
)
      [[ $state == pending ]] || break
      sleep 10
    done
  fi
  claim
  bash platform/deploy/dr/control.sh backup
  roll "$candidate"
  node platform/deploy/smoke.mjs --wait --preserve-sleep
  outcome=verified
  finishRelease
fi
