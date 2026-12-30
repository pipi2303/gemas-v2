#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
[[ $(docker context show) == desktop-linux && -z ${DOCKER_HOST:-} ]]
project=gemas-v2-ci-$(openssl rand -hex 5)
dir=.gemas-saas/$project
ops=platform/deploy
export GEMAS_HTTPS_PORT=31443 GEMAS_ZONE=demo.gemas-v2.test GEMAS_SINGLE_DOMAIN=1
export GEMAS_APP_IMAGE=${1:?local QA image} GEMAS_SAAS_KEYS="$PWD/$dir"
dc(){ docker compose --env-file /dev/null -p "$project" -f "$ops/compose.yml" "$@"; }
mkdir -p .gemas-saas
bash "$ops/setup.sh" "$project"
cleanup(){
  if [[ $? != 0 ]]; then
    dc ps -a || true
    dc logs --no-color --tail 500 gateway workers | grep -E 'HTTP 500|"level":"error"|ETIMEDOUT|ECONNRESET' | cut -c1-180 || true
  fi
  dc down -v
}
trap cleanup EXIT
dc up --no-build --pull never -d --wait --wait-timeout 240
if [[ ${2:-} == --capacity ]]; then
  node "$ops/pilot.mjs" --qa "$dir"
  node "$ops/capacity-qa.mjs" "$dir"
  exit 0
fi
node "$ops/pilot.mjs" --qa-drill "$dir"
node "$ops/pilot-load.mjs" "$dir" --extended
node "$ops/uat-ui.cjs" "$dir"
node "$ops/onboarding-qa.mjs" "$dir"
