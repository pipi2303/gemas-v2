#!/usr/bin/env bash
# Requires an initialized synthetic QA project with pilot data, run from repo root.
set -euo pipefail
project=${1:?QA project required}
[[ $project =~ ^gemas-v2-ci-[a-f0-9]{10}$ ]] || exit 2
dir=.gemas-saas/$project
ops=platform/deploy/dr
[[ -s "$dir/demo-alpha.pilot" && -s "$dir/demo-beta.pilot" ]]
load_api() { node platform/deploy/pilot-load.mjs "$dir"; }
profile=${2:-shared}
[[ $profile == shared || $profile == polite ]] || exit 2
echo warmup
load_api
for mode in default "${profile}" "${profile}" default; do
  echo "drill profile=$mode"
  start=$SECONDS
  GEMAS_DR_PROFILE=$mode bash "$ops/offline.sh" "$project" drill &
  pid=$!
  sleep 1
  load_api &
  client=$!
  result=0
  wait "$pid" || result=1
  echo "drill_seconds=$((SECONDS-start))"
  wait "$client" || result=1
  if ((result)); then exit 1; fi
done
