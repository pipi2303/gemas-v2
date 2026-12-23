#!/usr/bin/env bash
# Independent recovery host. Mount only the encrypted repository and its separate key.
set -euo pipefail
[[ $# == 2 ]] || { echo "Usage: bash verify-copy.sh REPOSITORY PASSWORD_FILE" >&2; exit 2; }
repo=$(cd "$1" && pwd -P)
key=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
ops=$(cd "$(dirname "$0")" && pwd -P)
[[ -s $repo/config && -d $repo/snapshots && -f $key && -s $key && ! -L $key && $key != "$repo/"* ]]
docker run --rm --network none --entrypoint sh \
  --mount "type=bind,src=$ops,dst=/ops,readonly" \
  --mount "type=bind,src=$repo,dst=/vault,readonly" \
  --mount "type=bind,src=$key,dst=/run/secrets/drkey,readonly" \
  -e RESTIC_PASSWORD_FILE=/run/secrets/drkey -e RESTIC_REPOSITORY=/vault \
  gemas-v2-saas:dr-check /ops/offline-container.sh drill
