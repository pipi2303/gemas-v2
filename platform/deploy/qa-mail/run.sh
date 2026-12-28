#!/bin/bash
# Disposable QA only. The final reset invalidates the initial owner password.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
project=${1:?isolated QA project required}
[[ $project =~ ^gemas-v2-ci-[a-f0-9]{10}$ ]]
dir=".gemas-saas/$project"
[[ -s $dir/owner && ! -e $dir/test-mail ]]
export GEMAS_SAAS_KEYS="$PWD/$dir" GEMAS_SINGLE_DOMAIN=1 GEMAS_ZONE=demo.gemas-v2.test GEMAS_HTTPS_PORT=11443
test "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$project-gateway-1")" = "$project"
GEMAS_APP_IMAGE=$(docker inspect -f '{{.Config.Image}}' "$project-gateway-1")
export GEMAS_APP_IMAGE
mkdir "$dir/test-mail"
cp "$dir/cert.pem" "$dir/key.pem" platform/deploy/qa-mail/smtp.mjs "$dir/test-mail/"
docker compose -p "$project" -f platform/deploy/compose.yml -f platform/deploy/qa-mail/mail.yml up -d --no-build --no-deps --wait --wait-timeout 120 mailtest gateway
node platform/deploy/qa-mail/verify.mjs "$dir"
