#!/usr/bin/env bash
# Exercise the command builder without contacting Docker or using real keys.
set -euo pipefail
ops=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
project=gemas-v2-ci-0000000000
d=.gemas-recovery/$project
mkdir -p "$d/repository"
echo dummy > "$d/password"
echo dummy > "$d/repository/config"
cat > docker <<'MOCK'
#!/bin/sh
printf '%s\n' "$@" > args
MOCK
chmod +x docker
export PATH="$tmp:$PATH"
unset GEMAS_DR_PROFILE
bash "$ops/offline.sh" "$project" drill
if grep -Eq 'cpus|cpu-shares|GOMAXPROCS' args; then exit 1; fi
for task in drill retention; do
  GEMAS_DR_PROFILE=shared bash "$ops/offline.sh" "$project" "$task"
  for arg in --cpus=1 --cpu-shares=256 GOMAXPROCS=1 none; do
    grep -Fxq -- "$arg" args
  done
  grep -q 'repository:/vault:ro$' args
  test ! -e "$d/busy"
done
GEMAS_DR_PROFILE=polite bash "$ops/offline.sh" "$project" drill
grep -Fxq -- --cpu-shares=128 args
grep -Fxq GOMAXPROCS=2 args
if grep -q -- --cpus args; then exit 1; fi
: > args
if GEMAS_DR_PROFILE=typo bash "$ops/offline.sh" "$project" drill 2>/dev/null; then exit 1; fi
test ! -s args
if GEMAS_DR_CHECKPOINT=typo bash "$ops/offline.sh" "$project" backup 2>/dev/null; then exit 1; fi
test ! -s args
test ! -e "$d/busy"
