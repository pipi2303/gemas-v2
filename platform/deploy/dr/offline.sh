#!/usr/bin/env bash
# Host-side helper for the single-domain stack. Never mount the live PG volume.
set -euo pipefail
umask 077
project=${1:?project}
case "$project" in
  gemas-v2)
    [[ $PWD == /opt/stacks/gemas-v2 && -x ./compose-single ]]
    keys="$PWD/.gemas-saas"
    ;;
  *)
    [[ $project =~ ^gemas-v2-ci-[a-f0-9]{10}$ ]]
    keys="$PWD/.gemas-saas/$project"
    ;;
esac
dir="$PWD/.gemas-recovery/$project"
ops="$(cd "$(dirname "$0")" && pwd)"
image=gemas-v2:dr-check
run=(docker run --rm -i --network none --entrypoint sh
  -v "$ops:/ops:ro" -v "$dir/password:/run/secrets/drkey:ro"
  -e RESTIC_PASSWORD_FILE=/run/secrets/drkey -e RESTIC_REPOSITORY=/vault)
# Apply only to the disposable helper, never to the database or API.
case ${GEMAS_DR_PROFILE:-default} in
  default) ;;
  polite) run+=(--cpu-shares=128 -e GOMAXPROCS=2) ;;
  shared) run+=(--cpus=1 --cpu-shares=256 -e GOMAXPROCS=1) ;;
  *) echo 'GEMAS_DR_PROFILE must be default, polite or shared' >&2; exit 2 ;;
esac
if [[ ${2:-} == init ]]; then
  docker image inspect "$image" >/dev/null
  mkdir -p "$PWD/.gemas-recovery"
  mkdir "$dir" "$dir/repository"
  openssl rand -hex 32 > "$dir/password"
  "${run[@]}" -v "$dir/repository:/vault" "$image" -ec 'restic init'
  exit
fi
[[ -s $dir/password && -s $dir/repository/config ]]
mkdir "$dir/busy"
trap 'rmdir "$dir/busy"' EXIT
case ${2:-} in
  backup)
    checkpoint=${GEMAS_DR_CHECKPOINT:-spread}
    case $checkpoint in
      spread) ;;
      fast) [[ $project != gemas-v2 ]] || { echo 'Fast checkpoint is QA only' >&2; exit 2; } ;;
      *) echo 'Unknown checkpoint mode' >&2; exit 2 ;;
    esac
    db="${project}-db-1"
    [[ $(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$db") == "$project" ]]
    for key in bootstrap registry master owner cert.pem key.pem; do
      [[ -s "$keys/$key" ]]
      run+=(-v "$keys/$key:/keys/$key:ro")
    done
    for vol in snapshots backups; do
      name="${project}_$vol"
      [[ $(docker volume inspect -f '{{index .Labels "com.docker.compose.project"}}' "$name") == "$project" ]]
      run+=(--mount "type=volume,src=$name,dst=/input/$vol,readonly")
    done
    docker exec "$db" pg_basebackup --checkpoint="$checkpoint" -U gemas_bootstrap -Ft -X fetch -D - |
      "${run[@]}" -v "$dir/repository:/vault" "$image" /ops/offline-container.sh backup
    ;;
  retention)
    "${run[@]}" -v "$dir/repository:/vault:ro" "$image" -ec '
      restic --no-lock forget --dry-run --host gemas-single --tag offline --path /bundle \
        --keep-within 7d --keep-daily 30 --keep-weekly 12 --keep-monthly 12'
    ;;
  drill)
    "${run[@]}" -v "$dir/repository:/vault:ro" "$image" /ops/offline-container.sh drill
    ;;
  *) echo 'Use init, backup, drill or retention' >&2; exit 2;;
esac
