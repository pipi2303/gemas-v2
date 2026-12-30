set -euo pipefail
umask 077
work=$(dirname "$1")
unset DOCKER_HOST
case "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" in unix://*) ;; *) exit 1;; esac
/usr/bin/security find-generic-password -s "GEMAS v2 KC74 Restic" -a gemas-v2 -w |
docker run --rm -i --network none --entrypoint sh --tmpfs /secret:mode=0700  --mount "type=bind,src=$work/vault,dst=/vault,readonly"  --mount "type=bind,src=$PWD/offline.sh,dst=/dr.sh,readonly"  -e RESTIC_REPOSITORY=/vault -e RESTIC_PASSWORD_FILE=/secret/key gemas-v2:dr-check  -ec 'umask 077; cat >/secret/key; test -s /secret/key; exec sh /dr.sh drill' 2>&1
