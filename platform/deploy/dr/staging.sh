#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
[[ ${1:-} == check || ${1:-} == run || ${1:-} == ci ]] || exit 2
[[ -z ${DOCKER_HOST:-} && -z ${DOCKER_CONTEXT:-} ]] || exit 2
endpoint=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
[[ $endpoint == unix://* ]] || exit 2
read -r arch cpu ram <<<"$(docker info --format '{{.Architecture}} {{.NCPU}} {{.MemTotal}}')"
echo "Docker arch=$arch CPU=$cpu memory_bytes=$ram"
if [[ $1 == ci ]]; then
  [[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && $arch == x86_64 ]]
  echo 'Functional staging only, hardware parity not assumed'
else
[[ $arch == x86_64 && $cpu == 8 && $ram -ge 16106127360 && $ram -le 18253611008 ]] || {
  echo 'Staging membutuhkan Docker x86_64 8 CPU dan sekitar 16 GiB RAM.' >&2
  exit 1
}
fi
[[ ! -e /opt/gemas-v2 && ! -e /etc/koscerdas && ! -e /opt/stacks/gemas-v2 ]]
containers=$(docker ps -aq)
[[ -z $containers ]] || { echo 'Gunakan Docker staging khusus yang kosong.' >&2; exit 1; }
[[ $1 == run || ${1:-} == ci ]] || exit 0
[[ $1 == ci ]] || [[ -f /etc/gemas-staging-only && $(cat /etc/gemas-staging-only) == gemas-v2-ci ]]
project=gemas-v2-ci-$(openssl rand -hex 5)
echo "QA project=$project"
export GEMAS_HTTPS_PORT=29443 GEMAS_ZONE=demo.gemas-v2.test GEMAS_SINGLE_DOMAIN=1
export GEMAS_APP_IMAGE=gemas-v2:$project GEMAS_SAAS_KEYS="$PWD/.gemas-saas/$project"
export GEMAS_DR_CHECKPOINT=spread GEMAS_DR_PROFILE=default
ops=platform/deploy
dc(){ docker compose --env-file /dev/null -p "$project" -f "$ops/compose.yml" "$@"; }
docker build -f "$ops/Dockerfile" -t "$GEMAS_APP_IMAGE" .
docker build -t gemas-v2:dr-check "$ops/dr"
mkdir -p .gemas-saas
bash "$ops/setup.sh" "$project"
trap 'dc down -v' EXIT
dc up --no-build -d --wait --wait-timeout 180
node "$ops/pilot.mjs" --qa ".gemas-saas/$project"
bash "$ops/dr/offline.sh" "$project" init
start=$SECONDS
bash "$ops/dr/offline.sh" "$project" backup &
pid=$!
result=0
node "$ops/pilot-load.mjs" ".gemas-saas/$project" || result=1
wait "$pid"
echo "backup_and_load_seconds=$((SECONDS-start))"
((result==0)) || exit 1
bash "$ops/dr/benchmark.sh" "$project" polite
